import 'dotenv/config';
import { PasswordsService } from '../src/auth/passwords.service.js';
import { encryptSecret } from '../src/auth/totp.js';
import { assertDevOrTest } from '../src/config/dev-only.js';
import { createBaseClient } from '../src/prisma/prisma.factory.js';
import { E2E_OPERATOR } from '../test/helpers/e2e-operator.js';

/**
 * The browser checks' console operator (test/helpers/e2e-operator.ts), with two-step already set
 * up on its test-only secret. Run by scripts/e2e-reset.mjs; only ever on a "_e2e_test" database.
 */
async function main() {
  assertDevOrTest('The browser-check operator');
  const url = process.env.DATABASE_URL ?? '';
  const name = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!name.endsWith('_e2e_test')) {
    throw new Error(
      `Refusing: the browser-check operator goes only in a "_e2e_test" database, not "${name}"`,
    );
  }
  const db = createBaseClient(url);
  try {
    const data = {
      name: E2E_OPERATOR.name,
      passwordHash: await new PasswordsService().hash(E2E_OPERATOR.password),
      usesTestPassword: true,
      totpSecret: encryptSecret(E2E_OPERATOR.totpSecret),
      totpEnabledAt: new Date(),
      totpLastStep: null,
      disabledAt: null,
    };
    await db.operatorUser.upsert({
      where: { email: E2E_OPERATOR.email },
      create: { email: E2E_OPERATOR.email, ...data },
      update: data,
    });
    console.log(`Operator ${E2E_OPERATOR.email} ready (two-step on its test-only secret).`);
  } finally {
    await db.$disconnect();
  }
}

void main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
