import { Controller, Get } from '@nestjs/common';
import type { CurrentFirmResponse } from '@gaskiya/shared';
import { RequestContextStore } from '../common/context/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';

@Controller('firms')
export class FirmsController {
  constructor(private readonly prisma: PrismaService) {}

  /** The subdomain's firm, for the app shell. Firm-scoped: only reachable by its members. */
  @Get('current')
  async current(): Promise<CurrentFirmResponse> {
    const ctx = RequestContextStore.get()!;
    const firm = await this.prisma.db.firm.findFirstOrThrow({});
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
      onboardingCompleted: firm.onboardingCompleted,
      membership: ctx.membership!,
    };
  }
}
