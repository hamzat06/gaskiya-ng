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
