import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsProcessor } from './documents.processor.js';
import { DocumentsService } from './documents.service.js';
import { FilesController } from './files.controller.js';
import { VirusScanService } from './virus-scan.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.documents })],
  controllers: [DocumentsController, FilesController],
  providers: [DocumentsService, DocumentsProcessor, VirusScanService],
})
export class DocumentsModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.documents) private readonly queue: Queue) {}

  /** Upserts, so restarts never duplicate the entry. Tests call the processor directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test' || env().VIRUS_SCAN_DRIVER !== 'clamav') return;
    await this.queue.upsertJobScheduler(
      'scan-sweep',
      { every: 15 * 60_000 },
      { name: 'scan-sweep', data: {} },
    );
  }
}
