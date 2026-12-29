import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { ClientUpdatesService } from './client-updates.service.js';
import { HearingsController } from './hearings.controller.js';
import { HearingsService } from './hearings.service.js';
import {
  PUSH_EVENING_JOB,
  PUSH_MORNING_JOB,
  PushRemindersService,
} from './push-reminders.service.js';
import { RemindersProcessor } from './reminders.processor.js';
import { RemindersService } from './reminders.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.reminders })],
  controllers: [HearingsController],
  providers: [
    HearingsService,
    RemindersService,
    RemindersProcessor,
    ClientUpdatesService,
    PushRemindersService,
  ],
  exports: [HearingsService],
})
export class HearingsModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.reminders) private readonly queue: Queue) {}

  /** Scheduler entries are upserts, so restarts never duplicate them. Tests call the service. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'hearing-reminders',
      { every: 10 * 60_000 },
      { name: 'hearing-reminders', data: {} },
    );
    await this.queue.upsertJobScheduler(
      'daily-digest',
      { pattern: '0 7 * * *', tz: 'Africa/Lagos' },
      { name: 'daily-digest', data: {} },
    );
    // Push (decided 28 Dec 2026): tomorrow's hearings at 18:00, today's at 07:00.
    await this.queue.upsertJobScheduler(
      PUSH_EVENING_JOB,
      { pattern: '0 18 * * *', tz: 'Africa/Lagos' },
      { name: PUSH_EVENING_JOB, data: {} },
    );
    await this.queue.upsertJobScheduler(
      PUSH_MORNING_JOB,
      { pattern: '0 7 * * *', tz: 'Africa/Lagos' },
      { name: PUSH_MORNING_JOB, data: {} },
    );
  }
}
