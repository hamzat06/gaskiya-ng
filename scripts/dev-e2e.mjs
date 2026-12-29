// `pnpm dev:e2e`: the local stack on its own database, for browser checks (decided 29 Dec 2026).
// Browser checks sign up firms, pay with the fake driver and change data; they never touch the
// developer's database (DATABASE_URL), and not the API tests' one either (TEST_DATABASE_URL is
// emptied on every test run). The database is made, migrated and given the demo firm if needed.
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { E2E_STORAGE_DIR, api, dbName, e2eDatabaseUrl, root } from './e2e-db.mjs';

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
  run('npx', ['tsx', 'prisma/seed-e2e-operator.ts']);
}

console.log(`\nStarting the stack on ${name}. GET /health shows "databaseName".\n`);
const child = spawn('pnpm', ['dev'], {
  cwd: root,
  stdio: 'inherit',
  // Its own file folder: the weekly storage check lists the whole folder and deletes files that
  // have no row in its database, so sharing apps/api/.storage would delete the dev database's files.
  env: { ...process.env, DATABASE_URL: url, STORAGE_LOCAL_DIR: E2E_STORAGE_DIR },
});
child.on('exit', (code) => process.exit(code ?? 0));
