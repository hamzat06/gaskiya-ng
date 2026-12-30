# Gaskiya 2.0 rebuild spec

Dec 26, 2026 · @Opreet Technology Limited

## Overview

Gaskiya 2.0 is a from-scratch rebuild of the first Gaskiya build: practice management for Nigerian law firms, with Slack-style accounts and the first build’s security gaps fixed by design. Phase 1 reaches the 6 test lawyers on **5 January 2027**.

- **Stack:** pnpm 10 workspace monorepo. `apps/api` = NestJS 11 + Prisma 7 + Postgres (pgvector). `apps/web` = Next.js 16 + React 19. Redis + BullMQ for jobs. Cloudflare R2 (EU jurisdiction) for files and backups (changed 30 Dec 2026 from Bunny Storage). Resend for email, Termii for SMS and WhatsApp, Paystack for payments.
- **Hosting:** API, Postgres and Redis on Railway. The web app goes on Railway or Vercel, decided by the day-1 wildcard-domain test.
- **Tenancy:** every firm has its own subdomain (`myfirm.gaskiya.ng`); all firm data is scoped by `firm_id`.
- **Accounts:** one person = one account (one email, one password) that can belong to many firms.
- **Reference:** the first build’s repo stays untouched as the fallback and the behaviour reference.

| Phase | Scope | Target |
| --- | --- | --- |
| Phase 1 | Accounts, firms, clients, cases, hearings, email reminders, documents, notes, dashboard, search, conflict check, subscriptions, two-step login, all foundations | 5 Jan 2027, testers onboard |
| Phase 2 | Invoicing, SMS and WhatsApp reminders, audit log, Excel import and export, notification settings, analytics | about 19 Jan 2027 |
| Phase 3 | Client portal, time tracking, cross-firm “my hearings”, court calendar, dark mode, mobile apps | after first paying firms |

**Rule:** nothing from a later phase starts until the current phase’s acceptance criteria all pass.

## Tech stack and repo

The rebuild keeps the first build’s stack and fixes its one structural weakness: the two apps now share their types and validation through a real shared package.

```
gaskiya/
├── apps/
│   ├── api/        NestJS backend
│   └── web/        Next.js frontend
├── packages/
│   └── shared/     @gaskiya/shared: Zod schemas, enums, API types
├── SPEC.md         this document
└── CLAUDE.md       rules for Claude Code
```

| Part | Choice | Notes |
| --- | --- | --- |
| Workspace | pnpm 10 workspaces | No Turborepo or Nx; root scripts run each app with `pnpm --filter` |
| API | NestJS 11, TypeScript, ES modules | Imports end in `.js` |
| Database | Postgres with pgvector, Prisma 7 | Client generated into `apps/api/generated/prisma`; firm-scoping Prisma extension |
| Jobs | BullMQ + Redis (ioredis) | Reminders, digests, text extraction, trial expiry, overdue invoices, trash purge, backups |
| Auth | Hand-built in NestJS | JWT access + refresh, bcrypt or argon2, httpOnly cookies, global guards |
| Web | Next.js 16 App Router, React 19 | API client only: no API routes, no database access |
| UI | Tailwind CSS v4, shadcn/ui on Radix | Brand tokens from the logo palette |
| Data and forms | TanStack Query, react-hook-form, Zod 4 | Forms use the Zod schemas from `@gaskiya/shared` |
| Tenancy routing | `proxy.ts` reads the slug from `{slug}.gaskiya.ng` | API checks membership on every request |
| Files | Cloudflare R2, EU, private bucket; the API's own 5-minute signed links, streamed (changed 30 Dec 2026 from Bunny Storage) | Never public bucket or CDN paths |
| Email / SMS / WhatsApp | Resend / Termii / Termii |  |
| Payments | Paystack | Firm subscriptions and client invoice links |
| API hosting | Railway, `railway.toml`, migrations on boot | Postgres and Redis in the same Railway project |
| Web hosting | Railway or Vercel | Whichever passes the wildcard subdomain + SSL test on day 1 |
| Monitoring | Sentry, uptime checker |  |

**Shared package rule:** every request body and response shape is a Zod schema in `@gaskiya/shared`. The API validates with it; the web app builds forms and types from it. No duplicated type files.

## Accounts and tenancy

A person has one `User` account and a `Membership` in each firm they belong to, each with its own role. A solo lawyer is a one-person firm.

### Sign-up

- [x] The first screen asks **“Just me”** or **“My firm”**. No plan is picked at sign-up.
- [x] **Just me:** full name, email, password. Firm name, slug and firm email are filled in from those details and can be edited before submitting.
- [x] **My firm:** firm name, slug (checked live, 3–30 characters, a–z, 0–9 and hyphens), firm email, phone; then the admin’s full name, email, password. NBA number, address, city and state are optional.
- [x] An email that already has an account signs in instead of creating a second account, then creates the new firm under the same account.
- [x] Sign-up creates the User, the Firm (status TRIAL, trial ends in 14 days) and an ADMIN Membership in one transaction, and sends a 6-digit email code valid for 24 hours.
- [x] **Verification is enforced by the API:** until the code is confirmed, every endpoint except verify, resend-code and logout returns 403.

### Login

- [x] One login page at `gaskiya.ng/login`: email and password only.
- [x] Wrong email or wrong password give the same message: “Email or password is incorrect.” No endpoint reveals whether an email has an account.
- [x] One active membership → straight to that firm’s dashboard. Several → a “Choose a firm” screen (or, from a firm’s link, that firm). Login signs the browser in to that one firm only.
- [x] A **firm switcher** in the sidebar lists the firms this browser is signed in to; switching between them does not ask again. Signing in to another of your firms (**Add a firm** → Sign in, or a firm’s link) asks for your password and, with two-step on, a code, unless this device is remembered. A firm that requires two-step refuses until the person has turned it on, remembered device or not. Changed 28 Dec 2026 (Slack style); it was “switching does not ask for the password again”.
- [x] After signing in from a link (e.g. a hearing reminder), the person lands on the page the link pointed to. Redirects only go to paths on that firm’s own subdomain; anything else is ignored.
- [x] Visiting `slug.gaskiya.ng` without access to that firm shows “You don’t have access to this firm” with a link to log in.

### Invites

- [x] An Admin invites by email and role. The invite is a link that expires after 7 days. No password is ever emailed.
- [x] New email: the link opens “set your name and password”; accepting verifies the email and creates the account and membership.
- [x] Existing account: the link asks them to log in, then adds the membership.
- [x] Admins can resend or cancel pending invites. Pending invites count toward seats.

### Removing someone and closing an account

- [x] Removing a member sets the membership to DEACTIVATED with who did it and when. Nothing is deleted.
- [x] Before confirming, the Admin must reassign that person’s open cases and upcoming hearings.
- [x] Their name stays on all their work, shown as “Name (former member)”. They lose access to that firm only.
- [x] Deactivated members don’t count toward seats or get reminders, and can be reactivated.
- [x] Closing a whole account erases email, password and phone; the firms’ records keep the stored name as “Name (account closed)”.
- [x] An Admin cannot leave or be removed if they are the firm’s last Admin.

Added 28 Dec 2026 (beyond the Phase 1 boxes): an Admin can close the whole firm from Settings →
Firm, with the firm's name typed and their password. Nobody can open it while closed; Admins can
reopen it for 30 days, then its records and files are deleted for good. A firm whose last member
closes their account is closed the same way.

### Sessions

- [x] Access JWT valid 15 minutes: `{sub, active_firm_id, membership_id, role}`. Switching firms issues a new one after checking the membership is active.
- [x] Refresh JWT valid 7 days, belongs to the user, stored as a SHA-256 hash, rotated on every use; reuse of an old token revokes the whole chain.
- [x] Cookies `gsk_access` and `gsk_refresh` are httpOnly, Secure, SameSite=Lax, on `.gaskiya.ng`.
- [x] Every request checks that the user has an active membership in the firm of the subdomain **and that this session is signed in to that firm**. Other members get “Sign in to {firm}”; non-members still get “You don't have access to this firm”.
- [x] A session (refresh family) is signed in to specific firms (`session_firms`). Joining by invite or creating a firm signs it in to that firm. Logging in again in the same browser keeps its firms. **Log out of this firm** signs out of one; ending a session, password reset and removal from a firm clear them. Settings → Sessions shows each session’s firms.
- [x] Password reset by 6-digit email code (valid 1 hour) logs out every session. Users can see and end their sessions in settings.

### Two-step login

Moved from Phase 2 on 27 Dec 2026 so testers can see it from day one.

- [x] Optional authenticator-app codes (Google Authenticator, Microsoft Authenticator, 1Password and other TOTP apps) for any user, with 10 single-use backup codes.
- [x] Offered right after email verification at sign-up, and after accepting an invite as a new user: set it up now or skip. It can be turned on later in settings.
- [x] Admins can require it for everyone in their firm, enforced by the API.

## Plans, trial and subscriptions

Plans and prices carry over from the first build. Firms pay Gaskiya through Paystack recurring plans, monthly or annual.

| Plan | Monthly | Annual | Max users | Storage | Extras |
| --- | --- | --- | --- | --- | --- |
| Solo | ₦15,000 | ₦150,000 | 1 | 5 GB | none |
| Chambers | ₦25,000 | ₦250,000 | 3 | 10 GB | team invites, assigning lawyers to cases |
| Firm | ₦45,000 | ₦450,000 | 10 | 25 GB | everything in Chambers |
| Pro | ₦120,000 | ₦1,200,000 | 30 | 100 GB | + analytics |
| Enterprise | custom | custom | unlimited | unlimited | contact sales only |

Enterprise is shown as a band under the four plans (pricing table and Settings → Billing) with a **Talk to us** form (decided 28 Dec 2026). The API saves each enquiry and emails hello@gaskiya.ng with the enquirer as reply-to; it never emails the address typed in. Limited to 5 an hour per address. Chambers was added on 28 Dec 2026. Every plan number lives in one config object, `PLANS` in `@gaskiya/shared`, read by both the API and the web app. Team invites, role changes and assigning colleagues to cases need Chambers or higher; the trial has everything.

- [x] **Trial:** 14 days, all features unlocked, storage capped at 25 GB.
- [x] **Trial seats:** “Just me” firms get 1 seat, “My firm” firms get 5.
- [x] A banner shows days left from day 10. The Admin can pick a plan at any time during the trial.
- [x] **Choosing a plan with fewer seats than active members:** the Admin picks who to deactivate before payment goes through.
- [x] **Choosing a plan with less storage than the firm uses** (decided 29 Dec 2026): checked like seats. The plan dialog says "You're using 12 GB; Chambers includes 10 GB. Free 2 GB or choose a bigger plan." with links to Trash and Settings → Storage, and the API refuses the choice until it fits (documents in Trash still count). Paying again for the plan a firm already has is never blocked.
- [x] **Trial ending over the next plan's storage:** 7 days and 1 day before the trial ends (09:00 Lagos), if the firm stores more than the plan it paid for (else the cheapest, Solo) includes, its Admins are emailed what to free; from 7 days before, Admins also see it in the banner, with a link to Trash.
- [x] Trial ends unpaid → firm becomes EXPIRED: read-only, with a page explaining how to pay. A daily job expires trials; the API also checks on each request.
- [x] Webhooks handle successful charge, failed payment and subscription disabled. A failed renewal gives 7 days’ grace with a banner, then read-only.
- [x] Plan upgrades take effect at once. Downgrades take effect at the next billing date.
- [x] Cancellation keeps access until the end of the paid period.
- [x] Plan limits (seats, storage, plan-only features) are enforced in the API, not only by hiding buttons.

**Founding firms** (added 28 Dec 2026; 50% for 12 months, then 25% for as long as the firm stays subscribed, decided 29 Dec 2026):

- [x] Up to 10 firms are marked by hand with `pnpm --filter api founding:mark <slug>` (and `founding:unmark`), or from the operator console (same rules, reason required, audited). Both refuse an 11th.
- [x] 50% off every self-serve plan (Solo, Chambers, Firm, Pro) for the first 12 months, then 25% off for as long as the subscription stays active. Both founding prices are derived from the plan price (`PLANS[plan].foundingPriceKobo.HALF` / `.QUARTER`), never typed separately. Storage packs are never discounted.
- [x] The 12 months start at the firm's first paid period at the founding price: the trial's end for a firm that pays during its trial, the day it pays after the trial, or the next renewal for a firm marked while paying. Not when it is marked, and never during the trial. Stored as `foundingDiscountStartedAt` and `foundingStepDownAt` (= start + 12 months); both are cleared when founding status is lost or unmarked, so a firm marked again starts a new 12 months.
- [x] Monthly: renewals before `foundingStepDownAt` are at 50%; from the first renewal on or after it (compared as Lagos dates), 25%. Annual: the year chosen at the firm's first founding-price payment is at 50% and the next annual renewal at 25%. Any later switch to annual is at 25%, and before the Admin confirms it the dialog says: "Switching to annual now is charged at your 25% founding price (₦187,500 a year). Annual at 50% is only available at your first payment."
- [x] Upgrades and downgrades keep the tier of the period they fall in (50% or 25% of the new plan's price); an upgrade charges the current tier on the price difference.
- [x] Charged through Paystack plans at each price: full, 50% ("Gaskiya Chambers (monthly, founding)") and 25% ("Gaskiya Chambers (monthly, founding 25%)"), found or created by name like the full-price ones, or taken from `PAYSTACK_PLAN_<PLAN>_<INTERVAL>_FOUNDING` / `_FOUNDING_25` when set. Marking or unmarking a paying firm moves its next renewal to the matching plan.
- [x] The step-down is an ordinary renewal move: after each renewal of a founding firm, and in the daily job as a catch-all, the renewal is moved to the plan and tier of the next period. For a monthly firm that happens right after its 11th renewal at 50%, a whole month before the step-down; for an annual firm the 25% renewal is set up at the first payment. The renewal guard treats it like any other switch.
- [x] The firm's Admins are emailed 30 and 7 days before the price changes: "Your founding price changes from ₦12,500 to ₦18,750 a month on {date}. You keep 25% off for as long as you stay subscribed." Once each (a missed day is caught up inside the window), not to a firm that has cancelled. Logged in NotificationLog; the audit entry holds counts only.
- [x] Billing page, plan cards and the plan dialog: "Founding firm" above the price, then "50% off until 9 Jan 2028, then ₦18,750 a month (25% off) for as long as you stay subscribed." (annual figures and "a year" when Annual is picked); before the first payment "50% off for your first 12 months, then …"; at 25% "25% off for as long as you stay subscribed." The price isn't repeated in the text. Amounts and dates come from the founding config.
- [x] Founding status lasts while the subscription stays active, through upgrades and downgrades. The flag is cleared only when (a) a cancelled subscription's paid period ends, or (b) the firm has been EXPIRED for 30 days without paying. Grace running out or a trial ending doesn't clear it, and a firm that pays within the 30 days keeps the founding price. Once cleared, a returning firm pays full price.
- [x] Moving a renewal to another Paystack plan (after founding:mark/unmark, an upgrade or a scheduled change) never edits a Paystack subscription: a new one is created on the saved card starting on the old one's next payment date (nothing charged now), recorded as a switch in progress, then the old one is disabled. The old one covers the firm until then, so there is no gap and only one renewal on the date. A failure at any step keeps the change the firm paid for or chose, is logged, sent to Sentry and shown in the inspector, and the `billing-reprice` job retries from the step that failed.
- [x] **Renewal guard** (added 28 Dec 2026): a daily job, and the first step of every `billing-reprice` retry, lists each paying firm's subscriptions on Paystack (by its numeric customer id, `GET /subscription?customer=`, every page), including any we never recorded. "active" and "attention" count as able to charge; "non-renewing", "complete" and "cancelled" don't. More than one that can charge: keep the newest on the plan the firm should renew on. If any of them charges within 48 hours, the others are disabled at once, the keeper becomes the firm's renewal, and it is reported in Sentry, the inspector and the audit log; otherwise it is reported as a warning and the switch is retried. Access is never changed. The daily run goes one firm at a time with a pause, backs off when Paystack says "too many requests", and logs one line: firms checked, doubles found, resolved, warnings. It runs twice a day (in the daily job at 00:15 Lagos, and on its own at 12:15); each run retries after 1, 5, 15, 30 and 60 minutes. A run that still fails after its retries is a fatal Sentry alert and an Urgent item in the console's Needs attention, "Renewal guard didn't run: {time}", until a later guard run finishes (decided 29 Dec 2026).
- [x] **Renewal guard, shared billing email** (decided 29 Dec 2026): one Paystack customer (a billing email) can pay for more than one firm. The plan guard looks only at subscriptions on Gaskiya's plan codes (storage packs follow their own rule, under Storage packs), and only at this firm's: those on its record, plus unrecorded ones that no other firm has on record. Another firm's recorded subscription is never touched. When the customer pays for more than one firm, an unrecorded plan subscription is never stopped automatically: it is a Sentry error and an Urgent item in Needs attention, "Unclear subscription owner · {firm}", raised once and cleared by the guard when it is gone.
- [x] The Plans page shows the founding price at the firm's tier, the full price struck through, and a "Founding firm" label.

**Storage packs** (decided 29 Dec 2026): extra storage on top of a paid plan.

- [x] Two sizes: **+25 GB** at ₦5,000 a month or ₦50,000 a year, and **+100 GB** at ₦15,000 a month or ₦150,000 a year. Never discounted (founding firms included).
- [x] Admins buy them in Settings → Storage. A pack is charged at once to the plan's saved card ("Pay ₦5,000 now on Visa ending 4081, then every month") and renews on its own Paystack subscription (plans "Gaskiya storage +25 GB (monthly)" etc., found or created by name, or `PAYSTACK_PACK_<SIZE>_<INTERVAL>`), billed from the day it was bought, with no proration.
- [x] Not offered on the trial, on Enterprise (unlimited), in grace, after cancelling, or when expired; each is said in words. A declined card adds nothing.
- [x] Up to **1 TB of packs per firm** (packs held: renewing, stopped but paid, or in grace), then "talk to us about Enterprise". Checked under the firm lock.
- [x] The firm's storage limit is its plan's plus every pack that counts: renewing or stopped until its paid-until date, and in grace until the grace ends. Uploads, Settings → Storage, the warnings, the plan dialog and the console all use it.
- [x] **Stop renewing**: the pack counts until its paid-until date, then ends. Refused while the firm would then be over its limit (the plan in force then, a scheduled smaller plan included, plus the other packs still counting then): "Free space first".
- [x] **Smaller plan**: the same check counts only the packs still paid for when the new plan starts.
- [x] **Moving to Enterprise**: packs stop renewing (storage is unlimited) and end on their date.
- [x] **Plan ended** (expired): packs stop renewing; one paid past the plan's end still counts until its paid-until date, but the firm follows the plan's normal read-only rules.
- [x] A failed pack renewal gives the pack 7 days' grace (the Admins are emailed); it never puts the firm in grace. After that the pack ends and its renewal is stopped.
- [x] Pack payments are in the firm's payment history and in MRR (annual ÷ 12), shown apart on the console dashboard; the console's firm page lists the firm's packs (size, status, paid until).
- [x] **Renewal guard, packs**: at most one live Paystack subscription per pack. A purchase creates the pack's renewal while the pack is still pending. A live pack-plan subscription that no firm has on record is linked only to this firm's one pending pack (no renewal saved) of the same size and interval; it is stopped and reported like a double when the firm has no pending pack; otherwise (more than one candidate, or pending packs that don't match) it is never linked or stopped and raises the "Unclear subscription owner" alert, as it does on a billing email shared by more than one firm (decided 29 Dec 2026). A purchase left half done is finished by the daily job if Paystack shows it charged; dropped if Paystack says it wasn't, or still can't say after 2 days (a renewal linked to it is stopped).
- [x] Console firm page: each pack's size, status and paid-until date; a pack in grace also shows "in grace until {date}".

**Paystack plan codes:** `PAYSTACK_PLAN_<PLAN>_<INTERVAL>`, `PAYSTACK_PLAN_<PLAN>_<INTERVAL>_FOUNDING` (50% off) and `PAYSTACK_PLAN_<PLAN>_<INTERVAL>_FOUNDING_25` (25% off) (for example `PAYSTACK_PLAN_CHAMBERS_MONTHLY`) are used when set; otherwise the plan is found or created by name. The API logs at startup how many come from each source.

The prices are the first build’s. Ask the 6 testers whether ₦15k / ₦45k feel right before the trial ends.

## Roles and access

Roles belong to a membership, so the same person can be Admin in one firm and Lawyer in another. Admins see every case; Lawyers and Staff see only cases they are assigned to.

| Action | Admin | Lawyer | Staff |
| --- | --- | --- | --- |
| Manage subscription and billing | Yes | No | No |
| Invite, remove, reactivate members; change roles | Yes | No | No |
| Edit firm profile, logo, brand colour | Yes | No | No |
| See all cases | Yes | Assigned only | Assigned only |
| Create and edit clients and cases | Yes | Yes | Yes |
| Assign lawyers to cases (Chambers plan and up) | Yes | Yes | No |
| Record hearings and outcomes, add notes | Yes | Yes | Yes |
| Upload and download documents | Yes | Yes | Yes |
| Create and send invoices, record payments | Yes | Yes | Record payments only, when allowed (below) |
| Delete (to trash) and restore | Yes | No | No |
| Run a conflict check | Yes | Yes | Yes |
| View audit log | Yes | No | No |
| View analytics (Pro plan) | Yes | No | Money section only, with Billing access |
| Export firm data | Yes | No | No |

Every rule in this table is enforced by NestJS guards, and every case query filters by assignment for Lawyers and Staff.

## Phase 1 features (by 5 Jan 2027)

Phase 1 is what the testers use first. Each feature is done when every box under it is ticked.

### Onboarding

- [x] A checklist on the dashboard until done: add a client, add a case, add a hearing, invite a colleague (My firm only), choose notification settings.
- [x] Dismissing it sets `onboarding_completed`.

### Clients

- [x] Individual or corporate clients: name, phone (stored as +234…), email, address, notes.
- [x] Create, view, edit, delete to trash; search by name or phone.
- [x] A client’s page lists their cases and (Phase 2) invoices.

### Cases

- [x] Title, suit number, case type, status (Active, Adjourned, Pending, Closed), court and division (picked from a list), judge (picked or added), parties with their roles (claimant, defendant, appellant, respondent and so on), client, assigned lawyers.
- [x] Suit number unique within a firm, compared in cleaned-up form (`LD/1234/2025` and `ld 1234 2025` count as the same).
- [x] Filter by status, court, assigned lawyer, client; sort by next hearing date.

### Hearings and reminders

- [x] Schedule a hearing: date, time (optional), purpose (mention, hearing, ruling, judgment and so on).
- [x] Record the outcome with an adjournment reason and next date; the next hearing is created automatically.
- [x] A past hearing with no outcome is flagged “outcome missing” on the dashboard.
- [x] Upcoming-hearings view for the firm, with a “My hearings” filter.
- [x] Added 28 Dec 2026: adding, moving or adjourning a hearing to a Saturday or Sunday (Lagos) warns “Courts don’t usually sit on weekends. Keep this date?” (Keep / Change). A warning only; the API accepts weekend dates.
- [x] Added 28 Dec 2026: filter hearings by dates (quick ranges or chosen dates), court and, for Admins, any colleague; and a month calendar view with the same filters. Filters never widen what a Lawyer or Staff member can see.
- [x] **Email reminders** to assigned lawyers 24 hours before each hearing, plus a 7:00 am Lagos-time digest of the day’s hearings. Sent through the job queue.

### Case notes

- [x] Internal notes on a case with author and time, newest first.
- [x] Recording a hearing outcome adds an automatic note.
- [x] Authors can edit their own note for 24 hours.

### Documents

- [x] Upload to a case with a document type (process, motion, judgment, correspondence, evidence, other). Max 50 MB per file.
- [x] Files are private; downloads use signed links (see Platform foundations).
- [x] Per-plan storage limits enforced; usage shown in settings. (29 Dec) Everyone who can upload sees "Firm storage: 18 GB of 25 GB" above a case's upload area (the firm's total only); near or at the limit Admins get links to Trash and Settings → Storage, others "Ask an Admin to free space".
- [x] (Added 27 Dec) Admins are emailed once when storage reaches 80%, and again at 95%; it re-arms after space is freed. (29 Dec) The level drops as soon as space is freed (Delete forever, Empty Trash, the 30-day purge, a blocked file), not at the next upload. While a firm is at 95% or more, its Admins get a reminder every Monday at 09:00 Lagos. Every storage email and the upload error say how to free space: delete documents for good in Trash (documents in Trash still count).

* [x] After each upload, a background job extracts the text (PDF and Word) and stores it in `DocumentText`; scanned files with no text are marked “no text found” for now.
* [x] (Added 27 Dec) Every upload is virus-scanned (ClamAV) before it can be opened: “Checking for viruses” until then; an infected file is deleted, shown as “Blocked: virus found”, and the uploader and Admins are emailed. Required on staging and production.
* [x] (Added 27 Dec) The uploader or an Admin can rename a document (its extension is kept) or change its type. Up to 3 files upload at a time.

### Dashboard

- [x] Today’s and this week’s hearings, “outcome missing” list, recently updated cases.
- [x] Role-aware: Lawyers and Staff see only their assigned cases.

### Search and conflict check

- [x] A search bar in the top bar finds cases (title, suit number, parties), clients, and documents by name and by the words inside them (Postgres full-text search over extracted text).
- [x] **Conflict check** page: type a person or company name and see every client and case party in the firm that matches, including closed cases and trashed records, with closeness of match shown.
- [x] Creating a new client or adding a party offers a one-click conflict check.

### Firm and user settings

- [x] Firm: name, address, logo, brand colour (Admin only).
- [x] User: name, phone, password, active sessions.
- [x] Members page: invite, resend, cancel, change role, deactivate, reactivate.

### Subscriptions

- [x] Everything in Plans, trial and subscriptions works in Paystack test mode, and switches to live keys by environment variable.
- [x] **Before Paystack live mode** (decided 30 Dec 2026): production runs with no Paystack key (`PAYMENTS_DRIVER=off`, the default on staging and production without a key). Nothing can be bought: Billing says "Paying online opens soon" and its plan buttons are disabled, storage packs can't be bought, trial emails ask Admins to reply for more time instead of choosing a plan, and every provider call is refused (`PAYMENTS_UNAVAILABLE`). Trials are extended from the console. Production refuses a Paystack test key. Adding the live key turns payments on with no code change.

## Phase 2 features (about 19 Jan 2027)

Phase 2 brings back the rest of the first build and adds import and notification choices.

### Invoicing the firm’s clients

- [x] Invoices with line items, VAT option, due date, linked to a client and optionally a case.
- [x] Statuses: draft, sent, part-paid, paid, overdue, cancelled.
- [ ] Clients pay through a Paystack payment link (4b: a Paystack subaccount per firm, Gaskiya takes 0%; waits for Paystack to enable split payments).
- [x] Staff can record manual payments (cash, bank transfer, USSD, withholding tax deducted with its receipt number). Staff only when an Admin allows it (decided 28 Dec 2026): either the firm-wide switch (sent invoices on their own cases) or **Billing access** given to one person on the Members page (every sent invoice in the firm; audited). Staff never create, send or cancel.
- [x] Printable and PDF invoice with the firm’s logo and brand colour. Logos are stored as PNG whatever was uploaded (PNG, JPG, WebP), so the PDF always draws them.
- [x] A daily job marks invoices overdue and emails the client a reminder (day 1, 8 and 15 overdue; at most 3).

### Installable app and push notifications (added 28 Dec 2026, before the case update link)

- [x] Installable web app: manifest (Gaskiya, evergreen theme, app icons), a service worker (offline page; no firm data cached), an "Install Gaskiya" card on the dashboard (Chrome, Edge, Android: the browser's install; iPhone: Share → Add to Home Screen guide). Dismissible.
- [x] Web push (VAPID, `web-push`), behind `PushService` with `PUSH_DRIVER=log|webpush`. Free on every plan. Push is only sent to the browsers' own push services (FCM, Mozilla, Apple, Windows).
- [x] Settings → Notifications → **Push (this device)**: Turn on for this device, Send a test, Turn off; "Your devices for this firm" with Remove. Browsers tie push to one web address, so each firm's address has its own devices.
- [x] Pushes: one at 18:00 Lagos for tomorrow's hearings and one at 07:00 for today's, for hearings on the person's own (assigned) cases, Admins included, following their "day before" / "morning of" choice. Email reminders unchanged.
- [x] Lock-screen text is generic by default ("You have 2 hearings tomorrow", "Hearing at 9:30 am today"). "Show case names in notifications" is per person per firm, off by default.
- [x] A tap opens the case (one hearing) or Hearings filtered to that day (several). Signed out of that firm: "Sign in to {firm}", then back to it.
- [x] Only devices whose session is signed in to that firm receive. Devices go on log out of the firm, log out of everything, session end, two-step changes and member removal; push services' 404/410 delete them; a nightly sweep clears ended sessions.

### Operator console (added 28 Dec 2026, before the case update link)

For Gaskiya staff, not firms. A separate Next.js app (`apps/ops`) on `ops.gaskiya.ng` ("ops" is a reserved slug).

- [x] **Separate API surface:** the `ops` module serves `/ops/*` only when `OPS_ENABLED=true`. Deployed twice later: `api` (false, public) and `ops-api` (true, private network). The console's proxy forwards only `/ops/*`, with a shared `OPS_PROXY_SECRET`; without it every `/ops` route answers 404. It passes the real client IP (X-Forwarded-For, trusted only from the console) and never forwards firm cookies.
- [x] **Operator accounts:** `OperatorUser` table, own login and `OPS_JWT_SECRET`. Two-step is mandatory (set up on first sign-in). Host-only cookies `gsk_ops_access` / `gsk_ops_refresh` (httpOnly, SameSite=Strict). 15-minute access, 12-hour sessions, refresh rotated with reuse detection. Firm tokens are ignored on `/ops`; operator tokens are refused on firm routes. Generic login error; 5 wrong tries lock for 15 minutes.
- [x] CLI: `pnpm --filter api ops:create-operator` (first operator; password typed, never echoed, at least 14 characters; production refuses the test passwords) and `ops:reset-two-step <email> --reason "…"` (no backup codes). Both audited.
- [x] **No client data, ever:** no case titles, client names, notes, documents, invoice lines, member names or emails. Firms appear with counts and statuses only.
- [x] **Dashboard:** firms total, on trial, paying, MRR in ₦ (ACTIVE only; annual ÷ 12; founding firms at their tier now, 50% or 25% off; GRACE shown "at risk"; Enterprise counted but excluded), "Founding firms: N of 10 used (X at 50%, Y at 25%)", trials ending in 7 days, failed payments, sign-ups in 30 days, emails today.
- [x] **Firms:** search and status filter; plan, status, trial end, seats, storage, founding, created, last activity (newest firm audit entry). **Firm detail:** founding status, discount (50% or 25%), discount start and step-down date; members by role (counts), subscription and payment history, renewal-guard alerts, last activity.
- [x] **Operations:** emails per day for 30 days against `EMAIL_DAILY_LIMIT`, failed jobs per queue (first line, redacted: emails, tokens, URL queries, long digit runs hidden), last backups (`BackupRun`).
- [x] Only emails really sent through Resend (`EMAIL_DRIVER=resend`) count toward `EMAIL_DAILY_LIMIT`; the `log` driver sends nothing and never counts.
- [x] **Email limit alerts** at 70% and 90% of today's sends: Sentry message (once per level per day), console Operations and a dashboard banner.
- [x] **Enquiries inbox:** Enterprise enquiries; mark handled.
- [x] **Actions**, each with a required reason (10+ characters) and audited: mark or unmark founding; extend a trial to a chosen last day, from tomorrow to at most 60 days from today and never earlier than it already ends (changed 30 Dec 2026 from "by 1–30 days"; TRIAL firms, or EXPIRED firms that never paid, which go back to TRIAL; also written to the firm's audit as "Trial extended by Gaskiya"; each active Admin gets an email with the new date, never the reason); resend a verification code or pending invite to an email typed in (stored masked, e.g. a\*\*\*@okafor.com).
- [x] **Activity:** every operator sign-in, failure and action, newest first. `OperatorAuditLog` is insert-only (database triggers block update, delete and truncate).
- [x] Tests: operator and firm auth separate both ways; no client data in any `/ops` response; every action audited; `OPS_ENABLED=false` removes the routes.

Design and insight pass (decided 29 Dec 2026):

- **Work** means a firm member creating or changing cases, clients, hearings (outcomes included), notes, documents or invoices (`WORK_ACTIONS`). Signing in, viewing and downloading aren't work; nor is anything Gaskiya or a client does.
- [x] **Needs attention** at the top of the Dashboard, urgent first, each item opening the firm or Operations: firms in grace (urgent); a renewal guard run that failed after its retries (urgent, "Renewal guard didn't run: {time}"); a plan subscription with no clear owner on a shared billing email (urgent, "Unclear subscription owner · {firm}"); a failed payment in 48 hours not yet in grace; renewal-guard alerts in 7 days; trials ending within 3 days with no work for 5 days; paying firms signing in with no work for 14 days ("Signing in, no work"); failed jobs in 24 hours; emails at 70% (90%: urgent) of the daily limit; no successful backup in 26 hours, or the latest failed (urgent). Empty: "Nothing needs you right now."
- [x] **Daily snapshots** (`MetricSnapshot`): total firms, trials, paying, MRR, at-risk MRR, and that day's sign-ups, trial→paid conversions and cancellations. Written at 00:15 Lagos by the public API's worker for the day just ended (upsert by date). `pnpm --filter api metrics:backfill [--days 120]` fills missing days from records, marked estimated (at-risk MRR left empty); audited.
- [x] **KPI tiles:** today's value, the change on 30 days ago in words, a 90-day sparkline (hover for the day; estimated days marked), and the same figures as a table.
- [x] **Activation:** firms that signed up in the last 90 days and reached each step in any order (signed up, email verified, first client, first case, first hearing, invited a colleague, paid); counts and % of all sign-ups in the period.
- [x] **Firm health** on the Firms list and firm page: weekly work and sign-in counts; Healthy / Quiet (no work in 7 days) / At risk (paying with no work in 14 days, or in grace); "Signing in, no work" note; filter by health; saved filters (trials ending this week, at risk, founding). Expired, cancelled and closed firms show their status and no health. The firm page shows the last 8 weeks (hearings recorded, cases added, all work, sign-ins); the Dashboard counts open firms by health and shows health on trials ending this week.
- [x] **Tables:** sortable columns, sticky header, empty states, skeleton loading, numbers right-aligned in ₦, dates like "Tue 14 Jan 2027"; brand look; works at 390 px. One table for Firms (sorted by the API: name, created, trial ends, last work, storage), Operations, Activity, Enquiries and payment history; on a phone rows stack and sorting is a list.
- [x] Tests: each attention rule; snapshot upsert and backfill; metrics and funnel; the marked-data test covers the new endpoints.

Console fixes (decided 29 Dec 2026):

- [x] Changes read "Up 522 since Sun 29 Nov" (colour by good or bad news); a sparkline needs 2 days of figures; the hover figure sits in its own line above the chart.
- [x] Firm page weeks: 7 Lagos days each, today in the first ("Last 7 days"), no overlap, no gap; the Firms list's 7-day counts match the first week.
- [x] Activity filter: Actions (default), Sign-ins, All.
- [x] Test firms: every firm before launch is a test firm, every firm in production is real, so the console has no test-firm filter. Firms signed up on development or staging (and the demo) are marked `isTest`; production refuses to start while one exists.
- [x] Renewal guard: customer codes made by the local fake payments driver are never sent to Paystack (dev data only; staging and production run only on Paystack).
- [x] Backups use `pg_dump`/`pg_restore` of the database's major version, checked at start (staging and production refuse to start otherwise) and before every backup and restore check.
- [x] Tables are never clipped: one wider than the screen scrolls sideways in its card, first column pinned, a fade on the side with more, and the arrow keys scroll it once focused.
- [x] Every console list (Firms, Activity, Enquiries) pages the same way, sorted on the server: "Showing 26–50 of 132 firms", 25, 50 or 100 rows a page, Previous, the page, Next. The footer shows even on one page; filters, sort, page and rows a page live in the address.

### Case update link for clients (after invoicing)

A Bolt-style link a firm can send a client to follow one case, with no account. Added 28 Dec 2026; the full client portal stays in Phase 3.

- [x] It never shows hearing outcomes or case notes: those can hold privileged information. Nor adjournment reasons, documents, parties, the suit number, lawyers' names or the firm's own case title.
- [x] It shows: the case title as the firm labels it for the client, court, current status, next hearing date, and an optional "Client update" text the lawyer writes separately when recording an outcome (empty unless they fill it in).
- [x] Off by default per case. A Lawyer or Admin turns it on and can revoke it at any time. It expires after 90 days unless renewed.
- [x] Every visit asks for a 6-digit code sent to the client's email on file (phone once SMS is on). The code lasts 10 minutes; 5 wrong tries lock the link for 1 hour.
- [x] Every view is written to the audit log.

Decided 28 Dec 2026, built the same day:

- [x] Firm plan and above (`CLIENT_LINKS`); the trial has everything. On a lower plan links stop working but are kept; turning off always works.
- [x] Turning on needs the client's recorded consent ("Agreed to receive updates") and an email address. The client title is pre-filled with the case title, and the lawyer must tick "this is what the client will see" (also when changing it later).
- [x] `gaskiya.ng/case-update#<token>`: the token sits in the fragment and leaves the address bar once read; only its SHA-256 hash is stored. The link is shown once to copy; **Email to client** and **Get a new link** make a fresh one and the old one stops working.
- [x] After the right code the page stays open 30 minutes in that browser tab; a new tab or visit needs a new code. Codes: one a minute, 5 an hour per link.
- [x] "Gaskiya will never ask for a password or payment on this page." on the page, the link email and the code email.
- [x] Every view, code sent, wrong code, lock and change is on the case's History. The client update is shown under the outcome on the firm's side as "On the client link".
- [x] The page is `no-store`, `no-referrer` and `noindex`.

### SMS and WhatsApp reminders (Termii)

The Termii plumbing was built early, switched off, on 28 Dec 2026 (CLAUDE.md "Notification channels"): client, SMS and WhatsApp services, logging, staging number list, and hearing reminders for people who chose SMS or WhatsApp. Choosing channels is still Phase 2, so nothing is sent by SMS or WhatsApp until then.

- [x] Hearing reminders by SMS and WhatsApp to assigned lawyers, and optionally “notify client” updates to clients. Built 28 Dec 2026 and switched off until the Termii keys are added. Client updates are a fixed message: “{Firm}: Your matter {case} is next in {court} on {date} for {purpose}.” (the firm name from firm settings; never note text or adjournment reasons). They go by email today, plus SMS and WhatsApp once those are on.
- [x] Sent through the job queue with retries; each send logged with its status from Termii’s answer (SENT, FAILED or SKIPPED). Termii delivery receipts: LATER.md.
- [x] If WhatsApp approval is not through yet, the channel stays off and email plus SMS run. WhatsApp counts as available only once `TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER` is set too.

### Notification settings

- [x] Each user picks channels (email, SMS, WhatsApp) and timing (24 hours before, the morning of, both). The default is email, both times. The API refuses SMS or WhatsApp while they’re off, and needs a phone number on the account for them. The morning-of email is the 7:00 am digest; by SMS or WhatsApp it is one short message per hearing. If none of a person’s chosen channels can send, email goes.
- [x] Admins set whether client notifications are on for the firm (“Send updates to clients”, off by default). Added 28 Dec 2026: who can send is Admins and Lawyers assigned to the case, plus a second Admin setting, “Staff assigned to the case can send updates” (off by default). Each client has “Agreed to receive updates” (yes/no, when, who recorded it), editable by anyone who can edit the client; nothing is sent without it. The API enforces all of this, and every change is audited.

### Audit log

- [x] Logs auth events and every create, update, delete and restore on key records, with user, firm, time and IP.
- [x] Each firm sign-in is logged once in that firm’s log (`firm.signed_in`, with time, IP and how: login, pick, firm sign-in, invite, new firm). This is the “Opened the firm” event; there is no separate one. Failed firm sign-ins (`firm.sign_in_failed`) and **Log out of this firm** (`firm.signed_out`) are logged there too.
- [x] Nobody can edit or delete entries, Admins included. Admins can view and filter it (Settings → Audit log, built 28 Dec 2026: by date, person, area, and one case or client from its **History** link; 50 a page; record names looked up live, never copied into the log). The firm's log holds firm events, including sign-ins to that firm; account-wide events (password, two-step, sign-ins elsewhere) stay in each person's Sessions page.

Recording started early, on 28 Dec 2026, so the log has history when the screen ships: clients,
cases (including assignees), notes, documents (including each view and download), hearings and
outcomes, trash restores and purges, members, invites, firm settings, subscriptions, and account
events (sign-in, failed sign-in for real accounts, sign-out, password, email, two-step, closing).
Entries hold field names, roles and statuses, never client text. Entries already can't be edited or
deleted (database triggers); the Admin screen to view and filter them shipped on 28 Dec 2026.

### Excel import and export

- [x] Import clients and cases from an Excel template, with a preview, row-by-row errors, and nothing saved until confirmed.
- [x] Export clients, cases, hearings and invoices to Excel; Admin can export everything as one file.

Decided 29 Dec 2026:

Import (Admins only; not while the firm is read-only):
- [x] A template from the app (Settings → Import and export): Instructions, Clients, Cases, Parties and a Court list, with dropdowns from Gaskiya's own lists.
- [x] Upload (.xlsx, up to 5 MB and 5,000 rows a sheet, one import at a time per firm), virus-scanned, stored privately; a background job checks every row with progress. Nothing is saved yet.
- [x] Preview: each row New, Already in Gaskiya, Needs a choice or Problem, in plain words with its Excel row number.
- [x] Duplicates: clients by cleaned name (existing → use it, the default, or skip; close names warn); cases by cleaned suit number (existing or twice in the file → problem; in Trash → "restore it instead"); no suit number with the same title and client → warning.
- [x] Courts by type, state and division: exact match used; one close division suggested; several → pick; none → import without a court. Unknown judges are added as the firm's own.
- [x] A case whose client is in neither the file nor Gaskiya is a problem row.
- [x] Rows with problems are left out and named on the Confirm button; "Download problem rows" gives them back as .xlsx (template columns plus "Error") to fix and import again.
- [x] Confirm checks everything again, then saves in one transaction (all or nothing), with progress and an email when done.
- [x] Undo this import moves its cases and clients to Trash, for 7 days after it finished.
- [x] The upload and parsed rows are deleted when the import finishes or after 7 days if abandoned; counts are kept. Audited: uploaded, confirmed, undone (counts only).

Export (works while read-only):
- [x] Cases and Hearings lists: every role, limited to what they can see.
- [x] Clients list: Admins; Lawyers too when an Admin turns on "Lawyers can export the client list" (off by default, audited).
- [x] Invoices: follows the invoice access rules.
- [x] Export everything (one workbook: clients, cases, parties, hearings, notes, documents list, invoices, items, payments, members): Admins only.
- [x] A non-Admin export of more than 50 rows emails the firm's Admins ("Ada Okafor exported 120 hearings"), counts only.
- [x] Every export runs in the background with progress; the file is private, downloaded by a 5-minute signed link and deleted after 24 hours. Values are written as text, numbers and dates, never formulas. Audited: requested and downloaded (kind and count).

### Analytics (Pro plan)

Pro and Enterprise, and every firm during its trial. Lower plans see a locked preview (sample figures, "Available on Pro", "See plans" for Admins); the API refuses them (PLAN_REQUIRED). Admins see every section; Staff with Billing access see Money only; Lawyers and other Staff have no Analytics. Charts are drawn in the browser from our own API: no outside analytics or chart service receives firm data. Every query is scoped to the firm. Decided 2 Jan 2027.

- [x] Period: this month, the last 3, 6 or 12 months, or chosen dates (up to a year, ending today at the latest), compared with the period before (the same months back for a period starting on the 1st, else the same number of days just before). Months and days are Lagos time.
- [x] Cases: new (opened in Gaskiya; imported cases have no real opening date and aren't counted), closed (the change shown in a neutral colour), open now, and open at the start. Average time to close leaves out imported cases and estimated closing dates, and says how many were estimated. Cases keep `closedAt` (set on closing, cleared on reopening); older closings come from the audit log, else from the case's last update, marked estimated. New and closed per month; open cases by type, court (top 8, then "Other courts") and lawyer (a case with two lawyers counts for both; "Not assigned").
- [x] Hearings: per month (cancelled hearings and cases in Trash left out); adjourned as a share of those with an outcome, against the previous period; outcomes still missing today; the next 30 days; busiest courts.
- [x] Workload (as of today): each lawyer's open cases, hearings in the next 30 days and outcomes missing.
- [x] Money, kobo-exact: billed (sent invoices by issue date, VAT included; the VAT shown is the sum stored on each invoice, never worked out from the total); received is cash by the day it came in (reversed payments left out), with withholding tax deducted shown separately; outstanding today never includes withholding tax already deducted. "Settled so far": of the invoices issued in the period, the share of their total settled by cash and withholding tax as of today (never over 100%). Outstanding by age in days past the due date ("Not yet due", 1–30, 31–60, 61–90, over 90). Top 10 clients by amount billed.
- [x] Every tile, column, bar and row opens the list behind it (cases, hearings or invoices) with the same filter, shown as a chip that removes it; each chart also shows as a table and works by keyboard.
- [x] Download Excel: the figures behind the charts (only the sections the person sees), values only, audited.
- [x] Fast with 10,000 cases: each section answers in under 100 ms (median), the Excel file in under 200 ms (indexes on the dates it reads).
- [x] Firm isolation and access tests; the demo firm has 14 months of history.
- [x] Phase 1 dashboard stays for all plans.

## Smart search (after Phase 2, Pro plan)

A lawyer describes a matter in their own words, even a fragment, and Gaskiya returns the matching cases with their related documents, notes and hearings. Build it only if testers are uploading documents and using search by then.

- [ ] Documents, case notes, hearing outcomes and case details are split into chunks and embedded in a background job; embeddings stored in Postgres with pgvector.
- [ ] Search combines meaning (vector similarity) with keywords (full-text), so exact names and suit numbers still rank first.
- [ ] Access is filtered before ranking: only the active firm, and for Lawyers and Staff only their assigned cases.
- [ ] Results are grouped by case, each showing why it matched.
- [ ] Optional AI answer above the results, citing the cases and files it used.
- [ ] OCR for scanned documents.
- [ ] Embedding and AI providers must not train on Gaskiya data; firms can switch the feature off.

## Phase 3 features (after the first paying firms)

Phase 3 is new ground, so each item gets its own short spec once testers have used Phases 1 and 2.

| Feature | What it does | Note |
| --- | --- | --- |
| Client portal | Clients log in to see their cases, next dates, shared documents and invoices | Firm chooses what each client sees |
| Time tracking | Log time per case, billable or not, pull into invoices | Mainly for firms that bill hourly |
| Cross-firm “my hearings” | One view of a user’s hearings across all their firms | Shows only cases they are assigned to in each firm; nothing else crosses firms |
| Court calendar | Legal vacations and public holidays per state; warns when a hearing date falls on one | Needs a maintained data source |
| Dark mode | Full dark theme | Needs the dark colour tokens defined and contrast-tested |
| Mobile apps | React Native apps for iOS and Android with push reminders | The web app already works on phones |

## Public website (gaskiya.ng, decided 29 Dec 2026)

- [x] **Home:** headline, How it works (3 steps), hearings, cases, conflict check, invoicing (online payment links shown as "Coming soon"), client update links, "Is our data safe?", plans and questions. Courts line: "Courts already listed for Lagos, Abuja and Port Harcourt: pick the court when you add a case." On phones the dashboard screenshot sits below the courts strip, so the headline loads first.
- [x] **Pricing:** plan cards, prices and limits come from `PLANS`; the line about Firm for more than 3 people and the storage pack offer are built from the plan and pack config. The page description and its link preview image (`/pricing/opengraph-image`) are built from the same prices.
- [x] **Founding band:** "X of 10 places left", only while `FOUNDING_OFFER_PUBLIC=true` (api; default off). `GET /public/founding-places` returns only `placesLeft` (null while off).
- [x] **Settings hidden while empty** (web): `COMPANY_NAME`, `COMPANY_RC_NUMBER`, `COMPANY_ADDRESS` (footer, privacy policy, terms), `SUPPORT_WHATSAPP_NUMBER` ("Ask us on WhatsApp"), `DEMO_VIDEO_URL` (https only; "Watch demo"); testimonials are a list in the code, empty for now. Marketing pages rebuild every 5 minutes; these settings must also be set when the web app is built.
- [x] **Visit counting:** Umami Cloud, loaded only on the public marketing pages (home, pricing, help, privacy, terms) and only when `UMAMI_WEBSITE_ID` is set; never on firm addresses, sign-in pages, the console or client update link pages. The privacy policy names Umami and says visits are counted without cookies, only while it is on.
- [x] **Speed:** the public pages download no shared schemas (the pricing switch is plain HTML and CSS; the Enterprise form loads when opened).

## Platform foundations and security

These are Phase 1 requirements: cheap to build now, expensive to add once firms have real data in the system.

- [x] **Private documents.** Files live in a private Cloudflare R2 bucket in the EU (changed 30 Dec 2026 from a Bunny Storage zone), never on a public path. Downloads go through the API, which checks membership and case access, then returns a signed link that expires in 5 minutes.
- [x] **Firm isolation.** Every Prisma query on firm data includes `firm_id` from the active membership (a Prisma extension or repository layer adds it). Automated tests prove firm A cannot read or change firm B’s records.
- [x] **Soft delete.** Cases, clients, documents and invoices go to a trash for 30 days; Admins can restore; a daily job deletes them for good after 30 days.
- [x] **Delete for good from Trash** (decided 29 Dec 2026): Trash shows each document's size, each case's files and the total. Admins can "Delete forever" one document or "Empty Trash" (every document in Trash; cases, clients and draft invoices stay for their 30 days, and a trashed case keeps its files). Both ask first ("This can't be undone"), delete the stored file and then the row, and are audited with counts and sizes only.
- [x] **Storage check** (decided 29 Dec 2026): every write to private storage (documents, logos, Excel imports and exports) records its key first and clears it when the file's own row is saved; a cleanup delete that fails is retried by a job, never ignored. Every Sunday at 03:30 Lagos a job lists the private zone and compares it with the database: files no row points at and older than 24 hours are deleted; rows whose file is missing are reported in Sentry, on the console's Operations page (by firm address and kind, never a file name) and in Needs attention. `storage:check` queues a dry run (nothing deleted); `storage:check --delete` a real one.
- [ ] **Backups.** Railway database backups switched on, plus a nightly pg\_dump job that copies the dump to a separate private bucket (Cloudflare R2, EU; changed 30 Dec 2026 from a Bunny zone), kept 14 days; one restore tested before 5 Jan.
  - Encrypted before upload with age to a public key (`BACKUP_ENCRYPTION_PUBLIC_KEY`); the private key is kept by the owner and never on Railway. Staging and production refuse an unencrypted upload, another driver, or no public key. A restore (drill or real) runs on the owner's machine and asks for the private key (decided 30 Dec 2026).
  - The backups bucket has a 14-day retention lock on `db/`; the job deletes backups only once 15 days old, by when they were written, and a refused delete never fails the night.
- [x] **Time.** All timestamps stored in UTC; shown and scheduled in Africa/Lagos time.
- [x] **Author snapshots.** Notes, hearings, documents, invoices and audit entries store the author’s name at the time, alongside the user ID.
- [ ] **Monitoring.** Sentry on API and web; an uptime check on the API and login page that alerts by email.
- [x] **Rate limits.** Auth endpoints 10 requests per minute per IP; everything else 60.
- [x] **Passwords and codes.** Passwords hashed with argon2 or bcrypt; email codes hashed, single-use, limited to 5 wrong tries.
- [x] **Secrets.** All keys in environment variables; nothing committed to the repo.
- [x] **No test accounts in production** (added 28 Dec 2026). Demo data and test accounts are only created when `NODE_ENV` is development or test: `db:seed:demo` and the test helpers refuse otherwise (`db:seed` only upserts courts and runs everywhere). The known test passwords (`src/auth/test-passwords.ts`) are refused in production wherever a password is chosen (sign-up, reset, change, invite, `ops:create-operator`), and every account that uses one is flagged. Production refuses to start while any account is flagged; `ALLOW_TEST_PASSWORD_ACCOUNTS=true` overrides it in an emergency only. `passwords:flag-test` checks existing hashes and sets the flag.
- [ ] **Code ownership.** Repo, domain, hosting, Paystack, Termii, Resend and Cloudflare accounts are all in your own name, not Pgold’s.

Ticked 28 Dec 2026 after an audit of every box against the code and tests. The three open boxes need the deploy: switch on Railway backups and run one restore from the R2 backups bucket; set the Sentry DSNs and the uptime checks; confirm every account is in your own name.

## Data model

The main change from the first build: `User` is global (email unique across Gaskiya) and `Membership` links users to firms. Every firm-owned model has `firm_id`, `created_at`, `updated_at` and, where it can be trashed, `deleted_at`.

| Model | Key fields | Notes |
| --- | --- | --- |
| `User` | id, email (unique), password\_hash, full\_name, phone, email\_verified\_at, totp\_secret, status | status: active, closed |
| `Firm` | id, name, slug (unique), email, phone, nba\_number, address, city, state, logo\_url, brand\_colour, plan, subscription\_status, trial\_ends\_at, signup\_type, onboarding\_completed, is\_founding\_member, founding\_marked\_at, founding\_discount\_started\_at, founding\_step\_down\_at | signup\_type: solo, firm; plan: solo, chambers, firm, pro, enterprise |
| `Membership` | id, user\_id, firm\_id, role, status, deactivated\_at, deactivated\_by | unique (user\_id, firm\_id); role: admin, lawyer, staff |
| `Invite` | id, firm\_id, email, role, token\_hash, invited\_by, expires\_at, accepted\_at, cancelled\_at | 7-day expiry |
| `RefreshToken` | id, user\_id, token\_hash, family\_id, expires\_at, revoked\_at, user\_agent, ip | rotation and reuse detection |
| `EmailCode` | id, user\_id, purpose, code\_hash, expires\_at, attempts, used\_at | purpose: verify, reset |
| `Client` | id, firm\_id, type, name, phone, email, address, notes, deleted\_at | type: individual, corporate |
| `Court` | id, state, court\_type, division, name | shared reference data, seeded |
| `Judge` | id, court\_id, name | shared; firms can add |
| `Case` | id, firm\_id, client\_id, title, suit\_number, suit\_number\_norm, case\_type, status, court\_id, judge\_id, deleted\_at | unique (firm\_id, suit\_number\_norm) |
| `CaseParty` | id, case\_id, firm\_id, name, name\_norm, role | used by conflict check |
| `CaseAssignment` | case\_id, membership\_id | assigned lawyers |
| `Hearing` | id, firm\_id, case\_id, date, time, purpose, outcome, adjournment\_reason, next\_hearing\_id, recorded\_by, recorded\_by\_name, external\_ref | external\_ref kept for CauseList.ng |
| `CaseNote` | id, firm\_id, case\_id, author\_id, author\_name, body, is\_system |  |
| `Document` | id, firm\_id, case\_id, doc\_type, storage\_key, file\_name, size\_bytes, uploaded\_by, uploaded\_by\_name, deleted\_at | storage\_key is private |
| `Invoice`, `InvoiceItem`, `Payment` | firm\_id, client\_id, case\_id, number, status, items, totals, paystack\_reference, method | Phase 2 |
| `Subscription` | firm\_id, paystack\_customer\_code, paystack\_subscription\_code, plan, interval, status, current\_period\_start, current\_period\_end, grace\_until |  |
| `CaseShareLink` | id, case\_id, firm\_id, token\_hash, created\_by, expires\_at, revoked\_at, last\_viewed\_at | Phase 2 case update link; 90-day expiry |
| `NotificationPreference` | membership\_id, channels, timing | Phase 2 |
| `NotificationLog` | firm\_id, channel, recipient, template, status, provider\_ref |  |
| `AuditLog` | id, firm\_id, user\_id, user\_name, action, entity, entity\_id, changes, ip, created\_at | insert-only |

**Cleaned-up forms:** `suit_number_norm` and `name_norm` are upper case with spaces and punctuation removed, set by the API on every write.

**Text and search models:**

| Model | Key fields | Notes |
| --- | --- | --- |
| `DocumentText` | id, firm\_id, document\_id (unique), content, status, tsv | Phase 1; `tsv` is a generated tsvector with a GIN index (raw SQL migration) |
| `SearchChunk` | id, firm\_id, case\_id, source\_type, source\_id, content, embedding | Smart search phase; `embedding` is `Unsupported("vector(1536)")` with an HNSW index, written with raw SQL |

## Build order

Phase 1 runs 27 Dec to 4 Jan at 4–5 hours a day; testers get access on 5 Jan. Each day ends when its “done when” passes.

| Day | Build | Done when |
| --- | --- | --- |
| 27 Dec | Monorepo, Prisma schema, firm-isolation layer, court seed data, Redis and BullMQ, Sentry, deploy pipeline, wildcard subdomain on staging | Isolation tests pass; `test.gaskiya.ng` loads over HTTPS |
| 28 Dec | Sign-up (Just me, My firm), email verification, login, sessions, password reset | Every box in Sign-up, Login and Sessions ticked |
| 29 Dec | Firm switcher, invites, members page, removal and reactivation | Every box in Invites and Removing someone ticked |
| 30 Dec | Clients, cases, parties, assignments, soft delete and trash | Clients and Cases ticked |
| 31 Dec | Hearings, outcomes, case notes, email reminders and daily digest | Hearings and Case notes ticked; a test reminder arrives |
| 1 Jan | Documents with private storage, signed links and text extraction; dashboard | Documents and Dashboard ticked; a copied link stops working after 5 minutes |
| 2 Jan | Search, conflict check, onboarding checklist, settings | Search, conflict check, Onboarding and Settings ticked |
| 3 Jan | Subscriptions, trial, seat limits, expiry, webhooks | Plans section ticked in Paystack test mode |
| 4 Jan (a) | Two-step login (moved from Phase 2) | Two-step login ticked |
| 4 Jan | Backups and restore test, security pass, run every flow end to end on a phone and a laptop | No open Phase 1 boxes |
| 5 Jan | Invite the 6 testers | All 6 have logged in |

Phase 2 follows the same way from 6 Jan: invoicing, Termii, notification settings, audit log, Excel import and export, analytics.

**How to work with Claude Code:** give it this spec as `SPEC.md` and the first build’s repo as read-only reference. One day’s row per session: schema and plan first, review, then build, then tick the boxes before moving on.

## External approvals to start now

These depend on other companies and take days regardless of how fast the code moves, so they run alongside the build.

- [ ] **Domain:** `gaskiya.ng` registered in your own name.
- [ ] **DNS:** wildcard `*.gaskiya.ng` record and a wildcard SSL certificate on the host.
- [ ] **Resend:** `gaskiya.ng` domain verified (SPF, DKIM) so codes and reminders don’t land in spam.
- [ ] **Termii:** SMS sender ID “Gaskiya” registered.
- [ ] **Termii / WhatsApp:** business account and message templates submitted for approval (hearing reminder, client update, invoice reminder).
- [ ] **Paystack:** business verification for live mode; recurring plans for Solo, Chambers, Firm and Pro, monthly and annual, plus the founding plans at 50% and 25% off (found or created by name on first use, or set with `PAYSTACK_PLAN_*`).
- [ ] **Cloudflare R2:** EU-jurisdiction buckets for documents and backups, public access off, a 14-day lock on the backups `db/` prefix, tokens scoped per bucket (docs/RUNBOOK.md).
- [ ] **Legal pages:** terms of service and privacy policy reviewed by one of your tester lawyers before live payments.

## Parity checklist and later

The rebuild matches the first build when every row below is in place; the right column shows what changed.

| First build | Rebuild | Phase |
| --- | --- | --- |
| Firm per subdomain, scoped by `firm_id` | Same | 1 |
| Solo lawyer = one-person firm | Same, with a “Just me” sign-up that fills firm fields | 1 |
| One account per firm per email | One global account, many memberships, firm switcher | 1 |
| Email lookup before login | Plain email and password; no account lookup | 1 |
| Invites email a plain-text password | Expiring invite links; users set their own password | 1 |
| Email verification checked by the frontend | Enforced by the API | 1 |
| Extra trial users survive a Solo plan | Admin deactivates extras before paying | 1 |
| Access and refresh JWTs, httpOnly cookies | Same, plus reuse detection and active-firm switching | 1 |
| Subscription, plan and role guards | Same, plus membership check per request | 1 |
| Clients, cases, hearings, notes, documents | Same, plus parties, private files, trash | 1 |
| Reminders 24 hours ahead by email | Same, plus a 7 am daily digest | 1 |
| Subscriptions with Paystack | Same, plus grace period and seat checks | 1 |
| Dashboard by role | Same | 1 |
| Firm settings, logo, brand colour | Same | 1 |
| Reminders by SMS and WhatsApp (Termii) | Same, plus per-user channel choices | 2 |
| Invoicing with Paystack links and manual payments | Same, plus PDF | 2 |
| Excel export | Same, plus Excel import | 2 |
| Audit log | Same, insert-only | 2 |
| Analytics (Pro) | Same | 2 |
| Marketing pages: landing, pricing, privacy, terms, expired | Same; find-firm page removed | 1 |

**New in the rebuild:** conflict check, global search, soft delete, author snapshots, backups, monitoring, two-step login.

**Later, not in any phase:** AI features (case summaries, drafting from case data, filling cases from uploaded documents) and CauseList.ng integration.
