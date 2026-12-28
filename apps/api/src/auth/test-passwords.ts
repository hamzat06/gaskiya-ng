/**
 * Passwords used by tests, browser scripts and local demo accounts (decided 28 Dec 2026). They
 * are written in plain text all over the repo and the scratchpad, so an account using one must
 * never exist in production.
 */
export const KNOWN_TEST_PASSWORDS: readonly string[] = [
  'blue harbour lantern 42', // browser scripts, local demo accounts, the local operator
  'correct horse battery', // API tests (test/helpers/firms.ts)
  'operator password 123', // API tests (test/ops)
];

export function isKnownTestPassword(password: string): boolean {
  return KNOWN_TEST_PASSWORDS.includes(password);
}
