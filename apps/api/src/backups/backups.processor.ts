import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { CONTACTS } from '@gaskiya/shared';
import type { Job } from 'bullmq';
import { QUEUES } from '../jobs/queues.js';
import { EmailService } from '../notifications/email.service.js';
import { operatorAlertTemplate } from '../notifications/email.templates.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { recordBackup } from './backup-runs.js';
import { BackupsService } from './backups.service.js';

/** backup-nightly: 02:00 Lagos. Retries with backoff; the last failure goes to Sentry and admin@. */
@Processor(QUEUES.backups)
export class BackupsProcessor extends WorkerHost {
  private readonly logger = new Logger(BackupsProcessor.name);

  constructor(
    private readonly backups: BackupsService,
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
  ) {
    super();
  }

  async process(job: Job): Promise<unknown> {
    if (job.name !== 'backup-nightly') throw new Error(`Unknown job ${job.name}`);
    const now = new Date();
    return recordBackup(this.prisma.unscoped, () => this.backups.run(now), now);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error) {
    if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
    this.logger.error(`Nightly backup failed after ${job.attemptsMade} attempts: ${error.message}`);
    Sentry.captureException(error);
    this.email.sendInBackground({
      to: CONTACTS.admin,
      firmId: null,
      email: operatorAlertTemplate({
        subject: 'Nightly backup failed',
        lines: [
          `The nightly database backup failed after ${job.attemptsMade} attempts (${new Date().toISOString()}).`,
          'No backup was stored for today. It runs again tonight at 02:00 Lagos, or now with backup:now (RUNBOOK).',
        ],
      }),
    });
  }
}
