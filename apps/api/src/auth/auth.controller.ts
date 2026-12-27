import { Body, Controller, Get, HttpCode, Post, Query, Req, Res } from '@nestjs/common';
import {
  type AuthResult,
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
  ACCESS_COOKIE,
  clearSessionCookies,
  clearTwoStepCookie,
  clearVerifyCookie,
  readCookie,
  REFRESH_COOKIE,
  setAccessCookie,
  setSessionCookies,
  setTrustCookie,
  setTwoStepCookie,
  setVerifyCookie,
  TRUST_COOKIE,
  TWO_STEP_COOKIE,
  VERIFY_COOKIE,
} from '../common/auth/cookies.js';
import { AllowUnverified, AuthRateLimit, NoFirm, Public } from '../common/auth/decorators.js';
import { AppError, Errors } from '../common/http/app-error.js';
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
  ) {}

  /** Writes the outcome's cookies. */
  private async apply(req: Request, res: Response, outcome: AuthOutcome): Promise<AuthResult> {
    if (outcome.session) await startBrowserSession(this.sessions, req, res, outcome.session);
    if (outcome.access) setAccessCookie(res, outcome.access);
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
    return outcome.result;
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
      readCookie(req, ACCESS_COOKIE),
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
    await this.auth.resendCode(readCookie(req, ACCESS_COOKIE), readCookie(req, VERIFY_COOKIE));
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
    const token = readCookie(req, REFRESH_COOKIE);
    const next = token ? await this.sessions.rotate(token, meta(req)) : null;
    if (!next) {
      clearSessionCookies(res);
      throw Errors.unauthenticated();
    }
    setSessionCookies(res, next.access, next.refresh);
  }

  @Post('logout')
  @Public()
  @AllowUnverified()
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const family = await this.sessions.familyOf(readCookie(req, REFRESH_COOKIE));
    if (family) await this.sessions.revokeFamily(family, 'logout');
    clearSessionCookies(res);
  }

  @Post('switch-firm')
  @NoFirm()
  @HttpCode(200)
  async switchFirm(
    @Body(new ZodPipe(SwitchFirmBody)) body: z.output<typeof SwitchFirmBody>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const ctx = RequestContextStore.get()!;
    const { result, access } = await this.auth.switchFirm(
      ctx.user!.id,
      ctx.sessionId!,
      body.firmId,
    );
    setAccessCookie(res, access);
    return result;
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
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.resetPassword(body.email, body.code, body.password);
    clearSessionCookies(res);
  }
}
