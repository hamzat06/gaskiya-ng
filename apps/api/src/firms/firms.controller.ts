import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Post,
  Put,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  CloseFirmBody,
  FirmTwoStepBody,
  ReopenFirmBody,
  type CurrentFirmResponse,
  type FirmProfile,
  MAX_LOGO_BYTES,
  type OnboardingResponse,
  UpdateFirmBody,
} from '@gaskiya/shared';
import { trialStorageShortfall, usedBytes } from '../documents/storage-limits.js';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import {
  AllowClosedFirm,
  AllowWhenExpired,
  AuthRateLimit,
  Public,
  Roles,
} from '../common/auth/decorators.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { LogoUploadErrorInterceptor } from '../documents/upload-error.interceptor.js';
import { invoiceAccess } from '../invoices/invoice-access.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { FirmClosureService } from './firm-closure.service.js';
import { FirmSettingsService, type LogoFile } from './firm-settings.service.js';

@Controller()
export class FirmsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: FirmSettingsService,
    private readonly closure: FirmClosureService,
  ) {}

  /** The subdomain's firm, for the app shell. Firm-scoped: only reachable by its members. */
  @Get('firms/current')
  @AllowClosedFirm()
  async current(): Promise<CurrentFirmResponse> {
    const ctx = RequestContextStore.get()!;
    const firm = await this.prisma.db.firm.findFirstOrThrow({
      include: { subscription: { select: { currentPeriodEnd: true, graceUntil: true } } },
    });
    return {
      id: firm.id,
      name: firm.name,
      slug: firm.slug,
      logoUrl: firm.logoUrl,
      brandColour: firm.brandColour,
      signupType: firm.signupType,
      plan: firm.plan,
      subscriptionStatus: firm.subscriptionStatus,
      trialEndsAt: firm.trialEndsAt.toISOString(),
      currentPeriodEnd: firm.subscription?.currentPeriodEnd?.toISOString() ?? null,
      graceUntil: firm.subscription?.graceUntil?.toISOString() ?? null,
      trialStorage:
        ctx.membership!.role === 'ADMIN' && firm.subscriptionStatus === 'TRIAL'
          ? trialStorageShortfall(firm, await usedBytes(this.prisma.db))
          : null,
      onboardingCompleted: firm.onboardingCompleted,
      requireTwoStep: firm.requireTwoStep,
      membership: ctx.membership!,
      invoiceAccess: invoiceAccess(
        ctx.membership!,
        firm,
        await this.prisma.db.membership.findFirstOrThrow({
          where: { id: ctx.membership!.id },
          select: { billingAccess: true },
        }),
      ),
      closed:
        firm.closedAt && firm.purgeAfter
          ? {
              closedAt: firm.closedAt.toISOString(),
              closedByName: firm.closedByName,
              purgeAfter: firm.purgeAfter.toISOString(),
            }
          : null,
    };
  }

  // ── Closing the firm (Admins; the password and the firm's name, typed) ──

  /** Also when the plan has ended: closing must never need paying first. */
  @Post('firm/close')
  @Roles('ADMIN')
  @AllowWhenExpired()
  @AuthRateLimit()
  @HttpCode(204)
  async close(
    @Body(new ZodPipe(CloseFirmBody)) body: z.output<typeof CloseFirmBody>,
  ): Promise<void> {
    await this.closure.close(body);
  }

  @Post('firm/reopen')
  @Roles('ADMIN')
  @AllowClosedFirm()
  @AllowWhenExpired()
  @AuthRateLimit()
  @HttpCode(204)
  async reopen(
    @Body(new ZodPipe(ReopenFirmBody)) body: z.output<typeof ReopenFirmBody>,
  ): Promise<void> {
    await this.closure.reopen(body);
  }

  // ── Settings → Firm (SPEC roles: Admins only) ──

  @Get('firm')
  @Roles('ADMIN')
  profile(): Promise<FirmProfile> {
    return this.settings.profile();
  }

  @Put('firm')
  @Roles('ADMIN')
  update(
    @Body(new ZodPipe(UpdateFirmBody)) body: z.output<typeof UpdateFirmBody>,
  ): Promise<FirmProfile> {
    return this.settings.update(body);
  }

  /** Two-step login for every member. The Admin must have it on first. */
  @Put('firm/two-step')
  @Roles('ADMIN')
  @HttpCode(204)
  requireTwoStep(
    @Body(new ZodPipe(FirmTwoStepBody)) body: z.output<typeof FirmTwoStepBody>,
  ): Promise<void> {
    return this.settings.requireTwoStep(body.required);
  }

  @Post('firm/logo')
  @Roles('ADMIN')
  @UseInterceptors(
    LogoUploadErrorInterceptor,
    FileInterceptor('file', { limits: { fileSize: MAX_LOGO_BYTES + 1, files: 1, fields: 0 } }),
  )
  setLogo(@UploadedFile() file: LogoFile | undefined): Promise<FirmProfile> {
    return this.settings.setLogo(file);
  }

  @Delete('firm/logo')
  @Roles('ADMIN')
  removeLogo(): Promise<FirmProfile> {
    return this.settings.removeLogo();
  }

  /** Logos aren't confidential (decision 4, 2 Jan); each upload gets a new path, so cache it. */
  @Public()
  @Get('logos/:firmId/:file')
  async logo(@Req() req: Request, @Res() res: Response): Promise<void> {
    const found = await this.settings.readLogo(req.path);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!found) {
      res.status(404).type('text/plain; charset=utf-8').send('Not found.');
      return;
    }
    res.setHeader('Content-Type', found.mime);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.status(200).end(found.body);
  }

  // ── Onboarding checklist (Admins, decision 3, 2 Jan) ──

  @Get('onboarding')
  @Roles('ADMIN')
  onboarding(): Promise<OnboardingResponse> {
    return this.settings.onboarding();
  }

  /** Dismissing the checklist sets `onboarding_completed` (SPEC). */
  @Post('onboarding/dismiss')
  @Roles('ADMIN')
  @HttpCode(204)
  dismiss(): Promise<void> {
    return this.settings.complete();
  }
}
