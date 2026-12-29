// `pnpm --filter @gaskiya/e2e lint` (so `pnpm lint` and the commit gate) and every `pnpm e2e` run:
// refuses a browser check that could reach anything but the e2e stack (decided 30 Dec 2026).
// Checks get the database, queues, API commands and addresses from lib/stack.mjs, which refuses
// any database whose name doesn't end in "_e2e_test"; here we make sure they use nothing else.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/** [what, pattern, why] */
const RULES = [
  [
    'a database driver',
    /\bfrom ['"]pg['"]|require\(['"]pg['"]\)|new Client\(/,
    'use db() or sql() from lib/stack.mjs',
  ],
  ['psql or docker', /\bpsql\b|['"`]docker['"`]|\bdocker exec\b/, 'use sql() from lib/stack.mjs'],
  [
    'a queue or Redis',
    /\bbullmq\b|\bioredis\b|\bprefix:\s*['"`]/,
    'use queueJob() from lib/stack.mjs',
  ],
  [
    'a database or Redis address',
    /DATABASE_URL|REDIS_URL|REDIS_PREFIX|postgres(ql)?:\/\//,
    'lib/stack.mjs picks the e2e database',
  ],
  ['an .env file', /(^|[^\w$])\.env\b/, 'lib/stack.mjs reads apps/api/.env'],
  [
    'a child process',
    /\bchild_process\b|\bexecSync\b|\bexecFileSync\b|\bspawn(Sync)?\(/,
    'use apiExec() or apiScript() from lib/stack.mjs',
  ],
  [
    'the dev stack',
    /gaskiya\\*\.localhost|localhost:(3000|3100|4000)\b/,
    'use WEB, API, OPS, HOST or firmUrl() from lib/stack.mjs',
  ],
  [
    'a machine path',
    /\/private\/tmp|\/Users\/|scratchpad|\/tmp\//,
    'use OUTPUT, SHOTS, FILES or REPO from lib/stack.mjs',
  ],
  [
    // A relative path lands wherever the check runs from: in the repo, beside the checks.
    'a relative output path',
    /\bpath:\s*['"`](?!\$\{)/,
    'start it with SHOTS, OUTPUT or screensDir() from lib/stack.mjs',
  ],
];

// guard.mjs and run.mjs are the harness itself (run.mjs starts each check as its own process).
const files = readdirSync(HERE).filter(
  (f) => f.endsWith('.mjs') && !['guard.mjs', 'run.mjs'].includes(f),
);
const problems = [];
for (const f of files) {
  const lines = readFileSync(join(HERE, f), 'utf8').split('\n');
  lines.forEach((line, i) => {
    for (const [what, re, why] of RULES) {
      if (re.test(line))
        problems.push(`e2e/${f}:${i + 1}  ${what}: ${why}\n    ${line.trim().slice(0, 140)}`);
    }
  });
  if (!lines.some((l) => /from ['"]\.\/lib\/stack\.mjs['"]/.test(l))) {
    problems.push(
      `e2e/${f}  does not import ./lib/stack.mjs, so nothing checks which stack it is on`,
    );
  }
}
if (problems.length) {
  console.error(`✖ ${problems.length} problem(s) in the browser checks:\n\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`✔ ${files.length} browser checks use only the e2e stack (lib/stack.mjs).`);
