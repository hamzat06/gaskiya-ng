import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { FirmClosureService } from './firm-closure.service.js';

/** Daily (02:30 Lagos): deletes firms closed more than 30 days ago. Idempotent. */
@Processor(QUEUES.firms)
export class FirmClosureProcessor extends WorkerHost {
  constructor(private readonly closure: FirmClosureService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'firm-purge') throw new Error(`Unknown job ${job.name}`);
    return this.closure.purgeDue();
  }
}
