# Runbook: deploying Gaskiya

The first deploy, in order. Each step says who does it. Values never go in this file or the repo:
they go in Railway (or your password manager). Commands that make a secret are given; run them on
your own machine.

## 0. Accounts (owner, before anything else)

All in your own name, not Pgold's (SPEC "Code ownership").

- [ ] GitHub repo pushed (`hamzat06/gaskiya-ng`, `main`).
- [ ] Domain `gaskiya.ng`, with access to its DNS.
- [ ] Railway account and a project named `gaskiya`.
- [ ] Resend account.
- [ ] Bunny account (Storage).
- [ ] Paystack business verified for live mode.
- [ ] Sentry account (two projects: `gaskiya-api`, `gaskiya-web`).
- [ ] An uptime checker (UptimeRobot or Better Stack, free plan).
- [ ] Termii: not needed for launch (SMS and WhatsApp stay off until approved).

## 1. Secrets to make (owner)

Run each once and keep the results in your password manager. `BACKUP_ENCRYPTION_KEY` must also be
kept outside Railway: without it no backup can be read.

```sh
openssl rand -base64 48   # JWT_ACCESS_SECRET
openssl rand -base64 48   # JWT_REFRESH_SECRET
openssl rand -base64 32   # TOTP_ENCRYPTION_KEY
openssl rand -base64 32   # BACKUP_ENCRYPTION_KEY
openssl rand -base64 48   # BUNNY_SIGNING_KEY (signs 5-minute document links)
openssl rand -base64 48   # OPS_JWT_SECRET   (must differ from the two JWT secrets)
openssl rand -base64 48   # OPS_PROXY_SECRET (set on ops-api and ops)
pnpm --filter @gaskiya/api exec web-push generate-vapid-keys   # WEB_PUSH_PUBLIC_KEY / _PRIVATE_KEY
```

## 2. Bunny (owner)

1. **Documents zone**: a Storage zone `gaskiya-docs`, **private** (no pull zone, nothing public).
   Note its name, password (`BUNNY_STORAGE_KEY`) and region (`BUNNY_STORAGE_REGION`).
2. **No pull zone.** Documents are never served from a CDN address: the API checks access, signs
   its own 5-minute link (`BUNNY_SIGNING_KEY`, step 1) and streams the file from the private zone.
3. **Backup zone**: a second private Storage zone `gaskiya-backups`, in a **different region**
   (`BUNNY_BACKUP_ZONE`, `BUNNY_BACKUP_KEY`, `BUNNY_BACKUP_REGION`).

## 3. Resend (owner)

Add the domain `gaskiya.ng`, add the SPF, DKIM (and return-path) records it shows to DNS, and wait
for "Verified". Make an API key with sending access only (`RESEND_API_KEY`). The free plan sends
100 a day; set `EMAIL_DAILY_LIMIT` to your plan's limit (alerts at 70 % and 90 %).

## 4. Railway services (owner, or Claude with the Railway CLI logged in)

In the project, add these services. Every app service: Root Directory `/`, the config file below.

| Service   | What                                   | Config file                  | Public domain           |
| --------- | -------------------------------------- | ---------------------------- | ----------------------- |
| Postgres  | **pgvector** template (Postgres 17)    | —                            | none                    |
| Redis     | Railway Redis                          | —                            | none                    |
| clamav    | image `clamav/clamav-debian:stable`    | —                            | none (private, 3310)    |
| api       | NestJS API, runs migrations on deploy  | `/apps/api/railway.toml`     | `api.gaskiya.ng`        |
| ops-api   | same API, console routes only          | `/apps/api/railway.ops.toml` | none (private only)     |
| web       | Next.js app                            | `/apps/web/railway.toml`     | `gaskiya.ng`, `*.gaskiya.ng` |
| ops       | operator console                       | `/apps/ops/railway.toml`     | `ops.gaskiya.ng`        |

- Postgres: Backups tab → switch daily backups on (kept 7 days or more).
- clamav: give it at least 2 GB of memory and set `StreamMaxLength` to `55M` (README "Virus
  scanning"). It takes a few minutes to load its database on first start.

### Variables: api

```
NODE_ENV=production
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}
JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, TOTP_ENCRYPTION_KEY      (step 1)
COOKIE_DOMAIN=.gaskiya.ng
COOKIE_SECURE=true
APP_BASE_DOMAIN=gaskiya.ng
WEB_BASE_URL=https://gaskiya.ng
WEB_ORIGIN_PATTERN=^https://([a-z0-9-]+\.)?gaskiya\.ng$
EMAIL_DRIVER=resend
RESEND_API_KEY                                                   (step 3)
EMAIL_FROM=Gaskiya <no-reply@gaskiya.ng>
EMAIL_REPLY_TO=Gaskiya Support <support@gaskiya.ng>
EMAIL_DAILY_LIMIT=100
SMS_DRIVER=log
WHATSAPP_DRIVER=log
PUSH_DRIVER=webpush
WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY                        (step 1)
WEB_PUSH_SUBJECT=mailto:support@gaskiya.ng
PAYMENTS_DRIVER=paystack
PAYSTACK_SECRET_KEY                                              (step 7; sk_live_ only here)
STORAGE_DRIVER=bunny
BUNNY_STORAGE_ZONE, BUNNY_STORAGE_KEY, BUNNY_STORAGE_REGION       (step 2)
BUNNY_SIGNING_KEY                                                (step 1)
VIRUS_SCAN_DRIVER=clamav
CLAMAV_HOST=clamav.railway.internal
CLAMAV_PORT=3310
BACKUP_DRIVER=bunny
BACKUP_ENCRYPTION_KEY                                            (step 1)
BUNNY_BACKUP_ZONE, BUNNY_BACKUP_KEY, BUNNY_BACKUP_REGION         (step 2)
SENTRY_DSN, SENTRY_ENVIRONMENT=production                        (step 8)
OPS_ENABLED=false
```

Leave unset: `INSPECTOR_*` (off in production), `ALLOW_TEST_PASSWORD_ACCOUNTS`, every `TERMII_*`.
The API refuses to start if production settings are wrong (local drivers, insecure cookies, no
virus scanning or backups, a test-password account): read the deploy log if it won't start.

### Variables: ops-api

Everything api has (Railway: "Shared variables" or copy), then change:

```
OPS_ENABLED=true
OPS_JWT_SECRET, OPS_PROXY_SECRET                                 (step 1)
```

### Variables: web (set at build and run time)

```
NODE_ENV=production
NEXT_PUBLIC_API_URL=https://api.gaskiya.ng
NEXT_PUBLIC_WEB_URL=https://gaskiya.ng
NEXT_PUBLIC_BASE_DOMAIN=gaskiya.ng
NEXT_PUBLIC_SENTRY_DSN, NEXT_PUBLIC_SENTRY_ENVIRONMENT=production, SENTRY_AUTH_TOKEN   (step 8)
COMPANY_NAME, COMPANY_RC_NUMBER, COMPANY_ADDRESS, SUPPORT_WHATSAPP_NUMBER
DEMO_VIDEO_URL                       (leave empty until the videos exist)
UMAMI_WEBSITE_ID                     (optional; visit counting on public pages only)
FOUNDING_OFFER_PUBLIC=false
```

### Variables: ops

```
NODE_ENV=production
OPS_API_URL=http://ops-api.railway.internal:<ops-api PORT>
OPS_PROXY_SECRET                     (same value as ops-api)
```

## 5. DNS (owner)

At the DNS host, point each name at the Railway service it belongs to (Railway shows the target
when you add the custom domain):

- `gaskiya.ng` and `*.gaskiya.ng` → web
- `api.gaskiya.ng` → api
- `ops.gaskiya.ng` → ops

Then the **wildcard test** (SPEC day 1): `https://anything.gaskiya.ng` loads over HTTPS with a
valid certificate. If Railway can't issue the wildcard certificate, move web to Vercel (same
variables, `pnpm build:web`) and point `gaskiya.ng` and `*.gaskiya.ng` there instead.

## 6. First boot (Claude can do this with the Railway CLI)

1. Deploy api first. Its start runs `prisma migrate deploy` and the court seed. Check
   `https://api.gaskiya.ng/health` answers.
2. Deploy ops-api, web and ops.
3. Create your console login (one person, your own email; never a test address):
   `railway run --service ops-api node dist/src/cli/ops-create-operator.js <email> "<name>"`, then
   set up its two-step login at `https://ops.gaskiya.ng`.
4. **Never** run `db:seed:demo` or any test helper: they refuse outside development and test.

## 7. Paystack (owner)

1. Switch to live mode; copy the live secret key into `PAYSTACK_SECRET_KEY` on api and ops-api.
2. Create the plans (Solo, Chambers, Firm, Pro; monthly and annual; the founding ones at 50 % and
   25 %). The API finds them by name; `PAYSTACK_PLAN_<PLAN>_<INTERVAL>[_FOUNDING]` only if a name
   differs.
3. Settings → API Keys & Webhooks: webhook URL `https://api.gaskiya.ng/billing/webhook`.

## 8. Monitoring (owner)

- Sentry: the two DSNs above; `SENTRY_AUTH_TOKEN` on web for source maps.
- Uptime checks every 5 minutes, alerting by email: `https://api.gaskiya.ng/health` and
  `https://gaskiya.ng/login`.

## 9. Backups (Claude can run these)

1. `railway run --service api node dist/src/cli/backup-now.js`: takes today's backup at once.
2. `railway run --service api node dist/src/cli/restore-check.js`: restores it into a scratch
   database, compares every table, drops it. Record the result in README "Backups".

## 10. Smoke test before inviting anyone (owner and Claude together)

On a phone and a laptop, with a real email address you own:

- [ ] Sign up a firm at `https://gaskiya.ng/signup`; the code email arrives (not in spam).
- [ ] The firm opens at `https://<slug>.gaskiya.ng`; set up two-step login.
- [ ] Invite a second email as a Lawyer; the invite link works; they see only assigned cases.
- [ ] Add a client, a case and a hearing for tomorrow; the reminder email arrives the day before.
- [ ] Upload a PDF; it opens after the virus check. Upload the EICAR test file; it is blocked.
- [ ] Copy a document link; it stops working after 5 minutes.
- [ ] Choose a plan and pay with a real card; the plan shows as Active; refund it in Paystack.
- [ ] `https://ops.gaskiya.ng` signs in with two-step and shows the firm as counts only.
- [ ] Sentry shows the deploy; the uptime checks are green.

## 11. Rolling back

- Code: Railway → the service → Deployments → redeploy the previous one. Check the migrations in
  between first: an older API only runs on a newer database if those migrations only added things.
- Data: only after a decision to roll back, from a backup (README "Backups", last paragraph).

## Later

- Termii (SMS, WhatsApp): add the keys and set `SMS_DRIVER=termii` / `WHATSAPP_DRIVER=termii`; no
  code change (CLAUDE.md "Notification channels").
- Product videos and Bunny Stream: deferred (30 Dec 2026).
