import 'dotenv/config';
import { env } from '../config/env.js';
import { MetricsService } from '../metrics/metrics.service.js';
import { opsAudit } from '../ops/ops-audit.js';
import { createBaseClient } from '../prisma/prisma.factory.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * `pnpm --filter api metrics:backfill [--days 120]`: fills KPI days that have no snapshot, from
 * existing records, marked estimated (MetricsService.backfill). Safe to run again: it never
 * overwrites a day. Written to the operator audit log.
 */
async function main() {
  const i = process.argv.indexOf('--days');
  const days = i > 0 ? Number(process.argv[i + 1]) : 120;
  if (!Number.isInteger(days) || days < 1 || days > 400) {
    console.error('Usage: metrics:backfill [--days 1-400]');
    process.exitCode = 1;
    return;
  }
  const db = createBaseClient(env().DATABASE_URL);
  try {
    const metrics = new MetricsService({ unscoped: db } as unknown as PrismaService);
    const filled = await metrics.backfill(days);
    await opsAudit(db, {
      operator: null,
      action: 'ops.metrics_backfilled',
      detail: { days, filled: filled.length, from: filled[0] ?? null, to: filled.at(-1) ?? null },
    });
    console.log(
      filled.length
        ? `Filled ${filled.length} day(s), ${filled[0]} to ${filled.at(-1)} (estimated).`
        : `Nothing to fill: every day in the last ${days} has a snapshot.`,
    );
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

void main();
