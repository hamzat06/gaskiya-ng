import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { runAsFirm } from '../common/context/request-context.js';
import { firmUrl } from '../common/urls.js';
import { rearmStorageWarning } from './storage-limits.js';
import { QUEUES } from '../jobs/queues.js';
import { fileBlockedTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { extractText } from './extract-text.js';
import { VirusScanService } from './virus-scan.service.js';

export interface DocumentJob {
  firmId: string;
  documentId: string;
}

/** Files waiting this long are scanned again by the sweep (the scanner may have been down). */
const STUCK_MINUTES = 10;

/**
 * After each upload (SPEC "Documents"):
 * - scan-file: virus scan (when scanning is on). Clean → extract-text. Infected → the stored file
 *   is deleted, the row is marked INFECTED (size 0, so it doesn't count against storage) and the
 *   uploader and Admins are emailed.
 * - extract-text: pull the text out of the file into DocumentText.
 * - scan-sweep: every 15 minutes, queue a fresh scan for files stuck waiting.
 * Idempotent: each step only moves a document out of the state it expects. A storage or scanner
 * error throws, so BullMQ retries with backoff.
 */
@Processor(QUEUES.documents)
export class DocumentsProcessor extends WorkerHost {
  private readonly logger = new Logger(DocumentsProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly scanner: VirusScanService,
    private readonly email: EmailService,
    @InjectQueue(QUEUES.documents) private readonly queue: Queue,
  ) {
    super();
  }

  async process(job: Job<DocumentJob>): Promise<unknown> {
    switch (job.name) {
      case 'extract-text':
        return runAsFirm({ id: job.data.firmId }, () => this.extract(job.data.documentId));
      case 'scan-file':
        return runAsFirm({ id: job.data.firmId }, () => this.scanFile(job.data.documentId));
      case 'scan-sweep':
        return this.sweep();
      default:
        throw new Error(`Unknown job ${job.name}`);
    }
  }

  async scanFile(documentId: string): Promise<{ status: string }> {
    const doc = await this.prisma.db.document.findFirst({
      where: { id: documentId, scanStatus: 'PENDING' },
      select: {
        id: true,
        firmId: true,
        caseId: true,
        storageKey: true,
        fileName: true,
        uploadedById: true,
        uploadedByName: true,
        case: { select: { title: true } },
        firm: { select: { slug: true } },
      },
    });
    if (!doc) return { status: 'not-pending' };
    const result = await this.scanner.scan((await this.storage.getStream(doc.storageKey)).body);

    if (result.clean) {
      const { count } = await this.prisma.db.document.updateMany({
        where: { id: doc.id, scanStatus: 'PENDING' },
        data: { scanStatus: 'CLEAN' },
      });
      if (count) {
        await this.queue.add(
          'extract-text',
          { firmId: doc.firmId, documentId: doc.id },
          { jobId: `extract-text-${doc.id}` },
        );
      }
      return { status: 'CLEAN' };
    }

    // Never log the file or its contents; the signature name only.
    this.logger.warn(`document ${doc.id} blocked: ${result.signature}`);
    await this.storage.delete(doc.storageKey);
    const { count } = await this.prisma.db.document.updateMany({
      where: { id: doc.id, scanStatus: 'PENDING' },
      data: { scanStatus: 'INFECTED', sizeBytes: 0n },
    });
    await this.prisma.db.documentText.updateMany({
      where: { documentId: doc.id },
      data: { status: 'NO_TEXT', content: '' },
    });
    if (count) {
      // Its size is now 0: the storage warnings can fire again.
      await this.prisma.db.$transaction((tx) => rearmStorageWarning(tx));
      await this.tellPeople(doc);
    }
    return { status: 'INFECTED' };
  }

  /** The uploader and every active Admin, once each (dedupe keys). */
  private async tellPeople(doc: {
    id: string;
    caseId: string;
    fileName: string;
    uploadedById: string | null;
    uploadedByName: string;
    case: { title: string };
    firm: { slug: string };
  }) {
    const people = await this.prisma.db.membership.findMany({
      where: {
        status: 'ACTIVE',
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
        OR: [{ role: 'ADMIN' }, ...(doc.uploadedById ? [{ userId: doc.uploadedById }] : [])],
      },
      select: { userId: true, user: { select: { email: true, fullName: true } } },
    });
    for (const m of people) {
      if (!m.user.email) continue;
      await this.email.send({
        to: m.user.email,
        firmId: null,
        dedupeKey: `file-blocked:${doc.id}:${m.userId}`,
        email: fileBlockedTemplate({
          name: m.user.fullName,
          fileName: doc.fileName,
          uploadedByName: doc.uploadedByName,
          caseTitle: doc.case.title,
          caseUrl: firmUrl(doc.firm.slug, `/cases/${doc.caseId}`),
        }),
      });
    }
  }

  async extract(documentId: string): Promise<{ status: string }> {
    const doc = await this.prisma.db.document.findFirst({
      // Only files that may be opened: never one waiting for a scan or blocked.
      where: { id: documentId, scanStatus: { in: ['CLEAN', 'NOT_SCANNED'] } },
      select: { id: true, firmId: true, storageKey: true, mimeType: true },
    });
    if (!doc) return { status: 'skipped' };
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

  /** Unscoped on purpose: a system job across firms. Each scan then runs under its firm. */
  async sweep(): Promise<{ queued: number }> {
    if (!this.scanner.enabled) return { queued: 0 };
    const stuck = await this.prisma.unscoped.document.findMany({
      where: {
        scanStatus: 'PENDING',
        deletedAt: null,
        createdAt: { lt: new Date(Date.now() - STUCK_MINUTES * 60_000) },
      },
      select: { id: true, firmId: true },
      take: 500,
    });
    const slot = Math.floor(Date.now() / (15 * 60_000));
    for (const d of stuck) {
      await this.queue.add(
        'scan-file',
        { firmId: d.firmId, documentId: d.id },
        { jobId: `scan-file-${d.id}-${slot}` },
      );
    }
    return { queued: stuck.length };
  }
}
