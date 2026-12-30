import 'dotenv/config';
import { BackupsService } from '../backups/backups.service.js';
import { recordBackup } from '../backups/backup-runs.js';
import { env } from '../config/env.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter @gaskiya/api backup:now` (or `node dist/src/cli/backup-now.js` on the server):
 * takes today's backup now, the same as the 02:00 job. Prints names and sizes only.
 */
async function main() {
  if (env().BACKUP_DRIVER === 'off') {
    console.error('BACKUP_DRIVER is off. Set it to local or s3.');
    process.exitCode = 1;
    return;
  }
  const prisma = createBaseClient(env().DATABASE_URL);
  const r = await recordBackup(prisma, () => new BackupsService().run()).finally(() =>
    prisma.$disconnect(),
  );
  console.log(
    r.skipped
      ? `Today's backup ${r.name} already exists.`
      : `Stored ${r.name} (${(r.bytes / 1024 / 1024).toFixed(1)} MB, encrypted).`,
  );
  if (r.pruned.length)
    console.log(`Removed ${r.pruned.length} older backup(s): ${r.pruned.join(', ')}`);
  if (r.kept.length)
    console.log(`Not removed yet (the store refused; tried again tomorrow): ${r.kept.join(', ')}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
