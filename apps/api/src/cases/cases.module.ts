import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { CasesController, CourtsController, TrashController } from './cases.controller.js';
import { CasesService } from './cases.service.js';
import { CourtsService } from './courts.service.js';
import { TrashProcessor } from './trash.processor.js';
import { TrashService } from './trash.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.trash })],
  controllers: [CasesController, CourtsController, TrashController],
  providers: [CasesService, CourtsService, TrashService, TrashProcessor],
  exports: [CasesService],
})
export class CasesModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.trash) private readonly queue: Queue) {}

  /** One scheduler entry (upsert is idempotent): daily at 02:00 Lagos. Tests call purge directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'trash-purge',
      { pattern: '0 2 * * *', tz: 'Africa/Lagos' },
      { name: 'trash-purge', data: {} },
    );
  }
}
