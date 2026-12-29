import { Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

export const UPLOAD_HEADER = 'x-gaskiya-upload';
const UPLOAD_PATHS = [
  /^\/cases\/[0-9a-f-]{36}\/documents\/?$/i,
  /^\/firm\/logo\/?$/,
  /^\/imports\/?$/,
];

/**
 * State-changing requests must be JSON (or empty with no form content type). Plain HTML forms
 * can't send JSON cross-site without a CORS preflight, which closes the classic CSRF route on top
 * of SameSite=Lax cookies.
 */
@Injectable()
export class JsonOnlyMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    if (SAFE.has(req.method)) return next();
    const type = (req.header('content-type') ?? '').toLowerCase();
    const hasBody =
      Number(req.header('content-length') ?? 0) > 0 || req.header('transfer-encoding');
    if (type.startsWith('application/json') || (!type && !hasBody)) return next();
    // Document, logo and import uploads are multipart. They must also carry a custom header, which no plain HTML
    // form can send and which a browser only sends cross-site after a CORS preflight that only
    // Gaskiya's own sites pass.
    if (
      req.method === 'POST' &&
      type.startsWith('multipart/form-data') &&
      req.header(UPLOAD_HEADER) === '1' &&
      UPLOAD_PATHS.some((p) => p.test(req.originalUrl.split('?')[0] ?? ''))
    )
      return next();
    res.status(415).json({
      error: { code: 'VALIDATION', message: 'Send requests as JSON.' },
    });
  }
}
