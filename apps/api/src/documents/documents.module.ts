import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsProcessor } from './documents.processor.js';
import { DocumentsService } from './documents.service.js';
import { FilesController } from './files.controller.js';
import { StorageJobsService } from './storage-jobs.service.js';
import { StorageProcessor } from './storage.processor.js';
import { VirusScanService } from './virus-scan.service.js';

/**
 * Storage jobs, Lagos time: the weekly 95% reminder (Monday 09:00), the trial-end storage check
 * (daily 09:00) and the storage check against the database (Sunday 03:30).
 */
const STORAGE_SCHEDULES: [string, string][] = [
  ['storage-full-reminder', '0 9 * * 1'],
  ['storage-trial-check', '0 9 * * *'],
  ['storage-reconcile', '30 3 * * 0'],
];

@Module({
  // The storage queue comes from the global StorageModule.
  imports: [BullModule.registerQueue({ name: QUEUES.documents })],
  controllers: [DocumentsController, FilesController],
  providers: [
    DocumentsService,
    DocumentsProcessor,
    VirusScanService,
    StorageJobsService,
    StorageProcessor,
  ],
  exports: [StorageJobsService],
})
export class DocumentsModule implements OnApplicationBootstrap {
  constructor(
    @InjectQueue(QUEUES.documents) private readonly queue: Queue,
    @InjectQueue(QUEUES.storage) private readonly storageQueue: Queue,
  ) {}

  /** Upserts, so restarts never duplicate the entry. Tests call the jobs directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    for (const [name, pattern] of STORAGE_SCHEDULES)
      await this.storageQueue.upsertJobScheduler(
        name,
        { pattern, tz: 'Africa/Lagos' },
        { name, data: {} },
      );
    if (env().VIRUS_SCAN_DRIVER !== 'clamav') return;
    await this.queue.upsertJobScheduler(
      'scan-sweep',
      { every: 15 * 60_000 },
      { name: 'scan-sweep', data: {} },
    );
  }
}
