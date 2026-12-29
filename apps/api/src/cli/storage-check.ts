import 'dotenv/config';
import { Queue } from 'bullmq';
import { env } from '../config/env.js';
import { QUEUES } from '../jobs/queues.js';
import { redisConnection } from '../jobs/jobs.module.js';

/**
 * `pnpm --filter @gaskiya/api storage:check` queues the storage check now, as a dry run (nothing
 * deleted); `storage:check --delete` queues a real one, the same as Sunday's. The running API does
 * the work; the result shows on the console's Operations page.
 */
async function main() {
  const dryRun = !process.argv.includes('--delete');
  const queue = new Queue(QUEUES.storage, {
    connection: redisConnection(),
    prefix: env().NODE_ENV === 'test' ? 'gaskiya-test' : 'gaskiya',
  });
  try {
    await queue.add('storage-reconcile', { dryRun }, { jobId: `storage-check-${Date.now()}` });
    console.log(
      `Storage check queued${dryRun ? ' as a dry run (nothing is deleted)' : ''}. See Operations in the console.`,
    );
  } finally {
    await queue.close();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
