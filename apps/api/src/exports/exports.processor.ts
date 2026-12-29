import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { DEFAULT_JOB_OPTIONS, QUEUES } from '../jobs/queues.js';
import { type ExportJob, ExportsService } from './exports.service.js';

const LAST_TRY = 'Something went wrong while making this export. Try again.';

/**
 * Export jobs: build (as the person who asked) and sweep (hourly, all firms). On the last failed
 * try the export is marked failed, so nobody waits on a progress bar for ever.
 */
@Processor(QUEUES.exports)
export class ExportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ExportsProcessor.name);

  constructor(private readonly exports: ExportsService) {
    super();
  }

  async process(job: Job<ExportJob>): Promise<unknown> {
    if (job.name === 'sweep') return this.exports.sweep();
    if (job.name !== 'build') throw new Error(`Unknown job ${job.name}`);
    try {
      return await this.exports.runBuild(job.data.exportId);
    } catch (e) {
      const attempts = job.opts.attempts ?? DEFAULT_JOB_OPTIONS.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        this.logger.error(`export ${job.data.exportId} failed: ${(e as Error).message}`);
        await this.exports.fail(job.data.exportId, LAST_TRY);
      }
      throw e;
    }
  }
}
