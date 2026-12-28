import { lagosDateKey } from '@gaskiya/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { redactError } from '../ops/redact.js';
import { backupName, type BackupResult } from './backups.service.js';

/**
 * Records one backup attempt for the operator console (running → ok / skipped / failed). The
 * error is kept as one redacted line: never connection details or keys.
 */
export async function recordBackup(
  db: Pick<PrismaClient, 'backupRun'>,
  run: () => Promise<BackupResult>,
  now = new Date(),
): Promise<BackupResult> {
  const row = await db.backupRun.create({
    data: { name: backupName(lagosDateKey(now)), status: 'running' },
  });
  try {
    const r = await run();
    await db.backupRun.update({
      where: { id: row.id },
      data: {
        name: r.name,
        status: r.skipped ? 'skipped' : 'ok',
        bytes: BigInt(r.bytes),
        finishedAt: new Date(),
      },
    });
    return r;
  } catch (e) {
    await db.backupRun
      .update({
        where: { id: row.id },
        data: {
          status: 'failed',
          error: redactError((e as Error).message),
          finishedAt: new Date(),
        },
      })
      .catch(() => undefined);
    throw e;
  }
}
