import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { Job, Queue, QueueEvents } from 'bullmq';
import { env } from '../config/env.js';
import { redisConnection } from '../jobs/jobs.module.js';
import { QUEUES } from '../jobs/queues.js';
import { InspectorService } from './inspector.service.js';

/**
 * Records finished and failed jobs on every queue in QUEUES: name, attempts, timing, error.
 * Never the job data or return value, which can hold client details.
 */
@Injectable()
export class InspectorJobsWatcher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InspectorJobsWatcher.name);
  private readonly listeners: { events: QueueEvents; queue: Queue }[] = [];

  constructor(private readonly inspector: InspectorService) {}

  async onModuleInit() {
    if (!this.inspector.enabled) return;
    const prefix = env().NODE_ENV === 'test' ? 'gaskiya-test' : 'gaskiya';
    for (const name of Object.values(QUEUES)) {
      const connection = redisConnection();
      const events = new QueueEvents(name, { connection, prefix });
      const queue = new Queue(name, { connection, prefix });
      events.on('completed', ({ jobId }) => void this.recordJob(queue, jobId, 'completed'));
      events.on(
        'failed',
        ({ jobId, failedReason }) => void this.recordJob(queue, jobId, 'failed', failedReason),
      );
      this.listeners.push({ events, queue });
    }
  }

  async onModuleDestroy() {
    await Promise.all(
      this.listeners.flatMap(({ events, queue }) => [events.close(), queue.close()]),
    );
  }

  private async recordJob(queue: Queue, jobId: string, state: string, failedReason?: string) {
    try {
      const job = await Job.fromId(queue, jobId);
      if (!job || job.name === 'inspector-prune') return;
      const duration = job.finishedOn && job.processedOn ? job.finishedOn - job.processedOn : null;
      this.inspector.record({
        type: 'JOB',
        summary: `${queue.name}:${job.name}`,
        status: state,
        durationMs: duration,
        batchId: `job:${queue.name}:${jobId}`,
        firmId: null,
        userId: null,
        content: {
          queue: queue.name,
          name: job.name,
          id: jobId,
          attemptsMade: job.attemptsMade,
          maxAttempts: job.opts.attempts ?? 1,
          queuedAt: new Date(job.timestamp).toISOString(),
          waitedMs: job.processedOn ? job.processedOn - job.timestamp : null,
          failedReason: failedReason?.slice(0, 2000) ?? null,
          stack: job.stacktrace?.at(-1)?.split('\n').slice(0, 20).join('\n') ?? null,
        },
      });
    } catch (err) {
      this.logger.warn(`Could not record job ${jobId}: ${(err as Error).message}`);
    }
  }
}
