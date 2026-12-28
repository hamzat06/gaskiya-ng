import 'dotenv/config';
import { BackupsService } from '../backups/backups.service.js';
import { env } from '../config/env.js';

/**
 * `pnpm --filter @gaskiya/api backup:restore-check`: restores the newest backup into a scratch
 * database, compares it with the live one table by table, then drops the scratch database.
 * Run it once a month and record the date in the README. Prints table names and counts only.
 */
async function main() {
  if (env().BACKUP_DRIVER === 'off') {
    console.error('BACKUP_DRIVER is off. Set it to local or bunny.');
    process.exitCode = 1;
    return;
  }
  const r = await new BackupsService().restoreCheck();
  console.log(`Restored ${r.name} into a scratch database.\n`);
  const w = Math.max(...r.tables.map((t) => t.table.length));
  console.log(`${'Table'.padEnd(w)}  ${'Live'.padStart(8)}  ${'Backup'.padStart(8)}`);
  for (const t of r.tables) {
    const restored = t.restored < 0 ? 'MISSING' : String(t.restored);
    console.log(`${t.table.padEnd(w)}  ${String(t.live).padStart(8)}  ${restored.padStart(8)}`);
  }
  console.log(
    `\nLatest migration: live ${r.latestMigrationLive}, backup ${r.latestMigrationRestored}`,
  );
  console.log(
    r.ok
      ? 'Restore check passed. Counts can differ by what changed since the backup was taken.'
      : 'Restore check FAILED: a table or migration is missing from the backup.',
  );
  if (!r.ok) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
