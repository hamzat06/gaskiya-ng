import { Body, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  OpsCodeBody,
  OpsLoginBody,
  type OpsLoginStep,
  type OpsMe,
  type OpsSetupInfo,
  OpsTicketBody,
} from '@gaskiya/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import { AuthRateLimit } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { OpsAuthService, type OpsSession } from './ops-auth.service.js';
import { OpsController, OpsPublic, type OpsRequest } from './ops-guard.js';
import { clearOpsCookies, OPS_REFRESH_COOKIE, readOpsCookie, setOpsCookies } from './ops-http.js';

/** Operator sign-in. Rate-limited per address like firm sign-in (10 a minute). */
@OpsController('auth')
export class OpsAuthController {
  constructor(private readonly auth: OpsAuthService) {}

  @Post('login')
  @OpsPublic()
  @AuthRateLimit()
  @HttpCode(200)
  login(
    @Body(new ZodPipe(OpsLoginBody)) body: z.output<typeof OpsLoginBody>,
    @Req() req: OpsRequest,
  ): Promise<OpsLoginStep> {
    return this.auth.login(body.email, body.password, req.opsIp);
  }

  @Post('setup')
  @OpsPublic()
  @AuthRateLimit()
  @HttpCode(200)
  setup(@Body(new ZodPipe(OpsTicketBody)) body: OpsTicketBody): Promise<OpsSetupInfo> {
    return this.auth.setupStart(body.ticket);
  }

  @Post('setup/confirm')
  @OpsPublic()
  @AuthRateLimit()
  @HttpCode(200)
  async setupConfirm(
    @Body(new ZodPipe(OpsCodeBody)) body: z.output<typeof OpsCodeBody>,
    @Req() req: OpsRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    return this.apply(res, await this.auth.setupConfirm(body.ticket, body.code, req.opsIp));
  }

  @Post('code')
  @OpsPublic()
  @AuthRateLimit()
  @HttpCode(200)
  async code(
    @Body(new ZodPipe(OpsCodeBody)) body: z.output<typeof OpsCodeBody>,
    @Req() req: OpsRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    return this.apply(res, await this.auth.code(body.ticket, body.code, req.opsIp));
  }

  @Post('refresh')
  @OpsPublic()
  @HttpCode(200)
  async refresh(
    @Req() req: OpsRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    try {
      return this.apply(
        res,
        await this.auth.refresh(readOpsCookie(req, OPS_REFRESH_COOKIE), req.opsIp),
      );
    } catch (e) {
      clearOpsCookies(res);
      throw e;
    }
  }

  @Post('logout')
  @HttpCode(200)
  async logout(
    @Req() req: OpsRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true }> {
    await this.auth.logout(req.operator!, req.opsIp);
    clearOpsCookies(res);
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: OpsRequest): OpsMe {
    return this.auth.me(req.operator!);
  }

  private apply(res: Response, s: OpsSession): { ok: true } {
    setOpsCookies(res, s.access, s.refresh, s.refreshMaxAge);
    return { ok: true };
  }
}
