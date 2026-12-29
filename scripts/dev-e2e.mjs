// `pnpm dev:e2e`: the local stack on its own database, for browser checks (decided 29 Dec 2026).
// Browser checks sign up firms, pay with the fake driver and change data; they never touch the
// developer's database (DATABASE_URL), and not the API tests' one either (TEST_DATABASE_URL is
// emptied on every test run). The database is made, migrated and given the demo firm if needed.
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const api = join(root, 'apps/api');
process.loadEnvFile(join(api, '.env'));

const dbName = (url) => decodeURIComponent(new URL(url).pathname.slice(1));
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error('TEST_DATABASE_URL is not set (apps/api/.env.example)');
// E2E_DATABASE_URL, or the test database's server with "<name>_e2e_test".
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
    env: { ...process.env, DATABASE_URL: url },
  });
run('npx', ['prisma', 'migrate', 'deploy']);
const db = new Client({ connectionString: url });
await db.connect();
const firms = Number((await db.query('select count(*) from firms')).rows[0].count);
await db.end();
if (!firms) {
  run('npx', ['prisma', 'db', 'seed']);
  run('npx', ['tsx', 'prisma/seed-demo.ts']);
}

console.log(`\nStarting the stack on ${name}. GET /health shows "databaseName".\n`);
const child = spawn('pnpm', ['dev'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: url },
});
child.on('exit', (code) => process.exit(code ?? 0));
