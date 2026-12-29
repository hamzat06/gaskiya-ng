// The browser checks' database (decided 29 Dec 2026): E2E_DATABASE_URL, or the test database's
// server with "<name>_e2e_test". Never the developer's database (DATABASE_URL) and never the API
// tests' one (TEST_DATABASE_URL, emptied on every test run). Shared by dev-e2e.mjs and
// e2e-reset.mjs.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const api = join(root, 'apps/api');

/** The e2e stack's file folder (STORAGE_LOCAL_DIR, relative to apps/api): never the dev one. */
export const E2E_STORAGE_DIR = '.storage-e2e';
export const dbName = (url) => decodeURIComponent(new URL(url).pathname.slice(1));

/** The browser-check database URL; throws unless its name ends in "_e2e_test". */
export function e2eDatabaseUrl() {
  process.loadEnvFile(join(api, '.env'));
  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) throw new Error('TEST_DATABASE_URL is not set (apps/api/.env.example)');
  const url =
    process.env.E2E_DATABASE_URL ??
    (() => {
      const u = new URL(testUrl);
      u.pathname = `/${dbName(testUrl).replace(/_test$/, '')}_e2e_test`;
      return u.toString();
    })();
  const name = dbName(url);
  if (!name.endsWith('_e2e_test') || url === process.env.DATABASE_URL || url === testUrl) {
    throw new Error(
      `Refusing: browser checks need their own database ending in "_e2e_test", not "${name}"`,
    );
  }
  return url;
}
