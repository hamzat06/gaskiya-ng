import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decryptFile, encryptFile } from '../../src/backups/backup-crypto.js';
import { backupName, BackupsService, KEEP_DAYS } from '../../src/backups/backups.service.js';

const over = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('../../src/config/env.js', async (load) => {
  const real = await load<typeof import('../../src/config/env.js')>();
  return { ...real, env: () => ({ ...real.env(), ...over }) };
});

/** pg_dump must be at least the server's version; PG_BIN_DIR points at a newer one if needed. */
function pgBinDir(): string | undefined {
  for (const dir of [process.env.PG_BIN_DIR, '/opt/homebrew/opt/postgresql@17/bin']) {
    if (dir && existsSync(join(dir, 'pg_dump'))) return dir;
  }
  return undefined;
}
function dumpWorks(dir: string | undefined): boolean {
  try {
    execFileSync(dir ? join(dir, 'pg_dump') : 'pg_dump', ['--version']);
    return true;
  } catch {
    return false;
  }
}
const binDir = pgBinDir();
const canDump = dumpWorks(binDir);

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gaskiya-backup-test-'));
  Object.assign(over, { BACKUP_DRIVER: 'local', BACKUP_LOCAL_DIR: dir, PG_BIN_DIR: binDir });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  for (const k of Object.keys(over)) delete over[k];
});

describe('backup encryption', () => {
  it('round-trips a file, and refuses one that was changed or uses another key', async () => {
    const plain = join(dir, 'plain.bin');
    const enc = join(dir, 'plain.enc');
    const back = join(dir, 'back.bin');
    const data = randomBytes(300_000);
    await writeFile(plain, data);
    await encryptFile(plain, enc);
    const sealed = await readFile(enc);
    expect(sealed.subarray(0, 8).toString()).toBe('GSKBAK01');
    expect(sealed.includes(data.subarray(0, 64))).toBe(false);
    await decryptFile(enc, back);
    expect((await readFile(back)).equals(data)).toBe(true);

    sealed.writeUInt8(sealed.readUInt8(1000) ^ 1, 1000);
    await writeFile(enc, sealed);
    await expect(decryptFile(enc, back)).rejects.toThrow();

    sealed.writeUInt8(sealed.readUInt8(1000) ^ 1, 1000);
    await writeFile(enc, sealed);
    await expect(decryptFile(enc, back, randomBytes(32))).rejects.toThrow();
  });
});

describe.skipIf(!canDump)('nightly backup and restore check', () => {
  it('stores an encrypted dump once per Lagos day, keeps 14 days, and restores it', async () => {
    const svc = new BackupsService(process.env.DATABASE_URL!);
    const db = join(dir, 'db');
    // Old backups from earlier days: the oldest ones fall outside the 14 days.
    await svc.run(new Date('2027-01-20T10:00:00Z')).catch(() => undefined);
    for (const d of ['2027-01-01', '2027-01-06', '2027-01-07', '2027-01-08', '2027-01-19']) {
      await writeFile(join(db, backupName(d)), 'old');
    }
    await rm(join(db, backupName('2027-01-20')), { force: true });

    // 01:30 Lagos on 21 Jan is still 21 Jan in Lagos (00:30 UTC).
    const r = await svc.run(new Date('2027-01-21T00:30:00Z'));
    expect(r).toMatchObject({ name: 'gaskiya-2027-01-21.dump.enc', skipped: false });
    expect(r.bytes).toBeGreaterThan(1000);
    // Keeps 8 Jan to 21 Jan (14 days).
    expect(r.pruned.sort()).toEqual([
      backupName('2027-01-01'),
      backupName('2027-01-06'),
      backupName('2027-01-07'),
    ]);
    expect((await readdir(db)).sort()).toEqual([
      backupName('2027-01-08'),
      backupName('2027-01-19'),
      backupName('2027-01-21'),
    ]);
    expect(KEEP_DAYS).toBe(14);

    const again = await svc.run(new Date('2027-01-21T20:00:00Z'));
    expect(again).toMatchObject({ skipped: true, bytes: 0, pruned: [] });

    const check = await svc.restoreCheck();
    expect(check.name).toBe('gaskiya-2027-01-21.dump.enc');
    expect(check.ok).toBe(true);
    expect(check.latestMigrationRestored).toBe(check.latestMigrationLive);
    expect(check.tables.map((t) => t.table)).toEqual(
      expect.arrayContaining(['firms', 'cases', 'audit_logs']),
    );
  }, 120_000);

  it('never restores over the live database', async () => {
    const svc = new BackupsService('postgresql://u:p@localhost:5432/gaskiya_restore_check');
    await expect(svc.restoreCheck()).rejects.toThrow(/live database/);
  });
});

describe('backup tools match the database (29 Dec 2026)', () => {
  it('a pg_dump of another major version is refused with what to set', async () => {
    const pg16 = '/opt/homebrew/opt/postgresql@16/bin';
    if (!existsSync(join(pg16, 'pg_dump')) || !canDump) return; // needs both versions installed
    const { checkPgTools } = await import('../../src/backups/pg-tools.js');
    over.PG_BIN_DIR = pg16;
    try {
      await expect(checkPgTools(17)).rejects.toThrow(
        /Backups need pg_dump 17 to match the database \(Postgres 17\); found .*: 16\. PG_BIN_DIR points at other tools/,
      );
    } finally {
      over.PG_BIN_DIR = binDir;
    }
  });

  it('finds tools of the database’s version, and the service checks before dumping', async () => {
    if (!canDump) return;
    const svc = new BackupsService(process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL);
    const v = await svc.checkTools();
    expect(v.server).toBeGreaterThanOrEqual(16);
  });
});
