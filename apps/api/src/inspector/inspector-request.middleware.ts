import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { RequestContextStore } from '../common/context/request-context.js';
import { InspectorService } from './inspector.service.js';
import { pickSafeHeaders, safePath } from './redact.js';

const SKIP = /^\/(inspector|health)(\/|$)/;

/** Records each HTTP request: method, path, route, status, timing, who. Never bodies or cookies. */
@Injectable()
export class InspectorRequestMiddleware implements NestMiddleware {
  constructor(private readonly inspector: InspectorService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    if (!this.inspector.enabled || SKIP.test(safePath(req.originalUrl))) return next();
    const started = performance.now();
    // The same object the guards fill in later (user, firm), so read it at the end.
    const ctx = RequestContextStore.get();

    res.on('finish', () => {
      const path = safePath(req.originalUrl);
      const route = (req.route as { path?: string } | undefined)?.path;
      this.inspector.record({
        type: 'REQUEST',
        summary: `${req.method} ${path}`,
        status: String(res.statusCode),
        durationMs: Math.round((performance.now() - started) * 10) / 10,
        batchId: ctx?.requestId ?? null,
        firmId: ctx?.firm?.id ?? null,
        userId: ctx?.user?.id ?? null,
        content: {
          method: req.method,
          path,
          route: route ?? null,
          status: res.statusCode,
          ip: req.ip,
          slug: ctx?.subdomainSlug ?? null,
          role: ctx?.membership?.role ?? null,
          requestHeaders: pickSafeHeaders(req.headers),
          responseSize: res.getHeader('content-length') ?? null,
        },
      });
    });
    next();
  }
}
