import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { StorageJobsService } from './storage-jobs.service.js';

/** Storage jobs (scheduled in DocumentsModule). Each is idempotent, so retries are harmless. */
@Processor(QUEUES.storage)
export class StorageProcessor extends WorkerHost {
  constructor(private readonly jobs: StorageJobsService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'storage-full-reminder':
        return this.jobs.remindFull();
      case 'storage-trial-check':
        return this.jobs.trialCheck();
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
