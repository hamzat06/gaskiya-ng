import { Controller, Get } from '@nestjs/common';
import { type FoundingPlacesResponse, MAX_FOUNDING_FIRMS } from '@gaskiya/shared';
import { NoFirm, Public } from '../common/auth/decorators.js';
import { env } from '../config/env.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * The founding band on the public pricing page (decided 29 Dec 2026): only the number of places
 * left, and only while FOUNDING_OFFER_PUBLIC is "true". Nothing about which firms hold them.
 */
@Controller('public')
@Public()
@NoFirm()
export class FoundingPlacesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('founding-places')
  async places(): Promise<FoundingPlacesResponse> {
    if (env().FOUNDING_OFFER_PUBLIC !== 'true') return { placesLeft: null };
    // Unscoped on purpose: a platform-wide count, no firm data leaves this method.
    const used = await this.prisma.unscoped.firm.count({ where: { isFoundingMember: true } });
    return { placesLeft: Math.max(0, MAX_FOUNDING_FIRMS - used) };
  }
}
