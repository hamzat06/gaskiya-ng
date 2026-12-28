import 'dotenv/config';
import { maskEmail, OpsReason } from '@gaskiya/shared';
import { env } from '../config/env.js';
import { opsAudit } from '../ops/ops-audit.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter api ops:reset-two-step <email> --reason "<why>"`: for a lost authenticator.
 * Clears the operator's two-step key and ends their sessions; the next sign-in sets it up again.
 * The reason is required and goes to the operator audit log.
 */
async function main() {
  const args = process.argv.slice(2);
  const i = args.indexOf('--reason');
  const reason = OpsReason.safeParse(i >= 0 ? args[i + 1] : undefined);
  const email = args
    .find((a, j) => !a.startsWith('--') && j !== i + 1)
    ?.trim()
    .toLowerCase();
  if (!email || !reason.success) {
    console.error('Usage: ops:reset-two-step <email> --reason "<why, at least 10 characters>"');
    process.exitCode = 1;
    return;
  }
  const prisma = createBaseClient(env().DATABASE_URL);
  try {
    const op = await prisma.operatorUser.findUnique({ where: { email } });
    if (!op) {
      console.error('No operator with that email.');
      process.exitCode = 1;
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.operatorUser.update({
        where: { id: op.id },
        data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null },
      });
      await tx.operatorRefreshToken.updateMany({
        where: { operatorId: op.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await opsAudit(tx, {
        operator: { id: op.id, name: op.name },
        action: 'ops.two_step_reset',
        target: maskEmail(email),
        reason: reason.data,
        detail: { via: 'command line' },
      });
    });
    console.log(
      `Two-step login reset for ${op.name}. Their sessions ended; the next sign-in sets it up again.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
