import { timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { InspectorService } from './inspector.service.js';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Who may open the inspector. It is not a firm feature: firm Admins get no access.
 * - Off: every inspector route is a plain 404.
 * - INSPECTOR_TOKEN set: browser Basic auth, any username, the token as password.
 * - No token: development only, and only from this machine.
 * When login arrives (28 Dec) this moves to an allow-list of user emails.
 */
@Injectable()
export class InspectorAccessGuard implements CanActivate {
  constructor(private readonly inspector: InspectorService) {}

  canActivate(context: ExecutionContext): boolean {
    if (!this.inspector.enabled) throw new NotFoundException();
    const req = context.switchToHttp().getRequest<Request>();
    const { INSPECTOR_TOKEN, NODE_ENV } = env();

    if (INSPECTOR_TOKEN) {
      const header = req.header('authorization') ?? '';
      const password = header.startsWith('Basic ')
        ? Buffer.from(header.slice(6), 'base64').toString().split(':').slice(1).join(':')
        : '';
      const a = Buffer.from(password);
      const b = Buffer.from(INSPECTOR_TOKEN);
      if (a.length === b.length && timingSafeEqual(a, b)) return true;
      context
        .switchToHttp()
        .getResponse<Response>()
        .setHeader('WWW-Authenticate', 'Basic realm="Gaskiya inspector"');
      throw new UnauthorizedException();
    }

    if (NODE_ENV === 'development' && LOOPBACK.has(req.socket.remoteAddress ?? '')) return true;
    throw new NotFoundException();
  }
}
