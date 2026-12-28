import { createHash, randomBytes } from 'node:crypto';
import { type AuditActor, auditFirm, auditUnscoped } from '../audit/audit.js';
import { Injectable } from '@nestjs/common';
import {
  type AuthResult,
  type CreateInviteBody,
  formatDate,
  type InviteInfo,
  type InviteLookupResponse,
  type InvitesResponse,
  type InviteStatus,
  type MyInvitesResponse,
  ROLE_LABEL,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { LimitsService } from '../auth/limits.service.js';
import { PasswordsService } from '../auth/passwords.service.js';
import {
  type ActiveFirm,
  type ClientMeta,
  type IssuedTokens,
  SessionsService,
} from '../auth/sessions.service.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { SeatsService } from '../memberships/seats.service.js';
import { EmailService } from '../notifications/email.service.js';
import { inviteTemplate } from '../notifications/email.templates.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** Invite emails a firm can send in an hour (new and resent). */
export const INVITES_PER_FIRM_PER_HOUR = 30;

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const newToken = () => randomBytes(32).toString('base64url'); // 43 characters

const inviteInvalid = (message: string) => new AppError('INVITE_INVALID', 410, message);

/** An invite, named by the link's token (invite page) or by id (the switcher's own invites). */
type InviteRef = { token: string } | { id: string };
const refWhere = (ref: InviteRef) =>
  'token' in ref ? { tokenHash: sha256(ref.token) } : { id: ref.id };
const MESSAGES: Record<Exclude<InviteStatus, 'PENDING'>, string> = {
  EXPIRED: 'This invite has expired. Ask the firm to send a new one.',
  CANCELLED: 'This invite was cancelled. Ask the firm if you still need access.',
  ACCEPTED: 'This invite has already been used. Log in to open the firm.',
};

type InviteRow = { acceptedAt: Date | null; cancelledAt: Date | null; expiresAt: Date };
function statusOf(i: InviteRow, now = new Date()): InviteStatus {
  if (i.acceptedAt) return 'ACCEPTED';
  if (i.cancelledAt) return 'CANCELLED';
  return i.expiresAt <= now ? 'EXPIRED' : 'PENDING';
}

/**
 * Invites (SPEC "Invites"): a 7-day link, token stored only as a SHA-256 hash, never a password.
 *
 * - Admin side (create, list, resend, cancel) runs in a firm request on the scoped client.
 * - Invitee side (lookup, accept) runs before any firm is known, so it uses the unscoped client,
 *   and finds the firm only through the invite the token belongs to.
 */
@Injectable()
export class InvitesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seats: SeatsService,
    private readonly email: EmailService,
    private readonly limits: LimitsService,
    private readonly passwords: PasswordsService,
    private readonly sessions: SessionsService,
  ) {}

  // ───────────── Admin side ─────────────

  async list(): Promise<InvitesResponse> {
    const now = new Date();
    const rows = await this.prisma.db.invite.findMany({
      where: { acceptedAt: null, cancelledAt: null },
      orderBy: { createdAt: 'desc' },
      include: { invitedBy: { select: { fullName: true } } },
    });
    return { invites: rows.map((r) => this.info(r, now)), seats: await this.seats.seats() };
  }

  async create(body: z.output<typeof CreateInviteBody>): Promise<InviteInfo> {
    const ctx = RequestContextStore.get()!;
    const token = newToken();
    const now = new Date();
    const invite = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, ctx.firm!.id);
      const member = await tx.membership.findFirst({
        where: { user: { email: body.email } },
        select: { status: true },
      });
      if (member?.status === 'ACTIVE') {
        throw new AppError(
          'ALREADY_MEMBER',
          409,
          `${body.email} is already a member of this firm.`,
          {
            email: ['Already a member of this firm.'],
          },
        );
      }
      if (member) {
        throw new AppError(
          'ALREADY_MEMBER',
          409,
          `${body.email} is a former member. Reactivate them from the members list instead.`,
          { email: ['A former member. Reactivate them from the list.'] },
        );
      }
      const pending = await tx.invite.findFirst({
        where: { email: body.email, acceptedAt: null, cancelledAt: null },
      });
      if (pending && pending.expiresAt > now) {
        throw new AppError(
          'ALREADY_INVITED',
          409,
          `${body.email} already has a pending invite. Resend it from the list.`,
          { email: ['Already invited. Resend it from the list.'] },
        );
      }
      // An expired invite for the same email is replaced by the new one.
      if (pending)
        await tx.invite.update({ where: { id: pending.id }, data: { cancelledAt: now } });
      await this.seats.assertRoom(tx);
      await this.assertFirmPace(ctx.firm!.id);
      const created = await tx.invite.create({
        data: {
          firmId: ctx.firm!.id,
          email: body.email,
          role: body.role,
          tokenHash: sha256(token),
          invitedById: ctx.user!.id,
          expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
        },
        include: { invitedBy: { select: { fullName: true } } },
      });
      await auditFirm(tx, {
        action: 'invite.created',
        entity: 'invite',
        entityId: created.id,
        changes: { role: body.role },
      });
      return created;
    });
    await this.send(invite, token);
    return this.info(invite, now);
  }

  /** New link and a fresh 7 days. The old link stops working. */
  /** `by`: who the firm's audit log names (the console passes Gaskiya). */
  async resend(id: string, by?: AuditActor): Promise<InviteInfo> {
    const ctx = RequestContextStore.get()!;
    const token = newToken();
    const now = new Date();
    const invite = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, ctx.firm!.id);
      const found = await tx.invite.findFirst({
        where: { id, acceptedAt: null, cancelledAt: null },
      });
      if (!found) throw Errors.notFound();
      // An expired invite didn't hold a seat; renewing it takes one again.
      if (found.expiresAt <= now) await this.seats.assertRoom(tx);
      if (!(await this.limits.takeSendSlot(`invite:${id}`))) {
        throw new AppError('RESEND_TOO_SOON', 429, 'Please wait a minute before sending it again.');
      }
      await this.assertFirmPace(ctx.firm!.id);
      const updated = await tx.invite.update({
        where: { id },
        data: { tokenHash: sha256(token), expiresAt: new Date(now.getTime() + INVITE_TTL_MS) },
        include: { invitedBy: { select: { fullName: true } } },
      });
      await auditFirm(tx, { action: 'invite.resent', entity: 'invite', entityId: id }, by);
      return updated;
    });
    await this.send(invite, token);
    return this.info(invite, now);
  }

  /** Spam guard: invite emails (new and resent) per firm per hour. Far above any real use. */
  private async assertFirmPace(firmId: string) {
    if (!(await this.limits.takeHourly(`invites:${firmId}`, INVITES_PER_FIRM_PER_HOUR))) {
      throw new AppError(
        'INVITE_LIMIT',
        429,
        `Your firm has sent ${INVITES_PER_FIRM_PER_HOUR} invites in the last hour. Please try again later.`,
      );
    }
  }

  async cancel(id: string): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.invite.updateMany({
        where: { id, acceptedAt: null, cancelledAt: null },
        data: { cancelledAt: new Date() },
      });
      if (count === 0) throw Errors.notFound();
      await auditFirm(tx, { action: 'invite.cancelled', entity: 'invite', entityId: id });
    });
  }

  private async send(
    invite: {
      email: string;
      role: InviteInfo['role'];
      expiresAt: Date;
      invitedBy?: { fullName: string };
    },
    token: string,
  ) {
    const ctx = RequestContextStore.get()!;
    const firm = await this.prisma.db.firm.findFirstOrThrow({ select: { name: true } });
    // Only changes the email's wording; the Admin's response is the same either way.
    const existing = await this.prisma.unscoped.user.findUnique({
      where: { email: invite.email },
      select: { status: true },
    });
    this.email.sendInBackground({
      to: invite.email,
      email: inviteTemplate({
        firmName: firm.name,
        // A resend from the operator console has no person: the original inviter is named.
        inviterName: ctx.user?.fullName ?? invite.invitedBy?.fullName ?? firm.name,
        roleLabel: ROLE_LABEL[invite.role],
        // In the fragment, so the token never reaches a server log or a Referer header.
        link: `${env().WEB_BASE_URL}/invite#${token}`,
        expiresOn: formatDate(invite.expiresAt),
        existingAccount: existing?.status === 'ACTIVE',
      }),
    });
  }

  private info(
    r: {
      id: string;
      email: string;
      role: InviteInfo['role'];
      createdAt: Date;
      expiresAt: Date;
      invitedBy: { fullName: string };
    },
    now: Date,
  ): InviteInfo {
    return {
      id: r.id,
      email: r.email,
      role: r.role,
      invitedByName: r.invitedBy.fullName,
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
      expired: r.expiresAt <= now,
    };
  }

  // ───────────── Invitee side (no firm context: unscoped, keyed by the token) ─────────────

  async lookup(token: string): Promise<InviteLookupResponse> {
    const invite = await this.byToken(token);
    const status = statusOf(invite);
    const user =
      status === 'PENDING'
        ? await this.prisma.unscoped.user.findUnique({
            where: { email: invite.email },
            select: { status: true },
          })
        : null;
    return {
      status,
      firmName: invite.firm.name,
      role: invite.role,
      invitedByName: invite.invitedBy.fullName,
      email: invite.email,
      accountExists: user?.status === 'ACTIVE',
    };
  }

  /** New person: creates a verified account (the link proves the inbox) and the membership. */
  async acceptNew(
    token: string,
    fullName: string,
    password: string,
    meta: ClientMeta,
  ): Promise<{ result: AuthResult; session: IssuedTokens }> {
    const { passwordHash, usesTestPassword } = await this.passwords.hashNew(password);
    let joined: { userId: string; firm: ActiveFirm };
    try {
      joined = await this.prisma.unscoped.$transaction(async (tx) => {
        const invite = await this.claim(tx, { token });
        const taken = await tx.user.findUnique({
          where: { email: invite.email },
          select: { id: true },
        });
        if (taken) throw this.accountExists();
        const user = await tx.user.create({
          data: {
            email: invite.email,
            fullName,
            passwordHash,
            usesTestPassword,
            emailVerifiedAt: new Date(),
          },
        });
        const m = await tx.membership.create({
          data: { userId: user.id, firmId: invite.firmId, role: invite.role },
        });
        await auditUnscoped(
          tx,
          invite.firmId,
          { id: user.id, name: fullName },
          {
            action: 'invite.accepted',
            entity: 'invite',
            entityId: invite.id,
            changes: { membershipId: m.id, role: m.role, newAccount: true },
          },
        );
        return {
          userId: user.id,
          firm: { firmId: invite.firmId, membershipId: m.id, role: m.role },
        };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw this.accountExists();
      }
      throw e;
    }
    const session = await this.sessions.start(joined.userId, joined.firm, meta, 'invite');
    return { result: await this.landing(joined.firm.firmId), session };
  }

  /**
   * Pending invites to this person's own email, for firms they aren't already in. Only for a
   * verified email (the guard enforces it): that proves the inbox, as the invite's link would.
   */
  async mine(userId: string): Promise<MyInvitesResponse> {
    const user = await this.prisma.unscoped.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerifiedAt: true },
    });
    if (!user?.email || !user.emailVerifiedAt) return { invites: [] };
    // Unscoped on purpose: invites from any firm, to this person's own address.
    const rows = await this.prisma.unscoped.invite.findMany({
      where: {
        email: user.email,
        acceptedAt: null,
        cancelledAt: null,
        expiresAt: { gt: new Date() },
        firm: {
          closedAt: null,
          purgedAt: null,
          memberships: { none: { userId, status: 'ACTIVE' } },
        },
      },
      orderBy: { createdAt: 'desc' },
      include: { firm: { select: { name: true } }, invitedBy: { select: { fullName: true } } },
    });
    return {
      invites: rows.map((r) => ({
        id: r.id,
        firmName: r.firm.name,
        role: r.role,
        invitedByName: r.invitedBy.fullName,
        expiresAt: r.expiresAt.toISOString(),
      })),
    };
  }

  /**
   * Signed-in person: the invite must be for their email. Adds (or restores) the membership.
   * By token (the invite link) or by id (their own invites; verified email required).
   */
  async acceptExisting(
    ref: InviteRef,
    userId: string,
    sessionId: string,
  ): Promise<{ result: AuthResult; access: string }> {
    const firm = await this.prisma.unscoped.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || user.status !== 'ACTIVE') throw Errors.unauthenticated();
      if ('id' in ref) {
        // Someone else's invite id looks exactly like one that doesn't exist.
        const own = await tx.invite.findUnique({ where: { id: ref.id }, select: { email: true } });
        if (!own || own.email !== user.email || !user.emailVerifiedAt)
          throw inviteInvalid("This invite can't be used. Ask the firm to send a new one.");
      }
      const found = await this.byRef(ref, tx);
      if (statusOf(found) === 'PENDING' && found.email !== user.email) {
        throw new AppError(
          'INVITE_WRONG_ACCOUNT',
          403,
          'This invite was sent to a different email address. Log out, then open the link again.',
        );
      }
      const invite = await this.claim(tx, ref);
      if (!user.emailVerifiedAt) {
        await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
      }
      const existing = await tx.membership.findUnique({
        where: { userId_firmId: { userId, firmId: invite.firmId } },
      });
      const m = existing
        ? existing.status === 'ACTIVE'
          ? existing
          : await tx.membership.update({
              where: { id: existing.id },
              data: {
                status: 'ACTIVE',
                role: invite.role,
                deactivatedAt: null,
                deactivatedById: null,
              },
            })
        : await tx.membership.create({
            data: { userId, firmId: invite.firmId, role: invite.role },
          });
      await auditUnscoped(
        tx,
        invite.firmId,
        { id: userId, name: user.fullName },
        {
          action: 'invite.accepted',
          entity: 'invite',
          entityId: invite.id,
          changes: { membershipId: m.id, role: m.role, rejoined: !!existing },
        },
      );
      return { firmId: m.firmId, membershipId: m.id, role: m.role } satisfies ActiveFirm;
    });
    // Joining signs this session in to the firm.
    await this.sessions.signInFirm(sessionId, userId, firm.firmId, 'invite');
    await this.sessions.setActiveFirm(sessionId, firm.firmId);
    return {
      result: await this.landing(firm.firmId),
      access: await this.sessions.accessFor(userId, sessionId, firm),
    };
  }

  private byToken(token: string, tx: Prisma.TransactionClient = this.prisma.unscoped) {
    return this.byRef({ token }, tx);
  }

  private async byRef(ref: InviteRef, tx: Prisma.TransactionClient = this.prisma.unscoped) {
    const invite = await tx.invite.findUnique({
      where: refWhere(ref),
      include: { firm: { select: { name: true } }, invitedBy: { select: { fullName: true } } },
    });
    if (!invite) throw inviteInvalid("This invite link isn't valid. Check you copied all of it.");
    return invite;
  }

  /** Marks the invite used, once. Two tabs accepting at the same moment: only one wins. */
  private async claim(tx: Prisma.TransactionClient, ref: InviteRef) {
    const now = new Date();
    const { count } = await tx.invite.updateMany({
      where: {
        ...refWhere(ref),
        acceptedAt: null,
        cancelledAt: null,
        expiresAt: { gt: now },
      },
      data: { acceptedAt: now },
    });
    const invite = await this.byRef(ref, tx);
    if (count === 0) {
      const status = statusOf(invite, now);
      throw inviteInvalid(MESSAGES[status === 'PENDING' ? 'ACCEPTED' : status]);
    }
    return invite;
  }

  private async landing(firmId: string): Promise<AuthResult> {
    const firm = await this.prisma.unscoped.firm.findUniqueOrThrow({
      where: { id: firmId },
      select: { id: true, slug: true, name: true },
    });
    return { next: 'firm', firm };
  }

  private accountExists() {
    return new AppError(
      'ACCOUNT_EXISTS',
      409,
      'This email already has a Gaskiya account. Log in to accept the invite.',
    );
  }
}
