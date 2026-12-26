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
  VerifyEmailBody,
} from '@gaskiya/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { RequestContextStore } from '../common/context/request-context.js';
import {
  ACCESS_COOKIE,
  clearSessionCookies,
  clearVerifyCookie,
  readCookie,
  REFRESH_COOKIE,
  setAccessCookie,
  setSessionCookies,
  setVerifyCookie,
  VERIFY_COOKIE,
} from '../common/auth/cookies.js';
import { AllowUnverified, AuthRateLimit, NoFirm, Public } from '../common/auth/decorators.js';
import { Errors } from '../common/http/app-error.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { type AuthOutcome, AuthService } from './auth.service.js';
import { type ClientMeta, SessionsService } from './sessions.service.js';

const meta = (req: Request): ClientMeta => ({ ip: req.ip, userAgent: req.header('user-agent') });

/** Thin: validation in, cookies out. All decisions live in AuthService. */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionsService,
  ) {}

  /**
   * Writes the outcome's cookies. When a new session starts in a browser that already had one
   * (log in again, or sign up for a second firm), the old session is ended: its cookie is about
   * to be overwritten, and it would otherwise linger in the sessions list until it expired.
   */
  private async apply(req: Request, res: Response, outcome: AuthOutcome): Promise<AuthResult> {
    if (outcome.session) {
      const previous = await this.sessions.familyOf(readCookie(req, REFRESH_COOKIE));
      if (previous && previous !== outcome.session.sessionId) {
        await this.sessions.revokeFamily(previous, 'logout');
      }
      setSessionCookies(res, outcome.session.access, outcome.session.refresh);
    }
    if (outcome.access) setAccessCookie(res, outcome.access);
    if (outcome.ticket) setVerifyCookie(res, outcome.ticket, this.auth.ticketMaxAge());
    if (outcome.clearTicket) clearVerifyCookie(res);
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
    return this.apply(req, res, await this.auth.signup(body, meta(req)));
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
    return this.apply(req, res, await this.auth.login(body.email, body.password, meta(req)));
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
