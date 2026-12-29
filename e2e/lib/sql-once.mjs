// One statement for lib/stack.mjs's sql(): prints rows exactly like `psql -tA` (Postgres's own text
// for every value, columns joined by "|", rows by newlines). Only on a "_e2e_test" database.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { api, dbName } from '../../scripts/e2e-db.mjs';

const url = process.env.E2E_SQL_URL ?? '';
if (!dbName(url).endsWith('_e2e_test')) throw new Error('Refusing: not a browser-check database');
const { Client } = createRequire(join(api, 'package.json'))('pg');
const c = new Client({ connectionString: url });
await c.connect();
try {
  const current = (await c.query('select current_database() d')).rows[0].d;
  if (!current.endsWith('_e2e_test')) throw new Error(`Refusing: connected to "${current}"`);
  const r = await c.query({
    text: process.argv[2],
    rowMode: 'array',
    types: { getTypeParser: () => (v) => v },
  });
  const rows = (Array.isArray(r) ? r.at(-1) : r).rows ?? [];
  process.stdout.write(rows.map((row) => row.map((v) => v ?? '').join('|')).join('\n'));
} finally {
  await c.end();
}
