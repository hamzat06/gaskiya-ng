import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { runAsFirm } from '../common/context/request-context.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { BillingService } from './billing.service.js';
import { WelcomeEmailsService } from './welcome-emails.service.js';

/**
 * Daily (SPEC "A daily job expires trials"): every firm that isn't already EXPIRED gets its status
 * brought up to date, asking Paystack about renewals we haven't heard of. Then the trial welcome
 * tips (day 1, 3 and 7). Idempotent.
 */
@Processor(QUEUES.billing)
export class BillingProcessor extends WorkerHost {
  private readonly logger = new Logger(BillingProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly welcome: WelcomeEmailsService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'billing-daily') throw new Error(`Unknown job ${job.name}`);
    return this.daily();
  }

  async daily(now = new Date()) {
    // Unscoped on purpose: the job walks every firm, then acts as each one.
    const firms = await this.prisma.unscoped.firm.findMany({
      where: { subscriptionStatus: { not: 'EXPIRED' } },
      select: { id: true, slug: true, plan: true, subscriptionStatus: true },
    });
    const changed: Record<string, number> = {};
    let failed = 0;
    for (const f of firms) {
      try {
        const status = await runAsFirm(f, () => this.billing.refresh({ poll: true }, now));
        if (status !== f.subscriptionStatus) changed[status] = (changed[status] ?? 0) + 1;
      } catch (e) {
        failed++;
        this.logger.error(`billing refresh failed for ${f.id}: ${(e as Error).message}`);
      }
    }
    // Trial tips after statuses are current, so a trial that just ended gets none.
    const welcome = await this.welcome.sendDue(now);
    if (failed) throw new Error(`${failed} firm(s) failed; retrying`);
    return { checked: firms.length, changed, welcomeSent: welcome.sent };
  }
}
