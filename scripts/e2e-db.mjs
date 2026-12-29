// The browser checks' database (decided 29 Dec 2026): E2E_DATABASE_URL, or the test database's
// server with "<name>_e2e_test". Never the developer's database (DATABASE_URL) and never the API
// tests' one (TEST_DATABASE_URL, emptied on every test run). Shared by dev-e2e.mjs and
// e2e-reset.mjs.
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_S3 } from './garage/local.mjs';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const api = join(root, 'apps/api');

/**
 * The e2e stack's files (decided 30 Dec 2026): its own bucket on the local Garage
 * (docker-compose.yml), never the dev one: the weekly storage check deletes files that have no
 * row in its database. The s3 driver, as on staging and production (R2).
 */
export const E2E_BUCKET = 'gaskiya-e2e-docs';

/**
 * The e2e stack runs beside `pnpm dev` (decided 30 Dec 2026), so nothing may be shared:
 * - its own ports, and its own domain: a cookie for .gaskiya.localhost goes to every port, so the
 *   two stacks would sign each other's people in and out;
 * - its own Redis prefix: both APIs' BullMQ workers would otherwise take each other's jobs;
 * - its own Next and Nest output folders: `next dev` locks its folder, and Nest empties dist on start.
 */
export const E2E_STACK = {
  domain: 'gaskiya-e2e.localhost',
  webPort: 3200,
  apiPort: 4200,
  opsPort: 3300,
  redisPrefix: 'gaskiya-e2e',
  nextDistDir: '.next-e2e',
  apiTsconfig: 'tsconfig.e2e.json',
};
export const E2E_WEB = `http://${E2E_STACK.domain}:${E2E_STACK.webPort}`;
export const E2E_API = `http://api.${E2E_STACK.domain}:${E2E_STACK.apiPort}`;
// Console cookies are host-only, and host-only cookies ignore the port: its own host, never localhost.
export const E2E_OPS = `http://ops.${E2E_STACK.domain}:${E2E_STACK.opsPort}`;
/** The stack's console output, which the browser checks read codes and links from. */
export const E2E_OUTPUT_DIR = join(root, 'e2e/.output');
export const E2E_STACK_LOG = join(E2E_OUTPUT_DIR, 'stack.log');

/** Environment for the e2e API and for API commands run against it (founding:mark and so on). */
export function e2eApiEnv(url = e2eDatabaseUrl()) {
  const d = E2E_STACK.domain.replace(/\./g, '\\.');
  return {
    DATABASE_URL: url,
    PORT: String(E2E_STACK.apiPort),
    REDIS_PREFIX: E2E_STACK.redisPrefix,
    STORAGE_DRIVER: 's3',
    STORAGE_S3_ENDPOINT: LOCAL_S3.endpoint,
    STORAGE_S3_BUCKET: E2E_BUCKET,
    STORAGE_S3_ACCESS_KEY_ID: LOCAL_S3.accessKeyId,
    STORAGE_S3_SECRET_ACCESS_KEY: LOCAL_S3.secretAccessKey,
    APP_BASE_DOMAIN: E2E_STACK.domain,
    COOKIE_DOMAIN: `.${E2E_STACK.domain}`,
    WEB_BASE_URL: E2E_WEB,
    WEB_ORIGIN_PATTERN: `^http://([a-z0-9-]+\\.)?${d}:${E2E_STACK.webPort}$`,
  };
}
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
  const devName = process.env.DATABASE_URL ? dbName(process.env.DATABASE_URL) : '';
  if (!name.endsWith('_e2e_test') || name === devName || name === dbName(testUrl)) {
    throw new Error(
      `Refusing: browser checks need their own database ending in "_e2e_test", not "${name}"`,
    );
  }
  return url;
}
