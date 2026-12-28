import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { FirmClosureService } from './firm-closure.service.js';
import { FirmSettingsService } from './firm-settings.service.js';

export const LOGOS_TO_PNG_JOB = 'logos-to-png';

/** Daily (02:30 Lagos): deletes firms closed more than 30 days ago. Plus the one-off logo conversion. Both idempotent. */
@Processor(QUEUES.firms)
export class FirmClosureProcessor extends WorkerHost {
  constructor(
    private readonly closure: FirmClosureService,
    private readonly settings: FirmSettingsService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name === LOGOS_TO_PNG_JOB) return { converted: await this.settings.convertOldLogos() };
    if (job.name !== 'firm-purge') throw new Error(`Unknown job ${job.name}`);
    return this.closure.purgeDue();
  }
}
