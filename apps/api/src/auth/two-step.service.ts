import { randomUUID, createHash } from 'node:crypto';
import { accountEntry, auditAccount, auditFirm } from '../audit/audit.js';
import { Injectable } from '@nestjs/common';
import {
  BACKUP_CODE_COUNT,
  type BackupCodesResponse,
  formatBackupCode,
  TRUSTED_DEVICE_DAYS,
  type TwoStepSetupResponse,
  type TwoStepStatus,
} from '@gaskiya/shared';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { RequestContextStore } from '../common/context/request-context.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { EmailService } from '../notifications/email.service.js';
import {
  backupCodeUsedTemplate,
  twoStepOffTemplate,
  twoStepOnTemplate,
  twoStepResetElsewhereTemplate,
  twoStepResetTemplate,
} from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LimitsService, MAX_CODE_ATTEMPTS } from './limits.service.js';
import { PasswordsService } from './passwords.service.js';
import {
  decryptSecret,
  encryptSecret,
  readSecret,
  matchStep,
  newBackupCode,
  newDeviceToken,
  newSecret,
  otpauthUrl,
  sha256,
} from './totp.js';
import { revokePush } from '../notifications/push-revoke.js';

/** How long the code screen after the password stays usable. */
export const TWO_STEP_TICKET_SECONDS = 5 * 60;
/** Across all login attempts for one account: 10 wrong codes, then a 15-minute wait. */
const USER_MAX_FAILURES = 10;
const USER_WINDOW_SECONDS = 15 * 60;

const wrongCode = () =>
  new AppError('CODE_INVALID', 400, "That code didn't work. Check your app and try again.");
const ticketGone = () =>
  new AppError(
    'CODE_EXPIRED',
    400,
    'This login has timed out. Enter your email and password again.',
  );
const ticketLocked = () =>
  new AppError('CODE_LOCKED', 400, 'Too many wrong codes. Enter your email and password again.');
const userLocked = () =>
  new AppError('CODE_LOCKED', 400, 'Too many wrong codes. Wait 15 minutes, then log in again.');

export type LoginProof = { code: string } | { backupCode: string };

/**
 * Two-step login (SPEC "Two-step login"). Keys are encrypted at rest; backup codes and device
 * tokens are stored only as hashes; codes are never logged or returned after setup.
 */
@Injectable()
export class TwoStepService {
  private readonly ticketKey = createHash('sha256')
    .update(`gaskiya:two-step-ticket:${env().JWT_REFRESH_SECRET}`)
    .digest();

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordsService,
    private readonly limits: LimitsService,
    private readonly email: EmailService,
  ) {}

  private resetUrl() {
    return `${env().WEB_BASE_URL}/forgot-password`;
  }

  // ───────────── Settings ─────────────

  async status(userId: string): Promise<TwoStepStatus> {
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { totpEnabledAt: true },
    });
    const [left, requiredBy] = await Promise.all([
      this.prisma.unscoped.backupCode.count({ where: { userId, usedAt: null } }),
      this.requiringFirms(userId),
    ]);
    return {
      enabled: !!user.totpEnabledAt,
      enabledAt: user.totpEnabledAt?.toISOString() ?? null,
      backupCodesLeft: user.totpEnabledAt ? left : 0,
      requiredBy,
    };
  }

  /** Names of the user's firms (active memberships) that require two-step login. */
  private async requiringFirms(userId: string): Promise<string[]> {
    const rows = await this.prisma.unscoped.membership.findMany({
      where: { userId, status: 'ACTIVE', firm: { requireTwoStep: true } },
      select: { firm: { select: { name: true } } },
    });
    return rows.map((r) => r.firm.name);
  }

  /** Starts (or restarts) setting up: a new key, saved encrypted but not in use yet. */
  async setup(userId: string): Promise<TwoStepSetupResponse> {
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, totpEnabledAt: true },
    });
    if (user.totpEnabledAt) {
      throw new AppError('CONFLICT', 409, 'Two-step login is already on.');
    }
    const secret = newSecret();
    await this.prisma.unscoped.user.update({
      where: { id: userId },
      data: { totpSecret: encryptSecret(secret), totpLastStep: null },
    });
    await this.limits.resetAttempts(`two-step-setup:${userId}`);
    return { secret, otpauthUrl: otpauthUrl(secret, user.email ?? 'account') };
  }

  /**
   * Confirms the first code from the app and turns two-step login on. Ends the user's other
   * sessions (none of them proved a code) and returns the backup codes, shown once.
   */
  async enable(userId: string, sessionId: string, code: string): Promise<BackupCodesResponse> {
    const key = `two-step-setup:${userId}`;
    if ((await this.limits.attempts(key)) >= MAX_CODE_ATTEMPTS) {
      throw new AppError('CODE_LOCKED', 400, 'Too many wrong codes. Start the setup again.');
    }
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fullName: true, email: true, totpSecret: true, totpEnabledAt: true },
    });
    if (user.totpEnabledAt) throw new AppError('CONFLICT', 409, 'Two-step login is already on.');
    if (!user.totpSecret) throw new AppError('CODE_EXPIRED', 400, 'Start the setup again.');

    const step = matchStep(decryptSecret(user.totpSecret), code, null);
    if (step === null) {
      const n = await this.limits.failAttempt(key, 15 * 60);
      if (n >= MAX_CODE_ATTEMPTS) {
        throw new AppError('CODE_LOCKED', 400, 'Too many wrong codes. Start the setup again.');
      }
      throw wrongCode();
    }
    await this.limits.resetAttempts(key);

    const codes = this.makeCodes();
    await this.prisma.unscoped.$transaction([
      this.prisma.unscoped.user.update({
        where: { id: userId },
        data: { totpEnabledAt: new Date(), totpLastStep: step, twoStepResetAt: null },
      }),
      this.prisma.unscoped.backupCode.deleteMany({ where: { userId } }),
      this.prisma.unscoped.backupCode.createMany({
        data: codes.map((c) => ({ userId, codeHash: sha256(c) })),
      }),
      this.prisma.unscoped.refreshToken.updateMany({
        where: { userId, revokedAt: null, familyId: { not: sessionId } },
        data: { revokedAt: new Date() },
      }),
      this.prisma.unscoped.sessionFirm.deleteMany({
        where: { userId, familyId: { not: sessionId } },
      }),
      revokePush(this.prisma.unscoped, { userId, familyId: { not: sessionId } }),
      this.prisma.unscoped.auditLog.create({
        data: accountEntry(userId, user.fullName, 'account.two_step_on'),
      }),
    ]);
    if (user.email) {
      this.email.sendInBackground({
        to: user.email,
        email: twoStepOnTemplate(user.fullName, this.resetUrl()),
      });
    }
    return { backupCodes: codes.map(formatBackupCode) };
  }

  private makeCodes(): string[] {
    const codes = new Set<string>();
    while (codes.size < BACKUP_CODE_COUNT) codes.add(newBackupCode());
    return [...codes];
  }

  /** Needs the password and a current code. Refused while any of the user's firms requires it. */
  async disable(userId: string, password: string, code: string): Promise<void> {
    const required = await this.requiringFirms(userId);
    if (required.length) {
      throw new AppError(
        'FORBIDDEN',
        403,
        `${required.join(', ')} requires two-step login, so it can't be turned off.`,
      );
    }
    const user = await this.checkPasswordAndLimit(userId, password, 'two-step-off');
    if (!user.totpEnabledAt || !user.totpSecret) return;
    const step = matchStep(decryptSecret(user.totpSecret), code, user.totpLastStep);
    if (step === null) {
      await this.limits.failAttempt(`two-step-off:${userId}`, USER_WINDOW_SECONDS);
      throw wrongCode();
    }
    await this.limits.resetAttempts(`two-step-off:${userId}`);
    await this.clear(userId);
    await auditAccount(
      this.prisma.unscoped,
      { id: userId, name: user.fullName },
      { action: 'account.two_step_off', entity: 'user' },
    );
    if (user.email) {
      this.email.sendInBackground({
        to: user.email,
        email: twoStepOffTemplate(user.fullName, this.resetUrl()),
      });
    }
  }

  /** Replaces all backup codes. Needs the password. */
  async newBackupCodes(userId: string, password: string): Promise<BackupCodesResponse> {
    const user = await this.checkPasswordAndLimit(userId, password, 'backup-codes');
    if (!user.totpEnabledAt) {
      throw new AppError('CONFLICT', 409, 'Turn on two-step login first.');
    }
    await this.limits.resetAttempts(`backup-codes:${userId}`);
    const codes = this.makeCodes();
    await this.prisma.unscoped.$transaction([
      this.prisma.unscoped.backupCode.deleteMany({ where: { userId } }),
      this.prisma.unscoped.backupCode.createMany({
        data: codes.map((c) => ({ userId, codeHash: sha256(c) })),
      }),
      this.prisma.unscoped.auditLog.create({
        data: accountEntry(userId, user.fullName, 'account.backup_codes_replaced'),
      }),
    ]);
    return { backupCodes: codes.map(formatBackupCode) };
  }

  private async checkPasswordAndLimit(userId: string, password: string, action: string) {
    const key = `${action}:${userId}`;
    if ((await this.limits.attempts(key)) >= MAX_CODE_ATTEMPTS) throw userLocked();
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        fullName: true,
        email: true,
        passwordHash: true,
        totpSecret: true,
        totpEnabledAt: true,
        totpLastStep: true,
      },
    });
    if (!(await this.passwords.check(password, user.passwordHash))) {
      await this.limits.failAttempt(key, USER_WINDOW_SECONDS);
      throw new AppError('INVALID_CREDENTIALS', 400, 'That password is not right.', {
        password: ['That password is not right.'],
      });
    }
    return user;
  }

  /** Turns it off and forgets the key, backup codes and trusted devices. */
  async clear(userId: string): Promise<void> {
    await this.prisma.unscoped.$transaction([
      this.prisma.unscoped.user.update({
        where: { id: userId },
        data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null },
      }),
      this.prisma.unscoped.backupCode.deleteMany({ where: { userId } }),
      this.prisma.unscoped.trustedDevice.deleteMany({ where: { userId } }),
    ]);
  }

  /** Password reset and account closure: trusted devices stop skipping the code. */
  async forgetDevices(userId: string): Promise<void> {
    await this.prisma.unscoped.trustedDevice.deleteMany({ where: { userId } });
  }

  // ───────────── Admin reset (decision A, 27 Dec 2026) ─────────────

  /**
   * An Admin resets a member's two-step login, for a lost phone and lost backup codes. The
   * membership is looked up through the firm-scoped client, so it must be in the Admin's firm.
   * The member is emailed at once, naming the Admin and the firm.
   */
  async adminReset(membershipId: string): Promise<void> {
    const ctx = RequestContextStore.get()!;
    if (membershipId === ctx.membership?.id) {
      throw new AppError(
        'FORBIDDEN',
        403,
        'To change your own two-step login, use Settings → Your account.',
      );
    }
    // Only for someone who is still a member here: a former firm has no say over the account.
    // A stolen Admin password alone must not be able to strip someone else's protection.
    const resetter = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: ctx.user!.id },
      select: { totpEnabledAt: true },
    });
    if (!resetter.totpEnabledAt) {
      throw new AppError(
        'FORBIDDEN',
        403,
        'Turn on two-step login for yourself first (Settings → Your account), then you can reset it for others.',
      );
    }
    const membership = await this.prisma.db.membership.findFirst({
      where: { id: membershipId, status: 'ACTIVE' },
      select: {
        userId: true,
        user: { select: { fullName: true, email: true, totpEnabledAt: true } },
        firm: { select: { name: true } },
      },
    });
    if (!membership) throw Errors.notFound();
    if (!membership.user.totpEnabledAt) {
      throw new AppError('CONFLICT', 409, "Two-step login isn't on for this person.");
    }
    await this.clear(membership.userId);
    await this.prisma.unscoped.user.update({
      where: { id: membership.userId },
      data: { twoStepResetAt: new Date() },
    });
    await auditFirm(this.prisma.db, {
      action: 'member.two_step_reset',
      entity: 'membership',
      entityId: membershipId,
    });
    await this.tellOtherFirms(membership.userId, ctx.firm!.id, membership.user.fullName);
    if (membership.user.email) {
      this.email.sendInBackground({
        to: membership.user.email,
        email: twoStepResetTemplate({
          name: membership.user.fullName,
          adminName: ctx.user!.fullName,
          firmName: membership.firm.name,
          resetUrl: this.resetUrl(),
        }),
      });
    }
  }

  /**
   * The reset covers the whole account, so Admins of the person's other firms are told too.
   * The email doesn't name the firm that did it (that would show where else they work).
   */
  private async tellOtherFirms(userId: string, firmId: string, personName: string) {
    // Unscoped on purpose: the person's other firms, by design.
    const admins = await this.prisma.unscoped.membership.findMany({
      where: {
        role: 'ADMIN',
        status: 'ACTIVE',
        userId: { not: userId },
        firmId: { not: firmId },
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
        firm: { memberships: { some: { userId, status: 'ACTIVE' } } },
      },
      select: {
        user: { select: { fullName: true, email: true } },
        firm: { select: { name: true } },
      },
    });
    for (const a of admins) {
      if (!a.user.email) continue;
      this.email.sendInBackground({
        to: a.user.email,
        email: twoStepResetElsewhereTemplate({
          name: a.user.fullName,
          personName,
          firmName: a.firm.name,
        }),
      });
    }
  }

  // ───────────── Login ─────────────

  /** After a right password: an encrypted, 5-minute ticket for the code screen. */
  /**
   * `pending` rides inside the encrypted ticket: the new firm from a sign-up with an existing
   * account, created only once the code is right (never before).
   */
  async ticketFor(userId: string, pending?: Record<string, unknown>): Promise<string> {
    return new EncryptJWT({ uid: userId, ...(pending ? { pending } : {}) })
      .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(`${TWO_STEP_TICKET_SECONDS}s`)
      .encrypt(this.ticketKey);
  }

  private async readTicket(token: string | undefined) {
    if (!token) return null;
    try {
      const { payload } = await jwtDecrypt(token, this.ticketKey);
      return typeof payload.uid === 'string' && payload.jti
        ? {
            userId: payload.uid,
            jti: payload.jti,
            pending: (payload.pending as Record<string, unknown> | undefined) ?? null,
          }
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Checks the code (or a backup code) for the login ticket. 5 wrong tries end the ticket;
   * 10 across tickets lock the account's code step for 15 minutes.
   */
  async verifyLogin(
    ticketToken: string | undefined,
    proof: LoginProof,
  ): Promise<{ userId: string; pending: Record<string, unknown> | null }> {
    const ticket = await this.readTicket(ticketToken);
    if (!ticket) throw ticketGone();
    const ticketKey = `two-step-ticket:${ticket.jti}`;
    const userKey = `two-step-user:${ticket.userId}`;
    if ((await this.limits.attempts(ticketKey)) >= MAX_CODE_ATTEMPTS) throw ticketLocked();
    if ((await this.limits.attempts(userKey)) >= USER_MAX_FAILURES) throw userLocked();

    const user = await this.prisma.unscoped.user.findUnique({
      where: { id: ticket.userId },
      select: {
        status: true,
        fullName: true,
        email: true,
        totpSecret: true,
        totpEnabledAt: true,
        totpLastStep: true,
      },
    });
    if (!user || user.status !== 'ACTIVE' || !user.totpEnabledAt || !user.totpSecret) {
      throw ticketGone();
    }

    let ok = false;
    if ('code' in proof) {
      const { secret, stale } = readSecret(user.totpSecret);
      const step = matchStep(secret, proof.code, user.totpLastStep);
      if (step !== null) {
        // Only one request can move the step forward, so the same code can't log in twice.
        const { count } = await this.prisma.unscoped.user.updateMany({
          where: {
            id: ticket.userId,
            OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }],
          },
          // Locked with the previous key during a key change: lock it again with the current one.
          data: { totpLastStep: step, ...(stale ? { totpSecret: encryptSecret(secret) } : {}) },
        });
        ok = count === 1;
      }
    } else {
      const { count } = await this.prisma.unscoped.backupCode.updateMany({
        where: { userId: ticket.userId, codeHash: sha256(proof.backupCode), usedAt: null },
        data: { usedAt: new Date() },
      });
      ok = count === 1;
      if (ok && user.email) {
        const left = await this.prisma.unscoped.backupCode.count({
          where: { userId: ticket.userId, usedAt: null },
        });
        this.email.sendInBackground({
          to: user.email,
          email: backupCodeUsedTemplate(user.fullName, left, this.resetUrl()),
        });
      }
    }

    if (!ok) {
      const n = await this.limits.failAttempt(ticketKey, TWO_STEP_TICKET_SECONDS);
      const u = await this.limits.failAttempt(userKey, USER_WINDOW_SECONDS);
      if (u >= USER_MAX_FAILURES) throw userLocked();
      if (n >= MAX_CODE_ATTEMPTS) throw ticketLocked();
      throw wrongCode();
    }
    await this.limits.resetAttempts(ticketKey);
    await this.limits.resetAttempts(userKey);
    return { userId: ticket.userId, pending: ticket.pending };
  }

  // ───────────── Trusted devices ─────────────

  async isTrusted(userId: string, token: string | undefined): Promise<boolean> {
    if (!token) return false;
    const row = await this.prisma.unscoped.trustedDevice.findUnique({
      where: { tokenHash: sha256(token) },
      select: { userId: true, expiresAt: true },
    });
    return !!row && row.userId === userId && row.expiresAt > new Date();
  }

  /** Unexpired ones, newest first; `current` is the browser holding `token`. */
  async trustedDevices(userId: string, token: string | undefined) {
    const mine = token ? sha256(token) : null;
    const rows = await this.prisma.unscoped.trustedDevice.findMany({
      where: { userId, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, tokenHash: true, userAgent: true, createdAt: true, expiresAt: true },
    });
    return rows.map(({ tokenHash, ...r }) => ({ ...r, current: tokenHash === mine }));
  }

  /** One device (by id), or all of them. Returns how many were forgotten. Own devices only. */
  async forget(userId: string, id?: string): Promise<number> {
    const { count } = await this.prisma.unscoped.trustedDevice.deleteMany({
      where: { userId, ...(id ? { id } : {}) },
    });
    return count;
  }

  async trust(userId: string, userAgent: string | undefined): Promise<string> {
    const token = newDeviceToken();
    await this.prisma.unscoped.trustedDevice.create({
      data: {
        userId,
        tokenHash: sha256(token),
        userAgent: userAgent?.slice(0, 300) ?? null,
        expiresAt: new Date(Date.now() + TRUSTED_DEVICE_DAYS * 24 * 3600 * 1000),
      },
    });
    return token;
  }
}
