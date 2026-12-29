import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { VirusScanService } from '../documents/virus-scan.service.js';
import { QUEUES } from '../jobs/queues.js';
import { ImportsController } from './imports.controller.js';
import { ImportsProcessor } from './imports.processor.js';
import { ImportsService } from './imports.service.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.imports })],
  controllers: [ImportsController],
  providers: [ImportsService, ImportsProcessor, VirusScanService],
})
export class ImportsModule {}
