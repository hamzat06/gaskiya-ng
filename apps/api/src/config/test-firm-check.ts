import type { PrismaClient } from '../../generated/prisma/client.js';
import { env } from './env.js';

/**
 * Test firms (decided 29 Dec 2026): every firm before launch is one; every firm in production is
 * real. A firm signed up on a development or staging server is marked, so production can refuse
 * dev data copied into it. The console shows every firm in the database it reads (no filter).
 * API tests stand in for real firms, so they aren't marked.
 */
export function signupIsTest(nodeEnv = env().NODE_ENV): boolean {
  return nodeEnv === 'development' || nodeEnv === 'staging';
}

/** Production refuses to start while any firm is marked as a test firm (copied-in dev data). */
export async function assertNoTestFirms(
  db: Pick<PrismaClient, 'firm'>,
  nodeEnv = env().NODE_ENV,
): Promise<void> {
  if (nodeEnv !== 'production') return;
  const n = await db.firm.count({ where: { isTest: true } });
  if (n)
    throw new Error(
      `Refusing to start: ${n} firm(s) are marked as test firms (is_test). Production never holds test firms; remove them.`,
    );
}
