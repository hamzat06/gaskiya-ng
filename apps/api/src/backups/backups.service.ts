import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addDays, lagosDateKey } from '@gaskiya/shared';
import { Injectable, Logger } from '@nestjs/common';
import { env } from '../config/env.js';
import { decryptFile, encryptFile } from './backup-crypto.js';
import { BackupStore } from './backup-store.js';
import { checkPgTools, databaseName, majorOf, pgEnv, runPg } from './pg-tools.js';

/** Backups kept, counting today's (SPEC "Backups": 14 days). */
export const KEEP_DAYS = 14;

const NAME = /^gaskiya-(\d{4}-\d{2}-\d{2})\.dump\.enc$/;

export function backupName(dateKey: string): string {
  return `gaskiya-${dateKey}.dump.enc`;
}

export interface BackupResult {
  name: string;
  skipped: boolean;
  bytes: number;
  pruned: string[];
}

export interface RestoreCheckResult {
  name: string;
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
 * - run(): pg_dump (custom format) → AES-256-GCM → the backup store, named by the Lagos date.
 *   Idempotent: a date that already has a backup is skipped. Then backups older than 14 days go.
 * - restoreCheck(): the newest backup is decrypted and restored into a scratch database
 *   ("<name>_restore_check", never the live one), compared table by table, then dropped.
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
    const skipped = existing.includes(name);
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
    const oldest = addDays(today, -(KEEP_DAYS - 1));
    const pruned = existing.filter((n) => {
      const d = NAME.exec(n)?.[1];
      return d !== undefined && d < oldest;
    });
    for (const n of pruned) await store.delete(n);
    if (pruned.length)
      this.logger.log(`Removed ${pruned.length} backup(s) older than ${KEEP_DAYS} days`);
    return { name, skipped, bytes, pruned };
  }

  async restoreCheck(): Promise<RestoreCheckResult> {
    // The scratch database is the live name plus "_restore_check", and is dropped afterwards.
    // A live name that already ends that way (or is too long to extend) is refused.
    const live = databaseName(this.databaseUrl);
    const scratch = `${live}_restore_check`;
    if (!live || live.endsWith('_restore_check') || scratch.length > 63) {
      throw new Error('Refusing to restore over the live database');
    }
    await this.checkTools();
    const store = this.store();
    const name = (await store.list()).filter((n) => NAME.test(n)).at(-1);
    if (!name) throw new Error('No backup to restore');
    const admin = pgEnv(this.databaseUrl, 'postgres');
    const dir = await mkdtemp(join(tmpdir(), 'gaskiya-restore-'));
    try {
      const enc = join(dir, name);
      const dump = join(dir, 'db.dump');
      await store.download(name, enc);
      await decryptFile(enc, dump);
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
      const [a, b, ma, mb] = [
        await counts(live),
        await counts(scratch),
        await migration(live),
        await migration(scratch),
      ];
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
