import { Injectable, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import {
  CONTACTS,
  daysBetween,
  formatBytes,
  formatDate,
  lagosDateKey,
  startOfWeek,
  storageToFreeText,
  TRIAL_STORAGE_NOTICE_DAYS,
} from '@gaskiya/shared';
import { runAsFirm } from '../common/context/request-context.js';
import { firmUrl } from '../common/urls.js';
import {
  operatorAlertTemplate,
  storageReminderTemplate,
  storageTrialTemplate,
} from '../notifications/email.templates.js';
import { EmailService } from '../notifications/email.service.js';
import { LOGO_PATH, logoKey } from '../firms/firm-settings.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from '../storage/storage.service.js';
import { limitWithPacks, packBytesByFirm, trialStorageShortfall } from './storage-limits.js';
import { storageUsedByFirm } from './storage-usage.js';

/** A stored file with no row is deleted only once it is this old (a write may be under way). */
export const ORPHAN_AGE_MS = 24 * 3600 * 1000;

type FileKind = 'DOCUMENT' | 'LOGO' | 'IMPORT' | 'EXPORT';
export interface StorageCheckResult {
  dryRun: boolean;
  objects: number;
  /** Files with no row, older than 24 hours (deleted unless a dry run). Keys only. */
  orphans: string[];
  orphanBytes: number;
  deleted: number;
  /** Rows whose file is missing, by firm and kind. */
  missing: { firmId: string; kind: FileKind; count: number }[];
}

/** Weekly reminders go to firms at this share of their storage or more. */
export const STORAGE_REMIND_PERCENT = 95;

/** Storage jobs across firms (SPEC "Documents", storage). Each is idempotent. */
@Injectable()
export class StorageJobsService {
  private readonly logger = new Logger(StorageJobsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailService,
    private readonly storage: StorageService,
  ) {}

  /**
   * The weekly storage check (Sunday 03:30 Lagos): lists the private bucket and compares it with
   * the database. Files no row points at (documents, logos, imports, exports, unfinished writes)
   * and older than 24 hours are deleted; rows whose file is missing are reported (Sentry and the
   * console's Operations). `dryRun` deletes nothing. `firmIds` limits it to those firms' files
   * (tests). Unscoped on purpose: a system job across firms; keys, sizes and counts only.
   * Idempotent: a second run finds nothing more to delete.
   */
  async reconcile(
    opts: { dryRun?: boolean; now?: Date; firmIds?: string[] } = {},
  ): Promise<StorageCheckResult> {
    const dryRun = opts.dryRun ?? false;
    const now = opts.now ?? new Date();
    const db = this.prisma.unscoped;
    const run = await db.storageCheck.create({ data: { dryRun, status: 'running' } });
    try {
      const only = opts.firmIds;
      const byFirm = only ? { firmId: { in: only } } : {};
      const [docs, firms, imports, exports, pending] = await Promise.all([
        db.document.findMany({
          where: byFirm,
          select: { firmId: true, storageKey: true, scanStatus: true },
        }),
        db.firm.findMany({
          where: { logoUrl: { not: null }, ...(only ? { id: { in: only } } : {}) },
          select: { id: true, logoUrl: true },
        }),
        db.dataImport.findMany({
          where: { ...byFirm, fileKey: { not: null } },
          select: { firmId: true, fileKey: true },
        }),
        db.dataExport.findMany({
          where: { ...byFirm, fileKey: { not: null } },
          select: { firmId: true, fileKey: true },
        }),
        db.pendingUpload.findMany({
          where: byFirm,
          select: { id: true, storageKey: true, createdAt: true },
        }),
      ]);
      // Every key a row points at, with whose and what kind it is.
      const rows = new Map<string, { firmId: string; kind: FileKind; expected: boolean }>();
      for (const d of docs)
        // A blocked (infected) file was deleted on purpose; its row stays without one.
        rows.set(d.storageKey, {
          firmId: d.firmId,
          kind: 'DOCUMENT',
          expected: d.scanStatus !== 'INFECTED',
        });
      for (const f of firms) {
        const m = LOGO_PATH.exec(f.logoUrl!);
        if (m)
          rows.set(logoKey(m[1]!, `${m[2]}.${m[3]}`), {
            firmId: f.id,
            kind: 'LOGO',
            expected: true,
          });
      }
      for (const i of imports)
        rows.set(i.fileKey!, { firmId: i.firmId, kind: 'IMPORT', expected: true });
      for (const e of exports)
        rows.set(e.fileKey!, { firmId: e.firmId, kind: 'EXPORT', expected: true });

      const prefixes = only
        ? only.flatMap((id) => [`${id}/`, `imports/${id}/`, `exports/${id}/`])
        : [''];
      const objects = await this.storage.list(prefixes);
      const stored = new Set(objects.map((o) => o.key));
      const cutoff = now.getTime() - ORPHAN_AGE_MS;
      const orphans = objects.filter((o) => !rows.has(o.key) && o.lastModified.getTime() < cutoff);

      let deleted = 0;
      if (!dryRun) {
        for (const o of orphans) {
          try {
            await this.storage.delete(o.key);
            deleted++;
          } catch (e) {
            this.logger.warn(`storage check: delete failed: ${(e as Error).message}`);
          }
        }
        // Unfinished writes older than 24 hours: their files are gone now (or never came).
        const gone = new Set(orphans.map((o) => o.key));
        const stale = pending.filter(
          (p) =>
            p.createdAt.getTime() < cutoff &&
            (gone.has(p.storageKey) || !stored.has(p.storageKey) || rows.has(p.storageKey)),
        );
        if (stale.length)
          await db.pendingUpload.deleteMany({ where: { id: { in: stale.map((p) => p.id) } } });
      }

      const missingBy = new Map<string, { firmId: string; kind: FileKind; count: number }>();
      for (const [key, r] of rows) {
        if (!r.expected || stored.has(key)) continue;
        const id = `${r.firmId}:${r.kind}`;
        const m = missingBy.get(id) ?? { firmId: r.firmId, kind: r.kind, count: 0 };
        m.count++;
        missingBy.set(id, m);
      }
      const missing = [...missingBy.values()].sort((a, b) => b.count - a.count);
      const missingTotal = missing.reduce((t, m) => t + m.count, 0);
      const orphanBytes = orphans.reduce((t, o) => t + o.bytes, 0);
      await db.storageCheck.update({
        where: { id: run.id },
        data: {
          status: 'ok',
          objects: objects.length,
          orphans: orphans.length,
          orphanBytes: BigInt(orphanBytes),
          deleted,
          missing: missing.slice(0, 50),
          missingTotal,
          finishedAt: new Date(),
        },
      });
      const line = `storage check${dryRun ? ' (dry run)' : ''}: ${objects.length} files, ${orphans.length} with no row (${deleted} deleted), ${missingTotal} rows missing their file`;
      this.logger.log(line);
      if (missingTotal) {
        const firms = new Set(missing.map((m) => m.firmId)).size;
        Sentry.captureMessage(line, {
          level: 'error',
          tags: { area: 'storage', step: 'storage-check' },
          extra: { missingTotal, firms },
        });
        this.email.sendInBackground({
          to: CONTACTS.admin,
          firmId: null,
          email: operatorAlertTemplate({
            subject: 'Storage check: files missing',
            lines: [
              `The weekly storage check found ${missingTotal} row${missingTotal === 1 ? '' : 's'} whose file is missing from the bucket, across ${firms} firm${firms === 1 ? '' : 's'}.`,
              line,
            ],
          }),
        });
      }
      return {
        dryRun,
        objects: objects.length,
        orphans: orphans.map((o) => o.key),
        orphanBytes,
        deleted,
        missing,
      };
    } catch (e) {
      await db.storageCheck.update({
        where: { id: run.id },
        data: {
          status: 'failed',
          error: (e as Error).message.slice(0, 300),
          finishedAt: new Date(),
        },
      });
      throw e;
    }
  }

  /**
   * Monday 09:00 Lagos: every firm still at 95% or more is reminded (its active Admins), once a
   * week. Expired and closed firms are skipped (nobody can upload there anyway).
   */
  async remindFull(now = new Date()): Promise<{ firms: number }> {
    // Unscoped on purpose: a system job across firms; ids, plans and statuses only.
    const firms = await this.prisma.unscoped.firm.findMany({
      where: { purgedAt: null, closedAt: null, subscriptionStatus: { not: 'EXPIRED' } },
      select: { id: true, slug: true, name: true, plan: true, subscriptionStatus: true },
    });
    const used = await storageUsedByFirm(
      this.prisma.unscoped,
      firms.map((f) => f.id),
    );
    const packs = await packBytesByFirm(
      this.prisma.unscoped,
      firms.map((f) => f.id),
      now,
    );
    const week = startOfWeek(lagosDateKey(now));
    let reminded = 0;
    for (const f of firms) {
      const limit = limitWithPacks(f.plan, f.subscriptionStatus, packs.get(f.id) ?? 0);
      const bytes = used.get(f.id) ?? 0;
      if (limit === null || bytes < (limit * STORAGE_REMIND_PERCENT) / 100) continue;
      const percent = Math.min(100, Math.floor((bytes / limit) * 100));
      const sent = await runAsFirm({ id: f.id, slug: f.slug }, () =>
        this.toAdmins(f.id, (a) => ({
          to: a.email,
          firmId: f.id,
          dedupeKey: `storage-reminder:${f.id}:${week}:${a.userId}`,
          email: storageReminderTemplate({
            name: a.fullName,
            firmName: f.name,
            percent,
            used: formatBytes(bytes),
            limit: formatBytes(limit),
            trashUrl: firmUrl(f.slug, '/trash'),
            storageUrl: firmUrl(f.slug, '/settings/storage'),
            billingUrl: firmUrl(f.slug, '/settings/billing'),
          }),
        })),
      );
      if (sent) reminded++;
    }
    if (reminded)
      this.logger.log(`storage reminders: ${reminded} firm(s) at ${STORAGE_REMIND_PERCENT}%+`);
    return { firms: reminded };
  }

  /**
   * Daily 09:00 Lagos: a trial ending in 7 days or 1 day (Lagos dates) whose firm stores more
   * than the plan after the trial allows (the one paid for, else the cheapest): its Admins are
   * told what to free. Once per notice (dedupe keys), so retries and double runs are harmless.
   */
  async trialCheck(now = new Date()): Promise<{ firms: number }> {
    const today = lagosDateKey(now);
    // Unscoped on purpose: a system job across firms; ids, plans, statuses and dates only.
    const firms = (
      await this.prisma.unscoped.firm.findMany({
        where: {
          purgedAt: null,
          closedAt: null,
          subscriptionStatus: 'TRIAL',
          trialEndsAt: { gt: now, lte: new Date(now.getTime() + 8 * 864e5) },
        },
        select: {
          id: true,
          slug: true,
          name: true,
          plan: true,
          subscriptionStatus: true,
          trialEndsAt: true,
        },
      })
    ).filter((f) =>
      (TRIAL_STORAGE_NOTICE_DAYS as readonly number[]).includes(
        daysBetween(today, lagosDateKey(f.trialEndsAt)),
      ),
    );
    const used = await storageUsedByFirm(
      this.prisma.unscoped,
      firms.map((f) => f.id),
    );
    let told = 0;
    for (const f of firms) {
      const short = trialStorageShortfall(f, used.get(f.id) ?? 0, now);
      if (!short) continue;
      const days = daysBetween(today, lagosDateKey(f.trialEndsAt));
      const sent = await runAsFirm({ id: f.id, slug: f.slug }, () =>
        this.toAdmins(f.id, (a) => ({
          to: a.email,
          firmId: f.id,
          dedupeKey: `storage-trial:${f.id}:${days}:${a.userId}`,
          email: storageTrialTemplate({
            name: a.fullName,
            firmName: f.name,
            endsOn: formatDate(f.trialEndsAt),
            shortfall: storageToFreeText({
              plan: short.plan,
              storage: { usedBytes: short.usedBytes, limitBytes: short.limitBytes, packBytes: 0 },
              storageToFreeBytes: short.usedBytes - short.limitBytes,
            }),
            trashUrl: firmUrl(f.slug, '/trash'),
            storageUrl: firmUrl(f.slug, '/settings/storage'),
            billingUrl: firmUrl(f.slug, '/settings/billing'),
          }),
        })),
      );
      if (sent) told++;
    }
    return { firms: told };
  }

  /** Emails every active, verified Admin of the current firm. Returns how many were sent. */
  async toAdmins(
    firmId: string,
    make: (a: {
      userId: string;
      email: string;
      fullName: string;
    }) => Parameters<EmailService['send']>[0],
  ): Promise<number> {
    const admins = await this.prisma.db.membership.findMany({
      where: {
        status: 'ACTIVE',
        role: 'ADMIN',
        user: { status: 'ACTIVE', emailVerifiedAt: { not: null } },
      },
      select: { userId: true, user: { select: { email: true, fullName: true } } },
    });
    let sent = 0;
    for (const a of admins) {
      if (!a.user.email) continue;
      try {
        if (
          await this.email.send(
            make({ userId: a.userId, email: a.user.email, fullName: a.user.fullName }),
          )
        )
          sent++;
      } catch (e) {
        this.logger.error(`storage email for firm ${firmId} failed: ${(e as Error).message}`);
        throw e; // the job retries; the dedupe key stops a second copy to those already sent
      }
    }
    return sent;
  }
}
