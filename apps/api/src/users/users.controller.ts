import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import {
  type BackupCodesResponse,
  ChangeEmailBody,
  ChangePasswordBody,
  ConfirmEmailChangeBody,
  CloseAccountBody,
  DisableTwoStepBody,
  EnableTwoStepBody,
  type MeResponse,
  NewBackupCodesBody,
  type SessionsResponse,
  type TrustedDevicesResponse,
  type TwoStepSetupResponse,
  type TwoStepStatus,
  UpdateProfileBody,
} from '@gaskiya/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import {
  clearSessionCookies,
  clearTrustCookie,
  readCookie,
  TRUST_COOKIE,
} from '../common/auth/cookies.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { AccountService } from './account.service.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { AuthRateLimit, NoFirm } from '../common/auth/decorators.js';
import { Errors } from '../common/http/app-error.js';
import { openToMember, SessionsService } from '../auth/sessions.service.js';
import { TwoStepService } from '../auth/two-step.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { describeDevice } from './device.js';

/** Account-level routes: no firm subdomain needed. */
@Controller('me')
@NoFirm()
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
    private readonly account: AccountService,
    private readonly twoStep: TwoStepService,
  ) {}

  // ── Two-step login (Settings → Your account, and the step after sign-up) ──

  @Get('two-step')
  twoStepStatus(): Promise<TwoStepStatus> {
    return this.twoStep.status(RequestContextStore.get()!.user!.id);
  }

  @Post('two-step/setup')
  @AuthRateLimit()
  @HttpCode(200)
  twoStepSetup(): Promise<TwoStepSetupResponse> {
    return this.twoStep.setup(RequestContextStore.get()!.user!.id);
  }

  @Post('two-step/enable')
  @AuthRateLimit()
  @HttpCode(200)
  twoStepEnable(
    @Body(new ZodPipe(EnableTwoStepBody)) body: z.output<typeof EnableTwoStepBody>,
  ): Promise<BackupCodesResponse> {
    const ctx = RequestContextStore.get()!;
    return this.twoStep.enable(ctx.user!.id, ctx.sessionId!, body.code);
  }

  @Post('two-step/disable')
  @AuthRateLimit()
  @HttpCode(204)
  async twoStepDisable(
    @Body(new ZodPipe(DisableTwoStepBody)) body: z.output<typeof DisableTwoStepBody>,
  ): Promise<void> {
    await this.twoStep.disable(RequestContextStore.get()!.user!.id, body.password, body.code);
  }

  @Post('two-step/backup-codes')
  @AuthRateLimit()
  @HttpCode(200)
  newBackupCodes(
    @Body(new ZodPipe(NewBackupCodesBody)) body: z.output<typeof NewBackupCodesBody>,
  ): Promise<BackupCodesResponse> {
    return this.twoStep.newBackupCodes(RequestContextStore.get()!.user!.id, body.password);
  }

  /** Asks for the password again. Logs out everywhere. */
  @Post('close')
  @AuthRateLimit()
  @HttpCode(204)
  async close(
    @Body(new ZodPipe(CloseAccountBody)) body: z.output<typeof CloseAccountBody>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.account.close(RequestContextStore.get()!.user!.id, body.password);
    clearSessionCookies(res);
  }

  @Put()
  @HttpCode(204)
  async updateProfile(
    @Body(new ZodPipe(UpdateProfileBody)) body: z.output<typeof UpdateProfileBody>,
  ): Promise<void> {
    await this.account.updateProfile(RequestContextStore.get()!.user!.id, body);
  }

  // ── Changing the sign-in email (a code to the new address) ──

  @Post('email')
  @AuthRateLimit()
  @HttpCode(204)
  async requestEmailChange(
    @Body(new ZodPipe(ChangeEmailBody)) body: z.output<typeof ChangeEmailBody>,
  ): Promise<void> {
    await this.account.requestEmailChange(RequestContextStore.get()!.user!.id, body);
  }

  @Post('email/confirm')
  @AuthRateLimit()
  async confirmEmailChange(
    @Body(new ZodPipe(ConfirmEmailChangeBody)) body: z.output<typeof ConfirmEmailChangeBody>,
  ): Promise<{ email: string }> {
    const ctx = RequestContextStore.get()!;
    return { email: await this.account.confirmEmailChange(ctx.user!.id, ctx.sessionId, body.code) };
  }

  @Post('password')
  @AuthRateLimit()
  @HttpCode(204)
  async changePassword(
    @Body(new ZodPipe(ChangePasswordBody)) body: z.output<typeof ChangePasswordBody>,
  ): Promise<void> {
    const ctx = RequestContextStore.get()!;
    await this.account.changePassword(ctx.user!.id, ctx.sessionId, body);
  }

  @Get()
  async me(): Promise<MeResponse> {
    const ctx = RequestContextStore.get()!;
    // Unscoped on purpose: listing the user's own firms crosses firms by design.
    const user = await this.prisma.unscoped.user.findUniqueOrThrow({
      where: { id: ctx.user!.id },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        emailVerifiedAt: true,
        totpEnabledAt: true,
        twoStepResetAt: true,
        memberships: {
          // A closed firm stays listed (marked) only for its Admins, who can reopen it.
          where: openToMember,
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            role: true,
            firm: {
              select: {
                id: true,
                name: true,
                slug: true,
                logoUrl: true,
                brandColour: true,
                closedAt: true,
              },
            },
          },
        },
      },
    });
    const session = await this.prisma.unscoped.refreshToken.findFirst({
      where: { familyId: ctx.sessionId, revokedAt: null },
      select: { activeFirmId: true },
    });
    return {
      user: {
        id: user.id,
        email: user.email ?? '',
        fullName: user.fullName,
        phone: user.phone,
        emailVerified: !!user.emailVerifiedAt,
        twoStepEnabled: !!user.totpEnabledAt,
        twoStepWasReset: !!user.twoStepResetAt && !user.totpEnabledAt,
      },
      firms: user.memberships.map((m) => ({
        firmId: m.firm.id,
        membershipId: m.id,
        name: m.firm.name,
        slug: m.firm.slug,
        role: m.role,
        logoUrl: m.firm.logoUrl,
        brandColour: m.firm.brandColour,
        closed: !!m.firm.closedAt,
      })),
      activeFirmId: session?.activeFirmId ?? null,
    };
  }

  @Get('sessions')
  async list(): Promise<SessionsResponse> {
    const ctx = RequestContextStore.get()!;
    const rows = await this.sessions.list(ctx.user!.id);
    return {
      sessions: rows.map((r) => ({
        id: r.id,
        current: r.id === ctx.sessionId,
        device: describeDevice(r.userAgent),
        ip: r.ip,
        createdAt: r.createdAt.toISOString(),
        lastUsedAt: r.lastUsedAt.toISOString(),
      })),
    };
  }

  // ── Trusted devices (skip the two-step code for 30 days) ──

  @Get('trusted-devices')
  async trustedDevices(@Req() req: Request): Promise<TrustedDevicesResponse> {
    const ctx = RequestContextStore.get()!;
    const rows = await this.twoStep.trustedDevices(ctx.user!.id, readCookie(req, TRUST_COOKIE));
    return {
      devices: rows.map((r) => ({
        id: r.id,
        current: r.current,
        device: describeDevice(r.userAgent),
        createdAt: r.createdAt.toISOString(),
        expiresAt: r.expiresAt.toISOString(),
      })),
    };
  }

  /** Forget one device. If it is this browser, its cookie goes too. */
  @Delete('trusted-devices/:id')
  @HttpCode(204)
  async forgetDevice(
    @Param('id') id: string,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw Errors.notFound();
    const ctx = RequestContextStore.get()!;
    const mine = await this.twoStep.trustedDevices(ctx.user!.id, readCookie(req, TRUST_COOKIE));
    if (!(await this.twoStep.forget(ctx.user!.id, id))) throw Errors.notFound();
    if (mine.find((d) => d.id === id)?.current) clearTrustCookie(res);
  }

  @Delete('trusted-devices')
  @HttpCode(204)
  async forgetAllDevices(@Res({ passthrough: true }) res: Response): Promise<void> {
    await this.twoStep.forget(RequestContextStore.get()!.user!.id);
    clearTrustCookie(res);
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  async end(@Param('id') id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw Errors.notFound();
    const ctx = RequestContextStore.get()!;
    if (!(await this.sessions.endSession(ctx.user!.id, id))) throw Errors.notFound();
  }
}
