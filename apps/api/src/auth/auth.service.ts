import { Injectable } from '@nestjs/common';
import {
  type AuthResult,
  FirmSlug,
  LOGIN_ERROR_MESSAGE,
  RESERVED_SLUGS,
  type SlugAvailabilityResponse,
  SignupBody,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { verifyAccessToken } from '../common/auth/access-token.js';
import { auditAccount, auditUnscoped } from '../audit/audit.js';
import { AppError } from '../common/http/app-error.js';
import { env } from '../config/env.js';
import { EmailService } from '../notifications/email.service.js';
import {
  accountExistsTemplate,
  resetPasswordTemplate,
  verifyEmailTemplate,
} from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CODE_TTL_SECONDS, type CodeCheck, CodesService } from './codes.service.js';
import { LimitsService, MAX_CODE_ATTEMPTS } from './limits.service.js';
import { PasswordsService } from './passwords.service.js';
import {
  type ActiveFirm,
  type ClientMeta,
  type IssuedTokens,
  SessionsService,
} from './sessions.service.js';
import { TICKET_TTL_SECONDS, TicketsService } from './tickets.service.js';
import { type LoginProof, TwoStepService } from './two-step.service.js';

const TRIAL_DAYS = 14;

type Signup = z.output<typeof SignupBody>;

/** What the controller does with cookies after a call. */
export interface AuthOutcome {
  result: AuthResult;
  session?: IssuedTokens;
  /** New access token for the current session (refresh cookie unchanged). */
  access?: string;
  ticket?: string;
  clearTicket?: boolean;
  /** Password was right; the code screen comes next (gsk_2fa cookie). */
  twoStepTicket?: string;
  clearTwoStep?: boolean;
  /** "Don't ask again on this device": set gsk_trust. */
  trustToken?: string;
}

const invalidCredentials = () => new AppError('INVALID_CREDENTIALS', 401, LOGIN_ERROR_MESSAGE);
export const codeError = (c: Exclude<CodeCheck, 'ok'>) =>
  c === 'locked'
    ? new AppError('CODE_LOCKED', 400, 'Too many wrong codes. Ask for a new code.')
    : c === 'expired'
      ? new AppError('CODE_EXPIRED', 400, 'This code has expired. Ask for a new code.')
      : new AppError('CODE_INVALID', 400, 'That code is not right. Check the email and try again.');
const resendTooSoon = () =>
  new AppError('RESEND_TOO_SOON', 429, 'Please wait a minute before asking for another code.');

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordsService,
    private readonly codes: CodesService,
    private readonly limits: LimitsService,
    private readonly tickets: TicketsService,
    private readonly sessions: SessionsService,
    private readonly email: EmailService,
    private readonly twoStep: TwoStepService,
  ) {}

  // ───────────── Slug ─────────────

  async slugAvailability(raw: string): Promise<SlugAvailabilityResponse> {
    const slug = raw.trim().toLowerCase();
    if ((RESERVED_SLUGS as readonly string[]).includes(slug)) {
      return { slug, available: false, reason: 'reserved', message: 'This name is reserved.' };
    }
    const parsed = FirmSlug.safeParse(slug);
    if (!parsed.success) {
      return {
        slug,
        available: false,
        reason: 'invalid',
        message: parsed.error.issues[0]?.message,
      };
    }
    const taken = await this.prisma.unscoped.firm.findUnique({
      where: { slug },
      select: { id: true },
    });
    return taken
      ? { slug, available: false, reason: 'taken', message: 'This web address is taken.' }
      : { slug, available: true };
  }

  // ───────────── Sign-up ─────────────

  async signup(body: Signup, meta: ClientMeta, trustToken?: string): Promise<AuthOutcome> {
    const slugCheck = await this.slugAvailability(body.slug);
    if (!slugCheck.available) throw this.slugTaken(slugCheck.message);

    const existing = await this.prisma.unscoped.user.findUnique({ where: { email: body.email } });

    if (existing) {
      const passwordOk =
        existing.status === 'ACTIVE' &&
        (await this.passwords.check(body.password, existing.passwordHash));
      if (!passwordOk) return this.decoySignup(existing.email!, existing.fullName);

      // Right password: this is a login that also creates a new firm under the same account.
      // With two-step login on, the firm waits (inside the encrypted ticket) until the code is
      // right, so a password alone can't add firms to someone's account.
      if (existing.emailVerifiedAt) {
        const challenge = await this.twoStepChallenge(existing, trustToken, firmFields(body));
        if (challenge) return challenge;
      }
      const firm = await this.createFirm(existing.id, body);
      if (!existing.emailVerifiedAt) {
        await this.sendVerifyCode(existing.id, existing.email!, existing.fullName, { force: true });
        const session = await this.sessions.start(existing.id, null, meta);
        return { result: { next: 'verify', firm: null }, session };
      }
      const session = await this.sessions.start(existing.id, firm, meta);
      return { result: { next: 'firm', firm: await this.firmSummary(firm.firmId) }, session };
    }

    const passwordHash = await this.passwords.hash(body.password);
    let userId: string;
    try {
      userId = await this.prisma.unscoped.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: { email: body.email, fullName: body.fullName, passwordHash },
        });
        await this.createFirmIn(tx, user.id, body);
        return user.id;
      });
    } catch (e) {
      throw this.mapUniqueViolation(e);
    }

    await this.sendVerifyCode(userId, body.email, body.fullName, { force: true });
    const { token } = await this.tickets.create({ userId, email: body.email });
    return { result: { next: 'verify', firm: null }, ticket: token };
  }

  /** Looks exactly like a new sign-up from outside. The real owner gets a heads-up email. */
  private async decoySignup(email: string, fullName: string): Promise<AuthOutcome> {
    const { token, jti } = await this.tickets.create({ email });
    if (await this.limits.takeSendSlot(`decoy:${jti}`)) {
      const web = env().WEB_BASE_URL;
      this.email.sendInBackground({
        to: email,
        email: accountExistsTemplate(fullName, `${web}/login`, `${web}/forgot-password`),
      });
    }
    return { result: { next: 'verify', firm: null }, ticket: token };
  }

  private async createFirm(userId: string, body: Signup): Promise<ActiveFirm> {
    try {
      return await this.prisma.unscoped.$transaction((tx) => this.createFirmIn(tx, userId, body));
    } catch (e) {
      throw this.mapUniqueViolation(e);
    }
  }

  private async createFirmIn(
    tx: Prisma.TransactionClient,
    userId: string,
    body: Signup,
  ): Promise<ActiveFirm> {
    const firm = await tx.firm.create({
      data: {
        name: body.firmName,
        slug: body.slug,
        email: body.firmEmail,
        signupType: body.type,
        subscriptionStatus: 'TRIAL',
        trialEndsAt: new Date(Date.now() + TRIAL_DAYS * 24 * 3600 * 1000),
        ...(body.type === 'FIRM'
          ? {
              phone: body.firmPhone,
              nbaNumber: body.nbaNumber ?? null,
              address: body.address ?? null,
              city: body.city ?? null,
              state: body.state ?? null,
            }
          : {}),
      },
    });
    const membership = await tx.membership.create({
      data: { userId, firmId: firm.id, role: 'ADMIN' },
    });
    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fullName: true },
    });
    await auditUnscoped(
      tx,
      firm.id,
      { id: userId, name: user.fullName },
      { action: 'firm.created', entity: 'firm', entityId: firm.id, changes: { type: body.type } },
    );
    return { firmId: firm.id, membershipId: membership.id, role: 'ADMIN' };
  }

  private slugTaken(message = 'This web address is taken.') {
    return new AppError('SLUG_TAKEN', 409, message, { slug: [message] });
  }

  private mapUniqueViolation(e: unknown): unknown {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      const target = JSON.stringify(e.meta ?? {});
      if (target.includes('slug')) return this.slugTaken();
      // Two sign-ups racing for one email: answer as a generic failure, never "email exists".
      return new AppError('VALIDATION', 400, 'Something went wrong. Please try again.');
    }
    return e;
  }

  // ───────────── Verification ─────────────

  private async sendVerifyCode(
    userId: string,
    email: string,
    fullName: string,
    opts: { force?: boolean } = {},
  ) {
    const allowed = await this.limits.takeSendSlot(`user:${userId}:VERIFY`);
    if (!allowed && !opts.force) return false;
    const code = await this.codes.issue(userId, 'VERIFY');
    await this.limits.resetAttempts(`verify:user:${userId}`);
    this.email.sendInBackground({ to: email, email: verifyEmailTemplate(fullName, code) });
    return true;
  }

  /**
   * Confirms the email code. Works for a logged-in but unverified user (session) or straight
   * after sign-up (ticket). On success the person gets a full session.
   */
  async verify(
    code: string,
    accessToken: string | undefined,
    ticketToken: string | undefined,
    meta: ClientMeta,
  ): Promise<AuthOutcome> {
    const fromSession = accessToken ? await verifyAccessToken(accessToken) : null;
    const ticket = fromSession ? null : await this.tickets.read(ticketToken);
    const userId = fromSession?.sub ?? ticket?.userId;
    const limiterKey =
      fromSession || ticket?.userId ? `verify:user:${userId}` : `verify:ticket:${ticket?.jti}`;

    if (!fromSession && !ticket) throw codeError('expired');
    if ((await this.limits.attempts(limiterKey)) >= MAX_CODE_ATTEMPTS) throw codeError('locked');

    const check: CodeCheck = userId ? await this.codes.check(userId, 'VERIFY', code) : 'invalid';
    if (check !== 'ok') {
      const n = await this.limits.failAttempt(limiterKey, CODE_TTL_SECONDS.VERIFY);
      throw codeError(n >= MAX_CODE_ATTEMPTS ? 'locked' : check);
    }
    await this.limits.resetAttempts(limiterKey);

    const user = await this.prisma.unscoped.user.update({
      where: { id: userId! },
      data: { emailVerifiedAt: new Date() },
    });

    const firm = await this.sessions.landingFirm(user.id, fromSession?.active_firm_id);
    const result = await this.landing(user.id, firm);
    if (fromSession) {
      if (firm) await this.sessions.setActiveFirm(fromSession.sid, firm.firmId);
      return {
        result,
        access: await this.sessions.accessFor(user.id, fromSession.sid, firm),
        clearTicket: true,
      };
    }
    return { result, session: await this.sessions.start(user.id, firm, meta), clearTicket: true };
  }

  async resendCode(
    accessToken: string | undefined,
    ticketToken: string | undefined,
  ): Promise<void> {
    const fromSession = accessToken ? await verifyAccessToken(accessToken) : null;
    if (fromSession) {
      const user = await this.prisma.unscoped.user.findUnique({ where: { id: fromSession.sub } });
      if (!user?.email || user.emailVerifiedAt) return;
      if (!(await this.sendVerifyCode(user.id, user.email, user.fullName))) throw resendTooSoon();
      return;
    }
    const ticket = await this.tickets.read(ticketToken);
    if (!ticket) throw codeError('expired');
    if (ticket.userId) {
      const user = await this.prisma.unscoped.user.findUnique({ where: { id: ticket.userId } });
      if (!user?.email || user.emailVerifiedAt) return;
      if (!(await this.sendVerifyCode(user.id, user.email, user.fullName))) throw resendTooSoon();
      return;
    }
    // Decoy: same pacing and answers as a real resend; nothing is sent.
    if (!(await this.limits.takeSendSlot(`decoy:${ticket.jti}`))) throw resendTooSoon();
    await this.limits.resetAttempts(`verify:ticket:${ticket.jti}`);
  }

  ticketMaxAge() {
    return TICKET_TTL_SECONDS;
  }

  // ───────────── Login ─────────────

  async login(
    email: string,
    password: string,
    meta: ClientMeta,
    trustToken?: string,
  ): Promise<AuthOutcome> {
    const failKey = `login:${email.toLowerCase()}`;
    if ((await this.limits.attempts(failKey)) >= LOGIN_MAX_FAILURES) throw loginLocked();
    const user = await this.prisma.unscoped.user.findUnique({ where: { email } });
    const ok = await this.passwords.check(
      password,
      user?.status === 'ACTIVE' ? user.passwordHash : null,
    );
    if (!user || !ok) {
      await this.limits.failAttempt(failKey, LOGIN_WINDOW_SECONDS);
      // Only for real accounts, and not awaited: the answer and its timing stay the same either way.
      if (user)
        void auditAccount(
          this.prisma.unscoped,
          { id: user.id, name: user.fullName },
          { action: 'account.sign_in_failed', entity: 'user' },
        ).catch(() => undefined);
      throw invalidCredentials();
    }
    await this.limits.resetAttempts(failKey);

    if (!user.emailVerifiedAt) {
      await this.sendVerifyCode(user.id, user.email!, user.fullName);
      const session = await this.sessions.start(user.id, null, meta);
      return { result: { next: 'verify', firm: null }, session };
    }

    const challenge = await this.twoStepChallenge(user, trustToken);
    if (challenge) return challenge;
    return this.finishLogin(user.id, meta);
  }

  private async finishLogin(userId: string, meta: ClientMeta): Promise<AuthOutcome> {
    const firm = await this.sessions.landingFirm(userId);
    const session = await this.sessions.start(userId, firm, meta);
    await this.auditSignIn(userId);
    return { result: await this.landing(userId, firm), session, clearTwoStep: true };
  }

  /** With two-step login on, and not on a trusted device: no session yet, the code screen. */
  private async twoStepChallenge(
    user: { id: string; totpEnabledAt: Date | null },
    trustToken: string | undefined,
    pendingFirm?: Record<string, unknown>,
  ): Promise<AuthOutcome | null> {
    if (!user.totpEnabledAt) return null;
    if (await this.twoStep.isTrusted(user.id, trustToken)) return null;
    return {
      result: { next: 'two-step', firm: null },
      twoStepTicket: await this.twoStep.ticketFor(user.id, pendingFirm),
    };
  }

  /** The code screen: an app code or a backup code, then a full session. */
  async completeTwoStep(
    ticketToken: string | undefined,
    proof: LoginProof,
    trustDevice: boolean,
    meta: ClientMeta,
  ): Promise<AuthOutcome> {
    const { userId, pending } = await this.twoStep.verifyLogin(ticketToken, proof);
    let outcome: AuthOutcome;
    if (pending) {
      // The sign-up that was waiting for this code: create its firm now and land on it.
      const firm = await this.createFirm(userId, pending as unknown as Signup);
      const session = await this.sessions.start(userId, firm, meta);
      await this.auditSignIn(userId);
      outcome = {
        result: { next: 'firm', firm: await this.firmSummary(firm.firmId) },
        session,
        clearTwoStep: true,
      };
    } else {
      outcome = await this.finishLogin(userId, meta);
    }
    if (trustDevice) outcome.trustToken = await this.twoStep.trust(userId, meta.userAgent);
    return outcome;
  }

  private async auditSignIn(userId: string) {
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fullName: true },
    });
    await auditAccount(
      this.prisma.unscoped,
      { id: userId, name: user.fullName },
      { action: 'account.signed_in', entity: 'user' },
    );
  }

  private async landing(userId: string, firm: ActiveFirm | null): Promise<AuthResult> {
    if (firm) return { next: 'firm', firm: await this.firmSummary(firm.firmId) };
    const count = await this.prisma.unscoped.membership.count({
      where: { userId, status: 'ACTIVE' },
    });
    return { next: count > 1 ? 'choose-firm' : 'no-firm', firm: null };
  }

  private async firmSummary(firmId: string) {
    const f = await this.prisma.unscoped.firm.findUniqueOrThrow({
      where: { id: firmId },
      select: { id: true, slug: true, name: true },
    });
    return f;
  }

  // ───────────── Switch firm ─────────────

  async switchFirm(
    userId: string,
    sessionId: string,
    firmId: string,
  ): Promise<{ result: AuthResult; access: string }> {
    const firm = await this.sessions.activeMembership(userId, firmId);
    if (!firm) throw new AppError('NO_FIRM_ACCESS', 403, "You don't have access to this firm.");
    await this.sessions.setActiveFirm(sessionId, firm.firmId);
    return {
      result: { next: 'firm', firm: await this.firmSummary(firm.firmId) },
      access: await this.sessions.accessFor(userId, sessionId, firm),
    };
  }

  // ───────────── Password reset ─────────────

  /** Always succeeds from outside. Sends a code only if the account exists and pacing allows. */
  async forgotPassword(email: string): Promise<void> {
    await this.limits.resetAttempts(`reset:${email}`);
    if (!(await this.limits.takeSendSlot(`reset:${email}`))) return;
    const user = await this.prisma.unscoped.user.findUnique({ where: { email } });
    if (!user || user.status !== 'ACTIVE') return;
    const code = await this.codes.issue(user.id, 'RESET');
    this.email.sendInBackground({ to: email, email: resetPasswordTemplate(user.fullName, code) });
  }

  /** Returns the account's id, so the browser can drop that account's cookies. */
  async resetPassword(email: string, code: string, password: string): Promise<string> {
    const key = `reset:${email}`;
    if ((await this.limits.attempts(key)) >= MAX_CODE_ATTEMPTS) throw codeError('locked');

    const user = await this.prisma.unscoped.user.findUnique({ where: { email } });
    const result: CodeCheck =
      user?.status === 'ACTIVE' ? await this.codes.check(user.id, 'RESET', code) : 'invalid';
    if (result !== 'ok') {
      const n = await this.limits.failAttempt(key, CODE_TTL_SECONDS.RESET);
      // "Expired" would show that the address has an account, so it reads as a wrong code.
      throw codeError(n >= MAX_CODE_ATTEMPTS ? 'locked' : 'invalid');
    }
    await this.limits.resetAttempts(key);

    const passwordHash = await this.passwords.hash(password);
    await this.prisma.unscoped.user.update({
      where: { id: user!.id },
      // Receiving the code proves they own the inbox, so this also confirms the email.
      data: { passwordHash, emailVerifiedAt: user!.emailVerifiedAt ?? new Date() },
    });
    await this.sessions.revokeAllForUser(user!.id);
    await auditAccount(
      this.prisma.unscoped,
      { id: user!.id, name: user!.fullName },
      { action: 'account.password_reset', entity: 'user' },
    );
    // A reset also means "someone may have my password": trusted devices ask for the code again.
    await this.twoStep.forgetDevices(user!.id);
    return user!.id;
  }
}

/** A sign-up's firm details without the password, to wait inside a two-step ticket. */
function firmFields(body: Signup): Record<string, unknown> {
  const { password: _password, ...rest } = body;
  return rest;
}

/** Wrong passwords for one email address, from anywhere, before it pauses (SPEC "Rate limits"). */
export const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_SECONDS = 15 * 60;

/** Same answer whether or not the address has an account. */
const loginLocked = () =>
  new AppError(
    'RATE_LIMITED',
    429,
    'Too many wrong passwords for this email. Wait 15 minutes, or reset your password.',
  );
