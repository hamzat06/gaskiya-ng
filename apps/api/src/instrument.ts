// Loaded before anything else in main.ts so Sentry can instrument Nest, Express and pg.
import * as Sentry from '@sentry/nestjs';
import { env } from './config/env.js';

const { SENTRY_DSN, SENTRY_ENVIRONMENT, NODE_ENV, RAILWAY_GIT_COMMIT_SHA } = env();

if (SENTRY_DSN) {
  Sentry.init({
    dsn: SENTRY_DSN,
    environment: SENTRY_ENVIRONMENT ?? NODE_ENV,
    release: RAILWAY_GIT_COMMIT_SHA,
    // Sentry 11 collects bodies, cookies, headers and query params by default. Gaskiya sends none.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    },
    tracesSampleRate: NODE_ENV === 'production' ? 0.1 : 1.0,
    // Client data must never leave in an error report: drop bodies, cookies, auth headers and
    // query strings (they can carry tokens such as invite links).
    beforeSend(event) {
      if (event.request) {
        delete event.request.data;
        delete event.request.cookies;
        delete event.request.query_string;
        if (event.request.headers) {
          for (const h of Object.keys(event.request.headers)) {
            if (/^(cookie|authorization|x-api-key|set-cookie)$/i.test(h))
              delete event.request.headers[h];
          }
        }
      }
      return event;
    },
    beforeBreadcrumb(crumb) {
      // Query breadcrumbs can contain bound values; keep the type, drop the text.
      if (crumb.category === 'query' || crumb.category?.startsWith('db'))
        return { ...crumb, message: undefined, data: undefined };
      return crumb;
    },
  });
}
