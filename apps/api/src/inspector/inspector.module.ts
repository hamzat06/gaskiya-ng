import { InjectQueue } from '@nestjs/bullmq';
import { Global, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import type { Queue } from 'bullmq';
import { JobsModule } from '../jobs/jobs.module.js';
import { QUEUES } from '../jobs/queues.js';
import { InspectorAccessGuard } from './inspector-access.guard.js';
import { InspectorExceptionInterceptor } from './inspector-exception.interceptor.js';
import { InspectorJobsWatcher } from './inspector-jobs.watcher.js';
import { InspectorRequestMiddleware } from './inspector-request.middleware.js';
import { InspectorController } from './inspector.controller.js';
import { InspectorService } from './inspector.service.js';

/** Telescope-style developer inspector. See LATER.md "Inspector" for the rules it follows. */
@Global()
@Module({
  imports: [JobsModule],
  controllers: [InspectorController],
  providers: [
    InspectorService,
    InspectorJobsWatcher,
    InspectorAccessGuard,
    InspectorRequestMiddleware,
    { provide: APP_INTERCEPTOR, useClass: InspectorExceptionInterceptor },
  ],
  exports: [InspectorService, InspectorRequestMiddleware],
})
export class InspectorModule implements OnApplicationBootstrap {
  constructor(
    private readonly inspector: InspectorService,
    @InjectQueue(QUEUES.system) private readonly systemQueue: Queue,
  ) {}

  /** Hourly prune of entries older than 48 hours (idempotent scheduler, one per queue). */
  async onApplicationBootstrap() {
    if (!this.inspector.enabled) return;
    await this.systemQueue.upsertJobScheduler(
      'inspector-prune',
      { every: 3600_000 },
      { name: 'inspector-prune', data: {} },
    );
  }
}
