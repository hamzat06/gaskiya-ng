import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { RemindersService } from './reminders.service.js';

/** Hearing reminders (every 10 minutes) and the 07:00 Lagos digest. Both idempotent. */
@Processor(QUEUES.reminders)
export class RemindersProcessor extends WorkerHost {
  constructor(private readonly reminders: RemindersService) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'hearing-reminders':
        return { sent: await this.reminders.sendDueReminders() };
      case 'daily-digest':
        return { sent: await this.reminders.sendDailyDigest() };
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
