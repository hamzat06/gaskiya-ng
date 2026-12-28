import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  AcceptInviteNewBody,
  type AuthResult,
  CreateInviteBody,
  type InviteInfo,
  type InviteLookupResponse,
  type InvitesResponse,
  type MyInvitesResponse,
  InviteTokenBody,
} from '@gaskiya/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { startBrowserSession } from '../auth/browser-session.js';
import { SessionsService } from '../auth/sessions.service.js';
import { setSlotAccess } from '../common/auth/account-slots.js';
import {
  AllowUnverified,
  AuthRateLimit,
  NoFirm,
  Public,
  RequiresFeature,
  Roles,
} from '../common/auth/decorators.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { InvitesService } from './invites.service.js';

const uuid = new ParseUUIDPipe({ version: '7', errorHttpStatusCode: 404 });

@Controller('invites')
export class InvitesController {
  constructor(
    private readonly invites: InvitesService,
    private readonly sessions: SessionsService,
    private readonly prisma: PrismaService,
  ) {}

  // ───────────── Admins of the subdomain's firm ─────────────

  @Get()
  @Roles('ADMIN')
  list(): Promise<InvitesResponse> {
    return this.invites.list();
  }

  @Post()
  @Roles('ADMIN')
  @RequiresFeature('TEAM')
  create(
    @Body(new ZodPipe(CreateInviteBody)) body: z.output<typeof CreateInviteBody>,
  ): Promise<InviteInfo> {
    return this.invites.create(body);
  }

  @Post(':id/resend')
  @Roles('ADMIN')
  @RequiresFeature('TEAM')
  @HttpCode(200)
  resend(@Param('id', uuid) id: string): Promise<InviteInfo> {
    return this.invites.resend(id);
  }

  @Delete(':id')
  @Roles('ADMIN')
  @HttpCode(204)
  cancel(@Param('id', uuid) id: string): Promise<void> {
    return this.invites.cancel(id);
  }

  // ───────────── The invitee (token in the body, never in a URL the server logs) ─────────────

  @Post('lookup')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  lookup(
    @Body(new ZodPipe(InviteTokenBody)) body: z.output<typeof InviteTokenBody>,
  ): Promise<InviteLookupResponse> {
    return this.invites.lookup(body.token);
  }

  @Post('accept-new')
  @Public()
  @AuthRateLimit()
  @HttpCode(200)
  async acceptNew(
    @Body(new ZodPipe(AcceptInviteNewBody)) body: z.output<typeof AcceptInviteNewBody>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const { result, session } = await this.invites.acceptNew(
      body.token,
      body.fullName,
      body.password,
      {
        ip: req.ip,
        userAgent: req.header('user-agent'),
      },
    );
    const account = await startBrowserSession(this.sessions, this.prisma, req, res, session);
    return account ? { ...result, account } : result;
  }

  /** Logged in (verified or not: the link proves the inbox), no firm needed yet. */
  @Post('accept')
  @NoFirm()
  @AllowUnverified()
  @AuthRateLimit()
  @HttpCode(200)
  async accept(
    @Body(new ZodPipe(InviteTokenBody)) body: z.output<typeof InviteTokenBody>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const ctx = RequestContextStore.get()!;
    const { result, access } = await this.invites.acceptExisting(
      { token: body.token },
      ctx.user!.id,
      ctx.sessionId!,
    );
    const account = RequestContextStore.get()!.accountSlot ?? 0;
    setSlotAccess(res, account, access);
    return account ? { ...result, account } : result;
  }

  // ───────────── The signed-in person's own invites (firm switcher) ─────────────

  /** Pending invites to my verified email. Any firm address, or none. */
  @Get('mine')
  @NoFirm()
  mine(): Promise<MyInvitesResponse> {
    return this.invites.mine(RequestContextStore.get()!.user!.id);
  }

  /** Join from "Invites for you". Verified email required (the default guard). */
  @Post(':id/join')
  @NoFirm()
  @AuthRateLimit()
  @HttpCode(200)
  async join(
    @Param('id', uuid) id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthResult> {
    const ctx = RequestContextStore.get()!;
    const { result, access } = await this.invites.acceptExisting(
      { id },
      ctx.user!.id,
      ctx.sessionId!,
    );
    const account = ctx.accountSlot ?? 0;
    setSlotAccess(res, account, access);
    return account ? { ...result, account } : result;
  }
}
