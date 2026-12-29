import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { testWorkers, workerDatabaseUrl } from './workers.js';

/**
 * Brings the test database up to the latest migration, then copies it once per worker
 * ("gaskiya_w1_test", …) so test files can run side by side, each in a database of its own.
 */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL!;
  execSync('npx prisma migrate deploy', {
    stdio: 'pipe',
    env: { ...process.env, DATABASE_URL: url },
  });
  const { Client } = createRequire(import.meta.url)('pg') as typeof import('pg');
  const admin = new URL(url);
  admin.pathname = '/postgres';
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  try {
    const template = decodeURIComponent(new URL(url).pathname.slice(1));
    for (let w = 1; w <= testWorkers(); w++) {
      const name = decodeURIComponent(new URL(workerDatabaseUrl(url, w)).pathname.slice(1));
      if (!name.endsWith('_test') || name === template) throw new Error(`Refusing: ${name}`);
      await c.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
      await c.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
    }
  } finally {
    await c.end();
  }
}
