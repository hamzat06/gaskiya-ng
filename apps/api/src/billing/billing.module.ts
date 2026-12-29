import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { BillingController } from './billing.controller.js';
import { BillingProcessor } from './billing.processor.js';
import { BillingService } from './billing.service.js';
import { BILLING_SCHEDULES, GUARD_JOB_OPTIONS } from './guard-schedule.js';
import { FirmEnquiriesController, PublicEnquiriesController } from './enquiries.controller.js';
import { FoundingPlacesController } from './founding-places.controller.js';
import { EnquiriesService } from './enquiries.service.js';
import { PaymentsService } from './payments.service.js';
import { StoragePacksController } from './storage-packs.controller.js';
import { StoragePacksService } from './storage-packs.service.js';
import { WebhookController } from './webhook.controller.js';
import { WelcomeEmailsService } from './welcome-emails.service.js';

@Module({
  imports: [MembershipsModule, BullModule.registerQueue({ name: QUEUES.billing })],
  controllers: [
    BillingController,
    StoragePacksController,
    WebhookController,
    PublicEnquiriesController,
    FirmEnquiriesController,
    FoundingPlacesController,
  ],
  providers: [
    BillingService,
    PaymentsService,
    BillingProcessor,
    WelcomeEmailsService,
    EnquiriesService,
    StoragePacksService,
  ],
  exports: [BillingService, PaymentsService, StoragePacksService],
})
export class BillingModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.billing) private readonly queue: Queue) {}

  /**
   * Daily at 00:15 Lagos, just after midnight, so trials end on the right day; the renewal guard
   * again at 12:15 (guard-schedule.ts). Tests call them directly.
   */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    for (const { name, pattern } of BILLING_SCHEDULES) {
      await this.queue.upsertJobScheduler(
        name,
        { pattern, tz: 'Africa/Lagos' },
        { name, data: {}, opts: GUARD_JOB_OPTIONS },
      );
    }
  }
}
