import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { AuthModule } from '../auth/auth.module.js';
import { BillingModule } from '../billing/billing.module.js';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { FirmClosureProcessor, LOGOS_TO_PNG_JOB } from './firm-closure.processor.js';
import { FirmClosureService } from './firm-closure.service.js';
import { FirmSettingsService } from './firm-settings.service.js';
import { FirmsController } from './firms.controller.js';

@Module({
  imports: [AuthModule, BillingModule, BullModule.registerQueue({ name: QUEUES.firms })],
  controllers: [FirmsController],
  providers: [FirmSettingsService, FirmClosureService, FirmClosureProcessor],
})
export class FirmsModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.firms) private readonly queue: Queue) {}

  /** One scheduler entry (upsert is idempotent), after the trash purge. Tests call purgeDue directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'firm-purge',
      { pattern: '30 2 * * *', tz: 'Africa/Lagos' },
      { name: 'firm-purge', data: {} },
    );
    // Logos stored before uploads became PNG (28 Dec 2026). Finds nothing once they're done.
    await this.queue.add(LOGOS_TO_PNG_JOB, {}, { jobId: LOGOS_TO_PNG_JOB });
  }
}
