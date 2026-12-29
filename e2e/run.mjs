// `pnpm e2e [check ...] [--repeat N]`: runs the browser checks against the e2e stack (README).
// With no names, every check in CHECKS. Each run: the guard, then `pnpm e2e:reset`, then the checks
// one after another; each check's output goes to e2e/.output/logs/<check>[-<n>].log.
// Exit code 1 if any check printed a FAIL or CRASH line or exited with an error.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

/** The full run, in order. */
export const CHECKS = [
  'day3',
  'day4',
  'day5',
  'day6',
  'day7',
  'day8a',
  'day9',
  'day10',
  'day11',
  'day12',
  'day12-readonly',
  'day12-record',
  'day12-payments',
  'day12-email',
  'day12-help',
  'day13-hearings',
  'day14-close',
  'day15-accounts',
  'help-pages',
  'nofirm',
  'plans',
  'firm-signin',
  'invoices',
  'founding',
  'ops-extend-trial',
  'storage-files',
  'layout-boxes',
  'dashboard',
  'dashboard-install',
];

const args = process.argv.slice(2);
let repeat = 1;
const names = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--repeat') repeat = Number(args[++i]);
  else names.push(args[i].replace(/\.mjs$/, ''));
}
if (!Number.isInteger(repeat) || repeat < 1) throw new Error('--repeat needs a whole number');
const list = names.length ? names : CHECKS;

const step = (cmd, argv, opts = {}) =>
  spawnSync(cmd, argv, { cwd: ROOT, stdio: 'inherit', ...opts }).status;
if (step(process.execPath, [join(HERE, 'guard.mjs')]) !== 0) process.exit(1);

const logs = join(HERE, '.output/logs');
mkdirSync(logs, { recursive: true });
const totals = { pass: 0, fail: 0, broken: [] };
for (let n = 1; n <= repeat; n++) {
  if (repeat > 1) console.log(`\n── run ${n} of ${repeat}`);
  if (step('pnpm', ['e2e:reset'], { stdio: ['ignore', 'ignore', 'inherit'] }) !== 0) {
    console.error('✖ pnpm e2e:reset failed; nothing ran.');
    process.exit(1);
  }
  for (const name of list) {
    const started = Date.now();
    const r = spawnSync(process.execPath, [join(HERE, `${name}.mjs`)], {
      cwd: HERE,
      encoding: 'utf8',
    });
    const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    writeFileSync(join(logs, repeat > 1 ? `${name}-${n}.log` : `${name}.log`), out);
    const pass = out.match(/^PASS\b/gm)?.length ?? 0;
    const fails = out.split('\n').filter((l) => /^(FAIL|CRASH)\b/.test(l));
    const failed = fails.length || r.status !== 0;
    totals.pass += pass;
    totals.fail += fails.length || (r.status !== 0 ? 1 : 0);
    if (failed) totals.broken.push(repeat > 1 ? `${name} (run ${n})` : name);
    const secs = Math.round((Date.now() - started) / 1000);
    console.log(`${failed ? '✖' : '✔'} ${name}: ${pass} passed, ${fails.length} failed (${secs}s)`);
    for (const l of fails.slice(0, 8)) console.log(`    ${l.slice(0, 200)}`);
    if (r.status !== 0 && !fails.length)
      console.log(
        `    exited ${r.status}: ${out.trim().split('\n').slice(-3).join(' ⏎ ').slice(0, 300)}`,
      );
  }
}
console.log(`\n${totals.pass} passed, ${totals.fail} failed. Logs: e2e/.output/logs/`);
if (totals.broken.length) {
  console.log(`Failed: ${totals.broken.join(', ')}`);
  process.exit(1);
}
