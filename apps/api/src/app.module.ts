import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { SentryGlobalFilter, SentryModule } from '@sentry/nestjs/setup';
import { RequestContextMiddleware } from './common/context/request-context.middleware.js';
import { HealthModule } from './health/health.module.js';
import { InspectorRequestMiddleware } from './inspector/inspector-request.middleware.js';
import { InspectorModule } from './inspector/inspector.module.js';
import { JobsModule } from './jobs/jobs.module.js';
import { PrismaModule } from './prisma/prisma.module.js';

@Module({
  imports: [SentryModule.forRoot(), PrismaModule, JobsModule, InspectorModule, HealthModule],
  providers: [{ provide: APP_FILTER, useClass: SentryGlobalFilter }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    // Order matters: the inspector reads the context the first middleware opens.
    consumer.apply(RequestContextMiddleware, InspectorRequestMiddleware).forRoutes('*path');
  }
}
