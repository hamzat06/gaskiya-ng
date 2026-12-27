import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUES } from '../jobs/queues.js';
import { DocumentsController } from './documents.controller.js';
import { DocumentsProcessor } from './documents.processor.js';
import { DocumentsService } from './documents.service.js';
import { FilesController } from './files.controller.js';

@Module({
  imports: [BullModule.registerQueue({ name: QUEUES.documents })],
  controllers: [DocumentsController, FilesController],
  providers: [DocumentsService, DocumentsProcessor],
})
export class DocumentsModule {}
