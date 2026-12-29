import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnApplicationBootstrap } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { CasesModule } from '../cases/cases.module.js';
import { ClientsModule } from '../clients/clients.module.js';
import { env } from '../config/env.js';
import { HearingsModule } from '../hearings/hearings.module.js';
import { InvoicesModule } from '../invoices/invoices.module.js';
import { QUEUES } from '../jobs/queues.js';
import { ExportFilesController } from './export-files.controller.js';
import { ExportsController } from './exports.controller.js';
import { ExportsProcessor } from './exports.processor.js';
import { ExportsService } from './exports.service.js';

@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUES.exports }),
    ClientsModule,
    CasesModule,
    HearingsModule,
    InvoicesModule,
  ],
  controllers: [ExportsController, ExportFilesController],
  providers: [ExportsService, ExportsProcessor],
})
export class ExportsModule implements OnApplicationBootstrap {
  constructor(@InjectQueue(QUEUES.exports) private readonly queue: Queue) {}

  /** Hourly: files past 24 hours are deleted. Tests call the sweep directly. */
  async onApplicationBootstrap() {
    if (env().NODE_ENV === 'test') return;
    await this.queue.upsertJobScheduler(
      'exports-sweep',
      { pattern: '15 * * * *', tz: 'Africa/Lagos' },
      { name: 'sweep', data: {} },
    );
  }
}
