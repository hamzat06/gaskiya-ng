# Gaskiya 2.0

Practice management for Nigerian law firms. Rules for working on it: [CLAUDE.md](CLAUDE.md). What to build: [SPEC.md](SPEC.md).

## Run it locally

Needs Node 22, pnpm 10 and Docker (Colima: `colima start`).

```sh
cp apps/api/.env.example apps/api/.env        # then fill JWT_*_SECRET with `openssl rand -hex 32`
cp apps/web/.env.example apps/web/.env.local
pnpm setup                                      # first time: services, install, migrate, seed courts
pnpm dev                                        # Postgres + Redis, then shared, api and web together
```

| What | Where |
| --- | --- |
| Web, main site | http://gaskiya.localhost:3000 |
| Web, a firm | http://myfirm.gaskiya.localhost:3000 (any slug works; `*.localhost` needs no DNS setup) |
| API | http://localhost:4000 (`/health`) |
| Postgres (pgvector) | `localhost:5433`, databases `gaskiya` and `gaskiya_test`, user/password `gaskiya` |
| Redis | `localhost:6380` |

Other scripts: `pnpm test:api`, `pnpm typecheck`, `pnpm lint`, `pnpm db:migrate`, `pnpm db:studio`,
`pnpm services:down`.

Tests only run against a database whose name ends in `_test`.

## Deployment

On hold: everything runs locally for now. Railway config is ready in `apps/api/railway.toml` and
`apps/web/railway.toml` for when it's time.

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
