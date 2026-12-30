# Browser checks

Playwright scripts that drive the real app in a browser: sign up firms, invite people, add cases and
hearings, pay, export, check layouts. They run against the **e2e stack** (`pnpm dev:e2e`), never the
stack you test by hand (`pnpm dev`). See the root README, "Two stacks", for the addresses.

## Run them

```sh
pnpm e2e:install          # once: Playwright's Chromium (or set CHROME to a Chrome/Chromium binary)
pnpm dev:e2e              # in its own terminal; can run beside `pnpm dev`
pnpm e2e                  # every check in run.mjs's CHECKS, after a fresh `pnpm e2e:reset`
pnpm e2e day5 plans       # just these
pnpm e2e day5 --repeat 20 # the same check 20 times, each run on a fresh database
```

Each run starts with `pnpm e2e:reset` (the database is emptied and set up again: courts, the demo
firm `demo-chambers`, the test console operator `e2e-ops@example.test`). A check prints one
`PASS`/`FAIL` line per assertion; the runner prints a line per check and the totals, and exits 1 if
anything failed. Full output per check: `e2e/.output/logs/<check>.log`. Screenshots:
`e2e/.output/shots/<check>/`. Everything under `e2e/.output/` is ignored by git.

A check can also run on its own (`node e2e/day5.mjs`), on whatever the database holds at the time.
`plans`, `founding` and `layout-boxes` reset it first themselves.

**Screens for docs/screens/.** `invoices` and `founding` make the screens in
`docs/screens/invoicing` and `docs/screens/founding-step-down`. They write into the repo only with
`E2E_SCREENS=1 pnpm e2e invoices founding`; otherwise into `e2e/.output/screens/`, so an ordinary
run never changes committed files.

**Layout sweep** (not a check): `node e2e/sweep.mjs <folder> [page ...]` saves the main pages at
390, 768, 1024, 1180, 1280 and 1440 px to `e2e/.output/sweep/<folder>/`.

## In CI

`.github/workflows/ci.yml`, job "Browser checks": every check on each push to `main` and by hand
(Actions → CI → Run workflow), never on pull requests. It runs the same stack as here
(docker-compose.yml, Garage, ClamAV, `pnpm dev:e2e`) with CI-only placeholder secrets, plus one
repository secret, `E2E_PAYSTACK_TEST_SECRET_KEY` (a Paystack `sk_test_` key: day8a and founding
check the hand-off to Paystack's test checkout). Without it the job stops at its first step and
says so. On a failure it keeps `e2e/.output/logs`, the screenshots and the stack's output as the
`e2e-output` artifact for 7 days.

## Only the e2e database, ever

A check may only touch a database whose name ends in `_e2e_test`. Three things make sure of it:

1. `lib/stack.mjs` is the only way out of the browser. It gives the addresses (`WEB`, `API`, `OPS`,
   `firmUrl()`), the database (`db()`, `sql()`), the queues (`queueJob()`), API commands
   (`apiExec()`, `apiScript()`, which run with the e2e stack's database, Redis prefix and
   bucket), what is in the bucket (`stored()`) and the paths (`SHOTS`, `FILES`, `OUTPUT`,
   `screensDir()`). Files go to `gaskiya-e2e-docs` on the local Garage (docker-compose.yml), the
   same s3 driver as R2 on staging and production; `pnpm e2e:reset` empties it. It finds the database with
   `scripts/e2e-db.mjs`, which throws unless the name ends in `_e2e_test` and differs from
   `DATABASE_URL` and `TEST_DATABASE_URL`, and every connection checks `current_database()` again.
2. It refuses to load unless `GET /health` on the e2e API reports that same `_e2e_test` database,
   so a check can't drive the stack you test by hand through the browser either.
3. `guard.mjs` (run by `pnpm lint`, so by the commit gate, and before every `pnpm e2e`) refuses a
   check that opens a database driver, psql or docker, a queue, a child process, an `.env` file,
   a dev-stack address (`gaskiya.localhost`, ports 3000/3100/4000) or a machine path, or that
   doesn't import `lib/stack.mjs`.

## Writing a check

- Import what you need from `./lib/stack.mjs`; add to it rather than reaching around it.
- Read codes and links from `LOG` (the stack's console output, written by `pnpm dev:e2e`) or the
  API's dev mailbox (`${INSPECTOR}/api/mail`).
- Wait for the thing you check. Before saying something is absent, first wait for the content
  that proves the list has loaded, then check the absence (see day5's case-access check).
- Hearing dates relative to today can land on a weekend or a public holiday: answer the
  "Keep this date?" / "Keep it?" prompt.
- Add the check to `CHECKS` in `run.mjs`.
