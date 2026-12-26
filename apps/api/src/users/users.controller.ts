import { Controller, Delete, Get, HttpCode, Param } from '@nestjs/common';
import type { MeResponse, SessionsResponse } from '@gaskiya/shared';
import { RequestContextStore } from '../common/context/request-context.js';
import { NoFirm } from '../common/auth/decorators.js';
import { Errors } from '../common/http/app-error.js';
import { SessionsService } from '../auth/sessions.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { describeDevice } from './device.js';

/** Account-level routes: no firm subdomain needed. */
@Controller('me')
@NoFirm()
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sessions: SessionsService,
  ) {}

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
        memberships: {
          where: { status: 'ACTIVE' },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            role: true,
            firm: {
              select: { id: true, name: true, slug: true, logoUrl: true, brandColour: true },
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
      },
      firms: user.memberships.map((m) => ({
        firmId: m.firm.id,
        membershipId: m.id,
        name: m.firm.name,
        slug: m.firm.slug,
        role: m.role,
        logoUrl: m.firm.logoUrl,
        brandColour: m.firm.brandColour,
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

  @Delete('sessions/:id')
  @HttpCode(204)
  async end(@Param('id') id: string): Promise<void> {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw Errors.notFound();
    const ctx = RequestContextStore.get()!;
    if (!(await this.sessions.endSession(ctx.user!.id, id))) throw Errors.notFound();
  }
}
