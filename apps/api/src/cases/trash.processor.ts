import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { TrashService } from './trash.service.js';

/** Daily trash purge (02:00 Lagos). Idempotent, so retries and double runs are harmless. */
@Processor(QUEUES.trash)
export class TrashProcessor extends WorkerHost {
  constructor(private readonly trash: TrashService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'trash-purge') throw new Error(`Unknown job ${job.name}`);
    return this.trash.purge();
  }
}
