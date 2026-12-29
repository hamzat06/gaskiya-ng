import { randomUUID } from 'node:crypto';
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  IMPORT_KEEP_DAYS,
  IMPORT_MAX_BYTES,
  IMPORT_UNDO_DAYS,
  type ImportCounts,
  type ImportPreview,
  type ImportPreviewResponse,
  type ImportsResponse,
  type ImportSummary,
  PROBLEM_COLUMN,
  TEMPLATE_SHEETS,
} from '@gaskiya/shared';
import { clearUpload, recordUpload } from '../storage/pending-uploads.js';
import type { Queue } from 'bullmq';
import { auditFirm } from '../audit/audit.js';
import { currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { VirusScanService } from '../documents/virus-scan.service.js';

import { type DataImport, Prisma } from '../../generated/prisma/client.js';
import { QUEUES } from '../jobs/queues.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { checkRows, countRows, toPreview } from './check.js';
import { loadFacts } from './facts.js';
import { ImportFileError, readWorkbook } from './read-workbook.js';
import { buildTemplate, templateWorkbook } from './template.js';

export interface ImportJob {
  firmId: string;
  importId: string;
}

const DAY_MS = 86_400_000;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Clears the rows the file held (client data), keeping the counts. */
export const NO_ROWS = { preview: Prisma.DbNull, choices: Prisma.DbNull };
/** Imports that still hold a file or rows: one at a time per firm. */
const OPEN = ['CHECKING', 'READY', 'IMPORTING'] as const;

const notXlsx = () =>
  new AppError('VALIDATION', 400, 'Upload the template as an Excel workbook (.xlsx).', {
    file: ['Upload the template as an Excel workbook (.xlsx).'],
  });
export const importTooBig = () =>
  new AppError('VALIDATION', 413, 'Files can be up to 5 MB. Split the rows into smaller files.', {
    file: ['Files can be up to 5 MB. Split the rows into smaller files.'],
  });
const gone = () =>
  new AppError(
    'NOT_FOUND',
    404,
    'This import’s rows are no longer kept. Upload the file again to see them.',
  );

/**
 * An Excel import as multer holds it: in memory, because the spreadsheet reader needs the whole
 * file anyway, and imports are small (5 MB at most).
 */
export interface ImportFile {
  originalname: string;
  size: number;
  buffer: Buffer;
}

/**
 * Excel import (SPEC "Excel import and export"). Admins only; see the controller. The file and
 * the rows it holds are client data: they live in private storage and the import's row until it
 * finishes, is cancelled or expires (7 days), then only the counts stay.
 */
@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly scanner: VirusScanService,
    @InjectQueue(QUEUES.imports) private readonly queue: Queue,
  ) {}

  /** The template, with this firm's members and Gaskiya's court list in its dropdowns. */
  async template(): Promise<Buffer> {
    return buildTemplate(await this.templateFacts());
  }

  private async templateFacts() {
    const db = this.prisma.db;
    const [firm, courts, members] = await Promise.all([
      db.firm.findFirstOrThrow({ select: { name: true } }),
      db.court.findMany({ select: { courtType: true, state: true, division: true, name: true } }),
      db.membership.findMany({
        where: { status: 'ACTIVE', user: { status: 'ACTIVE' } },
        select: { user: { select: { fullName: true } } },
      }),
    ]);
    return { firmName: firm.name, courts, members: members.map((m) => m.user.fullName) };
  }

  // ───────────── Upload ─────────────

  async upload(file: ImportFile | undefined): Promise<ImportSummary> {
    const me = currentMember();
    if (!file) throw notXlsx();
    if (file.size > IMPORT_MAX_BYTES) throw importTooBig();
    // An .xlsx is a zip: it starts "PK\x03\x04". Anything else is refused before it's stored.
    const isZip = file.buffer.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (!isZip || !/\.xlsx$/i.test(file.originalname)) throw notXlsx();

    const fileKey = `imports/${me.firmId}/${randomUUID()}.xlsx`;
    await recordUpload(this.prisma.db, me.firmId, fileKey, 'IMPORT');
    await this.storage.put(fileKey, file.buffer, XLSX_TYPE);
    let row: DataImport;
    try {
      row = await this.prisma.db.$transaction(async (tx) => {
        await lockFirm(tx, me.firmId);
        const open = await tx.dataImport.findFirst({
          where: { status: { in: [...OPEN] } },
          select: { id: true },
        });
        if (open)
          throw Errors.conflict(
            'An import is already under way. Finish or cancel it first (Settings → Import and export).',
          );
        const created = await tx.dataImport.create({
          data: {
            firmId: me.firmId,
            fileName: file.originalname.slice(0, 200),
            fileKey,
            stage: 'Waiting to start',
            createdById: me.userId,
            createdByName: me.userName,
            membershipId: me.membershipId,
            expiresAt: new Date(Date.now() + IMPORT_KEEP_DAYS * DAY_MS),
          },
        });
        await clearUpload(tx, fileKey);
        await auditFirm(tx, {
          action: 'import.uploaded',
          entity: 'import',
          entityId: created.id,
          changes: { bytes: file.size },
        });
        return created;
      });
    } catch (e) {
      await this.storage.delete(fileKey).then(
        () => clearUpload(this.prisma.db, fileKey),
        () => this.storage.deleteOrRetry(fileKey),
      );
      throw e;
    }
    await this.queue
      .add('check', { firmId: me.firmId, importId: row.id } satisfies ImportJob, {
        jobId: `check-${row.id}`,
      })
      .catch((e: Error) => this.logger.error(`could not queue the import check: ${e.message}`));
    return toSummary(row);
  }

  // ───────────── The check job ─────────────

  /** Reads and checks the file. Idempotent: only an import still CHECKING moves on. */
  async runCheck(importId: string): Promise<{ status: string }> {
    const db = this.prisma.db;
    const imp = await db.dataImport.findFirst({ where: { id: importId, status: 'CHECKING' } });
    if (!imp?.fileKey) return { status: 'not-checking' };
    const step = (progress: number, stage: string) =>
      db.dataImport.updateMany({
        where: { id: imp.id, status: 'CHECKING' },
        data: { progress, stage },
      });

    await step(5, 'Reading the file');
    const file = await this.storage.get(imp.fileKey);
    if (this.scanner.enabled) {
      await step(10, 'Checking the file for viruses');
      const scan = await this.scanner.scan(file);
      if (!scan.clean)
        return this.fail(
          imp.id,
          'A virus was found in this file, so it was deleted. Nothing was imported.',
        );
    }
    let wb;
    try {
      wb = await readWorkbook(file);
    } catch (e) {
      if (e instanceof ImportFileError) return this.fail(imp.id, e.message);
      throw e;
    }
    const rows = wb.clients.length + wb.cases.length + wb.parties.length;
    await step(40, `Checking ${rows.toLocaleString('en-NG')} rows`);
    const facts = await loadFacts(
      this.prisma,
      imp.firmId,
      await this.importer(imp.membershipId, imp.createdByName),
      wb,
    );
    const checked = checkRows(wb, facts);
    const preview = toPreview(checked);
    const { count } = await db.dataImport.updateMany({
      where: { id: imp.id, status: 'CHECKING' },
      data: {
        status: 'READY',
        progress: 100,
        stage: null,
        preview: preview as object,
        choices: {},
        counts: countRows(checked) as object,
      },
    });
    return { status: count ? 'ready' : 'not-checking' };
  }

  /** The import's Admin, for "Assigned to" left blank. */
  private async importer(membershipId: string, name: string) {
    const m = await this.prisma.db.membership.findFirst({
      where: { id: membershipId },
      select: { user: { select: { fullName: true } } },
    });
    return { membershipId, name: m?.user.fullName ?? name };
  }

  /** Ends an import with a message for the Admin; the file and any rows are deleted. */
  async fail(importId: string, error: string): Promise<{ status: string }> {
    const db = this.prisma.db;
    const imp = await db.dataImport.findFirst({
      where: { id: importId },
      select: { fileKey: true },
    });
    if (imp?.fileKey) await this.storage.delete(imp.fileKey);
    await db.dataImport.updateMany({
      where: { id: importId, status: { in: ['CHECKING', 'IMPORTING'] } },
      data: { status: 'FAILED', error, stage: null, fileKey: null, ...NO_ROWS },
    });
    return { status: 'failed' };
  }

  // ───────────── Reading it ─────────────

  async list(): Promise<ImportsResponse> {
    const rows = await this.prisma.db.dataImport.findMany({
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return { imports: rows.map(toSummary) };
  }

  async get(id: string): Promise<ImportSummary> {
    return toSummary(await this.find(id));
  }

  async preview(id: string): Promise<ImportPreviewResponse> {
    const imp = await this.find(id);
    if (imp.status !== 'READY' || !imp.preview) throw gone();
    return {
      import: toSummary(imp),
      preview: imp.preview as unknown as ImportPreview,
      choices: (imp.choices ?? {}) as Record<string, string>,
    };
  }

  /** Saves the Admin's answers (merged with earlier ones). Each must be one of its question's options. */
  async setChoices(id: string, choices: Record<string, string>): Promise<Record<string, string>> {
    const imp = await this.find(id);
    if (imp.status !== 'READY' || !imp.preview) throw gone();
    const questions = new Map(
      [
        ...(imp.preview as unknown as ImportPreview).clients,
        ...(imp.preview as unknown as ImportPreview).cases,
      ].flatMap((r) => (r.choice ? [[r.choice.key, r.choice] as const] : [])),
    );
    for (const [key, value] of Object.entries(choices)) {
      const q = questions.get(key);
      if (!q || !q.options.some((o) => o.value === value))
        throw new AppError(
          'VALIDATION',
          400,
          'That choice isn’t one of the options. Reload the preview.',
        );
    }
    const merged = { ...((imp.choices ?? {}) as Record<string, string>), ...choices };
    const { count } = await this.prisma.db.dataImport.updateMany({
      where: { id, status: 'READY' },
      data: { choices: merged },
    });
    if (!count) throw gone();
    return merged;
  }

  /** Throws the preview away: the file and rows are deleted. */
  async cancel(id: string): Promise<ImportSummary> {
    const imp = await this.find(id);
    if (imp.status !== 'CHECKING' && imp.status !== 'READY')
      throw Errors.conflict('Only an import that hasn’t been confirmed can be cancelled.');
    if (imp.fileKey) await this.storage.delete(imp.fileKey);
    const row = await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.dataImport.updateMany({
        where: { id, status: { in: ['CHECKING', 'READY'] } },
        data: { status: 'CANCELLED', fileKey: null, stage: null, ...NO_ROWS },
      });
      if (!count)
        throw Errors.conflict('Only an import that hasn’t been confirmed can be cancelled.');
      await auditFirm(tx, { action: 'import.cancelled', entity: 'import', entityId: id });
      return tx.dataImport.findFirstOrThrow({ where: { id } });
    });
    return toSummary(row);
  }

  /**
   * "Download problem rows": the rows left out, on the template's sheets (with its dropdowns),
   * each with an Error column saying why, to fix and import again.
   */
  async problems(id: string): Promise<Buffer> {
    const imp = await this.find(id);
    if (imp.status !== 'READY' || !imp.preview || !imp.fileKey) throw gone();
    const preview = imp.preview as unknown as ImportPreview;
    const wb = await readWorkbook(await this.storage.get(imp.fileKey));
    const out = templateWorkbook(await this.templateFacts());
    for (const sheet of TEMPLATE_SHEETS) {
      const why = new Map(
        preview[sheet.key]
          .filter((r) => r.state === 'PROBLEM')
          .map((r) => [r.row, r.problems.join('; ')]),
      );
      const ws = out.getWorksheet(sheet.name)!;
      const errCol = sheet.columns.length + 1;
      const head = ws.getRow(1).getCell(errCol);
      head.value = PROBLEM_COLUMN;
      head.font = { bold: true, color: { argb: 'FF9B1C1C' } };
      ws.getColumn(errCol).width = 60;
      for (const r of wb[sheet.key]) {
        const reason = why.get(r.row);
        if (!reason) continue;
        ws.addRow([...sheet.columns.map((c) => r.cells[c.key] ?? null), reason]);
      }
    }
    return Buffer.from(await out.xlsx.writeBuffer());
  }

  private async find(id: string): Promise<DataImport> {
    const imp = await this.prisma.db.dataImport.findFirst({ where: { id } });
    if (!imp) throw Errors.notFound();
    return imp;
  }
}

export function toSummary(r: DataImport): ImportSummary {
  const undoUntil =
    r.status === 'DONE' && r.finishedAt
      ? new Date(r.finishedAt.getTime() + IMPORT_UNDO_DAYS * DAY_MS).toISOString()
      : null;
  return {
    id: r.id,
    status: r.status,
    fileName: r.fileName,
    progress: r.progress,
    stage: r.stage,
    counts: (r.counts as ImportCounts | null) ?? null,
    error: r.error,
    createdByName: r.createdByName,
    createdAt: r.createdAt.toISOString(),
    confirmedAt: r.confirmedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    undoneAt: r.undoneAt?.toISOString() ?? null,
    undoneByName: r.undoneByName,
    undoUntil,
    expiresAt: r.expiresAt.toISOString(),
  };
}
