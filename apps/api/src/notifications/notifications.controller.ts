import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import {
  type ChannelsResponse,
  ClientUpdatesSettingsBody,
  NotificationPreferencesBody,
  type NotificationSettingsResponse,
} from '@gaskiya/shared';
import type { z } from 'zod';
import { Roles } from '../common/auth/decorators.js';
import { ZodPipe } from '../common/http/zod.pipe.js';
import { currentMember } from '../common/context/current-member.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { availableChannels } from './channels.js';
import { NotificationSettingsService } from './notification-settings.service.js';

@Controller('notifications')
export class NotificationsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: NotificationSettingsService,
  ) {}

  /** Settings → Notifications: this person's channels and timing (and the firm's, for Admins). */
  @Get('settings')
  getSettings(): Promise<NotificationSettingsResponse> {
    return this.settings.get();
  }

  @Put('settings')
  saveSettings(
    @Body(new ZodPipe(NotificationPreferencesBody))
    body: z.output<typeof NotificationPreferencesBody>,
  ): Promise<NotificationSettingsResponse> {
    return this.settings.save(body);
  }

  @Put('firm')
  @Roles('ADMIN')
  saveFirm(
    @Body(new ZodPipe(ClientUpdatesSettingsBody)) body: ClientUpdatesSettingsBody,
  ): Promise<NotificationSettingsResponse> {
    return this.settings.saveFirm(body);
  }

  @Get('channels')
  async channels(): Promise<ChannelsResponse> {
    const me = currentMember();
    const m = await this.prisma.db.membership.findFirstOrThrow({
      where: { id: me.membershipId },
      select: { notificationsReviewedAt: true },
    });
    return {
      channels: availableChannels(),
      reviewedAt: m.notificationsReviewedAt?.toISOString() ?? null,
    };
  }

  /** "Looks good" on Settings → Notifications: ticks the onboarding step (decision 1, 2 Jan). */
  @Post('reviewed')
  @HttpCode(204)
  async reviewed(): Promise<void> {
    const me = currentMember();
    await this.prisma.db.membership.update({
      where: { id: me.membershipId },
      data: { notificationsReviewedAt: new Date() },
    });
  }
}
