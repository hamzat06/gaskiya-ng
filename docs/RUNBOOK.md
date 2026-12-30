# Runbook: deploying Gaskiya

Staging first, then production (decided 30 Dec 2026). Staging is a full copy on its own addresses,
its own database, Redis, buckets and keys, with Paystack in **test** mode. Production goes live on
**free trials only** (payments off) and takes Paystack live keys when Paystack approves the
business. Turning payments on then needs variables only, no code change.

Each step says who does it: **Owner** (you), or **Claude** (Claude Code with the Railway CLI).
Values never go in this file or the repo. They go in Railway or your password manager. Commands
that make a secret are given; run them on your own machine.

**Railway CLI rules for Claude** (CLAUDE.md "Deployment"):

- Never run anything that prints secret values (`railway variables`, env dumps, `printenv`, `cat`
  of a `.env`). Check whether a variable is set by its name only.
- Staging: Claude may run commands directly.
- Production: Claude proposes each command and waits for your yes. Claude never runs destructive
  commands (delete, reset, drop, restore over production) at all; it gives you the steps.

Sources checked on 30 Dec 2026: Cloudflare R2
[data location](https://developers.cloudflare.com/r2/reference/data-location/),
[bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/),
[API tokens](https://developers.cloudflare.com/r2/api/tokens/),
[public buckets](https://developers.cloudflare.com/r2/buckets/public-buckets/); Railway
[regions](https://docs.railway.com/reference/regions).

---

# Part A: staging

Addresses: `staging.gaskiya.ng` (web), `*.staging.gaskiya.ng` (firms), `api.staging.gaskiya.ng`,
`ops.staging.gaskiya.ng`.

## A0. Accounts (Owner, once for both environments)

All in your own name, not Pgold's (SPEC "Code ownership").

- [ ] GitHub repo pushed (`hamzat06/gaskiya-ng`, `main`).
- [ ] Domain `gaskiya.ng`, with access to its DNS.
- [ ] Railway account (a plan with EU West).
- [ ] Cloudflare account with R2 switched on (R2 asks for a payment method even on the free tier).
- [ ] Resend account.
- [ ] Paystack account (test mode works before business verification).
- [ ] Sentry account (projects `gaskiya-api` and `gaskiya-web`; one environment name per deploy).
- [ ] An uptime checker (UptimeRobot or Better Stack, free plan).
- [ ] `age` on your machine (`brew install age`) and Postgres 17 tools (`brew install
      postgresql@17`) for the restore drill.
- [ ] Termii: not needed (SMS and WhatsApp stay off until approved).
- Bunny: only for product videos (Bunny Stream), which are deferred (30 Dec 2026). Not needed now.

## A1. Cloudflare R2 buckets (Owner)

Four buckets in all, two now and two in Part B. Each one is created in the **EU jurisdiction**:
R2 → Create bucket → name → Location: **Specify jurisdiction → European Union (EU)** → Create.
The jurisdiction can't be changed after creation; a bucket made without it must be deleted and
made again. (Wrangler: `npx wrangler r2 bucket create <name> --jurisdiction eu`.)

| Bucket                    | Holds                     | Lock                  |
| ------------------------- | ------------------------- | --------------------- |
| `gaskiya-staging-docs`    | staging documents, logos, Excel files | none      |
| `gaskiya-staging-backups` | staging encrypted dumps   | 14 days on `db/`      |
| `gaskiya-prod-docs`       | production documents (B1) | none                  |
| `gaskiya-prod-backups`    | production dumps (B1)     | 14 days on `db/`      |

For each bucket:

1. **Public access stays off.** New buckets are private by default. Never enable the "Public
   Development URL" (r2.dev) and never connect a custom domain. Files only leave through the API's
   own 5-minute links.
2. **No CORS rule.** Browsers never talk to R2; the API streams every file.
3. **Backups buckets only: the lock.** Bucket → Settings → Bucket lock rules → Add rule: name
   `keep-14-days`, prefix `db/`, retention **14 days** → Save. (Wrangler: `npx wrangler r2 bucket
   lock add gaskiya-staging-backups --jurisdiction eu --name keep-14-days --prefix db/
   --retention-days 14`.) R2 refuses to delete a locked object (HTTP 409); the API only deletes
   backups 15 days old, so the lock never gets in its way. A bucket can't be emptied while the rule
   exists.

**Tokens** (R2 → Manage API tokens → Create API token). One per bucket, **Object Read & Write**,
"Apply to specific buckets only" → that one bucket:

- `staging-docs`: for `STORAGE_S3_*`.
- `staging-backups`: for `BACKUP_S3_*`.
- `staging-backups-read`: **Object Read only**, the backups bucket. Yours, for restore drills on
  your machine; it never goes on Railway.

Cloudflare shows each token's **Access Key ID** and **Secret Access Key** once: put them straight
into your password manager. The endpoint for every EU bucket is
`https://<account id>.eu.r2.cloudflarestorage.com` (the account ID is on the R2 overview page).
EU buckets can only be reached through that `.eu.` address, and the API refuses to start on
staging or production with anything else.

## A2. Secrets to make (Owner)

A separate set for staging; production gets its own in B2. Keep each in your password manager.

```sh
openssl rand -base64 48   # JWT_ACCESS_SECRET
openssl rand -base64 48   # JWT_REFRESH_SECRET
openssl rand -base64 32   # TOTP_ENCRYPTION_KEY
openssl rand -base64 48   # FILE_LINK_SIGNING_KEY (signs the API's 5-minute download links)
openssl rand -base64 48   # OPS_JWT_SECRET   (must differ from the two JWT secrets)
openssl rand -base64 48   # OPS_PROXY_SECRET (set on ops-api and ops)
openssl rand -base64 32   # INSPECTOR_TOKEN  (staging only: the request inspector is on there)
pnpm --filter @gaskiya/api exec web-push generate-vapid-keys   # WEB_PUSH_PUBLIC_KEY / _PRIVATE_KEY
```

### Backup key (Owner)

```sh
age-keygen -o gaskiya-staging-backup-key.txt
```

It prints `Public key: age1…`: that line is `BACKUP_ENCRYPTION_PUBLIC_KEY`. The file holds the
private key (`AGE-SECRET-KEY-1…`).

- Keep the file in your password manager (as an attached file or secure note) **and** one offline
  copy (a USB stick kept somewhere safe). Without it no backup can be read, by anyone.
- **Never** put it on Railway, in the repo, in an email or in a chat, Claude included.
- The server only has the public key: it can make backups, never read them.
- Production gets its own key (B2), guarded the same way. Staging's key opening production backups,
  or the reverse, is never possible.

## A3. Resend (Owner)

Add the domain `mail.staging.gaskiya.ng` (its own sending subdomain, so staging mail never affects
production's reputation). Add the DKIM, SPF and return-path records Resend shows (they sit under
`mail.staging`, never on the root, so they can't clash with Zoho) and wait for "Verified". Make a
sending-only API key for it. `EMAIL_FROM=Gaskiya Staging <notifications@mail.staging.gaskiya.ng>`.

## A4. Railway project `gaskiya-staging` (Owner creates it and links Claude; then Claude)

A project of its own (not an environment of production's project), so the CLI linked to staging
can't touch production. **Region for every service: EU West Metal (Amsterdam)**, in each service's
Settings → Region (or Settings → Deploy). Volumes follow their service's region, so set it on
Postgres and Redis too, before they hold data. Railway stores build, deploy and HTTP **logs** in
the US whatever the region; the API never logs client data, and the privacy policy only says the
database is kept in the EU.

| Service  | What                                   | Config file                  | Public domain                 |
| -------- | -------------------------------------- | ---------------------------- | ----------------------------- |
| Postgres | **pgvector** template (Postgres 17)    | —                            | none                          |
| Redis    | Railway Redis                          | —                            | none                          |
| clamav   | image `clamav/clamav-debian:stable`    | —                            | none (private, 3310)          |
| api      | NestJS API, runs migrations on deploy  | `/apps/api/railway.toml`     | `api.staging.gaskiya.ng`      |
| ops-api  | same API, console routes too           | `/apps/api/railway.ops.toml` | none (private only)           |
| web      | Next.js app                            | `/apps/web/railway.toml`     | `staging.gaskiya.ng`, `*.staging.gaskiya.ng` |
| ops      | operator console                       | `/apps/ops/railway.toml`     | `ops.staging.gaskiya.ng`      |

Every app service: Root Directory `/`, the config file above, deploys from `main`.

- Postgres: Backups tab → daily backups on.
- clamav: at least 2 GB of memory; `StreamMaxLength` `55M` (README "Virus scanning"). Its first
  start loads the virus database for a few minutes.

**Who sets what.** You paste every secret (A1, A2, A3, Paystack) into Railway yourself. Claude sets
the plain values below with `railway variables --set` on staging, then checks each variable by
name only.

### Variables: api (staging)

```
NODE_ENV=staging
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}
JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, TOTP_ENCRYPTION_KEY       (A2, you)
COOKIE_DOMAIN=.staging.gaskiya.ng
COOKIE_SECURE=true
APP_BASE_DOMAIN=staging.gaskiya.ng
WEB_BASE_URL=https://staging.gaskiya.ng
WEB_ORIGIN_PATTERN=^https://([a-z0-9-]+\.)?staging\.gaskiya\.ng$
EMAIL_DRIVER=resend
RESEND_API_KEY                                                    (A3, you)
EMAIL_FROM=Gaskiya Staging <notifications@mail.staging.gaskiya.ng>
EMAIL_DAILY_LIMIT=100
SMS_DRIVER=log
WHATSAPP_DRIVER=log
SMS_ALLOWED_NUMBERS                                               (your own numbers, for later)
PUSH_DRIVER=webpush
WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY                         (A2, you)
WEB_PUSH_SUBJECT=mailto:admin@gaskiya.ng
PAYMENTS_DRIVER=paystack
PAYSTACK_SECRET_KEY                                               (sk_test_ only, you)
STORAGE_DRIVER=s3
STORAGE_S3_ENDPOINT=https://<account id>.eu.r2.cloudflarestorage.com
STORAGE_S3_BUCKET=gaskiya-staging-docs
STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY            (A1 staging-docs, you)
FILE_LINK_SIGNING_KEY                                             (A2, you)
VIRUS_SCAN_DRIVER=clamav
CLAMAV_HOST=clamav.railway.internal
CLAMAV_PORT=3310
BACKUP_DRIVER=s3
BACKUP_S3_ENDPOINT=https://<account id>.eu.r2.cloudflarestorage.com
BACKUP_S3_BUCKET=gaskiya-staging-backups
BACKUP_S3_ACCESS_KEY_ID, BACKUP_S3_SECRET_ACCESS_KEY              (A1 staging-backups, you)
BACKUP_ENCRYPTION_PUBLIC_KEY                                      (A2 age1…, you)
INSPECTOR_TOKEN                                                   (A2, you)
SENTRY_DSN, SENTRY_ENVIRONMENT=staging                            (you)
OPS_ENABLED=false
```

Leave unset: `ALLOW_TEST_PASSWORD_ACCOUNTS`, every `TERMII_*`, `PAYSTACK_PLAN_*` (plans are found
by name). The API refuses to start with a wrong setting (a bucket outside EU R2, local drivers,
insecure cookies, no virus scanning, no backup key, a live Paystack key, a test-password account)
and names the variable, never its value: read the deploy log.

### Variables: ops-api (staging)

Everything api has (Railway shared variables, or a reference to each), including the R2 tokens: it
runs the same background jobs. Then:

```
OPS_ENABLED=true
OPS_JWT_SECRET, OPS_PROXY_SECRET                                  (A2, you)
```

### Variables: web (staging; set at build and run time)

```
NODE_ENV=production
NEXT_PUBLIC_API_URL=https://api.staging.gaskiya.ng
NEXT_PUBLIC_WEB_URL=https://staging.gaskiya.ng
NEXT_PUBLIC_BASE_DOMAIN=staging.gaskiya.ng
NEXT_PUBLIC_SENTRY_DSN, NEXT_PUBLIC_SENTRY_ENVIRONMENT=staging, SENTRY_AUTH_TOKEN   (you)
COMPANY_NAME, COMPANY_RC_NUMBER, COMPANY_ADDRESS, SUPPORT_WHATSAPP_NUMBER
UMAMI_WEBSITE_ID                     (optional: a separate Umami site for staging)
DEMO_VIDEO_URL                       (empty: videos deferred)
FOUNDING_OFFER_PUBLIC=false
```

(`NODE_ENV=production` is Next.js's build mode; the API's own `NODE_ENV=staging`.)

### Variables: ops (staging)

```
NODE_ENV=production
OPS_API_URL=http://ops-api.railway.internal:<ops-api PORT>
OPS_PROXY_SECRET                     (same value as ops-api, you)
```

## A5. DNS (Owner)

Point each name at its Railway service (Railway shows the target when you add the custom domain):

- `staging.gaskiya.ng` and `*.staging.gaskiya.ng` → web
- `api.staging.gaskiya.ng` → api
- `ops.staging.gaskiya.ng` → ops

**Wildcard test:** `https://anything.staging.gaskiya.ng` loads over HTTPS with a valid
certificate. If Railway can't issue it, move web to Vercel (same variables) and point the two web
names there.

**Use a separate browser profile for staging.** Production's sign-in cookies are set for
`.gaskiya.ng`, which browsers also send to `*.staging.gaskiya.ng`. A profile used only for staging
keeps the two sign-ins apart.

## A6. Paystack test mode (Owner)

Test mode on: Settings → API Keys & Webhooks → **Test** secret key into `PAYSTACK_SECRET_KEY` on
api and ops-api; Test webhook URL `https://api.staging.gaskiya.ng/billing/webhook`. The plans are
created by name on first use.

## A7. First boot (Claude)

1. Deploy api. Its start runs migrations and the court seed. `https://api.staging.gaskiya.ng/health`
   answers.
2. Deploy ops-api, web and ops.
3. Your console login (your own email, never a test address):
   `railway run --service ops-api node dist/src/cli/ops-create-operator.js <email> "<name>"`; then
   set up its two-step login at `https://ops.staging.gaskiya.ng`.
4. Take the first backup now: `railway run --service api node dist/src/cli/backup-now.js`.
5. Never `db:seed:demo` or a test helper: they refuse outside development and test.

## A8. Verify on staging (Owner and Claude together)

On a phone and a laptop, with real email addresses you own. Tick each one; a failure is fixed and
re-checked before Part B.

- [ ] **Sign-up:** a firm at `https://staging.gaskiya.ng/signup`; the firm opens at
      `https://<slug>.staging.gaskiya.ng`.
- [ ] **Email verification:** the code arrives (not in spam); a wrong code 5 times locks it.
- [ ] **Invite:** invite a second address as a Lawyer; the link works; they see only cases
      assigned to them.
- [ ] **Upload / download:** upload a PDF; it opens after the virus check; the EICAR test file is
      blocked. A document's link stops working after 5 minutes. In the R2 dashboard the file is in
      `gaskiya-staging-docs` and the bucket shows no public URL.
- [ ] **Reminders:** a hearing for tomorrow; the reminder email arrives the day before.
- [ ] **Push:** turn on notifications on the phone, then "Send a test"; it arrives, and
      lock-screen text stays generic unless "Show case names" is on.
- [ ] **Test payment:** choose a plan, pay with a Paystack test card; the plan shows Active.
- [ ] **Storage pack:** buy one with a test card; the firm's storage limit goes up.
- [ ] **Renewal guard:** after 12:15 Lagos (or 00:15) the console's alerts show no "Renewal guard
      didn't run"; Paystack test mode shows no second charge for the firm.
- [ ] **Client update link:** turn one on for a case and email it to an address you own; the
      client opens it with the emailed code and sees only that case; "Turn off" stops it at once.
- [ ] **Excel import / export:** Settings → Import and export: download the template, fill a few
      rows, import them; export the firm's records; the file downloads through its link.
- [ ] **Analytics:** the firm dashboard numbers match what you entered; with `UMAMI_WEBSITE_ID` set,
      Umami counts the public pages and never the app.
- [ ] **Ops console:** signs in with two-step; shows the firm as counts and statuses only; an
      action (extend a trial) asks for a reason and appears in the audit log.
- [ ] **Backup + restore:** the drill below passes on your machine.

### Restore drill (Owner, on your own machine)

Make a file outside the repo, e.g. `~/gaskiya-staging-backups.env`:

```
BACKUP_DRIVER=s3
BACKUP_S3_ENDPOINT=https://<account id>.eu.r2.cloudflarestorage.com
BACKUP_S3_BUCKET=gaskiya-staging-backups
BACKUP_S3_ACCESS_KEY_ID=<staging-backups-read token>
BACKUP_S3_SECRET_ACCESS_KEY=<staging-backups-read token>
```

```sh
pnpm --filter @gaskiya/api backup:restore-check \
  --identity ~/path/gaskiya-staging-backup-key.txt --env-file ~/gaskiya-staging-backups.env
```

It downloads the newest backup, decrypts it with your key, restores it into a scratch database on
your local Postgres, checks its tables and migrations, and drops it. Record the result in README
"Backups". Also confirm the lock: in the R2 dashboard, deleting today's backup is refused.

---

# Part B: production

Only after every A8 box is ticked. Production differs from staging in these ways only:

## B1. Buckets and tokens (Owner)

`gaskiya-prod-docs` and `gaskiya-prod-backups` (EU jurisdiction, the 14-day lock on the backups
bucket), with tokens `prod-docs`, `prod-backups` and your read-only `prod-backups-read`, exactly as
A1.

## B2. Secrets (Owner)

A fresh set from A2: none is shared with staging. A new backup key:
`age-keygen -o gaskiya-production-backup-key.txt`, kept as in A2 ("Backup key").

## B3. Resend (Owner)

Mail for people (Zoho) and mail the app sends (Resend) live on different names, so they never clash
(CLAUDE.md "Email addresses"):

| Name | Record | For |
| --- | --- | --- |
| `gaskiya.ng` | MX (Zoho's, as its console shows) | the Zoho mailbox and its aliases |
| `gaskiya.ng` | TXT `v=spf1 include:zoho.com ~all` (use the exact value Zoho's console gives) | the **only** SPF record on the root |
| `<selector>._domainkey.gaskiya.ng` | TXT (Zoho's DKIM, from its console) | Zoho's signatures |
| `resend._domainkey.mail.gaskiya.ng` | TXT (Resend's DKIM) | Resend's signatures |
| `send.mail.gaskiya.ng` | MX + TXT SPF (or CNAMEs, as Resend shows) | Resend's return path; its SPF lives here, not on the root |
| `_dmarc.gaskiya.ng` | TXT `v=DMARC1; p=none; rua=mailto:admin@gaskiya.ng` | reports to admin@; covers `mail.` too. Move to `p=quarantine` once the reports are clean for a few weeks. |

In Resend add the domain `mail.gaskiya.ng` and copy its records exactly (only the host part, e.g.
`send.mail`, in most DNS panels). The app sends as `Gaskiya <notifications@mail.gaskiya.ng>` (the
default; no `EMAIL_FROM` needed); replies go to the aliases. `mail` is a reserved firm name, so the
firm wildcard never takes it. Set `EMAIL_DAILY_LIMIT` to your plan's limit.

## B4. Railway project `gaskiya-production` (Owner; Claude proposes each command)

The same services, EU West Metal, the same variables as A4 with these changes:

```
NODE_ENV=production
COOKIE_DOMAIN=.gaskiya.ng
APP_BASE_DOMAIN=gaskiya.ng
WEB_BASE_URL=https://gaskiya.ng
WEB_ORIGIN_PATTERN=^https://([a-z0-9-]+\.)?gaskiya\.ng$
EMAIL_FROM                                           (unset: the default notifications@mail.gaskiya.ng)
STORAGE_S3_BUCKET=gaskiya-prod-docs                  (+ the prod-docs token)
BACKUP_S3_BUCKET=gaskiya-prod-backups                (+ the prod-backups token)
BACKUP_ENCRYPTION_PUBLIC_KEY                         (the production age1… key)
SENTRY_ENVIRONMENT=production
PAYMENTS_DRIVER=off                                  (trials only; no PAYSTACK_SECRET_KEY yet)
```

Unset on production: `SMS_ALLOWED_NUMBERS`, `INSPECTOR_TOKEN` (the inspector is off there).
web and ops: the `gaskiya.ng` addresses (`NEXT_PUBLIC_API_URL=https://api.gaskiya.ng`,
`NEXT_PUBLIC_WEB_URL=https://gaskiya.ng`, `NEXT_PUBLIC_BASE_DOMAIN=gaskiya.ng`,
`NEXT_PUBLIC_SENTRY_ENVIRONMENT=production`).

With payments off, new firms get their trial; anyone trying to pay is told "Paying online isn't
open yet…", and trials are extended from the console. Nothing can be charged. Production refuses
a Paystack test key.

## B5. DNS (Owner)

`gaskiya.ng` and `*.gaskiya.ng` → web, `api.gaskiya.ng` → api, `ops.gaskiya.ng` → ops, then the
wildcard test on `https://anything.gaskiya.ng`.

## B6. First boot (Claude proposes, you approve each command)

As A7, on `gaskiya-production`: deploy api, then ops-api, web, ops; create your console login;
take the first backup; run the restore drill with the production key and read-only token.
Then a short smoke test: sign-up, verification, invite, upload/download, a reminder, the console.

## B7. Monitoring (Owner)

- Sentry: the DSNs above; `SENTRY_AUTH_TOKEN` on web for source maps.
- Uptime checks every 5 minutes, alerting by email: `https://api.gaskiya.ng/health` and
  `https://gaskiya.ng/login` (and the staging pair, if you want).

## B8. Turning payments on (Owner, when Paystack approves live mode)

1. Paystack live mode: Settings → API Keys & Webhooks → live secret key into `PAYSTACK_SECRET_KEY`
   on api and ops-api; live webhook URL `https://api.gaskiya.ng/billing/webhook`.
2. Set `PAYMENTS_DRIVER=paystack` (or remove it: a key turns payments on).
3. Redeploy api and ops-api. The plans are created by name on first use.
4. Pay for one plan with a real card, check it shows Active, refund it in Paystack.

No code change. Staging keeps the test key.

---

## Restore a backup (Owner; only after a decision to roll back)

Claude never restores over production; these are your steps.

1. Fetch and decrypt on your machine:
   `pnpm --filter @gaskiya/api backup:fetch --identity <key file> --env-file <bucket env file>
   --out db.dump` (add `--name gaskiya-YYYY-MM-DD.dump.age` for an older one). Any age tool works
   too: `age -d -i key.txt gaskiya-….dump.age > db.dump`.
2. Restore into a **new** Railway Postgres first and check it, then point api and ops-api at it
   (`DATABASE_URL`), or restore over the old one:
   `pg_restore --no-owner --no-acl --clean --dbname <target> db.dump`.
3. Delete `db.dump` from your machine when done.

## Rolling back code

Railway → the service → Deployments → redeploy the previous one. Check the migrations in between
first: an older API only runs on a newer database if those migrations only added things.

## Later

- Termii (SMS, WhatsApp): add the keys and set `SMS_DRIVER=termii` / `WHATSAPP_DRIVER=termii`; no
  code change (CLAUDE.md "Notification channels"). Staging first, with `SMS_ALLOWED_NUMBERS`.
- Product videos on Bunny Stream: deferred (30 Dec 2026). The privacy policy names Bunny only
  while `DEMO_VIDEO_URL` points at it.
