import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { MetricsProcessor } from './metrics.processor.js';
import { MetricsService } from './metrics.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.metrics })],
  providers: [MetricsService, MetricsProcessor],
  exports: [MetricsService],
})
export class MetricsModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.metrics) private readonly queue: Queue) {}

  /** Daily at 00:15 Lagos, for the day just ended. Tests call snapshot() directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'metrics-snapshot',
      { pattern: '15 0 * * *', tz: 'Africa/Lagos' },
      { name: 'metrics-snapshot', data: {} },
    );
  }
}
