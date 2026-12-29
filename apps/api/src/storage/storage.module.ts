import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { QUEUES } from '../jobs/queues.js';
import { StorageService } from './storage.service.js';

/** Global: every module that stores files uses StorageService (and its cleanup retries). */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.storage })],
  providers: [StorageService],
  // The storage queue is registered once, here, and shared (DocumentsModule schedules its jobs).
  exports: [StorageService, BullModule],
})
export class StorageModule {}
