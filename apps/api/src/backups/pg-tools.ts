import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { env } from '../config/env.js';

/**
 * Connection settings for pg_dump and friends as PG* variables, so the password is never on a
 * command line (visible to other processes) and Prisma-only URL options (?schema=) are dropped.
 */
export function pgEnv(databaseUrl: string, database?: string): NodeJS.ProcessEnv {
  const u = new URL(databaseUrl);
  const ssl = u.searchParams.get('sslmode');
  return {
    PATH: process.env.PATH,
    PGHOST: u.hostname,
    PGPORT: u.port || '5432',
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: database ?? decodeURIComponent(u.pathname.slice(1)),
    ...(ssl ? { PGSSLMODE: ssl } : {}),
  };
}

export function databaseName(databaseUrl: string): string {
  return decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
}

function bin(name: string): string {
  const dir = env().PG_BIN_DIR;
  return dir ? join(dir, name) : name;
}

/** Runs a Postgres tool. Rejects with its last lines of error output (never the environment). */
export function runPg(
  tool: 'pg_dump' | 'pg_restore' | 'psql' | 'createdb' | 'dropdb',
  args: string[],
  pg: NodeJS.ProcessEnv,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin(tool), args, { env: pg, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-2000)));
    child.on('error', (e) => reject(new Error(`${tool} could not start: ${e.message}`)));
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${tool} failed (${code}): ${err.trim()}`)),
    );
  });
}
