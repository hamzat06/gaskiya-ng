import { backupArgs } from './backup-args.js';

/**
 * `pnpm --filter @gaskiya/api backup:restore-check --identity <key file> [--env-file <file>]`
 * (decided 30 Dec 2026): the restore drill, on your own machine, never on Railway (the private
 * key stays with you). Downloads the newest backup (or --name), decrypts it with your key,
 * restores it into a scratch database on DATABASE_URL's server ("<name>_restore_check"), checks
 * it and drops it. Use your local Postgres: the scratch database is all it touches.
 * --compare-live also compares row counts with DATABASE_URL's own database (tests, development).
 * Prints table names and counts only. Record the date in the README ("Backups").
 */
async function main() {
  // Before env() is read: --env-file sets the bucket's settings.
  const args = backupArgs();
  const { env } = await import('../config/env.js');
  const { readIdentity } = await import('../backups/backup-crypto.js');
  const { BackupsService } = await import('../backups/backups.service.js');
  if (env().BACKUP_DRIVER === 'off') {
    console.error('BACKUP_DRIVER is off. Set it to s3 (with --env-file) or local.');
    process.exitCode = 1;
    return;
  }
  const identity = args.identityFile ? await readIdentity(args.identityFile) : undefined;
  const r = await new BackupsService().restoreCheck({
    identity,
    name: args.name,
    compareLive: args.compare,
  });
  console.log(`Restored ${r.name} into a scratch database (now dropped).\n`);
  const w = Math.max(...r.tables.map((t) => t.table.length));
  const live = args.compare;
  console.log(
    `${'Table'.padEnd(w)}  ${live ? `${'Live'.padStart(8)}  ` : ''}${'Backup'.padStart(8)}`,
  );
  for (const t of r.tables) {
    const restored = t.restored < 0 ? 'MISSING' : String(t.restored);
    console.log(
      `${t.table.padEnd(w)}  ${live ? `${String(t.live).padStart(8)}  ` : ''}${restored.padStart(8)}`,
    );
  }
  console.log(
    live
      ? `\nLatest migration: live ${r.latestMigrationLive}, backup ${r.latestMigrationRestored}`
      : `\nLatest migration: backup ${r.latestMigrationRestored}, this code ${r.latestMigrationLive ?? 'unknown'}${r.latestMigrationLive && r.latestMigrationLive !== r.latestMigrationRestored ? ' (they differ: is this checkout the deployed one?)' : ''}`,
  );
  console.log(
    r.ok
      ? 'Restore check passed.'
      : 'Restore check FAILED: a table or migration is missing from the backup.',
  );
  if (!r.ok) process.exitCode = 1;
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
