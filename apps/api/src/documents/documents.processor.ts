import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { runAsFirm } from '../common/context/request-context.js';
import { QUEUES } from '../jobs/queues.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { extractText } from './extract-text.js';

export interface ExtractTextJob {
  firmId: string;
  documentId: string;
}

/**
 * After each upload: pull the text out of the file into DocumentText (SPEC "Documents").
 * Idempotent: it only overwrites that document's one row. A storage error throws, so BullMQ
 * retries with backoff; a file that can't be read is marked FAILED and not retried.
 */
@Processor(QUEUES.documents)
export class DocumentsProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {
    super();
  }

  async process(job: Job<ExtractTextJob>): Promise<unknown> {
    if (job.name !== 'extract-text') throw new Error(`Unknown job ${job.name}`);
    return runAsFirm({ id: job.data.firmId }, () => this.extract(job.data.documentId));
  }

  async extract(documentId: string): Promise<{ status: string }> {
    const doc = await this.prisma.db.document.findFirst({
      where: { id: documentId },
      select: { id: true, firmId: true, storageKey: true, mimeType: true },
    });
    if (!doc) return { status: 'gone' };
    const buffer = await this.storage.get(doc.storageKey);

    let status: 'EXTRACTED' | 'NO_TEXT' | 'FAILED';
    let content = '';
    try {
      content = await extractText(buffer, doc.mimeType);
      status = content ? 'EXTRACTED' : 'NO_TEXT';
    } catch (e) {
      // Damaged or password-protected files. Never log the file's contents.
      this.logger.warn(`text extraction failed for document ${doc.id}: ${(e as Error).name}`);
      status = 'FAILED';
    }
    await this.prisma.db.documentText.upsert({
      where: { documentId: doc.id },
      create: { firmId: doc.firmId, documentId: doc.id, content, status },
      update: { content, status },
    });
    return { status };
  }
}
