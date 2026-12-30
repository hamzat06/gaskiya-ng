# Gaskiya 2.0: what's built and what isn't

As of 28 Dec 2026. Everything runs locally: nothing is deployed and nothing is pushed.
Ticked items match the ticked boxes in SPEC.md, each checked against the code and tests.

---

## ✅ Built

### Sign-up

- [x] First screen asks "Just me" or "My firm". No plan is picked at sign-up.
- [x] Just me: name, email, password; the firm's name, web address and email are filled in from those and can be edited.
- [x] My firm: firm name, web address (checked as you type), firm email, phone, then the Admin's details. NBA number, address, city and state are optional.
- [x] An email that already has an account signs in and adds the new firm to that account.
- [x] Creates the account, the firm (14-day trial) and the Admin membership together, and sends a 6-digit email code.
- [x] Email verification enforced by the API: everything except verify, resend code and log out is refused until the code is confirmed.

### Login and sessions

- [x] One login page, email and password only.
- [x] Always "Email or password is incorrect."; no endpoint reveals whether an email has an account.
- [x] One firm goes straight to its dashboard; several firms show "Choose a firm".
- [x] Firm switcher in the sidebar: lists the firms this browser is signed in to; switching between them needs no password. Each other firm is signed in to separately (password, plus the two-step code unless the device is remembered).
- [x] A firm address you can't use shows "You don't have access to this firm".
- [x] 15-minute access token; 7-day refresh token stored hashed, rotated on every use; reuse revokes the whole chain.
- [x] httpOnly, Secure, SameSite=Lax cookies on `.gaskiya.ng`.
- [x] Every request checks an active membership in that firm.
- [x] Password reset by email code; it logs out every session.
- [x] Sessions list in settings; end any session.
- [x] Rate limits per address, and a pause after 10 wrong passwords for one email.

### Two-step login

- [x] Authenticator-app codes with 10 single-use backup codes.
- [x] Offered after sign-up and after accepting an invite (set up now or skip), and in settings later.
- [x] Admins can require it for the whole firm; members without it are emailed how to set it up.
- [x] Trusted devices: list them, forget one or all.
- [x] Admin reset of someone's two-step login (the Admin must have it on themselves).
- [x] The encryption key can be changed without locking anyone out.

### Several firms and accounts

- [x] One account, many firms, with a role in each.
- [x] Up to several accounts (different emails) signed in at once in one browser, Slack style.
- [x] "Use this firm as" picker when two of your accounts belong to the same firm.
- [x] Firm switcher: signed-in firms grouped by email, "Invites for you" with Join, and **Add a firm**: a pop-up listing your other firms (and other signed-in emails' firms), each with **Sign in**, plus **Sign in with another email** (whose page links to creating a new firm with your current login). No other firms: Add a firm goes straight to that page.
- [x] Per-firm sign-in (28 Dec, Slack style): the API refuses a firm this session hasn't signed in to (`FIRM_SIGN_IN_REQUIRED`), on every route. Login signs in one firm ("Choose a firm" gives one free pick within 15 minutes). A firm that requires two-step refuses until it's on. A firm's link shows "Sign in to {firm}", then lands on the linked page (same-firm paths only). **Log out of this firm**; Sessions shows each session's firms. Audit: `firm.signed_in` ("Opened the firm"), `firm.sign_in_failed`, `firm.signed_out`, firm-scoped with IP. Existing sessions kept their firms at the change.
- [x] No-firm page: the same three choices, plus log out.
- [x] Log out of this account, or of all accounts.

### Invites and members

- [x] Invite by email and role; a link that expires after 7 days, stored hashed. No password is ever emailed.
- [x] New person: set name and password (verifies the email). Existing account: log in, then joined.
- [x] Resend or cancel pending invites; pending invites count toward seats.
- [x] Resend pace of 1 a minute; at most 30 invite emails an hour per firm.
- [x] Members page: invite, resend, cancel, change role, deactivate, reactivate.
- [x] Removing someone: reassign their open cases and upcoming hearings first. Nothing is deleted; they show as "Name (former member)".
- [x] Deactivated people don't use seats or get reminders; they can be reactivated.
- [x] People are emailed when removed or reactivated.
- [x] The last Admin can't leave or be removed.

### Closing

- [x] Close your account: email, password and phone erased; work keeps "Name (account closed)".
- [x] An Admin closes the firm (types its name and their password); it can be reopened for 30 days, then everything is deleted.
- [x] A firm whose last member closes their account is closed the same way.

### Clients

- [x] Individual or company: name, phone (stored +234…), email, address, notes.
- [x] Create, view, edit, move to trash; search by name or phone.
- [x] A client's page lists their cases.

### Cases

- [x] Title, suit number, case type, status, court and division, judge (picked or added), parties with roles, client, assigned lawyers.
- [x] Suit number unique within the firm in cleaned-up form (`LD/1234/2025` = `ld 1234 2025`).
- [x] A suit-number clash tells someone who can't see the other case to ask an Admin.
- [x] Filters by status, court, lawyer and client; sort by next hearing.
- [x] Admins see every case; Lawyers and Staff see only cases they're assigned to, everywhere.

### Hearings and reminders

- [x] Schedule: date, optional time, purpose.
- [x] Record the outcome with adjournment reason and next date; the next hearing is created for you.
- [x] Past hearings with no outcome are flagged on the dashboard.
- [x] Upcoming hearings with a "My hearings" filter; date, court and colleague filters; month calendar.
- [x] Cancel a hearing: it stays on the case with who, when and why; reminders skip it.
- [x] Email reminder 24 hours before, and a 7:00 am Lagos-time digest of the day's hearings.

### Case notes

- [x] Notes with author and time, newest first.
- [x] Recording an outcome adds a note automatically.
- [x] Authors can edit their own note for 24 hours.

### Documents

- [x] Upload with a document type, up to 50 MB; up to 3 files at a time.
- [x] Private storage; downloads through the API with a link that expires in 5 minutes.
- [x] Virus scan (ClamAV) before a file can be opened; infected files are deleted and people are told.
- [x] Text pulled out of PDF and Word (.docx) files for search; scanned files are marked "no text found".
- [x] Rename or change type (the uploader or an Admin).
- [x] Storage limits per plan; usage in settings; Admins emailed at 80% and 95%.

### Dashboard, search and conflict check

- [x] Dashboard: today's and this week's hearings, outcome missing, recently updated cases; only your cases if you're a Lawyer or Staff.
- [x] Top-bar search: cases, clients, and documents by name and by the words inside them.
- [x] Conflict check across clients and case parties, including closed and trashed, with closeness shown; printable record.
- [x] One-click conflict check when adding a client or a party.

### Onboarding, settings and help

- [x] Dashboard checklist (client, case, hearing, invite a colleague, notification settings), can be dismissed.
- [x] Firm settings: name, address, logo, brand colour (preset swatches only).
- [x] Your settings: name, phone, password, change sign-in email (code to the new address), sessions.
- [x] Notifications settings page shows what is sent today (view only).
- [x] Help menu in the top bar; trial welcome emails on days 1, 3 and 7.
- [x] Help pages at `/help` and `/help/accounts-and-firms`.

### Trash

- [x] Cases, clients and documents go to trash for 30 days; Admins restore; a daily job deletes them for good, files included.

### Plans, trial and billing

- [x] Plans: Solo ₦15k, **Chambers ₦25k (new)**, Firm ₦45k, Pro ₦120k a month (annual = 10 months); Enterprise by contact.
- [x] Every plan number in one `PLANS` config used by the API and the web app.
- [x] 14-day trial with everything, 25 GB; 1 seat for "Just me", 5 for "My firm"; banner from day 10.
- [x] Choose a plan during the trial and keep the trial days left.
- [x] Fewer seats than members: the Admin picks who to deactivate before paying; seats re-checked at payment.
- [x] Trial ends unpaid → read-only with a page saying how to pay.
- [x] Paystack webhooks; failed renewal gives 7 days' grace, then read-only.
- [x] Upgrades at once with a prorated charge; downgrades at the next billing date.
- [x] Cancel keeps access to the end of the paid period; "keep my plan" undoes it.
- [x] Past payments listed in Settings → Billing.
- [x] Plan limits enforced by the API: seats, storage, and team features (invites, role changes, assigning colleagues need Chambers or higher).
- [x] **Founding firms:** 50% off for the first 12 months (from the first period paid at the founding price), then 25% off for as long as it stays subscribed (changed 29 Dec); marked with `pnpm --filter api founding:mark <slug>` / `founding:unmark` or from the console, at most 10. The step-down is an ordinary renewal move to the 25% Paystack plan; Admins are emailed 30 and 7 days before; switching to annual later is at 25%. Screens: docs/screens/founding-step-down/.
- [x] Founding price ends only when a cancelled plan's period ends or after 30 days expired without paying.
- [x] Renewal moves between Paystack plans with no gap and no double charge; failures retried and reported.
- [x] **Renewal guard (new):** a daily check, and the first step of every retry, finds any firm with two Paystack subscriptions that can charge. Within 48 hours of the payment it stops the extra one at once and alerts you (Sentry, inspector, audit log); otherwise it warns and retries the switch.
- [x] Paystack plan codes from `PAYSTACK_PLAN_*` when set, otherwise found or created by name.
- [x] Plans page: four cards, "Most firms" on Chambers, founding price with the full price struck through, "Coming soon" lines.
- [x] **Enterprise band (28 Dec):** under the four plans on the pricing table and Settings → Billing: evergreen band, four lines, **Talk to us** form (name, firm, email, optional phone, size, message) and hello@gaskiya.ng as text. Saved in `enterprise_enquiries` and emailed to hello@ with the enquirer as reply-to; nothing is emailed to the address typed in. 5 an hour per address; hidden bot field. From Billing it records the firm. Screens: docs/screens/enterprise-band/.

### Website

- [x] Landing page, pricing page with billing FAQ, privacy and terms (drafts), sitemap, share image.

### Platform and security

- [x] Firm isolation on every query, with tests proving firm A can't see firm B.
- [x] Soft delete, UTC storage with Lagos-time display, author names kept on notes, hearings, documents and audit entries.
- [x] Passwords and codes hashed; codes single-use, 5 wrong tries.
- [x] All secrets in environment variables.
- [x] Nightly encrypted database backup job and a restore check (local; the real store needs the deploy).
- [x] Audit log **recording**: sign-ins, failed sign-ins, account changes and every change to clients, cases, notes, documents (including views and downloads), hearings, members, invites, settings and billing. Entries can't be edited or deleted.
- [x] Inspector at `localhost:4000/inspector`: requests, SQL (no values), jobs, errors, emails, payments.
- [x] SMS and WhatsApp (Termii): built and switched off; adding the keys turns them on.
- [x] Security pass done; known package advisories pinned.

---

## ⏳ Not built yet

### Phase 2 (in your approved order)

0. [x] Renewal guard (added before the test run, 28 Dec).
1. [x] **Full test run** (28 Dec): API 368/368 across 27 files; 21 browser scripts pass. It found and fixed a real race (two renewal moves at once could make a second Paystack subscription; now one per firm at a time).
2. [x] **Audit log screen** (28 Dec): Settings → Audit log for Admins; filters by date (Lagos), person (current and former), area and one record; **History** links on case and client pages; 50 a page with Older entries; plain-word sentences and details; live record names; IP shown. API `GET /audit`, `GET /audit/people` (Admin only, readable when read-only); no edit/delete route. Screens: docs/screens/audit-log/.
3. [x] **Notification settings** (28 Dec): Settings → Notifications. Each person picks when (the day before, the morning of, or both) and how (email; SMS and WhatsApp show "Coming soon" until Termii is on, and the API refuses them). Admins switch "Send updates to clients" and "Staff assigned to the case can send updates" (both off by default, audited). Screens: docs/screens/notification-settings/.
   - [x] **SMS and WhatsApp reminders**: the reminder job follows each person's choices (SMS and WhatsApp only once switched on; falls back to email). WhatsApp also needs its approved template.
   - [x] **Client updates**: a "Tell the client" tick on Add a hearing and on recording an adjournment. Fixed words starting with the firm's name; no notes or reasons. Needs the client's "Agreed to receive updates" (who and when recorded, audited). Queued with retries, sent once per hearing date ("Client told by … " on the hearing); a moved hearing can be sent again.
         3a. [x] **Three small items** (28 Dec):
   - [x] Web address fills in from the firm name ("Just me": from the practice name, which follows your name) and stops following once edited. Reserved names (www, api, app, admin, staging, test, dev, help, support, mail, email, status, billing, pricing, login, signup, docs, blog, static, assets, cdn, auth) show "Not available" and sign-up refuses them. Screens: docs/screens/signup-web-address/.
   - [x] **Tell the client** button on an upcoming hearing in the case's list, for when the tick was missed. Same rules; asks first. Screens: docs/screens/tell-client-button/.
   - [x] Weekend warning on adding, moving or adjourning a hearing to a Saturday or Sunday (Lagos): "Courts don't usually sit on weekends. Keep this date?" with Keep / Change. Never a block; the API accepts weekends. Screens: docs/screens/weekend-warning/.
4. [ ] **Invoicing the firm's clients**:
   - [x] **4a** (28 Dec): Invoices in the sidebar, New invoice, invoice page, Invoices cards on client and case pages, Settings → Invoices (bank details, TIN, prefix, days to pay, VAT default, footer, reminders switch, "Staff can view invoices and record payments"). Numbers ({prefix}-{year}-0001) given at Send under the firm lock; sent invoices locked (cancel and copy to change); drafts to trash. Manual payments incl. withholding tax with receipt number; reversals with a note. PDF in the API (pdfkit, Inter font). Send by email with the PDF (reply-to the firm). Daily 08:00 job: overdue + up to 3 reminders. Screens: docs/screens/invoicing/.
   - [x] **After 4a review** (28 Dec): per-member **Billing access** for Staff (Members page, audited; every sent invoice in the firm, record payments only; cleared on role change); logos stored as PNG (JPG/WebP converted at upload, older ones converted once at start-up); a client's and a case's History include all their invoices' events; flaky audit sign-in test fixed (it read the count before the background write landed). Screens: docs/screens/invoicing-review/.
   - [x] Line items, VAT option, due date, linked to a client and optionally a case.
   - [x] Statuses: draft, sent, part-paid, paid, overdue, cancelled.
   - [ ] **4b** Paystack payment link (subaccount per firm). Waiting for Paystack to enable split payments.
   - [x] Staff (when allowed), Lawyers and Admins record cash, transfer, USSD or withholding tax.
   - [x] Printable PDF with the firm's logo and colour.
   - [x] Daily job marks overdue invoices and emails the client.
4c. [x] **Installable app and push** (28 Dec): manifest, icons, service worker with an offline page; "Install Gaskiya" card on the dashboard (iPhone: Add to Home Screen guide). Settings → Notifications → Push (this device): turn on, test, turn off, device list with Remove, "Show case names in notifications" (off by default). Pushes at 18:00 (tomorrow's hearings) and 07:00 (today's) on your own cases; generic text unless case names are on; a tap opens the case or that day's hearings. Only devices signed in to the firm get them; removed on log out, session end and member removal; 404/410 cleaned up. `PUSH_DRIVER=log|webpush`. Real push checked on Android Chrome (emulator over adb reverse). Screens: docs/screens/push/.
4d. [x] **Operator console** (28 Dec): `apps/ops` on ops.gaskiya.ng, served by the API's `/ops/*` module only when `OPS_ENABLED=true`, through the console's proxy (shared secret, real IP, no firm cookies). Separate operator accounts with mandatory two-step; CLI `ops:create-operator` and `ops:reset-two-step --reason`. Dashboard (MRR in ₦, trials ending, failed payments, sign-ups, emails today), Firms and firm detail (counts only, no client data), Operations (emails per day vs `EMAIL_DAILY_LIMIT` with 70%/90% alerts, failed jobs redacted, backups), Enquiries, Activity (insert-only log). Actions with a reason: founding, extend trial, resend verification/invite. Screens: docs/screens/ops/.
   - [x] Only Resend sends count toward the email limit.
   - [x] Production safety: `db:seed:demo` (local demo firm) and test helpers refuse outside development/test; test passwords refused in production and flagged everywhere; production won't start with a flagged account (`ALLOW_TEST_PASSWORD_ACCOUNTS` for emergencies); operator passwords 14+ characters.
   - [x] Realistic demo firm (`pnpm --filter api db:seed:demo`, re-runnable): Demo Chambers with Lagos and Abuja courts, 18 cases in every status, court-day hearings this week and next, past outcomes plus one outcome missing, 8 clients (2 agreed to updates), invoices in every state incl. withholding tax, Staff with Billing access, founding flag, one client link, a month of audit history. Screens in `docs/screens/demo-seed/`.
5. [x] **Case update link for clients** (no login, 28 Dec):
   - [x] Shows the case title for the client, court, status, next hearing, and an optional "Client update"; never outcomes or notes.
   - [x] Off by default; a Lawyer or Admin turns it on or revokes it; expires after 90 days unless renewed.
   - [x] 6-digit code to the client on each visit (10 minutes; 5 wrong tries lock it for 1 hour).
   - [x] Every view audited.
   - [x] Firm plan and above; consent + email required; confirmed client title; link shown once (hash only), "Get a new link" / "Email to client"; 30 minutes open after the right code; anti-phishing line on the page and both emails. Screens: docs/screens/case-link/.
6. [x] **Excel import and export** (29 Dec):
   - [x] Import clients and cases from a template with a preview and row-by-row errors; nothing saved until confirmed.
   - [x] Export clients, cases, hearings and invoices; Admin exports everything as one file.
   - [x] Choices for close client names and unclear courts; problem rows left out and downloadable; one transaction, checked again at save; undo for 7 days; exports private, 5-minute links, deleted after 24 hours; non-Admin exports over 50 rows email the Admins. Screens: docs/screens/excel-import-export/.
7. [ ] **Analytics (Pro)**: cases by status and type, hearings per month, adjournments per case, invoices billed against paid.

### After Phase 2: smart search (Pro)

- [ ] Meaning plus keyword search over documents, notes, outcomes and case details (pgvector).
- [ ] Filtered by firm and case access before ranking; results grouped by case with why they matched.
- [ ] Optional AI answer citing its sources; OCR for scanned files; firms can switch it off.

### Phase 3

- [ ] Client portal (clients log in to see cases, dates, documents, invoices).
- [ ] Time tracking.
- [ ] "My hearings" across all your firms.
- [ ] Court calendar (legal vacations and public holidays per state).
- [ ] Dark mode.
- [ ] iOS and Android apps.

### Needs the deploy (on hold until you say)

- [ ] Railway database backups on, and one restore tested from the R2 backups bucket (`pnpm --filter @gaskiya/api backup:restore-check --identity <key file> --env-file <file>`, README "Backups").
- [ ] Sentry on API and web, and uptime checks on the API and login page.
- [ ] Wildcard subdomain and SSL test on the host.
- [ ] Real Paystack webhooks (need a public address).
- [ ] Every account (repo, domain, hosting, Paystack, Termii, Resend, Cloudflare) in your own name.

### Verify on staging

- [ ] Backups: the API's start log says `Backup tools: Postgres 17 (…)` (the major version must match the database; staging refuses to start otherwise). Then `backup:now` and `backup:restore-check` on staging: the restore check compares every table and drops its scratch database. Record the date in README "Restore test".
- [ ] `ops:create-operator` refuses a known test password with `NODE_ENV=production` (local runs stop earlier on missing production settings; the same refusal in the password forms is tested).
- [ ] A real production boot refuses to start while an account uses a known test password, and starts with `ALLOW_TEST_PASSWORD_ACCOUNTS=true` (tested as a function, not by booting).

### Outside approvals

- [ ] `gaskiya.ng` domain, wildcard DNS and SSL.
- [ ] Resend domain verified (SPF, DKIM).
- [ ] Termii sender ID "Gaskiya"; WhatsApp business account and templates.
- [ ] Paystack live-mode verification.
- [ ] Cloudflare R2 (EU) buckets: no public access, backups lock, per-bucket tokens.
- [ ] A tester lawyer reviews the terms and privacy policy before live payments.

### Smaller open items (LATER.md)

- [ ] "Show me how" guides on each onboarding step.
- [ ] OCR for scanned PDFs and photos; text from old `.doc` files.
- [ ] Bulk move to trash and bulk restore (with Excel import).
- [ ] Changing a firm's web address.
- [ ] Passkeys as a second sign-in option.
- [ ] Business address, CAC number and VAT statement on the website.
- [ ] Tune conflict-check closeness with real names.
- [ ] Let a Lawyer take themselves off a case in the web app (the API allows it).
