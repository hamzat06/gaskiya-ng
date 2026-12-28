import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { CLIENT_UPDATE_JOB, ClientUpdatesService } from './client-updates.service.js';
import {
  PUSH_EVENING_JOB,
  PUSH_MORNING_JOB,
  PushRemindersService,
} from './push-reminders.service.js';
import { RemindersService } from './reminders.service.js';

/**
 * Hearing reminders (every 10 minutes), the 07:00 Lagos digest, push at 18:00 and 07:00, and
 * client updates. All idempotent.
 */
@Processor(QUEUES.reminders)
export class RemindersProcessor extends WorkerHost {
  constructor(
    private readonly reminders: RemindersService,
    private readonly clientUpdates: ClientUpdatesService,
    private readonly pushReminders: PushRemindersService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case 'hearing-reminders':
        return { sent: await this.reminders.sendDueReminders() };
      case 'daily-digest':
        return { sent: await this.reminders.sendDailyDigest() };
      case PUSH_EVENING_JOB:
        return { sent: await this.pushReminders.evening() };
      case PUSH_MORNING_JOB:
        return { sent: await this.pushReminders.morning() };
      case CLIENT_UPDATE_JOB: {
        const d = job.data as { firmId: string; hearingId: string; startsAt: string };
        return { sent: await this.clientUpdates.deliver(d.firmId, d.hearingId, d.startsAt) };
      }
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
