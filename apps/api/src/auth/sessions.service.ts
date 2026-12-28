import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Role } from '@gaskiya/shared';
import { auditAccount, auditUnscoped } from '../audit/audit.js';
import { RedisService } from '../redis/redis.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  REFRESH_TTL_SECONDS,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../common/auth/access-token.js';
import { revokePush } from '../notifications/push-revoke.js';

export interface ClientMeta {
  ip?: string;
  userAgent?: string;
}

export interface ActiveFirm {
  firmId: string;
  membershipId: string;
  role: Role;
}

export interface IssuedTokens {
  access: string;
  refresh: string;
  sessionId: string;
  userId: string;
}

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Sessions = refresh-token families (SPEC "Sessions"). Each refresh replaces the token; using a
 * replaced or revoked token again is treated as theft and ends the whole family.
 */
@Injectable()
export class SessionsService {
  private readonly logger = new Logger(SessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  // ───────────── Firms this session is signed in to ─────────────

  /**
   * Signs the session in to a firm. Logged once per sign-in in that firm's audit log ("Opened the
   * firm", with time and IP); signing in to a firm the session already has changes nothing.
   */
  async signInFirm(
    familyId: string,
    userId: string,
    firmId: string,
    method: FirmSignInMethod,
  ): Promise<void> {
    const { count } = await this.prisma.unscoped.sessionFirm.createMany({
      data: [{ familyId, userId, firmId, method }],
      skipDuplicates: true,
    });
    if (!count || method === 'carried') return;
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fullName: true },
    });
    await auditUnscoped(
      this.prisma.unscoped,
      firmId,
      { id: userId, name: user.fullName },
      {
        action: 'firm.signed_in',
        entity: 'firm',
        entityId: firmId,
        changes: { method, session: familyId },
      },
    );
  }

  async isSignedIn(familyId: string, firmId: string): Promise<boolean> {
    const row = await this.prisma.unscoped.sessionFirm.findUnique({
      where: { familyId_firmId: { familyId, firmId } },
      select: { id: true },
    });
    return !!row;
  }

  /** "Log out of this firm". True if the session was signed in to it. */
  async signOutFirm(familyId: string, firmId: string): Promise<boolean> {
    const { count } = await this.prisma.unscoped.sessionFirm.deleteMany({
      where: { familyId, firmId },
    });
    await revokePush(this.prisma.unscoped, { familyId, firmId });
    return count > 0;
  }

  /**
   * The same person logs in again in the same browser (or signs up another firm): the new session
   * keeps the firms the old one was signed in to, since they have just given their password.
   */
  async carryFirms(fromFamily: string, toFamily: string, userId: string): Promise<void> {
    const live = await this.prisma.unscoped.refreshToken.findFirst({
      where: { familyId: fromFamily, userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    });
    if (!live) return;
    const rows = await this.prisma.unscoped.sessionFirm.findMany({
      where: { familyId: fromFamily, userId },
      select: { firmId: true },
    });
    if (!rows.length) return;
    await this.prisma.unscoped.sessionFirm.createMany({
      data: rows.map((r) => ({ familyId: toFamily, userId, firmId: r.firmId, method: 'carried' })),
      skipDuplicates: true,
    });
  }

  /** Removed from a firm: every session of theirs is signed out of it. */
  async forgetFirm(userId: string, firmId: string): Promise<void> {
    await this.prisma.unscoped.sessionFirm.deleteMany({ where: { userId, firmId } });
    await revokePush(this.prisma.unscoped, { userId, firmId });
  }

  /**
   * After a full login (password, and code if asked) with several firms: one free pick on
   * "Choose a firm", within 15 minutes. Taken once (atomically), so it can't add a second firm.
   */
  async allowFirstPick(familyId: string): Promise<void> {
    await this.redis.client.set(`firm-pick:${familyId}`, '1', 'EX', FIRST_PICK_SECONDS);
  }

  async takeFirstPick(familyId: string): Promise<boolean> {
    return (await this.redis.client.getdel(`firm-pick:${familyId}`)) === '1';
  }

  /** The user's active membership to land in, or null (none, or several to choose from). */
  async landingFirm(userId: string, preferredFirmId?: string | null): Promise<ActiveFirm | null> {
    const memberships = await this.prisma.unscoped.membership.findMany({
      where: { userId, ...openToMember },
      select: { id: true, firmId: true, role: true },
    });
    const preferred = preferredFirmId && memberships.find((m) => m.firmId === preferredFirmId);
    const pick = preferred || (memberships.length === 1 ? memberships[0] : undefined);
    return pick ? { firmId: pick.firmId, membershipId: pick.id, role: pick.role } : null;
  }

  async activeMembership(userId: string, firmId: string): Promise<ActiveFirm | null> {
    const m = await this.prisma.unscoped.membership.findFirst({
      where: { userId, firmId, ...openToMember },
      select: { id: true, firmId: true, role: true },
    });
    return m ? { firmId: m.firmId, membershipId: m.id, role: m.role } : null;
  }

  accessFor(userId: string, sessionId: string, firm: ActiveFirm | null): Promise<string> {
    return signAccessToken({
      sub: userId,
      sid: sessionId,
      active_firm_id: firm?.firmId ?? null,
      membership_id: firm?.membershipId ?? null,
      role: firm?.role ?? null,
    });
  }

  /** A new session, signed in to `firm` when given (`method` says how, for the audit log). */
  async start(
    userId: string,
    firm: ActiveFirm | null,
    meta: ClientMeta,
    method: FirmSignInMethod = 'login',
  ): Promise<IssuedTokens> {
    const sessionId = randomUUID();
    const refresh = await this.storeRefresh(userId, sessionId, firm?.firmId ?? null, meta);
    if (firm) await this.signInFirm(sessionId, userId, firm.firmId, method);
    return {
      access: await this.accessFor(userId, sessionId, firm),
      refresh: refresh.token,
      sessionId,
      userId,
    };
  }

  private async storeRefresh(
    userId: string,
    familyId: string,
    activeFirmId: string | null,
    meta: ClientMeta,
  ) {
    const id = randomUUID();
    const token = await signRefreshToken({ sub: userId, sid: familyId, jti: id });
    await this.prisma.unscoped.refreshToken.create({
      data: {
        id,
        userId,
        familyId,
        activeFirmId,
        tokenHash: sha256(token),
        expiresAt: new Date(Date.now() + REFRESH_TTL_SECONDS * 1000),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      },
    });
    return { id, token };
  }

  /**
   * Rotates a refresh token. Returns new tokens, or null when the token is unknown, expired or
   * reused. Reuse revokes the family, so a stolen token stops working for the thief and the owner.
   */
  async rotate(refreshToken: string, meta: ClientMeta): Promise<IssuedTokens | null> {
    const claims = await verifyRefreshToken(refreshToken);
    if (!claims) return null;
    const row = await this.prisma.unscoped.refreshToken.findUnique({
      where: { tokenHash: sha256(refreshToken) },
    });
    if (!row || row.userId !== claims.sub || row.familyId !== claims.sid) return null;

    if (row.revokedAt || row.replacedById) {
      await this.revokeFamily(row.familyId, 'reuse');
      return null;
    }
    if (row.expiresAt <= new Date()) return null;

    const user = await this.prisma.unscoped.user.findUnique({
      where: { id: row.userId },
      select: { status: true },
    });
    if (user?.status !== 'ACTIVE') return null;

    const firm =
      row.activeFirmId && (await this.isSignedIn(row.familyId, row.activeFirmId))
        ? await this.activeMembership(row.userId, row.activeFirmId)
        : null;
    const next = await this.storeRefresh(row.userId, row.familyId, firm?.firmId ?? null, meta);

    // Claim the old token atomically. If another request got there first, this is a reuse.
    const { count } = await this.prisma.unscoped.refreshToken.updateMany({
      where: { id: row.id, revokedAt: null, replacedById: null },
      data: { replacedById: next.id, revokedAt: new Date() },
    });
    if (count !== 1) {
      await this.revokeFamily(row.familyId, 'race');
      return null;
    }

    return {
      access: await this.accessFor(row.userId, row.familyId, firm),
      refresh: next.token,
      sessionId: row.familyId,
      userId: row.userId,
    };
  }

  async setActiveFirm(sessionId: string, firmId: string): Promise<void> {
    await this.prisma.unscoped.refreshToken.updateMany({
      where: { familyId: sessionId, revokedAt: null },
      data: { activeFirmId: firmId },
    });
  }

  async revokeFamily(
    familyId: string,
    reason: 'logout' | 'reuse' | 'race' | 'ended',
  ): Promise<void> {
    const { count } = await this.prisma.unscoped.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.prisma.unscoped.sessionFirm.deleteMany({ where: { familyId } });
    await revokePush(this.prisma.unscoped, { familyId });
    if (reason === 'reuse' || reason === 'race')
      this.logger.warn(`Refresh token ${reason}: session ended (${count} tokens)`);
    if (!count && reason !== 'reuse') return;
    const row = await this.prisma.unscoped.refreshToken.findFirst({
      where: { familyId },
      select: { userId: true, user: { select: { fullName: true } } },
    });
    if (row)
      await auditAccount(
        this.prisma.unscoped,
        { id: row.userId, name: row.user.fullName },
        { action: SESSION_END_ACTION[reason], entity: 'user', changes: { session: familyId } },
      );
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.unscoped.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.prisma.unscoped.sessionFirm.deleteMany({ where: { userId } });
    await revokePush(this.prisma.unscoped, { userId });
  }

  async familyOf(refreshToken: string | undefined): Promise<string | null> {
    if (!refreshToken) return null;
    const claims = await verifyRefreshToken(refreshToken);
    return claims?.sid ?? null;
  }

  /** Live sessions for the settings page, newest activity first. */
  async list(userId: string) {
    const rows = await this.prisma.unscoped.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { familyId: true, createdAt: true, ip: true, userAgent: true },
    });
    const firsts = await this.prisma.unscoped.refreshToken.groupBy({
      by: ['familyId'],
      where: { familyId: { in: rows.map((r) => r.familyId) } },
      _min: { createdAt: true },
    });
    const started = new Map(firsts.map((f) => [f.familyId, f._min.createdAt]));
    const signedIn = await this.prisma.unscoped.sessionFirm.findMany({
      where: { familyId: { in: rows.map((r) => r.familyId) }, userId },
      orderBy: { signedInAt: 'asc' },
      select: { familyId: true, firm: { select: { name: true } } },
    });
    return rows.map((r) => ({
      firms: signedIn.filter((f) => f.familyId === r.familyId).map((f) => f.firm.name),
      id: r.familyId,
      ip: r.ip,
      userAgent: r.userAgent,
      lastUsedAt: r.createdAt,
      createdAt: started.get(r.familyId) ?? r.createdAt,
    }));
  }

  async endSession(userId: string, familyId: string): Promise<boolean> {
    const { count } = await this.prisma.unscoped.refreshToken.updateMany({
      where: { userId, familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.prisma.unscoped.sessionFirm.deleteMany({ where: { userId, familyId } });
    await revokePush(this.prisma.unscoped, { userId, familyId });
    return count > 0;
  }
}

/** How a session came to be signed in to a firm (session_firms.method). */
export type FirmSignInMethod =
  'login' | 'pick' | 'firm-sign-in' | 'invite' | 'new-firm' | 'carried';

/** "Choose a firm" after login: the free pick lasts 15 minutes. */
export const FIRST_PICK_SECONDS = 15 * 60;

const SESSION_END_ACTION = {
  logout: 'account.signed_out',
  ended: 'account.session_ended',
  // A refresh token was used twice: maybe stolen. The whole login was ended.
  reuse: 'account.refresh_reuse_detected',
  race: 'account.session_ended_race',
} as const;

/** An active membership of a firm that isn't closed, or that the person can reopen (Admin). */
export const openToMember = {
  status: 'ACTIVE',
  firm: { purgedAt: null },
  OR: [{ firm: { closedAt: null } }, { role: 'ADMIN' }],
} satisfies Prisma.MembershipWhereInput;
