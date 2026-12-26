import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QUEUES } from './queues.js';

export interface PingJobData {
  requestedAt: string;
}

/**
 * The Day 1 test job: proves the queue, worker, retries and Redis wiring work end to end.
 * Idempotent: callers give it a jobId, so enqueuing twice runs it once.
 */
@Processor(QUEUES.system)
export class SystemProcessor extends WorkerHost {
  private readonly logger = new Logger(SystemProcessor.name);

  async process(job: Job<PingJobData>): Promise<{ pong: true; at: string }> {
    switch (job.name) {
      case 'ping':
        this.logger.log(`ping job ${job.id} (attempt ${job.attemptsMade + 1})`);
        return { pong: true, at: new Date().toISOString() };
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
