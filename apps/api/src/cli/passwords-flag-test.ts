import 'dotenv/config';
import { PasswordsService } from '../auth/passwords.service.js';
import { KNOWN_TEST_PASSWORDS } from '../auth/test-passwords.js';
import { env } from '../config/env.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter api passwords:flag-test`: checks every account's password hash against the known
 * test passwords and sets `uses_test_password` where one matches (decided 28 Dec 2026). New
 * passwords are flagged when they're chosen; this catches accounts from before that, or data
 * imported from elsewhere. Slow on purpose (one argon2 check per account per test password), so
 * it's a command, not part of startup. Prints counts only.
 */
const AT_ONCE = 8;

async function main() {
  const prisma = createBaseClient(env().DATABASE_URL);
  const passwords = new PasswordsService();
  const matches = async (hash: string) => {
    for (const p of KNOWN_TEST_PASSWORDS) if (await passwords.check(p, hash)) return true;
    return false;
  };
  try {
    const users = await prisma.user.findMany({
      where: { usesTestPassword: false, passwordHash: { not: null } },
      select: { id: true, passwordHash: true },
    });
    const operators = await prisma.operatorUser.findMany({
      where: { usesTestPassword: false },
      select: { id: true, passwordHash: true },
    });
    const flagged = { users: [] as string[], operators: [] as string[] };
    const run = async (rows: { id: string; passwordHash: string | null }[], out: string[]) => {
      for (let i = 0; i < rows.length; i += AT_ONCE) {
        const batch = rows.slice(i, i + AT_ONCE);
        const hits = await Promise.all(batch.map((r) => matches(r.passwordHash!)));
        batch.forEach((r, j) => hits[j] && out.push(r.id));
      }
    };
    await run(users, flagged.users);
    await run(operators, flagged.operators);
    await prisma.user.updateMany({
      where: { id: { in: flagged.users } },
      data: { usesTestPassword: true },
    });
    await prisma.operatorUser.updateMany({
      where: { id: { in: flagged.operators } },
      data: { usesTestPassword: true },
    });
    console.log(
      `Checked ${users.length} user(s) and ${operators.length} operator(s). ` +
        `Flagged ${flagged.users.length} user(s) and ${flagged.operators.length} operator(s) using a test password.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
