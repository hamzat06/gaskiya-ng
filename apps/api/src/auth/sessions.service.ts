import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { Role } from '@gaskiya/shared';
import { auditAccount } from '../audit/audit.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  REFRESH_TTL_SECONDS,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../common/auth/access-token.js';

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

  constructor(private readonly prisma: PrismaService) {}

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

  async start(userId: string, firm: ActiveFirm | null, meta: ClientMeta): Promise<IssuedTokens> {
    const sessionId = randomUUID();
    const refresh = await this.storeRefresh(userId, sessionId, firm?.firmId ?? null, meta);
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

    const firm = row.activeFirmId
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
    return rows.map((r) => ({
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
    return count > 0;
  }
}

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
