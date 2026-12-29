import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { MetricsService } from './metrics.service.js';

/** Nightly KPI snapshot (00:15 Lagos). Idempotent: an upsert by date. */
@Processor(QUEUES.metrics)
export class MetricsProcessor extends WorkerHost {
  constructor(private readonly metrics: MetricsService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'metrics-snapshot') throw new Error(`Unknown job ${job.name}`);
    return { date: await this.metrics.snapshot() };
  }
}
