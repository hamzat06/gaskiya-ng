import 'dotenv/config';
import { createInterface } from 'node:readline';
import { maskEmail } from '@gaskiya/shared';
import { PasswordsService } from '../auth/passwords.service.js';
import { isKnownTestPassword } from '../auth/test-passwords.js';
import { env } from '../config/env.js';
import { opsAudit } from '../ops/ops-audit.js';
import { createBaseClient } from '../prisma/prisma.factory.js';

/**
 * `pnpm --filter api ops:create-operator <email> "<name>"`: creates an operator for the console
 * (ops.gaskiya.ng). Asks for the password without showing it. Two-step login is set up at the
 * first sign-in. Prints no secrets.
 */
function askHidden(question: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as {
      _writeToOutput: (s: string) => void;
      output: NodeJS.WriteStream;
    };
    let asked = false;
    out._writeToOutput = (s: string) => {
      if (!asked) {
        out.output.write(s);
        asked = true;
      }
    };
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

/** Operators can change any firm's trial and founding status, so a longer minimum than firms. */
const MIN_LENGTH = 14;

async function main() {
  const [rawEmail, name] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name?.trim()) {
    console.error('Usage: ops:create-operator <email> "<full name>"');
    process.exitCode = 1;
    return;
  }
  // Non-interactive use (scripts, tests): OPS_NEW_PASSWORD; never printed.
  const password =
    process.env.OPS_NEW_PASSWORD ?? (await askHidden(`Password (${MIN_LENGTH}+ characters): `));
  if (password.length < MIN_LENGTH) {
    console.error(`The password must be at least ${MIN_LENGTH} characters.`);
    process.exitCode = 1;
    return;
  }
  if (env().NODE_ENV === 'production' && isKnownTestPassword(password)) {
    console.error('That password is used in tests and scripts. Choose a different one.');
    process.exitCode = 1;
    return;
  }
  if (!process.env.OPS_NEW_PASSWORD) {
    const again = await askHidden('Same password again: ');
    if (again !== password) {
      console.error('The passwords don’t match.');
      process.exitCode = 1;
      return;
    }
  }
  const prisma = createBaseClient(env().DATABASE_URL);
  try {
    if (await prisma.operatorUser.findUnique({ where: { email } })) {
      console.error(`There is already an operator with that email.`);
      process.exitCode = 1;
      return;
    }
    const passwords = new PasswordsService();
    await prisma.$transaction(async (tx) => {
      const op = await tx.operatorUser.create({
        data: {
          email,
          name: name.trim(),
          passwordHash: await passwords.hash(password),
          usesTestPassword: isKnownTestPassword(password),
        },
      });
      await opsAudit(tx, {
        operator: { id: op.id, name: op.name },
        action: 'ops.operator_created',
        target: maskEmail(email),
        detail: { via: 'command line' },
      });
    });
    console.log(
      `Operator ${name.trim()} created. Sign in on the console; two-step login is set up at the first sign-in.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
