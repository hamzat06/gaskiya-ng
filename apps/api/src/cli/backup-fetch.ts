import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backupArgs } from './backup-args.js';

/**
 * `pnpm --filter @gaskiya/api backup:fetch --identity <key file> --out <file.dump>
 *  [--env-file <file>] [--name <backup>]`: downloads the newest backup (or --name) and decrypts
 * it to a plain pg_dump file, for a real restore (RUNBOOK "Restore a backup"). On your own
 * machine only. The output is the whole database: keep it on an encrypted disk, delete it after.
 */
async function main() {
  const args = backupArgs();
  if (!args.out) throw new Error('Say where to write the dump: --out <file>');
  const { env } = await import('../config/env.js');
  const { decryptFile, devIdentity, readIdentity } = await import('../backups/backup-crypto.js');
  const { BackupStore } = await import('../backups/backup-store.js');
  if (env().BACKUP_DRIVER === 'off') throw new Error('BACKUP_DRIVER is off.');
  const identity = args.identityFile ? await readIdentity(args.identityFile) : devIdentity();
  const store = new BackupStore();
  const all = await store.list();
  const pick = args.name ? all.find((b) => b.name === args.name) : all.at(-1);
  if (!pick) throw new Error('No backup to fetch');
  const dir = await mkdtemp(join(tmpdir(), 'gaskiya-fetch-'));
  try {
    const enc = join(dir, pick.name);
    await store.download(pick.name, enc);
    await decryptFile(enc, args.out, identity);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  console.log(`Decrypted ${pick.name} to ${args.out}. Restore it with pg_restore, then delete it.`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
