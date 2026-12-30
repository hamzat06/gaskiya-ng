# Gaskiya 2.0 — rules for Claude Code

Gaskiya is practice-management software for Nigerian law firms. This repo is a from-scratch rebuild.
**SPEC.md is the source of truth.** Read the relevant section before starting any task. If the spec and
a request disagree, stop and ask.

The first build lives at `../gaskiya` (read-only). Use it only as a behaviour reference. Never copy
its auth or invite code: those are the parts the rebuild fixes.

## Working rules

- Work one row of the SPEC.md "Build order" table per session.
- For each row: read the spec section, propose the schema/plan, wait for approval, build, then show which
  acceptance boxes now pass and how you checked them.
- Build nothing from a later phase. New ideas go in `LATER.md`, not in code.
- Small commits with clear messages. Never commit `.env` files or secrets.
- Nothing the project depends on lives outside the repo: no scripts, checks, fixtures or helpers in `/tmp` or a
  scratchpad. Browser checks live in `e2e/` (`pnpm e2e`, e2e/README.md); a one-off throwaway script may sit in a
  scratchpad only while it is being used and must never be needed again.
- Before saying a task is done, run typecheck, lint and tests for the apps you touched.
- How much to test before committing (decided 30 Dec 2026): for small changes (copy, emails, config, a single
  screen) run lint, typecheck and only the related tests (`scripts/commit.sh "msg" <test paths>`); CI runs
  everything on push. Run the full API suite (`all`) before committing only when a change touches permissions,
  firm isolation, billing, storage, the database schema, migrations or `packages/shared`. Every report says which
  was run. An explicit instruction for a given task wins over this rule.
- Commit with `scripts/commit.sh "message" [API test paths | all]`: it runs `scripts/check.sh` (lint,
  typecheck, tests) and stops on the first failure. The `.githooks/pre-commit` hook (installed by
  `pnpm install`) refuses `.env` files and runs lint + typecheck on any other commit. Never pipe a
  check's output into another command when its exit code matters, and don't silence it with `pnpm -s`.

## Repo

```
gaskiya-ng/
├── apps/api/          NestJS 11 backend (ES modules, imports end in .js)
├── apps/web/          Next.js 16 App Router + React 19 (API client only)
├── apps/ops/          Operator console (Gaskiya staff), Next.js 16, ops.gaskiya.ng
├── packages/shared/   @gaskiya/shared: Zod 4 schemas, enums, API types
├── SPEC.md
├── LATER.md
└── CLAUDE.md
```

- pnpm 10 workspaces. No Turborepo or Nx. Root scripts use `pnpm --filter`:
  `dev:api`, `dev:web`, `dev:ops`, `build:api`, `build:web`, `build:ops`, `test:api`, `lint`, `typecheck`, `db:migrate`, `db:studio`.
- Prisma 7, client generated into `apps/api/generated/prisma`.

## Shared package (strict)

- Every request body, query and response shape is a Zod schema in `@gaskiya/shared`.
- The API validates input with those schemas (a global Zod validation pipe).
- The web app types TanStack Query hooks and react-hook-form forms from the same schemas.
- No duplicated type files in `apps/web`. If a type is missing, add it to `@gaskiya/shared`.

## Backend conventions (`apps/api`)

- Modules by domain: `auth`, `users`, `firms`, `memberships`, `invites`, `clients`, `cases`, `hearings`,
  `notes`, `documents`, `search`, `billing` (subscriptions), `invoices` (the firm's invoices to its clients), `notifications`, `jobs`, `audit`, `health`, `case-links` (client case update links), `metrics` (platform KPI snapshots for the console), `ops` (operator console API), `imports` and `exports` (Excel).
- The `ops` module loads only when `OPS_ENABLED=true` and serves `/ops/*` to the console's proxy only
  (`OPS_PROXY_SECRET`). It never returns client data (case titles, client names, notes, documents,
  invoice lines, member names or emails): firms appear as counts and statuses. Operator auth is separate
  from firm auth both ways; every operator action needs a reason and goes in the insert-only `OperatorAuditLog`.
- Controllers are thin. Business logic lives in services. Database access goes through Prisma only.
- **Firm isolation is mandatory.** A Prisma client extension adds `firm_id` from the request's active
  membership to every query on firm-owned models. Never query firm data without it. Shared reference
  models (`Court`, `Judge`) and `User` are the only exceptions.
- **Case access:** Admins see all firm cases. Lawyers and Staff see only cases in `CaseAssignment` for
  their membership. Apply this in every case, hearing, note, document and search query.
- Global guards on every route, in this order: throttle → auth (JWT) → email verified → membership active
  for the subdomain's firm → subscription status → plan → role. Public routes opt out explicitly.
- Soft delete: firm-owned trashable models use `deleted_at`. Default queries exclude trashed rows.
- Store every timestamp in UTC. Schedule and display in `Africa/Lagos`.
- Author snapshots: write `*_by_name` / `author_name` alongside user IDs on notes, hearings, documents,
  invoices and audit entries.
- Jobs run on BullMQ with retries and backoff. Every job is idempotent.
- Outside services sit behind one service each (`EmailService`, `SmsService`, `WhatsAppService`,
  `PaymentsService`, `StorageService`) so they can be mocked in tests.

## Email addresses (source of truth)

One Zoho mailbox with aliases on `gaskiya.ng` (decided 30 Dec 2026). In code they come only from
`packages/shared/src/contacts.ts` (`CONTACTS`); never type one in again.

| Address | Use |
| --- | --- |
| `hamzat@gaskiya.ng` | The founder's own. **Never** in the product, the site or the code. |
| `admin@gaskiya.ng` | Service accounts; operator alert emails (renewal guard didn't run, storage check found missing files, nightly backup failed); DMARC reports; the web-push contact. Never shown to firms. |
| `support@gaskiya.ng` | Help for firms: site footer "Help with your account", help pages, in-app Help → Email support (subject names the firm and its slug), terms, Reply-To on account emails (invites, codes, reminders, digests, storage warnings). |
| `hello@gaskiya.ng` | Sales and general: site footer "Sales and general", Enterprise "Talk to us", founding band "Ask us"; Enterprise enquiries are sent here. |
| `billing@gaskiya.ng` | Gaskiya's own billing: Reply-To and footer on subscription, trial and storage-pack emails; the billing FAQ; "extend your trial" while payments are off. |
| `privacy@gaskiya.ng` | The privacy policy: data requests and privacy questions; the DPA contact when there is one. |
| `security@gaskiya.ng` | `/.well-known/security.txt` (built from `CONTACTS`; move `SECURITY_TXT_EXPIRES` on yearly) and the privacy page. |

- **Sending:** Resend sends from its own verified subdomain, `Gaskiya <notifications@mail.gaskiya.ng>`
  (`SENDING_FROM`; staging: `notifications@mail.staging.gaskiya.ng` via `EMAIL_FROM`). The aliases above are
  Reply-To and contact addresses only. The root `gaskiya.ng` keeps Zoho's MX and its single SPF record.
- **Firm-to-client email** (invoices and their reminders, "Tell the client" updates, case update links and their
  codes) replies to the firm's own email from its settings, never to one of ours
  (`expectRepliesToFirm` in test/helpers/mail.ts).

## Notification channels

- **Email (Resend) is the only live channel for now.** Every reminder, digest, invite and code goes by email.
- **Termii is fully integrated but switched off** until its API keys are added. Build the Termii client,
  the SMS and WhatsApp services, the job handlers and the NotificationLog entries now, so turning it on
  needs only environment variables.
- Each channel uses a driver set by an environment variable:
  - `EMAIL_DRIVER=log|resend`, `SMS_DRIVER=log|termii`, `WHATSAPP_DRIVER=log|termii`.
  - `log` writes the message to the console and `NotificationLog` and sends nothing. It is the default in
    local dev and tests.
- **A channel is "available" only when its driver is `termii` and `TERMII_API_KEY` and `TERMII_SENDER_ID`
  are set.** `GET /notifications/channels` returns the available channels.
- While SMS or WhatsApp is unavailable: the web app hides or disables those options (with "Coming soon"),
  the API rejects attempts to enable them in notification settings, and jobs skip them without errors.
- Adding the keys and switching the driver to `termii` must turn the channels on with no code change.
- On staging, SMS and WhatsApp only send to numbers in `SMS_ALLOWED_NUMBERS`; others are blocked and logged.
- Phone numbers are stored in E.164 format (`+234…`).
- **Web push** (decided 28 Dec 2026) sits behind `PushService` with `PUSH_DRIVER=log|webpush` (log is the default in
  local dev and tests). It is available once the three `WEB_PUSH_*` keys are set. Push only to devices whose session is
  signed in to that firm; lock-screen text is generic unless the person turns on "Show case names".

## Security rules (never break these)

- Never email, log or return a password. Invites are expiring links (7 days, token stored hashed).
- Login errors are always "Email or password is incorrect." No endpoint may reveal whether an email
  has an account.
- Email verification is enforced by the API, not only the frontend.
- Passwords: bcrypt or argon2. Email codes: hashed, single-use, max 5 wrong tries.
- Refresh tokens: stored as SHA-256 hashes, rotated on every use; reuse revokes the whole family.
- Cookies `gsk_access`, `gsk_refresh`: httpOnly, Secure, SameSite=Lax, domain `.gaskiya.ng`.
- Documents live in a **private** Cloudflare R2 bucket in the EU jurisdiction (decided 30 Dec 2026; the local
  Garage in development, browser checks and CI). Downloads go through the API: check membership and case access,
  then return the API's own signed link that expires in 5 minutes, and stream the file. Never store or return a
  bucket or public URL for a document, and never turn on public access (r2.dev or a custom domain) for a bucket.
- Plan limits, roles and seats are enforced in the API, not only by hiding buttons.
- Audit log is insert-only. No update or delete path exists, for anyone.
- Never log request bodies that may contain client data.
- Test and demo data only when `NODE_ENV` is development or test (`assertDevOrTest`). The known test passwords
  (`src/auth/test-passwords.ts`) are refused in production, flagged everywhere, and production won't start with a
  flagged account. Add any new shared test password to that list.

## Frontend conventions (`apps/web`)

- Next.js 16 App Router. `proxy.ts` reads the firm slug from `{slug}.gaskiya.ng` and handles redirects
  (no session → `gaskiya.ng/login`; no access → "You don't have access to this firm").
- No Next.js API routes and no database access. All data comes from the API via TanStack Query.
- Tailwind CSS v4 + shadcn/ui (Radix). Light theme only for now.
- Brand tokens:
  - Deep Evergreen `#012821`: sidebar, headers, dark surfaces (matches the logo files; changed from `#0B2F29` on 27 Dec 2026)
  - Emerald `#0E9F6E`: icons, badges, large accents only
  - Emerald Strong `#047857`: buttons, links, any text on light backgrounds
  - Champagne Gold `#C8A05A`: only on evergreen or as decoration, never text on light backgrounds
  - Warm Ivory `#F7F5EE`: page background
  - Fonts: Outfit for page titles, Inter for all UI text
- Text contrast at least 4.5:1. Status always shown with a word, not colour alone.
- Every screen must work on a phone: lawyers check hearings at court.
- Dates shown like "Tue 14 Jan 2027", in Lagos time.

## Tests

- Firm isolation tests are required: firm A can never read, change or search firm B's data.
- Case-access tests: an unassigned Lawyer or Staff member cannot see a case anywhere (lists, search,
  documents, hearings).
- Auth tests: verification enforced, invite flow, refresh-token reuse detection, generic login errors.
- Use a separate test database. Never run tests against production.
- API tests read only the committed `apps/api/test/test.env`, never `apps/api/.env`, so a laptop run behaves like
  CI. A test that needs a module or driver that is off there (the ops console, webpush, s3) switches it on itself,
  before `AppModule` is imported (`vi.hoisted`); a test of the off case sets it off explicitly.
- Test files run in parallel (4 workers locally, `TEST_WORKERS` to change; CI: 3 shards × 2). Each worker has its own
  copy of the test database (`<name>_w<N>_test`), Redis prefix and file folder (`test/helpers/workers.ts`). Wait for an
  email with `waitForEmail` (test/helpers/mail.ts), not a fixed sleep; keep a fixed wait only to show nothing was sent.
- Browser checks (`e2e/`, run with `pnpm e2e`) may only touch a database ending in `_e2e_test`: everything goes
  through `e2e/lib/stack.mjs`, and `e2e/guard.mjs` (in `pnpm lint`) refuses anything else.
- Browser checks run against their own stack and database (`pnpm dev:e2e`, `gaskiya_e2e_test`, web
  http://gaskiya-e2e.localhost:3200, API :4200, console :3300), never the developer's database and never the API
  tests' one (it is emptied on every run). `GET /health` shows `databaseName` in development and test; check it
  before a browser run. Testing by hand happens on `pnpm dev` (`gaskiya`, :3000/:4000/:3100), which the checks never
  reset; the two stacks share no ports, domain, Redis prefix, file folder or build folder, so both can run at once.

## Environment variables (names only; values live in Railway/Vercel and local `.env`)

```
# api
NODE_ENV, PORT, DATABASE_URL, TEST_DATABASE_URL (tests; name must end in _test),
E2E_DATABASE_URL (optional; browser checks, ends in _e2e_test; default: the test server's <name>_e2e_test), REDIS_URL,
JWT_ACCESS_SECRET, JWT_REFRESH_SECRET, TOTP_ENCRYPTION_KEY (required on staging/production),
TOTP_ENCRYPTION_KEY_PREVIOUS (only while changing that key: README "Changing the two-step key"),
COOKIE_DOMAIN=.gaskiya.ng, COOKIE_SECURE, APP_BASE_DOMAIN=gaskiya.ng, WEB_ORIGIN_PATTERN, WEB_BASE_URL,
EMAIL_DRIVER, RESEND_API_KEY, EMAIL_FROM, EMAIL_REPLY_TO,
SMS_DRIVER, WHATSAPP_DRIVER, TERMII_BASE_URL, TERMII_API_KEY, TERMII_SENDER_ID (empty until approved),
TERMII_WHATSAPP_DEVICE_ID, TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER, TERMII_WHATSAPP_TEMPLATE_CLIENT_UPDATE (empty until approved),
SMS_ALLOWED_NUMBERS (staging only), PUSH_DRIVER (log|webpush), WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY,
WEB_PUSH_SUBJECT (mailto: or https:), PAYMENTS_DRIVER, PAYSTACK_SECRET_KEY, PAYSTACK_WEBHOOK_SECRET,
PAYSTACK_PLAN_<PLAN>_<INTERVAL>[_FOUNDING] (optional plan codes; found by name when unset),
VIRUS_SCAN_DRIVER (clamav required on staging/production), CLAMAV_HOST, CLAMAV_PORT,
STORAGE_DRIVER (local|s3; s3 on EU R2 required on staging/production), STORAGE_LOCAL_DIR, STORAGE_S3_ENDPOINT,
STORAGE_S3_BUCKET, STORAGE_S3_ACCESS_KEY_ID, STORAGE_S3_SECRET_ACCESS_KEY, FILE_LINK_SIGNING_KEY,
BACKUP_DRIVER (off|local|s3; s3 required on staging/production), BACKUP_LOCAL_DIR, BACKUP_S3_ENDPOINT, BACKUP_S3_BUCKET,
BACKUP_S3_ACCESS_KEY_ID, BACKUP_S3_SECRET_ACCESS_KEY, BACKUP_ENCRYPTION_PUBLIC_KEY (age public key only; the private
key never goes on a server), PG_BIN_DIR, SENTRY_DSN, SENTRY_ENVIRONMENT,
INSPECTOR_ENABLED, INSPECTOR_TOKEN, OPS_ENABLED (true only on ops-api), OPS_JWT_SECRET, OPS_PROXY_SECRET,
EMAIL_DAILY_LIMIT (counts Resend sends only), ALLOW_TEST_PASSWORD_ACCOUNTS (emergency only; leave unset),
FOUNDING_OFFER_PUBLIC (true shows "X of 10 places left" on pricing; default false)
# web
NEXT_PUBLIC_API_URL=https://api.gaskiya.ng, NEXT_PUBLIC_WEB_URL, NEXT_PUBLIC_BASE_DOMAIN=gaskiya.ng,
NEXT_PUBLIC_SENTRY_DSN, NEXT_PUBLIC_SENTRY_ENVIRONMENT, SENTRY_AUTH_TOKEN (build only),
COMPANY_NAME, COMPANY_RC_NUMBER, COMPANY_ADDRESS, SUPPORT_WHATSAPP_NUMBER, DEMO_VIDEO_URL,
UMAMI_WEBSITE_ID (public marketing pages only; all hidden while empty; set at build and run time)
# ops (console)
OPS_API_URL (the private ops-api address), OPS_PROXY_SECRET (same value as ops-api)
```

## Deployment

- API: Railway via `railway.toml` (nixpacks), `prisma generate` at build, migrations run on boot
  (`start:migrate`). Postgres (with the `vector` extension) and Redis in the same Railway project.
- Ops: a second API deployment `ops-api` (`OPS_ENABLED=true`) on the private network only, plus `apps/ops`
  on `ops.gaskiya.ng` whose proxy forwards `/ops/*` to it. The public `api` runs with `OPS_ENABLED=false`.
- Web: Railway or Vercel, whichever passes the day-1 wildcard subdomain + SSL test.
- Nightly `pg_dump` job encrypts the dump with age and copies it to its own private R2 bucket (EU) under `db/`;
  a 14-day bucket lock keeps each one, and pruning removes them after 15 days.
- Staging first, then production (decided 30 Dec 2026; docs/RUNBOOK.md): Railway projects `gaskiya-staging`
  (`*.staging.gaskiya.ng`, Paystack test key) and `gaskiya-production` (trials only, `PAYMENTS_DRIVER=off`, until
  Paystack live is approved), every service in EU West.

### Railway CLI rules

- Never run anything that prints secret values (`railway variables`, env dumps, `printenv`, `cat` of a `.env`).
  Check whether a variable is set by name only.
- Staging: you may run commands directly.
- Production: propose each command and wait for the user's yes. Never run destructive commands (delete, reset,
  drop, restore over production) at all; give the user the steps.
- The backup private key (age) stays with the user and never goes on Railway.
