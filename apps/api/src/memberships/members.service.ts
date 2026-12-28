import { Injectable } from '@nestjs/common';
import {
  type AuthResult,
  type DirectoryResponse,
  type MemberInfo,
  type MembersResponse,
  personLabel,
  type RemovalPreview,
  type RemoveMemberBody,
  type Role,
} from '@gaskiya/shared';
import { auditFirm } from '../audit/audit.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { EmailService } from '../notifications/email.service.js';
import { firmUrl } from '../common/urls.js';
import {
  casesUnassignedTemplate,
  memberReactivatedTemplate,
  memberRemovedTemplate,
} from '../notifications/email.templates.js';
import { lockFirm, type ScopedTx } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SeatsService } from './seats.service.js';
import { revokePush } from '../notifications/push-revoke.js';

type Reassignment = RemoveMemberBody['reassignments'][number];

function current() {
  const ctx = RequestContextStore.get();
  if (!ctx?.firm || !ctx.user || !ctx.membership) throw Errors.noFirmAccess();
  return { firmId: ctx.firm.id, userId: ctx.user.id, membershipId: ctx.membership.id };
}

/**
 * Members of the request's firm (SPEC "Removing someone"). Everything runs on the firm-scoped
 * client, and every change takes the firm lock so seat and last-Admin checks can't race.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly seats: SeatsService,
    private readonly email: EmailService,
  ) {}

  async list(): Promise<MembersResponse> {
    const me = current();
    const rows = await this.prisma.db.membership.findMany({
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true,
        role: true,
        status: true,
        createdAt: true,
        deactivatedAt: true,
        billingAccess: true,
        user: { select: { fullName: true, email: true, status: true, totpEnabledAt: true } },
        deactivatedBy: { select: { fullName: true } },
      },
    });
    const members: MemberInfo[] = rows.map((m) => {
      const accountClosed = m.user.status === 'CLOSED';
      return {
        membershipId: m.id,
        fullName: m.user.fullName,
        displayName: personLabel(m.user.fullName, {
          accountClosed,
          formerMember: m.status === 'DEACTIVATED',
        }),
        email: m.user.email,
        role: m.role,
        status: m.status,
        accountClosed,
        isYou: m.id === me.membershipId,
        joinedAt: m.createdAt.toISOString(),
        deactivatedAt: m.deactivatedAt?.toISOString() ?? null,
        deactivatedByName: m.deactivatedBy?.fullName ?? null,
        twoStepEnabled: !!m.user.totpEnabledAt,
        billingAccess: m.role === 'STAFF' && m.billingAccess,
      };
    });
    return { members, seats: await this.seats.seats() };
  }

  /** Active colleagues, for any role: names and roles only (no emails). */
  async directory(): Promise<DirectoryResponse> {
    const me = current();
    const rows = await this.prisma.db.membership.findMany({
      where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
      orderBy: { user: { fullName: 'asc' } },
      select: { id: true, role: true, user: { select: { fullName: true } } },
    });
    return {
      members: rows.map((m) => ({
        membershipId: m.id,
        fullName: m.user.fullName,
        role: m.role,
        isYou: m.id === me.membershipId,
      })),
    };
  }

  async changeRole(membershipId: string, role: Role): Promise<void> {
    const { firmId } = current();
    await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firmId);
      const target = await this.activeMember(tx, membershipId);
      if (target.role === role) return;
      if (target.role === 'ADMIN') await this.assertNotLastAdmin(tx);
      // Billing access belongs to the Staff role: a new role starts without it.
      await tx.membership.update({
        where: { id: membershipId },
        data: { role, billingAccess: false },
      });
      await auditFirm(tx, {
        action: 'member.role_changed',
        entity: 'membership',
        entityId: membershipId,
        changes: {
          role: { from: target.role, to: role },
          ...(target.billingAccess ? { billingAccess: { from: true, to: false } } : {}),
        },
      });
    });
  }

  /**
   * Billing access (decided 28 Dec 2026): an Admin lets one Staff member see every sent invoice
   * in the firm and record payments. Staff only; never create, send or cancel.
   */
  async setBillingAccess(membershipId: string, on: boolean): Promise<void> {
    await this.prisma.db.$transaction(async (tx) => {
      const target = await this.activeMember(tx, membershipId);
      if (target.role !== 'STAFF')
        throw Errors.conflict('Billing access is for Staff. Admins and Lawyers already have it.');
      if (target.billingAccess === on) return;
      await tx.membership.update({ where: { id: membershipId }, data: { billingAccess: on } });
      await auditFirm(tx, {
        action: on ? 'member.billing_access_on' : 'member.billing_access_off',
        entity: 'membership',
        entityId: membershipId,
      });
    });
  }

  async removalPreview(membershipId: string): Promise<RemovalPreview> {
    const me = current();
    if (membershipId === me.membershipId) throw this.useLeave();
    const target = await this.activeMember(this.prisma.db, membershipId);
    const [cases, candidates] = await Promise.all([
      this.handoverCases(this.prisma.db, membershipId),
      this.prisma.db.membership.findMany({
        where: { status: 'ACTIVE', id: { not: membershipId }, user: { status: 'ACTIVE' } },
        orderBy: { createdAt: 'asc' },
        select: { id: true, role: true, user: { select: { fullName: true } } },
      }),
    ]);
    return {
      member: { membershipId, fullName: target.user.fullName, role: target.role },
      cases: cases.map((c) => ({
        id: c.id,
        title: c.title,
        suitNumber: c.suitNumber,
        otherAssignees: c.others.map((o) => ({ membershipId: o.id, fullName: o.fullName })),
        upcomingHearings: c.hearings.map((h) => ({ id: h.id, startsAt: h.startsAt.toISOString() })),
      })),
      candidates: candidates.map((m) => ({
        membershipId: m.id,
        fullName: m.user.fullName,
        role: m.role,
      })),
    };
  }

  /**
   * Deactivates someone after every open case of theirs has been handed over (SPEC: "Before
   * confirming, the Admin must reassign that person's open cases and upcoming hearings").
   * Hearings belong to cases, so handing over the case hands over its hearings.
   */
  async remove(membershipId: string, reassignments: Reassignment[]): Promise<void> {
    const me = current();
    if (membershipId === me.membershipId) throw this.useLeave();
    const removed = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      const target = await this.activeMember(tx, membershipId);
      if (target.role === 'ADMIN') await this.assertNotLastAdmin(tx);

      const cases = await this.handoverCases(tx, membershipId);
      const needed = new Set(cases.map((c) => c.id));
      const given = new Map(reassignments.map((r) => [r.caseId, r.toMembershipId]));
      const missing = [...needed].filter((id) => !given.has(id));
      const extra = [...given.keys()].filter((id) => !needed.has(id));
      if (missing.length || extra.length) {
        throw new AppError(
          'REASSIGN_REQUIRED',
          409,
          missing.length
            ? 'Choose who takes over each open case before removing this person.'
            : 'The list of cases has changed. Reload and try again.',
        );
      }
      const targets = new Set(given.values());
      if (targets.has(membershipId)) {
        throw Errors.validation({ reassignments: ["Cases can't go to the person being removed."] });
      }
      const valid = await tx.membership.count({
        where: { id: { in: [...targets] }, status: 'ACTIVE', user: { status: 'ACTIVE' } },
      });
      if (valid !== targets.size) {
        throw Errors.validation({ reassignments: ['Pick active members of this firm.'] });
      }

      if (needed.size) {
        await tx.caseAssignment.deleteMany({
          where: { membershipId, caseId: { in: [...needed] } },
        });
        await tx.caseAssignment.createMany({
          data: [...given].map(([caseId, toMembershipId]) => ({
            firmId: me.firmId,
            caseId,
            membershipId: toMembershipId,
            assignedById: me.userId,
          })),
          skipDuplicates: true,
        });
      }
      await tx.membership.update({
        where: { id: membershipId },
        data: { status: 'DEACTIVATED', deactivatedAt: new Date(), deactivatedById: me.userId },
      });
      await auditFirm(tx, {
        action: 'member.removed',
        entity: 'membership',
        entityId: membershipId,
        changes: { role: target.role, reassignments: Object.fromEntries(given) },
      });
      return target.user;
    });
    await this.signOutOfFirm(membershipId, me.firmId);
    await this.tellPerson(removed, (firm) =>
      memberRemovedTemplate({
        name: removed.fullName,
        firmName: firm.name,
        loginUrl: new URL('/login', env().WEB_BASE_URL).toString(),
      }),
    );
  }

  /** One email to the person a change is about. Never blocks the change itself. */
  private async tellPerson(
    user: { email: string | null; fullName: string },
    render: (firm: { name: string; slug: string }) => ReturnType<typeof memberRemovedTemplate>,
  ) {
    if (!user.email) return;
    const firm = await this.prisma.db.firm.findFirstOrThrow({ select: { name: true, slug: true } });
    this.email.sendInBackground({ to: user.email, email: render(firm) });
  }

  async reactivate(membershipId: string): Promise<void> {
    const { firmId } = current();
    const back = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firmId);
      const target = await tx.membership.findFirst({
        where: { id: membershipId },
        select: {
          status: true,
          user: { select: { status: true, email: true, fullName: true } },
        },
      });
      if (!target) throw Errors.notFound();
      if (target.status === 'ACTIVE') return null;
      if (target.user.status !== 'ACTIVE') {
        throw Errors.conflict('This person closed their account. Invite them again instead.');
      }
      await this.seats.assertRoom(tx);
      await tx.membership.update({
        where: { id: membershipId },
        data: { status: 'ACTIVE', deactivatedAt: null, deactivatedById: null },
      });
      await auditFirm(tx, {
        action: 'member.reactivated',
        entity: 'membership',
        entityId: membershipId,
      });
      return target.user;
    });
    if (back)
      await this.tellPerson(back, (firm) =>
        memberReactivatedTemplate({
          name: back.fullName,
          firmName: firm.name,
          firmUrl: firmUrl(firm.slug, '/'),
        }),
      );
  }

  /** The signed-in person leaves the request's firm. */
  async leave(): Promise<AuthResult> {
    const me = current();
    await this.depart(me.membershipId, me.userId, { soleMemberMayGo: false });
    return this.landingAfterLeaving(me.userId);
  }

  /**
   * Ends one membership of `userId` in the request's firm: their open cases lose them (Admins are
   * emailed about any case left with nobody), and the membership is deactivated by them.
   * `soleMemberMayGo`: closing an account may leave a one-person firm empty (decision, 29 Dec).
   */
  async depart(
    membershipId: string,
    userId: string,
    opts: { soleMemberMayGo: boolean },
  ): Promise<void> {
    const firmId = RequestContextStore.get()!.firm!.id;
    const orphaned = await this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, firmId);
      const target = await this.activeMember(tx, membershipId);
      if (target.role === 'ADMIN') {
        const others = await tx.membership.count({
          where: { status: 'ACTIVE', id: { not: membershipId }, user: { status: 'ACTIVE' } },
        });
        if (others === 0 && !opts.soleMemberMayGo) {
          throw Errors.lastAdmin(
            "You're the only member of this firm. To stop using Gaskiya, close your account instead.",
          );
        }
        if (others > 0) await this.assertNotLastAdmin(tx);
      }
      const cases = await this.handoverCases(tx, membershipId);
      if (cases.length) {
        await tx.caseAssignment.deleteMany({
          where: { membershipId, caseId: { in: cases.map((c) => c.id) } },
        });
      }
      await tx.membership.update({
        where: { id: membershipId },
        data: { status: 'DEACTIVATED', deactivatedAt: new Date(), deactivatedById: userId },
      });
      await auditFirm(
        tx,
        {
          action: opts.soleMemberMayGo ? 'member.left_account_closed' : 'member.left',
          entity: 'membership',
          entityId: membershipId,
          changes: { role: target.role, casesLeft: cases.length },
        },
        // Closing an account runs as the system for each firm; the person still acted.
        { id: userId, name: target.user.fullName },
      );
      return {
        name: target.user.fullName,
        cases: cases.filter((c) => c.others.length === 0),
      };
    });
    await this.signOutOfFirm(membershipId, firmId);
    if (orphaned.cases.length) await this.tellAdmins(orphaned.name, orphaned.cases);
  }

  /**
   * Removed or left: every session of theirs is signed out of this firm. Reactivated later, they
   * sign in to it again. Unscoped on purpose: session_firms is auth plumbing (system model).
   */
  private async signOutOfFirm(membershipId: string, firmId: string) {
    const m = await this.prisma.unscoped.membership.findUnique({
      where: { id: membershipId },
      select: { userId: true },
    });
    if (m) {
      await this.prisma.unscoped.sessionFirm.deleteMany({ where: { userId: m.userId, firmId } });
      await revokePush(this.prisma.unscoped, { userId: m.userId, firmId });
    }
  }

  // ───────────── helpers ─────────────

  private async activeMember(tx: ScopedTx, membershipId: string) {
    const m = await tx.membership.findFirst({
      where: { id: membershipId, status: 'ACTIVE' },
      select: {
        id: true,
        role: true,
        billingAccess: true,
        user: { select: { fullName: true, email: true } },
      },
    });
    if (!m) throw Errors.notFound();
    return m;
  }

  /** Throws if the firm has only one active Admin (the caller is about to remove that role). */
  private async assertNotLastAdmin(tx: ScopedTx): Promise<void> {
    const admins = await tx.membership.count({
      where: { status: 'ACTIVE', role: 'ADMIN', user: { status: 'ACTIVE' } },
    });
    if (admins <= 1) throw Errors.lastAdmin();
  }

  /**
   * Cases this member must hand over: not in the trash, and either still open or with a hearing
   * still to come. Closed cases with only past hearings keep their assignment as history.
   */
  private async handoverCases(tx: ScopedTx, membershipId: string) {
    const now = new Date();
    const rows = await tx.case.findMany({
      where: {
        deletedAt: null,
        assignments: { some: { membershipId } },
        OR: [{ status: { not: 'CLOSED' } }, { hearings: { some: { startsAt: { gte: now } } } }],
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        title: true,
        suitNumber: true,
        assignments: {
          where: { membershipId: { not: membershipId }, membership: { status: 'ACTIVE' } },
          select: { membership: { select: { id: true, user: { select: { fullName: true } } } } },
        },
        hearings: {
          where: { startsAt: { gte: now } },
          orderBy: { startsAt: 'asc' },
          select: { id: true, startsAt: true },
        },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      suitNumber: r.suitNumber,
      hearings: r.hearings,
      others: r.assignments.map((a) => ({
        id: a.membership.id,
        fullName: a.membership.user.fullName,
      })),
    }));
  }

  private async tellAdmins(
    personName: string,
    cases: { title: string; suitNumber: string | null }[],
  ) {
    const firm = await this.prisma.db.firm.findFirstOrThrow({ select: { name: true, slug: true } });
    const admins = await this.prisma.db.membership.findMany({
      where: { status: 'ACTIVE', role: 'ADMIN', user: { status: 'ACTIVE' } },
      select: { user: { select: { email: true } } },
    });
    const link = new URL(env().WEB_BASE_URL);
    link.hostname = `${firm.slug}.${link.hostname}`;
    for (const a of admins) {
      if (!a.user.email) continue;
      this.email.sendInBackground({
        to: a.user.email,
        email: casesUnassignedTemplate({
          firmName: firm.name,
          personName,
          cases,
          link: link.toString(),
        }),
      });
    }
  }

  /** Where the person goes after leaving: their own memberships, so unscoped on purpose. */
  private async landingAfterLeaving(userId: string): Promise<AuthResult> {
    const left = await this.prisma.unscoped.membership.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { firm: { select: { id: true, slug: true, name: true } } },
    });
    // A firm this session is signed in to; the others would ask for the password first.
    const sessionId = RequestContextStore.get()?.sessionId;
    const signed = sessionId
      ? await this.prisma.unscoped.sessionFirm.findFirst({
          where: { familyId: sessionId, userId, firmId: { in: left.map((l) => l.firm.id) } },
          orderBy: { signedInAt: 'asc' },
          select: { firmId: true },
        })
      : null;
    const open = signed && left.find((l) => l.firm.id === signed.firmId);
    if (open) return { next: 'firm', firm: open.firm };
    return { next: left.length > 1 ? 'choose-firm' : 'no-firm', firm: null };
  }

  private useLeave() {
    return Errors.conflict('To remove yourself, use "Leave this firm" in your account settings.');
  }
}
