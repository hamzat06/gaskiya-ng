import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { ChannelsResponse } from '@gaskiya/shared';
import { currentMember } from '../common/context/current-member.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { availableChannels } from './channels.js';

@Controller('notifications')
export class NotificationsController {
  constructor(private readonly prisma: PrismaService) {}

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
