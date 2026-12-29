// Everything a browser check needs from outside the browser, in one place (decided 30 Dec 2026).
// Checks may only reach the e2e stack (`pnpm dev:e2e`) and its database, whose name must end in
// "_e2e_test". This module is the only way in: `node e2e/guard.mjs` (run by `pnpm lint` and before
// every run) refuses a check that opens a database, a queue, a child process or a hard-coded
// address of its own.
//
// Refuses to load at all unless the API at E2E_API says it is on an "_e2e_test" database, so a
// check can never drive `pnpm dev` (your database) through the browser either.
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  E2E_API,
  E2E_OPS,
  E2E_OUTPUT_DIR,
  E2E_STACK,
  E2E_STACK_LOG,
  E2E_WEB,
  api as API_DIR,
  dbName,
  e2eApiEnv,
  e2eDatabaseUrl,
  root,
} from '../../scripts/e2e-db.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

export const REPO = root;
export const WEB = E2E_WEB;
export const API = E2E_API;
export const OPS = E2E_OPS;
export const INSPECTOR = `${E2E_API}/inspector`;
export const DOMAIN = E2E_STACK.domain;
/** "gaskiya-e2e.localhost:3200": the host and port of every firm address. */
export const HOST = `${E2E_STACK.domain}:${E2E_STACK.webPort}`;
/** WEB with its dots escaped, for building RegExps. */
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const WEB_RE = escape(WEB);
/** DOMAIN with its dots escaped, for building RegExps. */
export const DOMAIN_RE = escape(E2E_STACK.domain);
export const firmUrl = (slug, path = '/') => `http://${slug}.${HOST}${path}`;
/** The e2e stack's console output (pnpm dev:e2e writes it): codes, links and PUSH lines. */
export const LOG = E2E_STACK_LOG;
export const OUTPUT = E2E_OUTPUT_DIR;

const script =
  process.argv[1]
    ?.split('/')
    .pop()
    ?.replace(/\.mjs$/, '') ?? 'check';
/** Screenshots, per check: e2e/.output/shots/<check>/ (ignored by git). */
export const SHOTS = join(E2E_OUTPUT_DIR, 'shots', script) + '/';
mkdirSync(SHOTS, { recursive: true });
/**
 * Where a check puts the screens for docs/screens/<item>. Only with E2E_SCREENS=1 does it write
 * into the repo; otherwise e2e/.output/screens/<item>, so a run never changes committed files.
 */
export function screensDir(item) {
  const dir =
    process.env.E2E_SCREENS === '1'
      ? join(root, 'docs/screens', item)
      : join(E2E_OUTPUT_DIR, 'screens', item);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Upload fixtures: a fresh copy per run, so checks can also write their own files beside them. */
export const FILES = join(E2E_OUTPUT_DIR, 'files') + '/';
mkdirSync(FILES, { recursive: true });
for (const f of readdirSync(join(HERE, '../files')))
  copyFileSync(join(HERE, '../files', f), FILES + f);
// Two files that only look like Windows programs (the "MZ" header and nothing else), for the
// upload type check. Written here rather than kept in the repo as .exe files.
const mz = Buffer.alloc(214);
for (const [i, b] of [
  [0, 77],
  [1, 90],
  [2, 144],
  [4, 3],
  [8, 4],
  [12, 255],
  [13, 255],
])
  mz[i] = b;
writeFileSync(FILES + 'not-allowed.exe', mz);
writeFileSync(FILES + 'fake-judgment.pdf', mz);

// ── The guard ──────────────────────────────────────────────────────────────────────────────
const DB_URL = e2eDatabaseUrl(); // throws unless the name ends in "_e2e_test"
export const DB_NAME = dbName(DB_URL);
const health = await fetch(`${E2E_API}/health`)
  .then((r) => r.json())
  .catch(() => null);
if (!health) throw new Error(`Refusing: no API at ${E2E_API}. Start it with pnpm dev:e2e.`);
if (!String(health.databaseName ?? '').endsWith('_e2e_test')) {
  throw new Error(
    `Refusing: the API at ${E2E_API} is on "${health.databaseName}", not a browser-check database.`,
  );
}
if (health.databaseName !== DB_NAME) {
  throw new Error(
    `Refusing: the API is on "${health.databaseName}", these checks on "${DB_NAME}".`,
  );
}

const apiRequire = createRequire(join(API_DIR, 'package.json'));

/** A pg client on the browser-check database, after checking which database it really is. */
export async function db() {
  const { Client } = apiRequire('pg');
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  const current = (await c.query('select current_database() d')).rows[0].d;
  if (!current.endsWith('_e2e_test')) {
    await c.end();
    throw new Error(`Refusing: connected to "${current}"`);
  }
  return c;
}

/**
 * One SQL statement on the browser-check database, synchronously, answered like `psql -tA`
 * (columns joined by "|", rows by newlines). Raw SQL must still name firm_id itself.
 */
export function sql(q) {
  return execFileSync(process.execPath, [join(HERE, 'sql-once.mjs'), q], {
    encoding: 'utf8',
    env: { ...process.env, E2E_SQL_URL: DB_URL },
  }).trim();
}

/** Runs a command in apps/api against the e2e stack's database, Redis prefix and file folder. */
export function apiExec(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    cwd: API_DIR,
    encoding: 'utf8',
    ...opts,
    env: { ...process.env, ...e2eApiEnv(DB_URL), ...(opts.env ?? {}) },
  });
}
/** The size of a file in the e2e stack's bucket (local Garage), or null when it isn't there. */
export function stored(key) {
  const out = apiExec('npx', ['tsx', 'test/helpers/e2e-stored.ts', key]).trim().split('\n').pop();
  return out === 'none' ? null : Number(out);
}
/** `pnpm --filter @gaskiya/api <script> ...args` against the e2e stack (founding:mark and so on). */
export const apiScript = (name, ...args) =>
  execFileSync('pnpm', ['--filter', '@gaskiya/api', name, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, ...e2eApiEnv(DB_URL) },
  });

/** Adds a one-off job to one of the e2e stack's queues, as its scheduler would. */
export async function queueJob(queue, name, data = {}) {
  const { Queue } = apiRequire('bullmq');
  const u = new URL(process.env.REDIS_URL ?? 'redis://localhost:6380');
  const q = new Queue(queue, {
    connection: { host: u.hostname, port: Number(u.port || 6379) },
    prefix: E2E_STACK.redisPrefix,
  });
  await q.add(name, data);
  await q.close();
}

/** The browser: CHROME if set (a Chrome or Chromium binary), else Playwright's own Chromium. */
export async function launch(opts = {}) {
  const { chromium } = await import('playwright');
  return chromium.launch({
    ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}),
    ...opts,
  });
}
