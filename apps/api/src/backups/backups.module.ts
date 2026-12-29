import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { BackupsProcessor } from './backups.processor.js';
import { BackupsService } from './backups.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.backups })],
  providers: [
    { provide: BackupsService, useFactory: () => new BackupsService() },
    BackupsProcessor,
  ],
  exports: [BackupsService],
})
export class BackupsModule implements OnApplicationBootstrap {
  private readonly logger = new Logger('Backups');

  constructor(
    @InjectQueue(QUEUES.backups) private readonly queue: Queue,
    private readonly backups: BackupsService,
  ) {}

  /** Nightly at 02:00 Lagos, when nobody is working. Off when BACKUP_DRIVER=off and in tests. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test' || env().BACKUP_DRIVER === 'off') {
      await this.queue.removeJobScheduler('backup-nightly').catch(() => undefined);
      return;
    }
    await this.queue.upsertJobScheduler(
      'backup-nightly',
      { pattern: '0 2 * * *', tz: 'Africa/Lagos' },
      { name: 'backup-nightly', data: {} },
    );
    // pg_dump must be the database's major version. Staging and production refuse to start
    // without it; locally the API starts and says what to set.
    try {
      const v = await this.backups.checkTools();
      this.logger.log(`Backup tools: Postgres ${v.server} (${v.tools})`);
    } catch (e) {
      const nodeEnv = env().NODE_ENV;
      if (nodeEnv === 'production' || nodeEnv === 'staging') throw e;
      this.logger.error((e as Error).message);
    }
  }
}
