// `pnpm e2e:reset`: run at the start of every browser check (decided 29 Dec 2026). Empties the
// browser-check database and sets it up again: schema reset → migrations → courts → demo firm →
// the test-only console operator (e2e-ops@example.test). Empties the stack's file folder too. Refuses any database whose name doesn't
// end in "_e2e_test". The local stack (`pnpm dev:e2e`) can keep running.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { E2E_STORAGE_DIR, api, dbName, e2eApiEnv, e2eDatabaseUrl } from './e2e-db.mjs';

const url = e2eDatabaseUrl(); // throws unless the name ends in "_e2e_test"
const run = (cmd, args) =>
  execFileSync(cmd, args, {
    cwd: api,
    stdio: 'inherit',
    env: { ...process.env, ...e2eApiEnv(url) },
  });

const { Client } = createRequire(join(api, 'package.json'))('pg');
/** Runs `fn` on the browser-check database, after checking which database it really is. */
async function onE2e(fn) {
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const [{ current_database: current }] = (await db.query('select current_database()')).rows;
    if (!current.endsWith('_e2e_test')) throw new Error(`Refusing: connected to "${current}"`);
    return await fn(db);
  } finally {
    await db.end();
  }
}

console.log(`Resetting ${dbName(url)}…`);
// The schema reset: everything in "public" goes (tables, enums, extensions, migration history).
// Done here rather than with `prisma migrate reset`, which won't run under an AI agent without a
// consent each time (the user allowed exactly `pnpm e2e:reset`, 29 Dec 2026).
await onE2e(async (db) => {
  await db.query('DROP SCHEMA public CASCADE');
  await db.query('CREATE SCHEMA public');
});
// Its files go too: every one belonged to a row that is now gone (only the e2e stack writes here).
rmSync(join(api, E2E_STORAGE_DIR), { recursive: true, force: true });
run('npx', ['prisma', 'migrate', 'deploy']);
run('npx', ['prisma', 'db', 'seed']); // courts
run('npx', ['tsx', 'prisma/seed-demo.ts']); // the demo firm and its people
run('npx', ['tsx', 'prisma/seed-e2e-operator.ts']); // e2e-ops@example.test

// A real operator (and its two-step secret) must never be in a test database.
const others = await onE2e(
  async (db) =>
    (
      await db.query(
        `select count(*)::int n from operator_users where email not like '%@example.test'`,
      )
    ).rows[0].n,
);
if (others) throw new Error(`${others} operator(s) outside @example.test in ${dbName(url)}`);
console.log(`\n${dbName(url)} is fresh.`);
