import { Logger } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { env } from './env.js';

export const TEST_PASSWORD_OVERRIDE = 'ALLOW_TEST_PASSWORD_ACCOUNTS';

/**
 * Production refuses to start while any firm user or operator uses a known test password
 * (decided 28 Dec 2026). The flag is set whenever a password is chosen, so this is one count, not
 * a hash check per account; dev data copied into production keeps its flag and is caught.
 * `ALLOW_TEST_PASSWORD_ACCOUNTS=true` lets it start in an emergency, loudly.
 */
export async function assertNoTestPasswordAccounts(
  db: Pick<PrismaClient, 'user' | 'operatorUser'>,
  opts: { nodeEnv?: string; allow?: boolean } = {},
): Promise<void> {
  const nodeEnv = opts.nodeEnv ?? env().NODE_ENV;
  if (nodeEnv !== 'production') return;
  const [users, operators] = await Promise.all([
    db.user.count({ where: { usesTestPassword: true } }),
    db.operatorUser.count({ where: { usesTestPassword: true } }),
  ]);
  if (!users && !operators) return;
  const found = `${users} user account(s) and ${operators} operator account(s) use a known test password`;
  const allow = opts.allow ?? env().ALLOW_TEST_PASSWORD_ACCOUNTS === 'true';
  if (!allow) {
    throw new Error(
      `Refusing to start: ${found}. Reset or remove them. Emergency only: set ${TEST_PASSWORD_OVERRIDE}=true to start anyway.`,
    );
  }
  const message = `Starting with ${TEST_PASSWORD_OVERRIDE}=true: ${found}`;
  new Logger('Startup').error(message);
  Sentry.captureMessage(message, { level: 'error' });
}
