import { Processor, WorkerHost } from '@nestjs/bullmq';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import {
  INVOICE_EMAIL_JOB,
  type InvoiceEmailJob,
  InvoiceMailService,
} from './invoice-mail.service.js';
import { OverdueService } from './overdue.service.js';

export const INVOICES_DAILY_JOB = 'invoices-daily';

/** Invoice emails (with the PDF) and the 08:00 Lagos overdue run. Both idempotent. */
@Processor(QUEUES.invoices)
export class InvoicesProcessor extends WorkerHost {
  constructor(
    private readonly mail: InvoiceMailService,
    private readonly overdue: OverdueService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    switch (job.name) {
      case INVOICE_EMAIL_JOB:
        return { sent: await this.mail.deliver(job.data as InvoiceEmailJob) };
      case INVOICES_DAILY_JOB:
        return this.overdue.run();
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }
}
