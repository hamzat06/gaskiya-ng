import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';

/** Shared by main.ts and the tests, so tests run the same HTTP setup as production. */
export function configureApp(app: INestApplication): void {
  const express = app.getHttpAdapter().getInstance() as { set(k: string, v: unknown): void };
  // Railway sits behind one proxy hop; needed for the real client IP (rate limits, sessions).
  express.set('trust proxy', 1);
  express.set('x-powered-by', false);
  app.use(cookieParser());

  const allowed = new RegExp(env().WEB_ORIGIN_PATTERN);
  app.enableCors({
    origin: (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) =>
      cb(null, !origin || allowed.test(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
    allowedHeaders: [
      'content-type',
      'x-firm-slug',
      'x-request-id',
      'x-gaskiya-upload',
      'x-gsk-account',
      'x-gsk-add-account',
      'x-gsk-as',
    ],
    exposedHeaders: ['x-request-id'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
}
