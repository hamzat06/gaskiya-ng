import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { SentryModule } from '@sentry/nestjs/setup';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { BackupsModule } from './backups/backups.module.js';
import { BillingModule } from './billing/billing.module.js';
import { CaseLinksModule } from './case-links/case-links.module.js';
import { CasesModule } from './cases/cases.module.js';
import { ClientsModule } from './clients/clients.module.js';
import { AuthGuard } from './common/auth/auth.guard.js';
import { RolesGuard } from './common/auth/roles.guard.js';
import { MembershipGuard } from './common/auth/membership.guard.js';
import { PlanGuard } from './common/auth/plan.guard.js';
import { SubscriptionGuard } from './common/auth/subscription.guard.js';
import { VerifiedGuard } from './common/auth/verified.guard.js';
import { RequestContextMiddleware } from './common/context/request-context.middleware.js';
import { ApiExceptionFilter } from './common/http/api-exception.filter.js';
import { JsonOnlyMiddleware } from './common/http/json-only.middleware.js';
import { FirmsModule } from './firms/firms.module.js';
import { DocumentsModule } from './documents/documents.module.js';
import { SearchModule } from './search/search.module.js';
import { HealthModule } from './health/health.module.js';
import { HearingsModule } from './hearings/hearings.module.js';
import { InspectorRequestMiddleware } from './inspector/inspector-request.middleware.js';
import { ImportsModule } from './imports/imports.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { InspectorModule } from './inspector/inspector.module.js';
import { InvitesModule } from './invites/invites.module.js';
import { InvoicesModule } from './invoices/invoices.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { MembershipsModule } from './memberships/memberships.module.js';
import { MetricsModule } from './metrics/metrics.module.js';
import { NotesModule } from './notes/notes.module.js';
import { opsEnabled } from './config/env.js';
import { OpsModule } from './ops/ops.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { StorageModule } from './storage/storage.module.js';
import { UsersModule } from './users/users.module.js';
import { throttleLimit, throttleTracker } from './common/http/throttle.js';

@Module({
  imports: [
    SentryModule.forRoot(),
    // 300 a minute per signed-in person; 60 per address otherwise; 10 on auth routes
    // (@AuthRateLimit). See common/http/throttle.ts.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: throttleLimit }],
      getTracker: throttleTracker,
    }),
    PrismaModule,
    RedisModule,
    JobsModule,
    InspectorModule,
    NotificationsModule,
    StorageModule,
    HealthModule,
    AuthModule,
    AuditModule,
    UsersModule,
    FirmsModule,
    MembershipsModule,
    InvitesModule,
    ClientsModule,
    CasesModule,
    HearingsModule,
    NotesModule,
    DocumentsModule,
    SearchModule,
    BillingModule,
    InvoicesModule,
    ImportsModule,
    ExportsModule,
    AnalyticsModule,
    MetricsModule,
    CaseLinksModule,
    BackupsModule,
    // The operator console API exists only where OPS_ENABLED=true (the ops-api deployment).
    ...(opsEnabled() ? [OpsModule] : []),
  ],
  providers: [
    // Global guards run in this order (CLAUDE.md): throttle -> auth -> email verified ->
    // membership -> subscription -> plan -> role.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: VerifiedGuard },
    { provide: APP_GUARD, useClass: MembershipGuard },
    { provide: APP_GUARD, useClass: SubscriptionGuard },
    { provide: APP_GUARD, useClass: PlanGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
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
