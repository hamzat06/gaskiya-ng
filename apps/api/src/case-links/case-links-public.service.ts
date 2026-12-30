import { Injectable } from '@nestjs/common';
import {
  CASE_LINK_CODE_MINUTES,
  CASE_LINK_LOCK_MINUTES,
  CASE_LINK_MAX_TRIES,
  CASE_LINK_VIEW_MINUTES,
  type CaseLinkCodeSent,
  type CaseLinkView,
  CaseLinkViewBody,
  formatTime,
  lagosDateKey,
  maskEmail,
  planHas,
} from '@gaskiya/shared';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { auditUnscoped } from '../audit/audit.js';
import { LimitsService } from '../auth/limits.service.js';
import { AppError } from '../common/http/app-error.js';
import { caseLinkCodeTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { codeHash, newCode, newToken, sameHash, tokenHash } from './case-link-crypto.js';

type ViewInput = z.output<typeof CaseLinkViewBody>;

const linkSelect = {
  id: true,
  firmId: true,
  caseId: true,
  clientTitle: true,
  expiresAt: true,
  revokedAt: true,
  failedTries: true,
  lockedUntil: true,
  firm: {
    select: {
      name: true,
      // The code email's Reply-To: clients reply to their lawyers, never to Gaskiya.
      email: true,
      plan: true,
      subscriptionStatus: true,
      closedAt: true,
      purgedAt: true,
    },
  },
  case: {
    select: {
      status: true,
      deletedAt: true,
      court: { select: { name: true } },
      client: { select: { email: true, updatesAgreed: true, deletedAt: true } },
    },
  },
} satisfies Prisma.CaseLinkSelect;
type LinkRow = Prisma.CaseLinkGetPayload<{ select: typeof linkSelect }>;

/** The client on the audit log: no account, so a fixed name. */
const CLIENT = { id: null, name: 'Client (case link)' };

const gone = () =>
  new AppError('LINK_GONE', 404, "This link doesn't work any more. Ask your lawyer for a new one.");

function lockedError(until: Date) {
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(until);
  const at = formatTime(hhmm);
  return new AppError(
    'CODE_LOCKED',
    429,
    `Too many wrong codes. This link is locked until ${at} (Lagos time).`,
  );
}

/**
 * The client's side of a case update link: no account, no firm cookies. A link works only while
 * it's on, unexpired, its case and client aren't in trash, the client still agrees to updates and
 * has an email, and the firm is open and on a plan with client links. Otherwise every answer is
 * the same "doesn't work any more".
 */
@Injectable()
export class CaseLinksPublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly limits: LimitsService,
  ) {}

  private get db() {
    return this.prisma.unscoped;
  }

  async sendCode(token: string): Promise<CaseLinkCodeSent> {
    const link = await this.usable(token);
    if (link.lockedUntil && link.lockedUntil > new Date()) throw lockedError(link.lockedUntil);
    if (!(await this.limits.takeSendSlot(`case-link:${link.id}`)))
      throw new AppError(
        'RESEND_TOO_SOON',
        429,
        'We sent a code less than a minute ago. Check your email, or try again in a minute.',
      );
    const code = newCode();
    const now = new Date();
    await this.db.$transaction(async (tx) => {
      // A new code retires the earlier ones.
      await tx.caseLinkCode.updateMany({
        where: { linkId: link.id, usedAt: null },
        data: { usedAt: now },
      });
      await tx.caseLinkCode.create({
        data: {
          firmId: link.firmId,
          linkId: link.id,
          codeHash: codeHash(link.id, code),
          expiresAt: new Date(now.getTime() + CASE_LINK_CODE_MINUTES * 60_000),
        },
      });
      await this.audit(tx, link, 'case.link_code_sent');
    });
    const to = link.case.client.email!;
    await this.email.send({
      to,
      firmId: link.firmId,
      email: caseLinkCodeTemplate({
        firmName: link.firm.name,
        firmEmail: link.firm.email,
        code,
      }),
    });
    return { sentTo: maskEmail(to), firmName: link.firm.name };
  }

  async view(body: ViewInput): Promise<CaseLinkView> {
    const link = await this.usable(body.token);
    const now = new Date();
    let visit: { token: string; expiresAt: Date };

    if ('visit' in body) {
      const v = await this.db.caseLinkVisit.findUnique({
        where: { tokenHash: tokenHash(body.visit) },
      });
      if (!v || v.linkId !== link.id || v.expiresAt <= now)
        throw new AppError('VISIT_ENDED', 401, 'Enter a new code to see your case update again.');
      visit = { token: body.visit, expiresAt: v.expiresAt };
    } else {
      if (link.lockedUntil && link.lockedUntil > now) throw lockedError(link.lockedUntil);
      visit = await this.checkCode(link, body.code, now);
    }

    const view = await this.read(link, now);
    await this.db.$transaction(async (tx) => {
      await tx.caseLink.update({
        where: { id: link.id },
        data: { lastViewedAt: now, viewCount: { increment: 1 } },
      });
      await this.audit(tx, link, 'case.link_viewed');
    });
    return { ...view, visit: visit.token, visitExpiresAt: visit.expiresAt.toISOString() };
  }

  // ───────────── helpers ─────────────

  private async checkCode(link: LinkRow, code: string, now: Date) {
    const row = await this.db.caseLinkCode.findFirst({
      where: { linkId: link.id, usedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (row && row.expiresAt <= now)
      throw new AppError('CODE_EXPIRED', 400, 'This code has expired. Ask for a new one.');
    if (!row || !sameHash(row.codeHash, codeHash(link.id, code))) {
      const { failedTries } = await this.db.caseLink.update({
        where: { id: link.id },
        data: { failedTries: { increment: 1 } },
        select: { failedTries: true },
      });
      if (failedTries >= CASE_LINK_MAX_TRIES) {
        const until = new Date(now.getTime() + CASE_LINK_LOCK_MINUTES * 60_000);
        await this.db.$transaction(async (tx) => {
          await tx.caseLink.update({
            where: { id: link.id },
            data: { failedTries: 0, lockedUntil: until },
          });
          await tx.caseLinkCode.updateMany({
            where: { linkId: link.id, usedAt: null },
            data: { usedAt: now },
          });
          await this.audit(tx, link, 'case.link_locked');
        });
        throw lockedError(until);
      }
      await this.audit(this.db, link, 'case.link_code_wrong');
      const left = CASE_LINK_MAX_TRIES - failedTries;
      throw new AppError(
        'CODE_INVALID',
        400,
        `That code isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
      );
    }
    const token = newToken();
    const expiresAt = new Date(now.getTime() + CASE_LINK_VIEW_MINUTES * 60_000);
    // Single use: only the first request to mark it used gets in.
    const { count } = await this.db.caseLinkCode.updateMany({
      where: { id: row.id, usedAt: null },
      data: { usedAt: now },
    });
    if (!count)
      throw new AppError('CODE_INVALID', 400, 'This code was already used. Ask for a new one.');
    await this.db.$transaction([
      this.db.caseLink.update({ where: { id: link.id }, data: { failedTries: 0 } }),
      this.db.caseLinkVisit.create({
        data: { firmId: link.firmId, linkId: link.id, tokenHash: tokenHash(token), expiresAt },
      }),
    ]);
    return { token, expiresAt };
  }

  /** Only what SPEC lists: never outcomes, notes, reasons, documents, parties or suit numbers. */
  private async read(
    link: LinkRow,
    now: Date,
  ): Promise<Omit<CaseLinkView, 'visit' | 'visitExpiresAt'>> {
    const today = lagosDateKey(now);
    const [next, update] = await Promise.all([
      this.db.hearing.findFirst({
        where: {
          firmId: link.firmId,
          caseId: link.caseId,
          cancelledAt: null,
          outcomeRecordedAt: null,
          date: { gte: new Date(`${today}T00:00:00Z`) },
        },
        orderBy: [{ date: 'asc' }, { startsAt: 'asc' }],
        select: { date: true, time: true },
      }),
      this.db.hearing.findFirst({
        where: {
          firmId: link.firmId,
          caseId: link.caseId,
          cancelledAt: null,
          clientUpdate: { not: null },
        },
        orderBy: [{ outcomeRecordedAt: 'desc' }],
        select: { clientUpdate: true, date: true },
      }),
    ]);
    return {
      firmName: link.firm.name,
      clientTitle: link.clientTitle,
      court: link.case.court?.name ?? null,
      status: link.case.status,
      nextHearing: next ? { date: next.date.toISOString().slice(0, 10), time: next.time } : null,
      update: update?.clientUpdate
        ? { text: update.clientUpdate, date: update.date.toISOString().slice(0, 10) }
        : null,
    };
  }

  private async usable(token: string): Promise<LinkRow> {
    const link = await this.db.caseLink.findUnique({
      where: { tokenHash: tokenHash(token) },
      select: linkSelect,
    });
    const now = new Date();
    const f = link?.firm;
    const c = link?.case;
    const ok =
      link &&
      f &&
      c &&
      !link.revokedAt &&
      link.expiresAt > now &&
      !c.deletedAt &&
      !c.client.deletedAt &&
      c.client.updatesAgreed &&
      !!c.client.email &&
      !f.closedAt &&
      !f.purgedAt &&
      ['TRIAL', 'ACTIVE', 'GRACE'].includes(f.subscriptionStatus) &&
      planHas(f.plan, 'CLIENT_LINKS');
    if (!ok) throw gone();
    return link;
  }

  private audit(db: Pick<PrismaService['unscoped'], 'auditLog'>, link: LinkRow, action: string) {
    return auditUnscoped(db, link.firmId, CLIENT, {
      action,
      entity: 'case',
      entityId: link.caseId,
      changes: { caseId: link.caseId },
    });
  }
}
