import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { MembershipsModule } from '../memberships/memberships.module.js';
import { BillingController } from './billing.controller.js';
import { BillingProcessor } from './billing.processor.js';
import { BillingService } from './billing.service.js';
import { FirmEnquiriesController, PublicEnquiriesController } from './enquiries.controller.js';
import { EnquiriesService } from './enquiries.service.js';
import { PaymentsService } from './payments.service.js';
import { WebhookController } from './webhook.controller.js';
import { WelcomeEmailsService } from './welcome-emails.service.js';

@Module({
  imports: [MembershipsModule, BullModule.registerQueue({ name: QUEUES.billing })],
  controllers: [
    BillingController,
    WebhookController,
    PublicEnquiriesController,
    FirmEnquiriesController,
  ],
  providers: [
    BillingService,
    PaymentsService,
    BillingProcessor,
    WelcomeEmailsService,
    EnquiriesService,
  ],
  exports: [BillingService, PaymentsService],
})
export class BillingModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.billing) private readonly queue: Queue) {}

  /** Daily at 00:15 Lagos, just after midnight, so trials end on the right day. Tests call it directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'billing-daily',
      { pattern: '15 0 * * *', tz: 'Africa/Lagos' },
      { name: 'billing-daily', data: {} },
    );
  }
}
