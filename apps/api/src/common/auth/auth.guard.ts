import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service.js';
import { RequestContextStore } from '../context/request-context.js';
import { Errors } from '../http/app-error.js';
import { verifyAccessToken } from './access-token.js';
import { accessCookie, requestSlot } from './account-slots.js';
import { readCookie } from './cookies.js';
import { IS_PUBLIC } from './decorators.js';

/**
 * Login check. Reads the access cookie, verifies it, then confirms against the database that the
 * account is still open and the session (refresh family) has not been ended. So logging out,
 * ending a session or resetting a password cuts access at once, not 15 minutes later.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (
      this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return true;
    }
    const req = context.switchToHttp().getRequest<Request>();
    // Which of this browser's signed-in accounts the request acts as (account-slots.ts).
    const slot = await requestSlot(req, this.prisma);
    const token = readCookie(req, accessCookie(slot));
    const claims = token ? await verifyAccessToken(token) : null;
    if (!claims) throw Errors.unauthenticated();

    const [user, liveSession] = await Promise.all([
      this.prisma.unscoped.user.findUnique({
        where: { id: claims.sub },
        select: {
          id: true,
          fullName: true,
          status: true,
          emailVerifiedAt: true,
          totpEnabledAt: true,
        },
      }),
      this.prisma.unscoped.refreshToken.findFirst({
        where: {
          familyId: claims.sid,
          userId: claims.sub,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      }),
    ]);
    if (!user || user.status !== 'ACTIVE' || !liveSession) throw Errors.unauthenticated();

    const ctx = RequestContextStore.get();
    if (ctx) {
      ctx.user = {
        id: user.id,
        fullName: user.fullName,
        emailVerified: !!user.emailVerifiedAt,
        twoStepEnabled: !!user.totpEnabledAt,
      };
      ctx.sessionId = claims.sid;
      ctx.accountSlot = slot;
    }
    return true;
  }
}
