// For a check that needs a fresh database even when run on its own (`node e2e/<check>.mjs`):
// `pnpm e2e:reset` empties the browser-check database and sets it up again. `pnpm e2e` resets
// once at the start of a run as well.
import { execFileSync } from 'node:child_process';
import { REPO } from './stack.mjs';

execFileSync('pnpm', ['e2e:reset'], { cwd: REPO, stdio: ['ignore', 'ignore', 'inherit'] });
