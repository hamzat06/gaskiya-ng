import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { StorageService } from '../storage/storage.service.js';
import { StorageJobsService } from './storage-jobs.service.js';

/** Storage jobs (scheduled in DocumentsModule). Each is idempotent, so retries are harmless. */
@Processor(QUEUES.storage)
export class StorageProcessor extends WorkerHost {
  constructor(
    private readonly jobs: StorageJobsService,
    private readonly storage: StorageService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'storage-full-reminder':
        return this.jobs.remindFull();
      case 'storage-trial-check':
        return this.jobs.trialCheck();
      case 'storage-reconcile': {
        const r = await this.jobs.reconcile({
          dryRun: !!(job.data as { dryRun?: boolean }).dryRun,
        });
        // Counts only in the job's result (keys would carry firm and case ids).
        return { ...r, orphans: r.orphans.length };
      }
      case 'storage-delete':
        // A cleanup delete that failed at the time; retried with backoff. Idempotent.
        return this.storage.delete((job.data as { key: string }).key);
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
