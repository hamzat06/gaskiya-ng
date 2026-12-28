import {
  applyDecorators,
  type CanActivate,
  Controller,
  type ExecutionContext,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IS_PUBLIC } from '../common/auth/decorators.js';
import { RequestContextStore } from '../common/context/request-context.js';
import { Errors } from '../common/http/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { fromConsole, OPS_ACCESS_COOKIE, opsClientIp, readOpsCookie } from './ops-http.js';
import { verifyOpsAccess } from './ops-tokens.js';

export interface Operator {
  id: string;
  name: string;
  email: string;
  /** Refresh family: this sign-in. */
  sid: string;
}

export type OpsRequest = Request & { operator?: Operator; opsIp?: string };

const OPS_PUBLIC = 'gaskiya:ops-public';

/** Sign-in routes of the console: no operator session yet (still console-only). */
export const OpsPublic = () => SetMetadata(OPS_PUBLIC, true);

/**
 * A console controller under /ops. The firm guards stand aside (they would read firm cookies);
 * OpsGuard takes over: console-only, then the operator's own session.
 */
export const OpsController = (path: string) =>
  applyDecorators(Controller(`ops/${path}`), SetMetadata(IS_PUBLIC, true), UseGuards(OpsGuard));

@Injectable()
export class OpsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<OpsRequest>();
    // Only the console's proxy reaches /ops. Anything else sees nothing here.
    if (!fromConsole(req)) throw Errors.notFound();
    req.opsIp = opsClientIp(req);
    const ctx = RequestContextStore.get();
    if (ctx) ctx.ip = req.opsIp;

    if (
      this.reflector.getAllAndOverride<boolean>(OPS_PUBLIC, [
        context.getHandler(),
        context.getClass(),
      ])
    )
      return true;

    const token = readOpsCookie(req, OPS_ACCESS_COOKIE);
    const claims = token ? await verifyOpsAccess(token) : null;
    if (!claims) throw Errors.unauthenticated();
    const [op, live] = await Promise.all([
      this.prisma.unscoped.operatorUser.findUnique({
        where: { id: claims.sub },
        select: { id: true, name: true, email: true, totpEnabledAt: true, disabledAt: true },
      }),
      this.prisma.unscoped.operatorRefreshToken.findFirst({
        where: {
          familyId: claims.sid,
          operatorId: claims.sub,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      }),
    ]);
    if (!op || op.disabledAt || !op.totpEnabledAt || !live) throw Errors.unauthenticated();
    req.operator = { id: op.id, name: op.name, email: op.email, sid: claims.sid };
    return true;
  }
}
