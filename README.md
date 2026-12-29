# Gaskiya 2.0

Practice management for Nigerian law firms. Rules for working on it: [CLAUDE.md](CLAUDE.md). What to build: [SPEC.md](SPEC.md).

## Run it locally

Needs Node 22, pnpm 10 and Docker (Colima: `colima start`).

```sh
cp apps/api/.env.example apps/api/.env        # then fill JWT_*_SECRET with `openssl rand -hex 32`
cp apps/web/.env.example apps/web/.env.local
pnpm setup                                      # first time: services, install, migrate, seed courts
pnpm dev                                        # Postgres, Redis, Garage, then shared, api and web
```

### Files: a local S3 store (Garage)

Documents live in Cloudflare R2 on staging and production (decided 30 Dec 2026). Locally the API
uses the same s3 driver against [Garage](https://garagehq.deuxfleurs.fr) in docker-compose
(pinned by digest, on 127.0.0.1 only; MinIO's images are no longer published). `pnpm dev`,
`pnpm dev:e2e` and CI run `pnpm storage:setup` first, which makes the buckets. No R2 keys are ever
needed locally. The API tests use a local folder, except the s3 tests, which use a bucket per
worker on the same Garage.

An older `.env` with `STORAGE_DRIVER=local` keeps working; to move to Garage, copy the
`STORAGE_*` lines from `.env.example` (files already in `apps/api/.storage` stay there).

### Two stacks: one for you, one for the browser checks

Run both at once (decided 30 Dec 2026). They share Postgres and Redis but nothing else: not the
database, ports, domain (so not the sign-in cookies), Redis prefix, bucket or build folders.

|                     | `pnpm dev`: test by hand                | `pnpm dev:e2e`: browser checks only                |
| ------------------- | --------------------------------------- | -------------------------------------------------- |
| Database            | `gaskiya` (`DATABASE_URL`), never reset | `gaskiya_e2e_test`, emptied before every check run |
| Web, main site      | http://gaskiya.localhost:3000           | http://gaskiya-e2e.localhost:3200                  |
| Web, a firm         | http://myfirm.gaskiya.localhost:3000    | http://myfirm.gaskiya-e2e.localhost:3200           |
| API (`/health`)     | http://api.gaskiya.localhost:4000       | http://api.gaskiya-e2e.localhost:4200              |
| Operator console    | http://ops.gaskiya.localhost:3100       | http://ops.gaskiya-e2e.localhost:3300              |
| Redis prefix, files | `gaskiya`, bucket `gaskiya-dev-docs`    | `gaskiya-e2e`, bucket `gaskiya-e2e-docs`           |
| Build folders       | `apps/api/dist`, `.next`                | `apps/api/dist-e2e`, `.next-e2e`                   |

Any slug works in a firm address; `*.localhost` needs no DNS setup. The demo firm `demo-chambers` is
on both (`demo.admin@example.ng`, the first password in `apps/api/src/auth/test-passwords.ts`,
refused outside development and test).

**Test by hand on `pnpm dev` only.** Whatever you do on the e2e stack (a Paystack test payment, a
new firm) is gone at the next browser run. `pnpm dev:e2e` makes `gaskiya_e2e_test` if needed (or uses
`E2E_DATABASE_URL`, whose name must end in `_e2e_test`), migrates it, adds the courts, the demo firm
and the test console operator, then starts the stack. Its console output also goes to
`e2e/.output/stack.log`, where the checks read codes and links. `GET /health` shows `databaseName`
in development and test, so each check confirms it is on the right one before it starts.
Running the checks: [e2e/README.md](e2e/README.md) (`pnpm e2e`).

|                     | Where                                                                                                      |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Postgres (pgvector) | `localhost:5433`, databases `gaskiya`, `gaskiya_test` (+ workers), `gaskiya_e2e_test`; `gaskiya`/`gaskiya` |
| Redis               | `localhost:6380`                                                                                           |

Other scripts: `pnpm test:api`, `pnpm typecheck`, `pnpm lint`, `pnpm db:migrate`, `pnpm db:studio`,
`pnpm services:down`.

API tests only run against a database whose name ends in `_test`; browser checks only against one
ending in `_e2e_test`.

**Clearing old test firms from a dev database:** `pnpm --filter @gaskiya/api dev:clean-firms` counts
what would go; add `--yes` to remove every firm except the demo (`--keep slug,slug` to keep others),
their records, members left with no firm, and public Enterprise enquiries, then refill the KPI
history with `metrics:backfill`. Development only.

## Deployment

The first deploy, step by step: [docs/RUNBOOK.md](docs/RUNBOOK.md). Railway configs:
`apps/api/railway.toml` (api), `apps/api/railway.ops.toml` (ops-api), `apps/web/railway.toml`, `apps/ops/railway.toml`.

### Changing the two-step key

`TOTP_ENCRYPTION_KEY` locks every saved authenticator-app key. Each saved key records which
encryption key locked it, so the key can be changed without anyone setting two-step login up again:

1. Make a new key: `openssl rand -base64 32`.
2. On the API, set `TOTP_ENCRYPTION_KEY_PREVIOUS` to the **current** value and `TOTP_ENCRYPTION_KEY`
   to the new one, then restart. Logins keep working; each login moves that person to the new key.
3. Run `node dist/src/cli/totp-rekey.js` on the server (locally: `pnpm --filter api totp:rekey`).
   It moves everyone else and prints counts only. Run it again until it says `0 unreadable`.
4. Remove `TOTP_ENCRYPTION_KEY_PREVIOUS` and restart.

Never remove or change the old key before step 3 shows `0 unreadable`: anyone still on it would have
to ask an Admin to reset their two-step login.

### Virus scanning

Every upload is checked by ClamAV before anyone can open it. Staging and production refuse to start
unless `VIRUS_SCAN_DRIVER=clamav`. Locally it defaults to `off` (files are marked "Not scanned").

- Run clamd as its own service (on Railway: the `clamav/clamav-debian` image, private networking
  only, port 3310) and set `CLAMAV_HOST` and `CLAMAV_PORT` on the API.
- Set clamd's `StreamMaxLength` to at least `55M`. Uploads go up to 50 MB, and clamd refuses
  bigger streams.
- clamd needs about 1.5 GB of memory to hold its virus database, and a few minutes to start.
- While clamd is down, uploads still work. Files wait as "Checking for viruses" (they can't be
  opened), the job retries, and a sweep every 15 minutes re-queues anything waiting over 10 minutes.
- A file with a virus is deleted from storage at once. Its row stays as "Blocked: virus found", and
  the uploader and Admins get an email.
- To try it locally: `docker run -d -p 3310:3310 clamav/clamav-debian:stable`, then set
  `VIRUS_SCAN_DRIVER=clamav` in `apps/api/.env` and upload the EICAR test file.

### Backups

Two layers (SPEC "Backups"):

1. **Railway's own database backups.** Switch them on in the Postgres service's Backups tab when
   deploying (daily, kept 7 days or more).
2. **A nightly encrypted dump in a separate private Bunny zone.** At 02:00 Lagos the API runs
   `pg_dump`, encrypts the file with AES-256-GCM, and uploads it as `db/gaskiya-YYYY-MM-DD.dump.enc`.
   Backups older than 14 days are deleted. A day that already has a backup is skipped, so retries
   are safe. If every retry fails, the error goes to Sentry.

Settings on the API:

- `BACKUP_DRIVER=bunny` (staging and production refuse to start without it), `BUNNY_BACKUP_ZONE`,
  `BUNNY_BACKUP_KEY` and, ideally, `BUNNY_BACKUP_REGION` set to a different region from documents.
- `BACKUP_ENCRYPTION_KEY`: make it with `openssl rand -base64 32`. **Keep a copy outside Railway**
  (a password manager the partners can reach). Without it no backup can be read.
- `pg_dump` and `pg_restore` must be the database's major version (decided 29 Dec 2026). The API
  checks at start and before every backup: it uses `PG_BIN_DIR` if set (it must match), else the
  tools on PATH, else the usual install place for that version (Homebrew `postgresql@17`, Debian
  `/usr/lib/postgresql/17`). Staging and production refuse to start without matching tools; locally
  the API logs what to set. `nixpacks.toml` installs the Postgres 17 tools on Railway.

Commands (on the server use `node dist/src/cli/backup-now.js` and `restore-check.js`):

- `pnpm --filter @gaskiya/api backup:now`: takes today's backup straight away.
- `pnpm --filter @gaskiya/api backup:restore-check`: restores the newest backup into a scratch
  database (`<name>_restore_check`), compares every table with the live one, then drops it. It
  never touches the live database.

**Restore test: once a month**, and after any Postgres upgrade. Record it here.

| Date        | Where | Backup                               | Result                              |
| ----------- | ----- | ------------------------------------ | ----------------------------------- |
| 28 Dec 2026 | Local | gaskiya-2026-12-28.dump.enc (8.4 MB) | Passed: 30 tables, all counts equal |

To restore for real (only after a decision to roll back): download the file, decrypt it with
`decryptFile` from `apps/api/src/backups/backup-crypto.ts`, then
`pg_restore --no-owner --no-acl --clean --dbname <target> db.dump`.
