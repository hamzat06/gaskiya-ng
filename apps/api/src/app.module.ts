import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { SentryModule } from '@sentry/nestjs/setup';
import { AuthModule } from './auth/auth.module.js';
import { AuthGuard } from './common/auth/auth.guard.js';
import { MembershipGuard } from './common/auth/membership.guard.js';
import { VerifiedGuard } from './common/auth/verified.guard.js';
import { RequestContextMiddleware } from './common/context/request-context.middleware.js';
import { ApiExceptionFilter } from './common/http/api-exception.filter.js';
import { JsonOnlyMiddleware } from './common/http/json-only.middleware.js';
import { FirmsModule } from './firms/firms.module.js';
import { HealthModule } from './health/health.module.js';
import { InspectorRequestMiddleware } from './inspector/inspector-request.middleware.js';
import { InspectorModule } from './inspector/inspector.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { UsersModule } from './users/users.module.js';

@Module({
  imports: [
    SentryModule.forRoot(),
    // Everything else: 60 requests a minute per IP. Auth routes lower it to 10 (@AuthRateLimit).
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 60 }]),
    PrismaModule,
    RedisModule,
    JobsModule,
    InspectorModule,
    NotificationsModule,
    HealthModule,
    AuthModule,
    UsersModule,
    FirmsModule,
  ],
  providers: [
    // Global guards run in this order (CLAUDE.md): throttle -> auth -> email verified ->
    // membership. Subscription, plan and role guards join on the rows that need them.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: VerifiedGuard },
    { provide: APP_GUARD, useClass: MembershipGuard },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Order matters: the inspector reads the context the first middleware opens.
    consumer
      .apply(RequestContextMiddleware, InspectorRequestMiddleware, JsonOnlyMiddleware)
      .forRoutes('*path');
  }
}
