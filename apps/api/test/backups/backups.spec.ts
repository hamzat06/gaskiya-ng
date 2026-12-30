// Backups (SPEC "Backups"; decided 30 Dec 2026): pg_dump → age to a public key → the store
// (a local folder, or a bucket: the local Garage here, R2 on staging and production). Only the
// owner's private key reads them; old ones go after the bucket's 14-day lock, never before.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { generateX25519Identity, identityToRecipient } from 'age-encryption';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AGE_HEADER,
  decryptFile,
  devIdentity,
  encryptFile,
  readIdentity,
} from '../../src/backups/backup-crypto.js';
import { BackupStore } from '../../src/backups/backup-store.js';
import {
  BACKUP_LOCK_DAYS,
  backupName,
  BackupsService,
  PRUNE_AFTER_DAYS,
} from '../../src/backups/backups.service.js';
import { lagosDateKey } from '@gaskiya/shared';
import { freshBucket, LOCAL_S3 } from '../helpers/local-s3.js';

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
const DAY = 86_400_000;

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'gaskiya-backup-test-'));
  Object.assign(over, { BACKUP_DRIVER: 'local', BACKUP_LOCAL_DIR: dir, PG_BIN_DIR: binDir });
});
afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
  for (const k of Object.keys(over)) delete over[k];
});

describe('backup encryption (age)', () => {
  it('round-trips a file; another key, or one changed byte, is refused', async () => {
    const plain = join(dir, 'plain.bin');
    const enc = join(dir, 'plain.age');
    const back = join(dir, 'back.bin');
    const data = randomBytes(300_000);
    await writeFile(plain, data);
    await encryptFile(plain, enc);
    const sealed = await readFile(enc);
    expect(sealed.subarray(0, AGE_HEADER.length).toString()).toBe(AGE_HEADER);
    expect(sealed.includes(data.subarray(0, 64))).toBe(false);
    await decryptFile(enc, back, devIdentity());
    expect((await readFile(back)).equals(data)).toBe(true);

    await expect(decryptFile(enc, back, await generateX25519Identity())).rejects.toThrow();
    sealed.writeUInt8(sealed.readUInt8(sealed.length - 100) ^ 1, sealed.length - 100);
    await writeFile(enc, sealed);
    await expect(decryptFile(enc, back, devIdentity())).rejects.toThrow();
  });

  it('with a public key set, only its private key reads a backup (the server has none)', async () => {
    const identity = await generateX25519Identity();
    over.BACKUP_ENCRYPTION_PUBLIC_KEY = await identityToRecipient(identity);
    try {
      const plain = join(dir, 'pk.bin');
      const enc = join(dir, 'pk.age');
      await writeFile(plain, 'the whole database');
      await encryptFile(plain, enc);
      await expect(decryptFile(enc, join(dir, 'x'), devIdentity())).rejects.toThrow();
      // The owner's key file, as age-keygen writes it.
      const keyFile = join(dir, 'key.txt');
      await writeFile(keyFile, `# created: 2027-01-04\n# public key: …\n${identity}\n`);
      await decryptFile(enc, join(dir, 'pk.out'), await readIdentity(keyFile));
      expect(await readFile(join(dir, 'pk.out'), 'utf8')).toBe('the whole database');
    } finally {
      delete over.BACKUP_ENCRYPTION_PUBLIC_KEY;
    }
  });

  it('outside development and tests there is no fallback key', () => {
    over.NODE_ENV = 'production';
    try {
      expect(() => devIdentity()).toThrow(/needs the private key/);
    } finally {
      delete over.NODE_ENV;
    }
  });

  it('nothing unencrypted is ever stored as a backup', async () => {
    const plain = join(dir, 'raw.dump');
    await writeFile(plain, 'PGDMP not encrypted');
    await expect(new BackupStore().put(backupName('2027-01-02'), plain)).rejects.toThrow(
      /not age-encrypted/,
    );
  });
});

describe('pruning after the bucket lock', () => {
  it('removes backups only once past the 14-day lock (15 days), by when they were written', async () => {
    expect([BACKUP_LOCK_DAYS, PRUNE_AFTER_DAYS]).toEqual([14, 15]);
    const now = new Date();
    const store = new BackupStore();
    const ages: Record<string, number> = {
      '2026-01-01': 20,
      '2026-01-02': 16,
      '2026-01-03': 14.9,
      '2026-01-04': 3,
    };
    const plain = join(dir, 'p.bin');
    await writeFile(plain, 'x');
    for (const [d, age] of Object.entries(ages)) {
      const enc = join(dir, `${d}.age`);
      await encryptFile(plain, enc);
      await store.put(backupName(d), enc);
      const t = new Date(now.getTime() - age * DAY);
      await utimes(join(dir, 'db', backupName(d)), t, t);
    }
    // Pruning only: today's backup is already there.
    const today = join(dir, 'today.age');
    await encryptFile(plain, today);
    await store.put(backupName(lagosDateKey(now)), today);

    const svc = new BackupsService(process.env.DATABASE_URL!);
    vi.spyOn(svc, 'checkTools').mockResolvedValue({ server: 17, tools: 'PATH' });
    const r = await svc.run(now);
    expect(r.skipped).toBe(true);
    expect(r.pruned.sort()).toEqual([backupName('2026-01-01'), backupName('2026-01-02')]);
    expect((await store.list()).map((b) => b.name)).toEqual([
      backupName('2026-01-03'),
      backupName('2026-01-04'),
      backupName(lagosDateKey(now)),
    ]);
  });

  it('a delete the store refuses (a longer lock) never fails the night: tried again tomorrow', async () => {
    const now = new Date();
    const store = new BackupStore();
    const plain = join(dir, 'p2.bin');
    await writeFile(plain, 'x');
    const enc = join(dir, 'old.age');
    await encryptFile(plain, enc);
    await store.put(backupName('2025-12-01'), enc);
    const t = new Date(now.getTime() - 30 * DAY);
    await utimes(join(dir, 'db', backupName('2025-12-01')), t, t);
    const locked = Object.assign(new Error('Object is locked'), { name: 'AccessDenied' });
    const spy = vi.spyOn(BackupStore.prototype, 'delete').mockRejectedValue(locked);
    try {
      const svc = new BackupsService(process.env.DATABASE_URL!);
      vi.spyOn(svc, 'checkTools').mockResolvedValue({ server: 17, tools: 'PATH' });
      const r = await svc.run(now);
      expect(r.pruned).toEqual([]);
      expect(r.kept).toContain(backupName('2025-12-01'));
    } finally {
      spy.mockRestore();
    }
  });
});

describe.skipIf(!canDump)('nightly backup and restore check', () => {
  it('stores an encrypted dump once per Lagos day and restores it with the key', async () => {
    over.BACKUP_LOCAL_DIR = join(dir, 'nightly');
    const svc = new BackupsService(process.env.DATABASE_URL!);
    // The real clock: pruning compares with when files were written.
    const now = new Date();
    const name = backupName(lagosDateKey(now));
    const r = await svc.run(now);
    expect(r).toMatchObject({ name, skipped: false, pruned: [] });
    expect(r.bytes).toBeGreaterThan(1000);
    const again = await svc.run(new Date(now.getTime() + 1000));
    expect(again).toMatchObject({ name, skipped: true, bytes: 0, pruned: [] });

    const check = await svc.restoreCheck({ name });
    expect(check.ok).toBe(true);
    expect(check.latestMigrationRestored).toBe(check.latestMigrationLive);
    expect(check.tables.map((t) => t.table)).toEqual(
      expect.arrayContaining(['firms', 'cases', 'audit_logs']),
    );

    // The drill on your own machine: no live comparison; checked against this code's migrations.
    const drill = await svc.restoreCheck({ name, compareLive: false });
    expect(drill.ok).toBe(true);
    expect(drill.latestMigrationRestored).toBe(drill.latestMigrationLive);
    expect(drill.tables.every((t) => t.live === -1)).toBe(true);

    // Another key: nothing is restored.
    await expect(
      svc.restoreCheck({ name, identity: await generateX25519Identity() }),
    ).rejects.toThrow();
    over.BACKUP_LOCAL_DIR = dir;
  }, 120_000);

  it('never restores over the live database', async () => {
    const svc = new BackupsService('postgresql://u:p@localhost:5432/gaskiya_restore_check');
    await expect(svc.restoreCheck()).rejects.toThrow(/live database/);
  });
});

describe.skipIf(!canDump)(
  'backups in a bucket (local Garage; R2 on staging and production)',
  () => {
    it('the stored object is an age file: unreadable as a dump without the private key', async () => {
      const bucket = `gaskiya-test-w${process.env.VITEST_POOL_ID ?? '1'}-backups`;
      const client = await freshBucket(bucket);
      const identity = await generateX25519Identity();
      Object.assign(over, {
        BACKUP_DRIVER: 's3',
        BACKUP_S3_ENDPOINT: LOCAL_S3.endpoint,
        BACKUP_S3_BUCKET: bucket,
        BACKUP_S3_ACCESS_KEY_ID: LOCAL_S3.accessKeyId,
        BACKUP_S3_SECRET_ACCESS_KEY: LOCAL_S3.secretAccessKey,
        BACKUP_ENCRYPTION_PUBLIC_KEY: await identityToRecipient(identity),
      });
      try {
        const svc = new BackupsService(process.env.DATABASE_URL!);
        const r = await svc.run(new Date());
        expect(r).toMatchObject({ name: backupName(lagosDateKey(new Date())), skipped: false });

        // What anyone holding only the bucket would get.
        const obj = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: `db/${r.name}` }),
        );
        const raw = Buffer.from(await obj.Body!.transformToByteArray());
        const rawFile = join(dir, 'raw-object');
        await writeFile(rawFile, raw);
        expect(raw.subarray(0, AGE_HEADER.length).toString()).toBe(AGE_HEADER);
        expect(raw.includes(Buffer.from('PGDMP'))).toBe(false);
        const pgRestore = binDir ? join(binDir, 'pg_restore') : 'pg_restore';
        expect(() => execFileSync(pgRestore, ['--list', rawFile], { stdio: 'pipe' })).toThrow();
        await expect(decryptFile(rawFile, join(dir, 'nope'), devIdentity())).rejects.toThrow();

        // With the key it is a real dump, and restores.
        const dump = join(dir, 'real.dump');
        await decryptFile(rawFile, dump, identity);
        expect((await readFile(dump)).subarray(0, 5).toString()).toBe('PGDMP');
        const check = await svc.restoreCheck({ identity });
        expect(check).toMatchObject({ name: r.name, ok: true });
      } finally {
        for (const k of [
          'BACKUP_S3_ENDPOINT',
          'BACKUP_S3_BUCKET',
          'BACKUP_S3_ACCESS_KEY_ID',
          'BACKUP_S3_SECRET_ACCESS_KEY',
          'BACKUP_ENCRYPTION_PUBLIC_KEY',
        ])
          delete over[k];
        over.BACKUP_DRIVER = 'local';
      }
    }, 120_000);
  },
);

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
