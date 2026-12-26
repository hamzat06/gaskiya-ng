import { randomUUID } from 'node:crypto';
import { Injectable, type NestMiddleware } from '@nestjs/common';
import { parseFirmSlug } from '@gaskiya/shared';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextStore } from './request-context.js';

/**
 * Opens the per-request context. The firm slug comes from the `x-firm-slug` header the web app
 * sends (the API lives on api.gaskiya.ng, so its own Host never carries the slug), falling back to
 * the Origin header. Either way it is only a hint: guards must confirm the membership before
 * `context.firm` is set.
 */
@Injectable()
export class RequestContextMiddleware implements NestMiddleware {
  private readonly baseDomain = process.env.APP_BASE_DOMAIN ?? 'gaskiya.ng';

  use(req: Request, res: Response, next: NextFunction): void {
    const requestId = (req.header('x-request-id') ?? '').slice(0, 64) || randomUUID();
    res.setHeader('x-request-id', requestId);

    RequestContextStore.run(
      {
        requestId,
        ip: req.ip,
        userAgent: req.header('user-agent')?.slice(0, 512),
        subdomainSlug: this.slugFrom(req),
        actor: 'user',
      },
      next,
    );
  }

  private slugFrom(req: Request): string | null {
    const header = req.header('x-firm-slug');
    if (header) return /^[a-z0-9-]{1,63}$/.test(header) ? header : null;
    const origin = req.header('origin');
    if (!origin) return null;
    try {
      return parseFirmSlug(new URL(origin).host, this.baseDomain);
    } catch {
      return null;
    }
  }
}
