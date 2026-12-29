// `pnpm install` runs this (the "prepare" script): commits then go through .githooks/pre-commit.
// A copy without .git (a deploy build) has nothing to hook, which is said, not hidden.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

if (!existsSync('.git')) {
  console.log('install-hooks: no .git here, so no git hooks to install.');
} else {
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
  console.log('install-hooks: commits run .githooks/pre-commit.');
}
