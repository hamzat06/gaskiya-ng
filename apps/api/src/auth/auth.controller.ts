import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import {
  type AccountsResponse,
  type AuthResult,
  FirmSignInBody,
  FirmSignOutBody,
  type FirmSignOutResponse,
  ForgotPasswordBody,
  LoginBody,
  ResetPasswordBody,
  SignupBody,
  SlugAvailabilityQuery,
  type SlugAvailabilityResponse,
  SwitchFirmBody,
  TRUSTED_DEVICE_DAYS,
  TwoStepLoginBody,
  VerifyEmailBody,
} from '@gaskiya/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { RequestContextStore } from '../common/context/request-context.js';
import {
  accessCookie,
  clearAllSlots,
  clearSlot,
  refreshCookie,
  requestSlot,
  setSlotAccess,
  setSlotSession,
  signedInSlots,
} from '../common/auth/account-slots.js';
import {
  clearPendingCookies,
  clearTwoStepCookie,
  clearVerifyCookie,
  readCookie,
  setTrustCookie,
  setTwoStepCookie,
  setVerifyCookie,
  TRUST_COOKIE,
  TWO_STEP_COOKIE,
  VERIFY_COOKIE,
} from '../common/auth/cookies.js';
import { AllowUnverified, AuthRateLimit, NoFirm, Public } from '../common/auth/decorators.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { myFirms } from './my-firms.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { type AuthOutcome, AuthService } from './auth.service.js';
import { startBrowserSession } from './browser-session.js';
import { type ClientMeta, SessionsService } from './sessions.service.js';
import { TWO_STEP_TICKET_SECONDS } from './two-step.service.js';

const meta = (req: Request): ClientMeta => ({ ip: req.ip, userAgent: req.header('user-agent') });

/** Thin: validation in, cookies out. All decisions live in AuthService. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
    private readonly prisma: PrismaService,
  ) {}

  /** The access cookie of the account this request acts as. */
  private async access(req: Request) {
    return readCookie(req, accessCookie(await requestSlot(req, this.prisma)));
  }

  /** Writes the outcome's cookies. */
  private async apply(req: Request, res: Response, outcome: AuthOutcome): Promise<AuthResult> {
    let account: number | undefined;
    if (outcome.session)
      account = await startBrowserSession(this.sessions, this.prisma, req, res, outcome.session);
    if (outcome.access) {
      account = await requestSlot(req, this.prisma);
      setSlotAccess(res, account, outcome.access);
    }
    if (outcome.ticket) setVerifyCookie(res, outcome.ticket, this.auth.ticketMaxAge());
    if (outcome.clearTicket) clearVerifyCookie(res);
    if (outcome.twoStepTicket) {
      setTwoStepCookie(res, outcome.twoStepTicket, TWO_STEP_TICKET_SECONDS);
    } else if (outcome.clearTwoStep) {
      clearTwoStepCookie(res);
    }
    if (outcome.trustToken) {
      setTrustCookie(res, outcome.trustToken, TRUSTED_DEVICE_DAYS * 24 * 3600);
    }
    // Named only when it isn't the main account, so single-account answers stay as they were.
    const result = account ? { ...outcome.result, account } : outcome.result;
    // Several accounts in this browser: say which one just signed in, so landing on a firm both
    // belong to opens as this one (it becomes the one in use there).
    const userId =
      outcome.session?.userId ?? (outcome.access ? RequestContextStore.get()?.user?.id : undefined);
    if (userId && (account || (await signedInSlots(req)).some((s) => s.userId !== userId)))
      return { ...result, userId };
    return result;
  }

  @Get('slug-available')
  @Public()
  slugAvailable(
    @Query(new ZodPipe(SlugAvailabilityQuery)) q: z.output<typeof SlugAvailabilityQuery>,
  ): Promise<SlugAvailabilityResponse> {
    return this.auth.slugAvailability(q.slug);
  }

  @Post('signup')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  async signup(
    @Body(new ZodPipe(SignupBody)) body: z.output<typeof SignupBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    return this.apply(
      req,
      res,
      await this.auth.signup(body, meta(req), readCookie(req, TRUST_COOKIE)),
    );
  }

  @Post('verify-email')
  @Public()
  @AllowUnverified()
  @AuthRateLimit()
  @HttpCode(200)
  async verifyEmail(
    @Body(new ZodPipe(VerifyEmailBody)) body: z.output<typeof VerifyEmailBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const outcome = await this.auth.verify(
      body.code,
      await this.access(req),
      readCookie(req, VERIFY_COOKIE),
      meta(req),
    );
    return this.apply(req, res, outcome);
  }

  @Post('resend-code')
  @Public()
  @AllowUnverified()
  @AuthRateLimit()
  @HttpCode(204)
  async resendCode(@Req() req: Request): Promise<void> {
    await this.auth.resendCode(await this.access(req), readCookie(req, VERIFY_COOKIE));
  }

  @Post('login')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  async login(
    @Body(new ZodPipe(LoginBody)) body: z.output<typeof LoginBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const outcome = await this.auth.login(
      body.email,
      body.password,
      meta(req),
      readCookie(req, TRUST_COOKIE),
    );
    return this.apply(req, res, outcome);
  }

  /** Two-step login: the code (or a backup code) after a right password. */
  @Post('two-step')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  async twoStep(
    @Body(new ZodPipe(TwoStepLoginBody)) body: z.output<typeof TwoStepLoginBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const proof = 'code' in body ? { code: body.code } : { backupCode: body.backupCode };
    try {
      const outcome = await this.auth.completeTwoStep(
        readCookie(req, TWO_STEP_COOKIE),
        proof,
        body.trustDevice,
        meta(req),
      );
      return await this.apply(req, res, outcome);
    } catch (e) {
      // A dead or locked ticket can't be used again: drop it so the page starts over cleanly.
      if (e instanceof AppError && (e.code === 'CODE_EXPIRED' || e.code === 'CODE_LOCKED')) {
        clearTwoStepCookie(res);
      }
      throw e;
    }
  }

  /** Not on the 10/minute auth limit: a whole office often shares one IP address. */
  @Post('refresh')
  @Public()
  @HttpCode(204)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const slot = await requestSlot(req, this.prisma);
    const token = readCookie(req, refreshCookie(slot));
    const next = token ? await this.sessions.rotate(token, meta(req)) : null;
    if (!next) {
      clearSlot(res, slot);
      throw Errors.unauthenticated();
    }
    setSlotSession(res, slot, next.access, next.refresh);
  }

  @Post('logout')
  @Public()
  @AllowUnverified()
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const slot = await requestSlot(req, this.prisma);
    const family = await this.sessions.familyOf(readCookie(req, refreshCookie(slot)));
    if (family) await this.sessions.revokeFamily(family, 'logout');
    clearSlot(res, slot);
    clearPendingCookies(res);
  }

  /** Every account signed in on this browser. */
  @Post('logout-all')
  @Public()
  @AllowUnverified()
  @HttpCode(204)
  async logoutAll(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    for (const s of await signedInSlots(req))
      await this.sessions.revokeFamily(s.sessionId, 'logout');
    clearAllSlots(res, req);
    clearPendingCookies(res);
  }

  /**
   * The accounts signed in on this browser, each with its firms, for the firm switcher. Public:
   * it answers only from this browser's own cookies, and only for sessions still live.
   */
  @Get('accounts')
  @Public()
  async accounts(@Req() req: Request): Promise<AccountsResponse> {
    const slots = await signedInSlots(req);
    if (!slots.length) return { accounts: [] };
    // Unscoped on purpose: the browser's own accounts and their firms.
    const live = await this.prisma.unscoped.refreshToken.findMany({
      where: {
        familyId: { in: slots.map((s) => s.sessionId) },
        revokedAt: null,
        expiresAt: { gt: new Date() },
        user: { status: 'ACTIVE' },
      },
      distinct: ['familyId'],
      select: { familyId: true, user: { select: { id: true, fullName: true, email: true } } },
    });
    const accounts: AccountsResponse['accounts'] = [];
    for (const s of slots) {
      const row = live.find((l) => l.familyId === s.sessionId && l.user.id === s.userId);
      if (!row) continue;
      accounts.push({
        account: s.slot,
        userId: row.user.id,
        fullName: row.user.fullName,
        email: row.user.email ?? '',
        firms: await myFirms(this.prisma, row.user.id, row.familyId),
      });
    }
    return { accounts };
  }

  @Post('switch-firm')
  @NoFirm()
  @HttpCode(200)
  async switchFirm(
    @Body(new ZodPipe(SwitchFirmBody)) body: z.output<typeof SwitchFirmBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const ctx = RequestContextStore.get()!;
    const { result, access } = await this.auth.switchFirm(
      ctx.user!.id,
      ctx.sessionId!,
      body.firmId,
    );
    setSlotAccess(res, await requestSlot(req, this.prisma), access);
    return result;
  }

  /** Signs this browser's session in to another of the person's firms (password, then code). */
  @Post('firm-sign-in')
  @NoFirm()
  @AuthRateLimit()
  @HttpCode(200)
  async firmSignIn(
    @Body(new ZodPipe(FirmSignInBody)) body: z.output<typeof FirmSignInBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const ctx = RequestContextStore.get()!;
    const outcome = await this.auth.firmSignIn(
      ctx.user!.id,
      ctx.sessionId!,
      body.firmId,
      body.password,
      readCookie(req, TRUST_COOKIE),
    );
    return this.apply(req, res, outcome);
  }

  /** The two-step code of a firm sign-in. */
  @Post('firm-sign-in/two-step')
  @NoFirm()
  @AuthRateLimit()
  @HttpCode(200)
  async firmSignInTwoStep(
    @Body(new ZodPipe(TwoStepLoginBody)) body: z.output<typeof TwoStepLoginBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const ctx = RequestContextStore.get()!;
    const proof = 'code' in body ? { code: body.code } : { backupCode: body.backupCode };
    try {
      const outcome = await this.auth.completeFirmTwoStep(
        ctx.user!.id,
        ctx.sessionId!,
        readCookie(req, TWO_STEP_COOKIE),
        proof,
        body.trustDevice,
        req.header('user-agent'),
      );
      return await this.apply(req, res, outcome);
    } catch (e) {
      if (e instanceof AppError && (e.code === 'CODE_EXPIRED' || e.code === 'CODE_LOCKED')) {
        clearTwoStepCookie(res);
      }
      throw e;
    }
  }

  /**
   * "Log out of this firm". The session's other firms stay signed in; if it was the last one,
   * the whole session ends (as Log out).
   */
  @Post('firm-sign-out')
  @NoFirm()
  @AllowUnverified()
  @HttpCode(200)
  async firmSignOut(
    @Body(new ZodPipe(FirmSignOutBody)) body: z.output<typeof FirmSignOutBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<FirmSignOutResponse> {
    const ctx = RequestContextStore.get()!;
    const nextSlug = await this.auth.firmSignOut(ctx.user!.id, ctx.sessionId!, body.firmId);
    if (nextSlug) return { ended: false, nextSlug };
    // Its last open firm: the whole session ends, as Log out.
    await this.sessions.revokeFamily(ctx.sessionId!, 'logout');
    clearSlot(res, await requestSlot(req, this.prisma));
    return { ended: true, nextSlug: null };
  }

  @Post('password/forgot')
  @Public()
  @AuthRateLimit()
  @HttpCode(204)
  async forgot(
    @Body(new ZodPipe(ForgotPasswordBody)) body: z.output<typeof ForgotPasswordBody>,
  ): Promise<void> {
    await this.auth.forgotPassword(body.email);
  }

  @Post('password/reset')
  @Public()
  @AuthRateLimit()
  @HttpCode(204)
  async reset(
    @Body(new ZodPipe(ResetPasswordBody)) body: z.output<typeof ResetPasswordBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const userId = await this.auth.resetPassword(body.email, body.code, body.password);
    // Every session of that account has ended; this browser's other accounts stay signed in.
    for (const s of await signedInSlots(req)) if (s.userId === userId) clearSlot(res, s.slot);
    clearPendingCookies(res);
  }
}
