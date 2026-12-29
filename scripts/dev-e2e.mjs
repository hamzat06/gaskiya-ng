// `pnpm dev:e2e`: the local stack on its own database, for browser checks (decided 29 Dec 2026).
// Browser checks sign up firms, pay with the fake driver and change data; they never touch the
// developer's database (DATABASE_URL), and not the API tests' one either (TEST_DATABASE_URL is
// emptied on every test run). The database is made, migrated and given the demo firm if needed.
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  E2E_API,
  E2E_OPS,
  E2E_OUTPUT_DIR,
  E2E_STACK,
  E2E_STACK_LOG,
  E2E_WEB,
  api,
  dbName,
  e2eApiEnv,
  e2eDatabaseUrl,
  root,
} from './e2e-db.mjs';

const url = e2eDatabaseUrl();
const name = dbName(url);

const { Client } = createRequire(join(api, 'package.json'))('pg');
const admin = new URL(url);
admin.pathname = '/postgres';
const c = new Client({ connectionString: admin.toString() });
await c.connect();
const exists = (await c.query('select 1 from pg_database where datname = $1', [name])).rowCount;
if (!exists) {
  await c.query(`create database "${name.replace(/"/g, '')}"`);
  console.log(`Made database ${name}`);
}
await c.end();

const run = (cmd, args) =>
  execFileSync(cmd, args, {
    cwd: api,
    stdio: 'inherit',
    env: { ...process.env, ...e2eApiEnv(url) },
  });
run('npx', ['prisma', 'migrate', 'deploy']);
const db = new Client({ connectionString: url });
await db.connect();
const firms = Number((await db.query('select count(*) from firms')).rows[0].count);
await db.end();
if (!firms) {
  run('npx', ['prisma', 'db', 'seed']);
  run('npx', ['tsx', 'prisma/seed-demo.ts']);
  run('npx', ['tsx', 'prisma/seed-e2e-operator.ts']);
}

// The stack runs beside `pnpm dev` (30 Dec 2026): its own ports, domain, Redis prefix and output
// folders (E2E_STACK in e2e-db.mjs). Its own bucket too (E2E_BUCKET): the weekly storage check
// lists the whole bucket and deletes files that have no row in its database, so sharing the dev
// bucket would delete the dev database's files.
mkdirSync(E2E_OUTPUT_DIR, { recursive: true });
const log = createWriteStream(E2E_STACK_LOG, { flags: 'w' });
const apiEnv = e2eApiEnv(url);
const parts = [
  ['shared', ['--filter', '@gaskiya/shared', 'dev'], {}],
  [
    'api',
    [
      '--filter',
      '@gaskiya/api',
      'exec',
      'nest',
      'start',
      '--watch',
      '--path',
      E2E_STACK.apiTsconfig,
    ],
    apiEnv,
  ],
  [
    'web',
    ['--filter', '@gaskiya/web', 'dev'],
    {
      WEB_PORT: String(E2E_STACK.webPort),
      NEXT_DIST_DIR: E2E_STACK.nextDistDir,
      NEXT_PUBLIC_API_URL: E2E_API,
      NEXT_PUBLIC_WEB_URL: E2E_WEB,
      NEXT_PUBLIC_BASE_DOMAIN: E2E_STACK.domain,
    },
  ],
  [
    'ops',
    ['--filter', '@gaskiya/ops', 'dev'],
    {
      OPS_PORT: String(E2E_STACK.opsPort),
      NEXT_DIST_DIR: E2E_STACK.nextDistDir,
      OPS_API_URL: `http://localhost:${E2E_STACK.apiPort}`,
    },
  ],
];

console.log(`\nStarting the e2e stack on ${name}. GET ${E2E_API}/health shows "databaseName".`);
console.log(`  web ${E2E_WEB}   api ${E2E_API}   console ${E2E_OPS}`);
console.log(`  output also in ${E2E_STACK_LOG}\n`);
const children = parts.map(([label, args, extra]) => {
  const child = spawn('pnpm', args, {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...extra, FORCE_COLOR: '0' },
  });
  const out = (chunk) => {
    const text = chunk
      .toString()
      .split('\n')
      .map((line, i, all) => (i === all.length - 1 && line === '' ? '' : `${label} | ${line}\n`))
      .join('');
    process.stdout.write(text);
    log.write(text);
  };
  child.stdout.on('data', out);
  child.stderr.on('data', out);
  child.on('exit', (code) => {
    console.log(`${label} stopped (${code ?? 'signal'}); stopping the e2e stack.`);
    for (const c of children) if (c !== child) c.kill();
    process.exit(code ?? 1);
  });
  return child;
});
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const c of children) c.kill(sig);
  });
}
