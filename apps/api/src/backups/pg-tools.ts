import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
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

/** Set once checkPgTools has found the tools that match the database. */
let found: string | null | undefined;

function bin(name: string): string {
  const dir = found !== undefined ? found : env().PG_BIN_DIR;
  return dir ? join(dir, name) : name;
}

/** Where Postgres N's tools usually live: Homebrew (Apple silicon, Intel) and Debian. */
const COMMON_DIRS = (major: number) => [
  `/opt/homebrew/opt/postgresql@${major}/bin`,
  `/usr/local/opt/postgresql@${major}/bin`,
  `/usr/lib/postgresql/${major}/bin`,
];

async function toolMajor(dir: string | null): Promise<number | null> {
  const out = await new Promise<string>((resolve) => {
    const child = spawn(dir ? join(dir, 'pg_dump') : 'pg_dump', ['--version'], {
      env: { PATH: process.env.PATH },
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let o = '';
    child.stdout.on('data', (d: Buffer) => (o += d.toString()));
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(o));
  });
  const m = /\(PostgreSQL\) (\d+)/.exec(out);
  return m ? Number(m[1]) : null;
}

/**
 * pg_dump refuses a database of a newer major version ("server version mismatch"), and a newer
 * pg_dump makes dumps an older pg_restore can't read. So the backup tools must be the database's
 * major version. Uses PG_BIN_DIR when set (it must match), else the tools on PATH, else a usual
 * install place for that version. Throws a message that says what to set.
 */
export async function checkPgTools(
  serverMajor: number,
): Promise<{ dir: string | null; major: number }> {
  const set = env().PG_BIN_DIR || null;
  const tried: string[] = [];
  for (const dir of set ? [set] : [null, ...COMMON_DIRS(serverMajor)]) {
    if (dir && !existsSync(join(dir, 'pg_dump'))) continue;
    const major = await toolMajor(dir);
    tried.push(`${dir ?? 'PATH'}: ${major ?? 'not found'}`);
    if (major === serverMajor) {
      found = dir;
      return { dir, major };
    }
  }
  throw new Error(
    `Backups need pg_dump ${serverMajor} to match the database (Postgres ${serverMajor}); found ${tried.join(', ') || 'none'}. ` +
      (set
        ? `PG_BIN_DIR points at other tools: set it to the Postgres ${serverMajor} bin folder.`
        : `Install the Postgres ${serverMajor} client tools, or set PG_BIN_DIR to their bin folder (for example /opt/homebrew/opt/postgresql@${serverMajor}/bin).`),
  );
}

/** The database's major version, asked with psql-free SQL by the caller's own connection. */
export function majorOf(serverVersionNum: string | number): number {
  return Math.floor(Number(serverVersionNum) / 10000);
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
