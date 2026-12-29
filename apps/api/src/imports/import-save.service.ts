import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import {
  IMPORT_UNDO_DAYS,
  type ImportCounts,
  type ImportPreview,
  type ImportSummary,
  lagosInstant,
} from '@gaskiya/shared';
import type { Queue } from 'bullmq';
import { auditFirm } from '../audit/audit.js';
import { currentMember } from '../common/context/current-member.js';
import { AppError, Errors } from '../common/http/app-error.js';
import { firmUrl } from '../common/urls.js';
import { uuid7 } from '../common/uuid7.js';
import { type DataImport, Prisma } from '../../generated/prisma/client.js';
import { dateValue } from '../hearings/hearing-view.js';
import { QUEUES } from '../jobs/queues.js';
import { importDoneTemplate } from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { lockFirm } from '../prisma/prisma.factory.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { checkRows } from './check.js';
import { loadFacts } from './facts.js';
import { type ImportJob, ImportsService, NO_ROWS, toSummary } from './imports.service.js';
import { type ImportPlan, planImport } from './plan.js';
import { readWorkbook } from './read-workbook.js';

const DAY_MS = 86_400_000;
/** Another run saved (or stopped) this import first. */
class AlreadySaved extends Error {}
/** Rows written per statement, so progress moves and statements stay a sensible size. */
const CHUNK = 500;
const SUIT_TAKEN =
  'A case with one of these suit numbers was added while the import was saving. Nothing was imported: upload the file again.';

/**
 * Confirm, save and undo (SPEC "Excel import and export"). Saving checks every row again against
 * the firm's records as they are now, then writes everything in one transaction: all or nothing.
 */
@Injectable()
export class ImportSaveService {
  private readonly logger = new Logger(ImportSaveService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly email: EmailService,
    private readonly imports: ImportsService,
    @InjectQueue(QUEUES.imports) private readonly queue: Queue,
  ) {}

  /** Starts saving. Every question must have an answer. */
  async confirm(id: string): Promise<ImportSummary> {
    const me = currentMember();
    const imp = await this.prisma.db.dataImport.findFirst({ where: { id } });
    if (!imp) throw Errors.notFound();
    if (imp.status !== 'READY' || !imp.preview)
      throw Errors.conflict('Only a checked import that’s waiting can be confirmed.');
    const preview = imp.preview as unknown as ImportPreview;
    const choices = (imp.choices ?? {}) as Record<string, string>;
    const unanswered = [...preview.clients, ...preview.cases].filter(
      (r) =>
        r.state !== 'PROBLEM' &&
        r.choice &&
        (choices[r.choice.key] ?? r.choice.defaultValue) === null,
    ).length;
    if (unanswered)
      throw new AppError(
        'VALIDATION',
        400,
        `${unanswered} ${unanswered === 1 ? 'row needs' : 'rows need'} a choice before you confirm.`,
      );
    const counts = imp.counts as ImportCounts;
    const row = await this.prisma.db.$transaction(async (tx) => {
      const { count } = await tx.dataImport.updateMany({
        where: { id, status: 'READY' },
        data: {
          status: 'IMPORTING',
          progress: 0,
          stage: 'Waiting to start',
          confirmedAt: new Date(),
          confirmedById: me.userId,
          confirmedByName: me.userName,
        },
      });
      if (!count) throw Errors.conflict('Only a checked import that’s waiting can be confirmed.');
      await auditFirm(tx, {
        action: 'import.confirmed',
        entity: 'import',
        entityId: id,
        changes: {
          clients: counts.clients.new,
          cases: counts.cases.new + counts.cases.choices,
          parties: counts.parties.new,
          problems: counts.clients.problems + counts.cases.problems + counts.parties.problems,
        },
      });
      return tx.dataImport.findFirstOrThrow({ where: { id } });
    });
    await this.queue
      .add('save', { firmId: me.firmId, importId: id } satisfies ImportJob, { jobId: `save-${id}` })
      .catch((e: Error) => this.logger.error(`could not queue the import save: ${e.message}`));
    return toSummary(row);
  }

  // ───────────── The save job ─────────────

  /** Idempotent: only an import still IMPORTING is saved, and the save is one transaction. */
  async runSave(importId: string): Promise<{ status: string }> {
    const db = this.prisma.db;
    const imp = await db.dataImport.findFirst({ where: { id: importId, status: 'IMPORTING' } });
    if (!imp?.fileKey || !imp.preview) return { status: 'not-importing' };
    const step = (progress: number, stage: string) =>
      db.dataImport.updateMany({
        where: { id: imp.id, status: 'IMPORTING' },
        data: { progress, stage },
      });

    await step(5, 'Checking the rows again');
    const wb = await readWorkbook(await this.storage.get(imp.fileKey));
    const facts = await loadFacts(
      this.prisma,
      imp.firmId,
      { membershipId: imp.membershipId, name: imp.createdByName },
      wb,
    );
    const planned = planImport(
      checkRows(wb, facts),
      imp.preview as unknown as ImportPreview,
      (imp.choices ?? {}) as Record<string, string>,
      facts,
    );
    if (!planned.ok) return this.imports.fail(imp.id, planned.reason);

    let saved: NonNullable<ImportCounts['saved']>;
    try {
      saved = await this.write(imp, planned.plan, step);
    } catch (e) {
      if (e instanceof AlreadySaved) return { status: 'not-importing' };
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        return this.imports.fail(imp.id, SUIT_TAKEN);
      throw e;
    }
    await this.storage.delete(imp.fileKey);
    await this.tell(imp, saved);
    return { status: 'done' };
  }

  private async write(
    imp: DataImport,
    plan: ImportPlan,
    step: (progress: number, stage: string) => Promise<unknown>,
  ): Promise<NonNullable<ImportCounts['saved']>> {
    const by = { id: imp.confirmedById, name: imp.confirmedByName ?? imp.createdByName };
    const now = new Date();
    const firmId = imp.firmId;
    const total = plan.clients.length + plan.cases.length + plan.parties.length || 1;
    let done = 0;
    const tick = (n: number, what: string) => {
      done += n;
      return step(10 + Math.round((done / total) * 85), what);
    };

    return this.prisma.db.$transaction(
      async (tx) => {
        await lockFirm(tx, firmId);
        // A second run (a retry, or a stalled job picked up again) waits for the lock above, then
        // finds the import no longer importing and writes nothing.
        const still = await tx.dataImport.count({ where: { id: imp.id, status: 'IMPORTING' } });
        if (!still) throw new AlreadySaved();
        // Judges the firm adds (shared model: the firm is named on the row).
        const judgeIds: string[] = [];
        for (const j of plan.judges) {
          const found = await tx.judge.findFirst({
            where: { courtId: j.courtId, addedByFirmId: firmId, nameNorm: j.nameNorm },
            select: { id: true },
          });
          judgeIds.push(
            found?.id ??
              (
                await tx.judge.create({
                  data: {
                    courtId: j.courtId,
                    name: j.name,
                    nameNorm: j.nameNorm,
                    addedByFirmId: firmId,
                  },
                  select: { id: true },
                })
              ).id,
          );
        }

        const clientIds = plan.clients.map(() => uuid7());
        for (let i = 0; i < plan.clients.length; i += CHUNK) {
          const part = plan.clients.slice(i, i + CHUNK);
          await tx.client.createMany({
            data: part.map((c, k) => ({
              id: clientIds[i + k]!,
              firmId,
              type: c.type,
              name: c.name,
              nameNorm: c.nameNorm,
              phone: c.phone,
              email: c.email,
              address: c.address,
              notes: c.notes,
              importId: imp.id,
              createdById: by.id,
              ...(c.agreed
                ? {
                    updatesAgreed: true,
                    updatesAgreedAt: now,
                    updatesAgreedById: by.id,
                    updatesAgreedByName: by.name,
                  }
                : {}),
            })),
          });
          await tick(
            part.length,
            `Saving clients (${Math.min(i + CHUNK, plan.clients.length)} of ${plan.clients.length})`,
          );
        }

        const caseIds = plan.cases.map(() => uuid7());
        let hearings = 0;
        for (let i = 0; i < plan.cases.length; i += CHUNK) {
          const part = plan.cases.slice(i, i + CHUNK);
          const ids = caseIds.slice(i, i + CHUNK);
          await tx.case.createMany({
            data: part.map((c, k) => ({
              id: ids[k]!,
              firmId,
              clientId:
                'existingId' in c.client ? c.client.existingId : clientIds[c.client.newIndex]!,
              title: c.data.title,
              suitNumber: c.data.suitNorm ? c.data.suitNumber : null,
              suitNumberNorm: c.data.suitNorm,
              caseType: c.data.caseType,
              caseTypeDetail: c.data.caseType === 'OTHER' ? c.data.caseTypeDetail : null,
              status: c.data.status,
              // Imported already closed: the real closing date isn't known.
              ...(c.data.status === 'CLOSED'
                ? { closedAt: new Date(), closedAtEstimated: true }
                : {}),
              courtId: c.courtId,
              judgeId: c.judge
                ? 'id' in c.judge
                  ? c.judge.id
                  : judgeIds[c.judge.newIndex]!
                : null,
              importId: imp.id,
              createdById: by.id,
            })),
          });
          await tx.caseAssignment.createMany({
            data: part.flatMap((c, k) =>
              c.data.assignees.map((membershipId) => ({
                firmId,
                caseId: ids[k]!,
                membershipId,
                assignedById: by.id,
              })),
            ),
          });
          const hs = part.flatMap((c, k) =>
            c.data.hearing
              ? [
                  {
                    firmId,
                    caseId: ids[k]!,
                    date: dateValue(c.data.hearing.date),
                    time: c.data.hearing.time,
                    startsAt: lagosInstant(c.data.hearing.date, c.data.hearing.time),
                    purpose: c.data.hearing.purpose,
                    purposeDetail:
                      c.data.hearing.purpose === 'OTHER' ? c.data.hearing.purposeDetail : null,
                    createdById: by.id,
                    createdByName: by.name,
                  },
                ]
              : [],
          );
          if (hs.length) await tx.hearing.createMany({ data: hs });
          hearings += hs.length;
          await tick(
            part.length,
            `Saving cases (${Math.min(i + CHUNK, plan.cases.length)} of ${plan.cases.length})`,
          );
        }

        for (let i = 0; i < plan.parties.length; i += CHUNK) {
          const part = plan.parties.slice(i, i + CHUNK);
          await tx.caseParty.createMany({
            data: part.map((p) => ({
              firmId,
              caseId: caseIds[p.caseIndex]!,
              name: p.name,
              nameNorm: p.nameNorm,
              role: p.role,
            })),
          });
          await tick(part.length, 'Saving parties');
        }

        const saved = {
          clients: plan.clients.length,
          cases: plan.cases.length,
          parties: plan.parties.length,
          hearings,
          judges: plan.judges.length,
        };
        const counts = { ...(imp.counts as ImportCounts), saved };
        await tx.dataImport.update({
          where: { id: imp.id },
          data: {
            status: 'DONE',
            progress: 100,
            stage: null,
            finishedAt: new Date(),
            fileKey: null,
            counts,
            ...NO_ROWS,
          },
        });
        await auditFirm(
          tx,
          { action: 'import.done', entity: 'import', entityId: imp.id, changes: saved },
          by,
        );
        return saved;
      },
      { timeout: 10 * 60_000, maxWait: 30_000 },
    );
  }

  /** Emails the Admin who confirmed: counts only. */
  private async tell(imp: DataImport, saved: NonNullable<ImportCounts['saved']>) {
    if (!imp.confirmedById) return;
    const [user, firm] = await Promise.all([
      this.prisma.unscoped.user.findUnique({
        where: { id: imp.confirmedById },
        select: { email: true, fullName: true },
      }),
      this.prisma.db.firm.findFirstOrThrow({ select: { name: true, slug: true } }),
    ]);
    if (!user?.email) return;
    const c = imp.counts as ImportCounts;
    await this.email
      .send({
        to: user.email,
        firmId: imp.firmId,
        dedupeKey: `import-done:${imp.id}`,
        email: importDoneTemplate({
          name: user.fullName,
          firmName: firm.name,
          saved,
          leftOut: c.clients.problems + c.cases.problems + c.parties.problems,
          url: firmUrl(firm.slug, '/settings/import-export'),
        }),
      })
      .catch((e: Error) => this.logger.error(`import email failed: ${e.message}`));
  }

  // ───────────── Undo ─────────────

  /**
   * "Undo this import", for 7 days: moves the import's cases, then its clients, to Trash (where
   * they can be restored for 30 days). A client who now has other cases stays.
   */
  async undo(id: string): Promise<ImportSummary> {
    const me = currentMember();
    return this.prisma.db.$transaction(async (tx) => {
      await lockFirm(tx, me.firmId);
      const imp = await tx.dataImport.findFirst({ where: { id } });
      if (!imp) throw Errors.notFound();
      if (imp.status !== 'DONE' || !imp.finishedAt)
        throw Errors.conflict('Only a finished import can be undone.');
      if (imp.finishedAt.getTime() + IMPORT_UNDO_DAYS * DAY_MS < Date.now())
        throw Errors.conflict(
          `An import can be undone for ${IMPORT_UNDO_DAYS} days after it finished.`,
        );
      const now = new Date();
      const cases = await tx.case.updateMany({
        where: { importId: id, deletedAt: null },
        data: { deletedAt: now, deletedById: me.userId },
      });
      const clients = await tx.client.updateMany({
        where: { importId: id, deletedAt: null, cases: { none: { deletedAt: null } } },
        data: { deletedAt: now, deletedById: me.userId },
      });
      const kept = await tx.client.count({ where: { importId: id, deletedAt: null } });
      await tx.dataImport.update({
        where: { id },
        data: { status: 'UNDONE', undoneAt: now, undoneByName: me.userName },
      });
      await auditFirm(tx, {
        action: 'import.undone',
        entity: 'import',
        entityId: id,
        changes: { cases: cases.count, clients: clients.count, clientsKept: kept },
      });
      return toSummary(await tx.dataImport.findFirstOrThrow({ where: { id } }));
    });
  }

  // ───────────── Clean-up ─────────────

  /** Daily: previews left unconfirmed for 7 days are thrown away (file and rows). Across firms. */
  async sweep(now = new Date()): Promise<number> {
    // Unscoped on purpose: a system job across firms; each row names its firm.
    const due = await this.prisma.unscoped.dataImport.findMany({
      where: { status: { in: ['CHECKING', 'READY'] }, expiresAt: { lte: now } },
      select: { id: true, fileKey: true },
    });
    for (const d of due) {
      if (d.fileKey) await this.storage.delete(d.fileKey);
      await this.prisma.unscoped.dataImport.updateMany({
        where: { id: d.id, status: { in: ['CHECKING', 'READY'] } },
        data: { status: 'EXPIRED', fileKey: null, stage: null, ...NO_ROWS },
      });
    }
    if (due.length) this.logger.log(`imports expired: ${due.length}`);
    return due.length;
  }
}
