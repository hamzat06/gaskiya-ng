import { codeForStep, stepAt } from '../../src/auth/totp.js';

/**
 * The operator the browser checks sign in to the console with (decided 29 Dec 2026). It exists
 * only in the browser-check database, made after each reset by prisma/seed-e2e-operator.ts. A
 * real operator's two-step secret is never copied into a test database.
 *
 * The two-step secret below is for tests only: it is in the repo, so it protects nothing.
 */
export const E2E_OPERATOR = {
  email: 'e2e-ops@example.test',
  name: 'E2E Operator',
  /** One of the known test passwords (src/auth/test-passwords.ts). */
  password: 'blue harbour lantern 42',
  totpSecret: 'GASKIYAE2ETESTONLYSECRETAAAAAAAA',
} as const;

/** The current two-step code for E2E_OPERATOR. */
export function e2eOperatorCode(time = Date.now()): string {
  return codeForStep(E2E_OPERATOR.totpSecret, stepAt(time));
}

// `npx tsx test/helpers/e2e-operator.ts code`: prints the current code, for browser scripts.
if (process.argv[2] === 'code' && process.argv[1]?.endsWith('e2e-operator.ts')) {
  process.stdout.write(`${e2eOperatorCode()}\n`);
}
