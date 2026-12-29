import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { runAsFirm } from '../common/context/request-context.js';
import { DEFAULT_JOB_OPTIONS, QUEUES } from '../jobs/queues.js';
import { ImportSaveService } from './import-save.service.js';
import { type ImportJob, ImportsService } from './imports.service.js';

const LAST_TRY =
  'Something went wrong while reading this file. Nothing was imported: upload it again.';

/**
 * Import jobs, each for one firm (runAsFirm):
 * - check: read and check the uploaded file into a preview.
 * - save: after Confirm, check again and save in one transaction.
 * - sweep (daily, all firms): throw away previews left for 7 days.
 * Idempotent: each step only moves an import out of the state it expects. On the last failed
 * try the import is marked failed, so the Admin isn't left watching a progress bar.
 */
@Processor(QUEUES.imports)
export class ImportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ImportsProcessor.name);

  constructor(
    private readonly imports: ImportsService,
    private readonly save: ImportSaveService,
  ) {
    super();
  }

  async process(job: Job<ImportJob>): Promise<unknown> {
    if (job.name === 'sweep') return this.save.sweep();
    const { firmId, importId } = job.data;
    try {
      switch (job.name) {
        case 'check':
          return await runAsFirm({ id: firmId }, () => this.imports.runCheck(importId));
        case 'save':
          return await runAsFirm({ id: firmId }, () => this.save.runSave(importId));
        default:
          throw new Error(`Unknown job ${job.name}`);
      }
    } catch (e) {
      const attempts = job.opts.attempts ?? DEFAULT_JOB_OPTIONS.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        this.logger.error(`import ${importId} ${job.name} failed: ${(e as Error).message}`);
        await runAsFirm({ id: firmId }, () => this.imports.fail(importId, LAST_TRY));
      }
      throw e;
    }
  }
}
