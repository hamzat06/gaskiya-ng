import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { VirusScanService } from '../documents/virus-scan.service.js';
import { QUEUES } from '../jobs/queues.js';
import { ImportSaveService } from './import-save.service.js';
import { ImportsController } from './imports.controller.js';
import { ImportsProcessor } from './imports.processor.js';
import { ImportsService } from './imports.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.imports })],
  controllers: [ImportsController],
  providers: [ImportsService, ImportSaveService, ImportsProcessor, VirusScanService],
})
export class ImportsModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.imports) private readonly queue: Queue) {}

  /** One scheduler entry (upsert is idempotent). Tests call the sweep directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'imports-sweep',
      { pattern: '30 3 * * *', tz: 'Africa/Lagos' },
      { name: 'sweep', data: {} },
    );
  }
}
