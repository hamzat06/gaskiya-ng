import { Injectable } from '@nestjs/common';
import { maskEmail, type OpsResendResult } from '@gaskiya/shared';
import { auditUnscoped } from '../audit/audit.js';
import { AuthService } from '../auth/auth.service.js';
import { BillingService } from '../billing/billing.service.js';
import { FoundingError, GASKIYA, markFounding, unmarkFounding } from '../billing/founding.js';
import { runAsFirm } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { InvitesService } from '../invites/invites.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { opsAudit } from './ops-audit.js';
import type { Operator } from './ops-guard.js';
import { canExtendTrial } from './ops-read.service.js';

/** Who the action is by, and from where. */
export interface By {
  operator: Operator;
  ip?: string;
}

/**
 * Console actions (decided 28 Dec 2026). Each needs a reason and writes the operator audit log
 * in the same transaction as the change; the firm's own audit log names "Gaskiya".
 */
@Injectable()
export class OpsActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly invites: InvitesService,
    private readonly billing: BillingService,
  ) {}

  private get db() {
    return this.prisma.unscoped;
  }

  private async firmOrThrow(id: string) {
    const f = await this.db.firm.findFirst({
      where: { id, purgedAt: null },
      select: {
        id: true,
        slug: true,
        name: true,
        plan: true,
        subscriptionStatus: true,
        trialEndsAt: true,
        closedAt: true,
        isFoundingMember: true,
      },
    });
    if (!f) throw Errors.notFound();
    return f;
  }

  /** Same rules as `founding:mark` / `founding:unmark` (at most 10), then the renewal is repriced. */
  async founding(firmId: string, on: boolean, reason: string, by: By): Promise<void> {
    const firm = await this.firmOrThrow(firmId);
    const audit = (tx: Parameters<typeof opsAudit>[0]) =>
      opsAudit(tx, {
        operator: by.operator,
        action: on ? 'ops.founding_marked' : 'ops.founding_unmarked',
        firmId,
        reason,
        ip: by.ip,
      });
    try {
      const r = on
        ? await markFounding(this.db, firm.slug, (tx) => audit(tx))
        : await unmarkFounding(this.db, firm.slug, (tx) => audit(tx));
      if (!r.changed)
        throw Errors.conflict(
          on ? 'This firm is already a founding firm.' : 'This firm isn’t a founding firm.',
        );
    } catch (e) {
      if (e instanceof FoundingError) throw Errors.conflict(e.message);
      throw e;
    }
    await this.billing.queueReprice(firmId);
  }

  /**
   * Adds 1–30 days to a trial, counted from today or the current end, whichever is later. An
   * expired firm that never paid goes back to its trial.
   */
  async extendTrial(firmId: string, days: number, reason: string, by: By): Promise<string> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${firmId}::text, 7))`;
      const firm = await tx.firm.findFirst({
        where: { id: firmId, purgedAt: null },
        select: { closedAt: true, subscriptionStatus: true, plan: true, trialEndsAt: true },
      });
      if (!firm) throw Errors.notFound();
      const everPaid = (await tx.subscriptionPayment.count({ where: { firmId } })) > 0;
      if (!canExtendTrial(firm, everPaid))
        throw Errors.conflict(
          'Only a firm on its trial, or expired without ever paying, can have its trial extended.',
        );
      const start = Math.max(Date.now(), firm.trialEndsAt.getTime());
      const to = new Date(start + days * 86400_000);
      await tx.firm.update({
        where: { id: firmId },
        data: { trialEndsAt: to, subscriptionStatus: 'TRIAL', expiredAt: null },
      });
      const changes = {
        trialEndsAt: { from: firm.trialEndsAt.toISOString(), to: to.toISOString() },
        days,
        ...(firm.subscriptionStatus !== 'TRIAL'
          ? { status: { from: firm.subscriptionStatus, to: 'TRIAL' } }
          : {}),
      };
      await auditUnscoped(tx, firmId, GASKIYA, {
        action: 'firm.trial_extended',
        entity: 'firm',
        entityId: firmId,
        changes,
      });
      await opsAudit(tx, {
        operator: by.operator,
        action: 'ops.trial_extended',
        firmId,
        reason,
        detail: changes,
        ip: by.ip,
      });
      return to.toISOString();
    });
  }

  /**
   * "Resend a verification or invite email" for one address the operator types in (from the
   * support conversation). The console never lists people: a member of this firm with an
   * unverified email gets a new code; otherwise a pending invite to this firm is resent.
   */
  async resend(firmId: string, email: string, reason: string, by: By): Promise<OpsResendResult> {
    const firm = await this.firmOrThrow(firmId);
    const masked = maskEmail(email);
    const log = (action: string, sent: OpsResendResult['sent']) =>
      opsAudit(this.db, {
        operator: by.operator,
        action,
        firmId,
        target: masked,
        reason,
        detail: { sent },
        ip: by.ip,
      });

    const member = await this.db.membership.findFirst({
      where: { firmId, user: { email, status: 'ACTIVE' } },
      select: { user: { select: { id: true, emailVerifiedAt: true } } },
    });
    if (member && !member.user.emailVerifiedAt) {
      if (!(await this.auth.resendVerificationFor(member.user.id)))
        throw new AppError(
          'RESEND_TOO_SOON',
          429,
          'A code went out less than a minute ago. Try again shortly.',
        );
      await log('ops.verification_resent', 'verification');
      return { sent: 'verification', masked };
    }

    const invite = await this.db.invite.findFirst({
      where: { firmId, email, acceptedAt: null, cancelledAt: null },
      select: { id: true },
      orderBy: { createdAt: 'desc' },
    });
    if (invite) {
      await runAsFirm(
        {
          id: firm.id,
          slug: firm.slug,
          subscriptionStatus: firm.subscriptionStatus,
          plan: firm.plan,
        },
        () => this.invites.resend(invite.id, GASKIYA),
      );
      await log('ops.invite_resent', 'invite');
      return { sent: 'invite', masked };
    }
    await log('ops.resend_nothing', 'nothing');
    return { sent: 'nothing', masked };
  }

  async enquiryHandled(id: string, handled: boolean, by: By): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const found = await tx.enterpriseEnquiry.findUnique({ where: { id }, select: { id: true } });
      if (!found) throw Errors.notFound();
      await tx.enterpriseEnquiry.update({
        where: { id },
        data: handled
          ? { handledAt: new Date(), handledById: by.operator.id, handledByName: by.operator.name }
          : { handledAt: null, handledById: null, handledByName: null },
      });
      await opsAudit(tx, {
        operator: by.operator,
        action: handled ? 'ops.enquiry_handled' : 'ops.enquiry_reopened',
        target: `enquiry:${id}`,
        ip: by.ip,
      });
    });
  }
}
