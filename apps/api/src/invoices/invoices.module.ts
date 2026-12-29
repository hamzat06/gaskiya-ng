import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { InvoiceMailService } from './invoice-mail.service.js';
import { InvoicePaymentsService } from './invoice-payments.service.js';
import { InvoiceSettingsService } from './invoice-settings.service.js';
import { InvoicesController } from './invoices.controller.js';
import { INVOICES_DAILY_JOB, InvoicesProcessor } from './invoices.processor.js';
import { InvoicesService } from './invoices.service.js';
import { OverdueService } from './overdue.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.invoices })],
  controllers: [InvoicesController],
  providers: [
    InvoicesService,
    InvoicePaymentsService,
    InvoiceSettingsService,
    InvoiceMailService,
    OverdueService,
    InvoicesProcessor,
  ],
  exports: [InvoicesService],
})
export class InvoicesModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.invoices) private readonly queue: Queue) {}

  /** Daily at 08:00 Lagos. Tests call OverdueService directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      INVOICES_DAILY_JOB,
      { pattern: '0 8 * * *', tz: 'Africa/Lagos' },
      { name: INVOICES_DAILY_JOB, data: {} },
    );
  }
}
