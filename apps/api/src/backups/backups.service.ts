import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { lagosDateKey } from '@gaskiya/shared';
import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env.js';
import { decryptFile, devIdentity, encryptFile } from './backup-crypto.js';
import { BackupStore } from './backup-store.js';
import { checkPgTools, databaseName, majorOf, pgEnv, runPg } from './pg-tools.js';

/**
 * The backups bucket's lock (RUNBOOK: a 14-day retention rule on db/): no backup can be deleted,
 * by us or by a leaked key, until it is 14 days old.
 */
export const BACKUP_LOCK_DAYS = 14;
/**
 * Backups are deleted once older than this: a day past the lock, so a delete is never refused
 * (SPEC "Backups": kept 14 days, removed on the 15th).
 */
export const PRUNE_AFTER_DAYS = BACKUP_LOCK_DAYS + 1;
const DAY = 86_400_000;

const NAME = /^gaskiya-(\d{4}-\d{2}-\d{2})\.dump\.age$/;

export function backupName(dateKey: string): string {
  return `gaskiya-${dateKey}.dump.age`;
}

export interface BackupResult {
  name: string;
  skipped: boolean;
  bytes: number;
  pruned: string[];
  /** Old enough to go, but the store refused (a lock longer than ours): tried again tomorrow. */
  kept: string[];
}

export interface RestoreCheckResult {
  name: string;
  /** live: -1 when not compared with a live database (a restore drill on your own machine). */
  tables: { table: string; live: number; restored: number }[];
  latestMigrationLive: string | null;
  latestMigrationRestored: string | null;
  ok: boolean;
}

/** Row counts of every table, in one query, so the check needs only psql. */
const COUNT_SQL = `select table_name || '|' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name`;
const MIGRATION_SQL = `select migration_name from _prisma_migrations where finished_at is not null order by migration_name desc limit 1`;

/**
 * Nightly encrypted database backups and the restore check (SPEC "Backups").
 * - run(): pg_dump (custom format) → age, to the public key → the backup store, named by the
 *   Lagos date. Idempotent: a date that already has a backup is skipped. Then backups older than
 *   15 days go (after the bucket's 14-day lock); a delete the store refuses waits for tomorrow.
 * - restoreCheck(): the newest backup is decrypted with the private key and restored into a
 *   scratch database ("<name>_restore_check", never the live one), checked (and compared table
 *   by table with the live one, when it can be reached), then dropped.
 * Logs names and counts only, never connection details or data.
 */
@Injectable()
export class BackupsService {
  private readonly logger = new Logger(BackupsService.name);

  constructor(private readonly databaseUrl = env().DATABASE_URL) {}

  private store() {
    return new BackupStore();
  }

  /**
   * Finds pg_dump and pg_restore of the database's major version, or throws a clear message.
   * Checked at startup (BackupsModule) and before every backup and restore check.
   */
  async checkTools(): Promise<{ server: number; tools: string }> {
    const v = await runPg('psql', ['-Atc', 'show server_version_num'], pgEnv(this.databaseUrl));
    const server = majorOf(v.trim());
    const t = await checkPgTools(server);
    return { server, tools: t.dir ?? 'PATH' };
  }

  async run(now = new Date()): Promise<BackupResult> {
    await this.checkTools();
    const store = this.store();
    const today = lagosDateKey(now);
    const name = backupName(today);
    const existing = await store.list();
    let bytes = 0;
    const skipped = existing.some((b) => b.name === name);
    if (!skipped) {
      const dir = await mkdtemp(join(tmpdir(), 'gaskiya-backup-'));
      try {
        const dump = join(dir, 'db.dump');
        const enc = join(dir, name);
        await runPg(
          'pg_dump',
          ['--format=custom', '--no-owner', '--no-acl', '--file', dump],
          pgEnv(this.databaseUrl),
        );
        await encryptFile(dump, enc);
        bytes = (await stat(enc)).size;
        await store.put(name, enc);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
      this.logger.log(`Backup ${name} stored (${bytes} bytes)`);
    }
    const cutoff = now.getTime() - PRUNE_AFTER_DAYS * DAY;
    const pruned: string[] = [];
    const kept: string[] = [];
    for (const b of existing) {
      if (!NAME.test(b.name) || b.lastModified.getTime() >= cutoff) continue;
      try {
        await store.delete(b.name);
        pruned.push(b.name);
      } catch (e) {
        // Never fails the night's backup: it is safe, and the next run tries again.
        kept.push(b.name);
        this.logger.warn(`Backup ${b.name} not removed yet: ${(e as Error).name}`);
      }
    }
    if (pruned.length)
      this.logger.log(`Removed ${pruned.length} backup(s) older than ${PRUNE_AFTER_DAYS} days`);
    return { name, skipped, bytes, pruned, kept };
  }

  /**
   * `identity`: the private key (AGE-SECRET-KEY-1…); development and tests derive one.
   * `compareLive`: compare row counts with the database at DATABASE_URL. Off for a drill on your
   * own machine, where DATABASE_URL is your local server and only hosts the scratch database: the
   * check is then that it restores whole (pg_restore stops at the first error) with its tables and
   * migration history; latestMigrationLive is then this code's newest migration, for comparison.
   */
  async restoreCheck(
    opts: { identity?: string; name?: string; compareLive?: boolean } = {},
  ): Promise<RestoreCheckResult> {
    const identity = opts.identity ?? devIdentity();
    const compareLive = opts.compareLive ?? true;
    // The scratch database is the live name plus "_restore_check", and is dropped afterwards.
    // A live name that already ends that way (or is too long to extend) is refused.
    const live = databaseName(this.databaseUrl);
    const scratch = `${live}_restore_check`;
    if (!live || live.endsWith('_restore_check') || scratch.length > 63) {
      throw new Error('Refusing to restore over the live database');
    }
    await this.checkTools();
    const store = this.store();
    const names = (await store.list()).map((b) => b.name).filter((n) => NAME.test(n));
    const name = opts.name ?? names.at(-1);
    if (!name || !names.includes(name)) throw new Error('No backup to restore');
    const admin = pgEnv(this.databaseUrl, 'postgres');
    const dir = await mkdtemp(join(tmpdir(), 'gaskiya-restore-'));
    try {
      const enc = join(dir, name);
      const dump = join(dir, 'db.dump');
      await store.download(name, enc);
      await decryptFile(enc, dump, identity);
      await runPg('dropdb', ['--if-exists', scratch], admin);
      await runPg('createdb', [scratch], admin);
      await runPg(
        'pg_restore',
        ['--no-owner', '--no-acl', '--exit-on-error', '--dbname', scratch, dump],
        pgEnv(this.databaseUrl),
      );
      const counts = async (db: string) => {
        const out = await runPg(
          'psql',
          ['-At', '-v', 'ON_ERROR_STOP=1', '-c', COUNT_SQL],
          pgEnv(this.databaseUrl, db),
        );
        return new Map(
          out
            .trim()
            .split('\n')
            .filter(Boolean)
            .map((l) => {
              const i = l.lastIndexOf('|');
              return [l.slice(0, i), Number(l.slice(i + 1))] as const;
            }),
        );
      };
      const migration = async (db: string) =>
        (await runPg('psql', ['-At', '-c', MIGRATION_SQL], pgEnv(this.databaseUrl, db))).trim() ||
        null;
      const b = await counts(scratch);
      const mb = await migration(scratch);
      if (!compareLive) {
        const expected = await latestMigrationInCode();
        const tables = [...b.keys()].map((t) => ({ table: t, live: -1, restored: b.get(t)! }));
        // Restored, with its tables and migration history. Its newest migration is shown beside
        // this code's: they differ when this checkout is ahead of what is deployed.
        const ok = b.size > 0 && mb !== null;
        return { name, tables, latestMigrationLive: expected, latestMigrationRestored: mb, ok };
      }
      const [a, ma] = [await counts(live), await migration(live)];
      const tables = [...a.keys()].map((t) => ({
        table: t,
        live: a.get(t)!,
        restored: b.get(t) ?? -1,
      }));
      const ok = tables.every((t) => t.restored >= 0) && b.size === a.size && ma === mb;
      return { name, tables, latestMigrationLive: ma, latestMigrationRestored: mb, ok };
    } finally {
      await runPg('dropdb', ['--if-exists', scratch], admin).catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  }
}

/** The newest migration this code ships (prisma/migrations), or null when not on disk. */
async function latestMigrationInCode(): Promise<string | null> {
  try {
    const dirs = await readdir(resolve('prisma/migrations'), { withFileTypes: true });
    return (
      dirs
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
        .at(-1) ?? null
    );
  } catch {
    return null;
  }
}
