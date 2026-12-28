import { randomBytes, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { maskEmail, type OpsLoginStep, type OpsMe, type OpsSetupInfo } from '@gaskiya/shared';
import { LimitsService } from '../auth/limits.service.js';
import { PasswordsService } from '../auth/passwords.service.js';
import {
  encryptSecret,
  matchStep,
  newSecret,
  readSecret,
  sha256,
  STEP_SECONDS,
} from '../auth/totp.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { opsAudit } from './ops-audit.js';
import { type Operator } from './ops-guard.js';
import {
  OPS_SESSION_TTL_SECONDS,
  OPS_TICKET_TTL_SECONDS,
  signOpsAccess,
  signOpsTicket,
  verifyOpsTicket,
} from './ops-tokens.js';

/** Wrong passwords for one email, or wrong codes for one operator, before a 15-minute pause. */
export const OPS_MAX_TRIES = 5;
const OPS_LOCK_SECONDS = 15 * 60;

const wrongLogin = () =>
  new AppError('INVALID_CREDENTIALS', 401, 'Email or password is incorrect.');
const locked = () =>
  new AppError('RATE_LIMITED', 429, 'Too many wrong tries. Wait 15 minutes, then try again.');
const wrongCode = () => new AppError('CODE_INVALID', 400, 'That code isn’t right. Try again.');
const expired = () =>
  new AppError('CODE_EXPIRED', 400, 'This sign-in took too long. Start again with your password.');

export interface OpsSession {
  access: string;
  refresh: string;
  /** Seconds the refresh cookie should live (the session's remaining time). */
  refreshMaxAge: number;
}

/**
 * Operator sign-in (decided 28 Dec 2026): password, then a two-step code every time. The first
 * sign-in must set two-step up before anything else. Separate from firm accounts in every way:
 * own table, own secret, own cookies, own audit log.
 */
@Injectable()
export class OpsAuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordsService,
    private readonly limits: LimitsService,
  ) {}

  private get db() {
    return this.prisma.unscoped;
  }

  async login(email: string, password: string, ip?: string): Promise<OpsLoginStep> {
    const failKey = `ops-login:${email}`;
    if ((await this.limits.attempts(failKey)) >= OPS_MAX_TRIES) throw locked();
    const op = await this.db.operatorUser.findUnique({ where: { email } });
    const ok = await this.passwords.check(password, op?.passwordHash);
    if (!ok || !op || op.disabledAt) {
      await this.limits.failAttempt(failKey, OPS_LOCK_SECONDS);
      await opsAudit(this.db, {
        operator: op ? { id: op.id, name: op.name } : null,
        action: 'ops.sign_in_failed',
        target: maskEmail(email),
        detail: { step: 'password' },
        ip,
      });
      throw wrongLogin();
    }
    await this.limits.resetAttempts(failKey);
    return { next: op.totpEnabledAt ? 'code' : 'setup', ticket: await signOpsTicket(op.id) };
  }

  private async fromTicket(ticket: string) {
    const id = await verifyOpsTicket(ticket);
    const op = id ? await this.db.operatorUser.findUnique({ where: { id } }) : null;
    if (!op || op.disabledAt) throw expired();
    return op;
  }

  /** First sign-in: a new authenticator key (shown once as a QR code and text). */
  async setupStart(ticket: string): Promise<OpsSetupInfo> {
    const op = await this.fromTicket(ticket);
    if (op.totpEnabledAt) throw Errors.conflict('Two-step login is already set up.');
    const secret = newSecret();
    await this.db.operatorUser.update({
      where: { id: op.id },
      data: { totpSecret: encryptSecret(secret), totpLastStep: null },
    });
    const label = encodeURIComponent(`Gaskiya Ops:${op.email}`);
    return {
      secret,
      otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('Gaskiya Ops')}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`,
    };
  }

  async setupConfirm(ticket: string, code: string, ip?: string): Promise<OpsSession> {
    const op = await this.fromTicket(ticket);
    if (op.totpEnabledAt) throw Errors.conflict('Two-step login is already set up.');
    if (!op.totpSecret) throw expired();
    const step = await this.checkCode(op, code, ip);
    await this.db.operatorUser.update({
      where: { id: op.id },
      data: { totpEnabledAt: new Date(), totpLastStep: step },
    });
    await opsAudit(this.db, {
      operator: { id: op.id, name: op.name },
      action: 'ops.two_step_set_up',
      ip,
    });
    return this.startSession(op, ip);
  }

  async code(ticket: string, code: string, ip?: string): Promise<OpsSession> {
    const op = await this.fromTicket(ticket);
    if (!op.totpEnabledAt || !op.totpSecret) throw expired();
    const step = await this.checkCode(op, code, ip);
    await this.db.operatorUser.update({ where: { id: op.id }, data: { totpLastStep: step } });
    return this.startSession(op, ip);
  }

  private async checkCode(
    op: { id: string; name: string; totpSecret: string | null; totpLastStep: number | null },
    code: string,
    ip?: string,
  ): Promise<number> {
    const key = `ops-code:${op.id}`;
    if ((await this.limits.attempts(key)) >= OPS_MAX_TRIES) throw locked();
    const step = matchStep(readSecret(op.totpSecret!).secret, code, op.totpLastStep);
    if (step === null) {
      await this.limits.failAttempt(key, OPS_LOCK_SECONDS);
      await opsAudit(this.db, {
        operator: { id: op.id, name: op.name },
        action: 'ops.sign_in_failed',
        detail: { step: 'code' },
        ip,
      });
      throw wrongCode();
    }
    await this.limits.resetAttempts(key);
    return step;
  }

  private async startSession(op: { id: string; name: string }, ip?: string): Promise<OpsSession> {
    const familyId = randomUUID();
    const expiresAt = new Date(Date.now() + OPS_SESSION_TTL_SECONDS * 1000);
    const refresh = randomBytes(32).toString('base64url');
    await this.db.operatorRefreshToken.create({
      data: { operatorId: op.id, familyId, tokenHash: sha256(refresh), expiresAt },
    });
    await opsAudit(this.db, { operator: op, action: 'ops.signed_in', ip });
    return {
      access: await signOpsAccess({ sub: op.id, sid: familyId }),
      refresh,
      refreshMaxAge: OPS_SESSION_TTL_SECONDS,
    };
  }

  /**
   * Rotates the refresh token. A token used twice means it leaked: the whole sign-in (family)
   * ends and the reuse is audited. The session never outlives 12 hours from sign-in.
   */
  async refresh(token: string | undefined, ip?: string): Promise<OpsSession> {
    if (!token) throw Errors.unauthenticated();
    const row = await this.db.operatorRefreshToken.findUnique({
      where: { tokenHash: sha256(token) },
      include: { operator: { select: { id: true, name: true, disabledAt: true } } },
    });
    if (!row) throw Errors.unauthenticated();
    if (row.revokedAt || row.replacedById) {
      await this.db.operatorRefreshToken.updateMany({
        where: { familyId: row.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await opsAudit(this.db, { operator: row.operator, action: 'ops.session_reuse', ip });
      throw Errors.unauthenticated();
    }
    if (row.expiresAt <= new Date() || row.operator.disabledAt) throw Errors.unauthenticated();
    const next = randomBytes(32).toString('base64url');
    const won = await this.db.$transaction(async (tx) => {
      const created = await tx.operatorRefreshToken.create({
        data: {
          operatorId: row.operatorId,
          familyId: row.familyId,
          tokenHash: sha256(next),
          expiresAt: row.expiresAt,
        },
      });
      // Only one refresh wins a token; a parallel second one is a reuse next time.
      const n = await tx.operatorRefreshToken.updateMany({
        where: { id: row.id, revokedAt: null, replacedById: null },
        data: { revokedAt: new Date(), replacedById: created.id },
      });
      if (n.count !== 1) throw Errors.unauthenticated();
      return created;
    });
    return {
      access: await signOpsAccess({ sub: row.operatorId, sid: won.familyId }),
      refresh: next,
      refreshMaxAge: Math.max(1, Math.floor((row.expiresAt.getTime() - Date.now()) / 1000)),
    };
  }

  async logout(op: Operator, ip?: string): Promise<void> {
    await this.db.operatorRefreshToken.updateMany({
      where: { familyId: op.sid, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await opsAudit(this.db, { operator: op, action: 'ops.signed_out', ip });
  }

  me(op: Operator): OpsMe {
    return { id: op.id, name: op.name, email: op.email };
  }

  ticketMaxAge() {
    return OPS_TICKET_TTL_SECONDS;
  }
}
