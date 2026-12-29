import 'dotenv/config';
import { Queue } from 'bullmq';
import { FoundingError, markFounding, unmarkFounding } from '../billing/founding.js';
import { env, redisPrefix } from '../config/env.js';
import { redisConnection } from '../jobs/jobs.module.js';
import { DEFAULT_JOB_OPTIONS, QUEUES } from '../jobs/queues.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter api founding:mark <slug>` and `founding:unmark <slug>`.
 * Sets or clears the founding-firm flag (50% off, SPEC "Founding firms"), then asks the API's
 * billing worker to move a running renewal to the matching Paystack plan from the next billing date.
 */
async function main() {
  const [action, slug] = process.argv.slice(2);
  if ((action !== 'mark' && action !== 'unmark') || !slug) {
    console.error('Usage: founding:mark <firm-address> | founding:unmark <firm-address>');
    process.exitCode = 1;
    return;
  }
  const prisma = createBaseClient(env().DATABASE_URL);
  try {
    const r =
      action === 'mark' ? await markFounding(prisma, slug) : await unmarkFounding(prisma, slug);
    if (!r.changed) {
      console.log(`${r.firmName} is already ${action === 'mark' ? '' : 'not '}a founding firm.`);
      return;
    }
    const queue = new Queue(QUEUES.billing, {
      connection: redisConnection(),
      prefix: redisPrefix(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    await queue.add('billing-reprice', { firmId: r.firmId });
    await queue.close();
    console.log(
      action === 'mark'
        ? `${r.firmName} is now a founding firm (50% off). A paid plan renews at the founding price from its next billing date.`
        : `${r.firmName} is no longer a founding firm. A paid plan renews at full price from its next billing date.`,
    );
  } catch (e) {
    console.error(e instanceof FoundingError ? e.message : (e as Error).message);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
