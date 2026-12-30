# LATER

Ideas and out-of-scope work parked during build sessions.

## Built outside the build order

### Inspector (Laravel Telescope-style) — built 26 Dec 2026

Our own NestJS module (`apps/api/src/inspector`), approved by the user on 26 Dec 2026.

- Open it at `http://localhost:4000/inspector` (served by the API, not the web app).
- Records requests, Prisma SQL (no values), BullMQ jobs (no data) and 5xx exceptions.
  Email, SMS and WhatsApp record NOTIFICATION entries through NotificationLogService (28 Dec):
  channel, template, recipient, driver and status, never the message body or codes.
- Mail tab (added 27 Dec at the user's request): full local emails with codes and invite links, so sign-up and invites work without an inbox. Only with NODE_ENV=development and EMAIL_DRIVER=log; kept in the API's memory (last 100), never in the database; cleared when the API restarts. Off and empty everywhere else.
- Kept 48 hours (hourly prune job). On in development and staging, off in production and tests
  unless `INSPECTOR_ENABLED=true`.
- Access: development from this machine with no token; anywhere else needs `INSPECTOR_TOKEN`
  (browser Basic auth). When login exists, replace with an allow-list of user emails and mark the
  routes public to the global auth guards (they have their own guard).

## Design polish pass (4 Jan, with the end-to-end phone/laptop run)

- Design foundation done 27 Dec (evergreen is now `#012821`, matching the logo; shell, Settings area, shared
  components, every screen moved onto them). On 4 Jan, review the screens added since (hearings, notes,
  documents, search, billing) against the same parts, plus the sign-up and invite pages in detail.
- Dark sidebar on phones: the drawer is a left sheet. If lawyers find it slow at court, try a bottom tab bar.
- The Next.js dev indicator (bottom-right "N") overlaps bottom-right buttons in dev only; nothing to do for production.
- Cases list on laptops: a table view (suit number, client, court, next hearing, assigned) for faster scanning; phones keep rows.
- Patterns (decided 27 Dec): the brand lattice appears on the sign-in screens and faintly at the top of the sidebar only. Page backgrounds stay plain; no animated patterns in the app. Animated or bolder motion belongs on the landing page.

## From Day 3 (invites and members)

- Firms left with no members (their only member closed the account): built 28 Dec. They are closed automatically and deleted for good after 30 days, the same as an Admin closing a firm. Before deleting, an Excel export (Phase 2) could be emailed to the closer.
- Invite sending: per-invite resend pace (1 a minute), seat limits, and a per-firm cap of 30 invite emails an hour (built 28 Dec).
- Email a member when they are removed or reactivated ("You no longer have access to X"). Built 27 Dec (Phase 1 extras).
- Members list for case assignment pickers (Lawyers need to see colleagues' names on 30 Dec); `GET /members` is Admin-only today.

## From 30 Dec (clients and cases)

- "Sort by next hearing" ranks the firm's matching cases in memory, then loads one page. Fine for a few thousand cases. If a firm grows past that, add a `next_hearing_at` column on `cases`, kept up to date by hearing writes (31 Dec onwards).
- The trash purge deletes case rows (hearings, notes and document rows cascade). Done 1 Jan: it deletes each document's stored file first.
- The web app doesn't let a Lawyer take themselves off a case (the API allows it). Decide with testers whether that should be possible.
- Editing a case replaces its party rows (new ids). Fine until something links to a party id.
- Firm-added judges: an Admin page to tidy or merge them, if testers add many duplicates by spelling.

## From 31 Dec (hearings, notes, reminders)

- Deleting case notes: not in Phase 1 (decision 2, 27 Dec); authors edit for 24 hours instead. Revisit with testers.
- Reminders go only by email. SMS and WhatsApp reminders reuse the same job and dedupe keys when Termii is switched on (Phase 2).
- Per-person reminder timing (for example 48 hours ahead) belongs with notification settings (Phase 2); today it is 24 hours for everyone.
- Cancelling a hearing that an adjournment created leaves the earlier outcome saying "Adjourned" with no linked next date. Fine for now; maybe offer to set a new date.
- Recently updated cases on the dashboard: done 1 Jan.

## From 1 Jan (documents)

- Downloads stream through the API from a 5-minute HMAC-signed link (decision 1). If large files strain the API, hand out 5-minute presigned R2 links instead (files moved to Cloudflare R2 on 30 Dec 2026; the API streams them now).
- Renaming a document or changing its type after upload (decision 5). Built 27 Dec (Phase 1 extras): the uploader or an Admin; the extension is kept.
- OCR for scanned PDFs and photos. Today they get `NO_TEXT` and won't appear in document search.
- Text from old Word `.doc` files: accepted and stored, but no text is pulled out (only `.docx`, PDF and plain text are).
- Virus scanning of uploads. Built 27 Dec (Phase 1 extras): ClamAV via clamd, see README "Virus scanning".
- Storage use near the limit: Admins are emailed at 80% and 95%. Built 27 Dec (Phase 1 extras).
- Uploading many files at once: built 27 Dec, 3 at a time.

## Design notes (27 Dec)

- Stat boxes live on the dashboard only (each answers "what needs me today?" and links to its list). List pages (Cases, Clients, Hearings, Trash, Settings) don't get them. If counts are wanted on Cases, put them in the status filter ("Active 12 · Closed 3") so the number is also the way in. Firm-wide figures belong to Phase 2 analytics.

## From 2 Jan (search, conflict check, onboarding, settings)

- Changing a firm's web address (slug): needs redirects from the old address and new links in emails (decision 6). Today the name changes, the address stays.
- Changing your sign-in email: built 28 Dec (Phase 1 extras). Password, then a code to the new address; the old address is told and other devices are signed out. An address that already has an account gets a notice, never a code, and the answer is the same.
- Notification choices per person (channels, timing) and the firm-wide client-notification switch: Phase 2. Settings → Notifications shows what's sent today, and "Looks good" ticks the onboarding step.
- Search across words in scanned files waits for OCR (see 1 Jan). Search also can't find trashed items; Admins use Trash for those.
- Conflict check: "Print record" for the file (name, who, when in Lagos time, matches or "No matches found"). Built 28 Dec (Phase 1 extras). Not stored on the server; a saved history of checks could come later.
- Conflict check thresholds (pg_trgm similarity 0.3, word similarity 0.6; "very close" from 0.6) are first guesses. Tune them with testers' real names.

## Bulk trash (asked 27 Dec)

- Admins select several cases (Cases table) or clients (Clients list) and move them to Trash at once; Trash gets bulk Restore. Confirm names the count and lists them; clients with live cases are skipped and named; the toast's Undo restores them all; at most 50 per action. Never bulk permanent delete: the 30-day purge stays the only way. Build with Phase 2 Excel import, where bulk mistakes (a duplicate import) happen.

## Help and first-run guidance (asked 27 Dec)

- No product tour in Phase 1: the onboarding checklist teaches by doing, and empty states say what goes there and offer the button. Explainer cards only where a rule isn't visible on screen (conflict check: trash included, what each match label means).
- After testers start (5 Jan), note where they get stuck. If a pattern shows, add a small "What's this?" hint on that screen, or a short first-visit tip that can be dismissed for good. Not a step-by-step tour.
- Built 28 Dec: a Help menu in the top bar (setup checklist, keyboard shortcuts, email support, privacy and terms) and trial welcome emails to Admins on day 1, 3 and 7 with one tip each.
- Still to do before public launch: a "Show me how" link on each onboarding step (60-second video or short guide). Guides in the Help menu once they exist. An optional 5-step tour only if those aren't enough.
- Decided 30 Dec: help guides with screenshots, before testers start (5 Jan), queued after the dashboard work. Six short guides at gaskiya.ng/help: add a case and assign people; hearings and reminders; documents; invite your team; the client update link; plans and billing. Each linked from its onboarding step and the Help menu. Screenshots live in `apps/web/public/help/<guide>/` (WebP, cropped, phone and desktop, alt text) and are made by a browser check from the demo firm on the e2e stack only (`E2E_SCREENS=1`), so they are retaken in one run when screens change. No real firm data, ever. Narrated videos (the owner records them) only if testers show a need; no silent browser recordings for customers.

## From 3 Jan (subscriptions)

- Real Paystack webhooks need a public address (deploy, or a tunnel while local). Until then the browser's return confirms new payments, and the daily job asks Paystack about renewals it hasn't heard of. Register `https://api.gaskiya.ng/billing/webhook` in the Paystack dashboard at deploy.
- Paystack's checkout sits behind a Cloudflare bot check, so browser tests use the fake driver. Paid once by hand with Paystack's test card on 27 Dec (test mode: Paystack issued the subscription and customer codes). Repeat once with live keys at launch.
- No credit for downgrades or a mid-period interval change: both start at the next billing date, so nothing is refunded. Upgrades charge the difference for the rest of the period.
- Receipts: Paystack emails them. Past payments are listed in Settings → Billing (built 28 Dec). Payments made before 28 Dec are not in the list (no backfill).
- While read-only, Add/Edit buttons are hidden (forms disabled). Built 27 Dec: the API also sends every can* flag as false, and still refuses writes.
- Seats picked for a scheduled downgrade are deactivated at the renewal and recorded as deactivated by the Admin who scheduled it (built 28 Dec); Billing shows "Scheduled by …".
- If someone is added between choosing a smaller plan and paying, seats are re-checked at payment (built 28 Dec): the newest pending invites are cancelled; if still over, Admins are emailed how many to remove. Nobody is deactivated automatically.
- CLAUDE.md lists PAYSTACK_WEBHOOK_SECRET, but Paystack signs webhooks with the secret key itself; that variable isn't used.
- Plan-only features today: team invites, role changes and assigning colleagues (Chambers and up, 28 Dec). The Pro analytics dashboard isn't built (Phase 2).

## From the marketing pages (27 Dec)

- Legal review: privacy policy and terms are marked "Draft" on the page. A tester lawyer reviews both before live payments (SPEC "Outside services"), then remove the Draft note and update the date.
- Business address and registration (CAC) number: not shown anywhere yet. Add to the footer, terms and privacy once settled; the NDPA expects a controller to say who it is.
- VAT: prices are shown without any VAT statement. Confirm with an accountant whether Gaskiya charges VAT and say "prices include/exclude VAT" on the pricing page and receipts.
- Data locations: the privacy policy says some providers store data outside Nigeria. Documents and backups (R2 EU) and the database (Railway EU West) are named as kept in the EU (30 Dec 2026). Still to name: Resend, Sentry, Paystack and Termii regions once confirmed from their accounts and docs; check NDPA transfer rules.
- Privacy promises to make good on: database backups kept 14 days (built in the 4 Jan row); deleting a leaving firm's records is built (Settings → Firm → Close this firm, 28 Dec); exporting them comes with Phase 2 Excel export. Note in the privacy policy that backups holding a closed firm's data expire within 14 days of its deletion.
- Price-change notice: the terms promise 30 days' email notice before a price change. There's no tooling for that yet; do it by hand if prices change.
- Dark mode (app and website): light only for now (CLAUDE.md). Needs dark brand tokens that still pass 4.5:1, dark screenshots, and checks in both modes. Revisit if testers ask.
- Marketing screenshots come from a demo firm with made-up names (script kept outside the repo). Retake them when the screens change.
- Share image uses the default font; load Outfit as a font file for it if the brand needs to match exactly.
- Check og:image and canonical URLs on the real domain after deploy (in dev, Next writes the og:image host as localhost).

## From two-step login (27 Dec)

- `TOTP_ENCRYPTION_KEY` must be set on staging and production (the API won't start without it there). Changing it later: README "Changing the two-step key" (built 28 Dec).
- Passkeys or security keys (WebAuthn) as a second option; SMS codes stay off (SIM-swap risk).
- A list of trusted devices in Settings with "Forget this device" (and "Forget all"). Built 28 Dec (Phase 1 extras), in Settings → Sessions.
- When a firm starts requiring two-step login, members without it are emailed how to set it up. Built 27 Dec (Phase 1 extras).
- Marketing: the landing page's safeguards and FAQ, and the pricing FAQ, mention two-step login. Done 28 Dec.
- Audit entries for turning two-step on/off and Admin resets once the audit log row lands, if it isn't covered already.

## From the Termii plumbing (28 Dec)

- To switch on: set `SMS_DRIVER=termii`, `TERMII_BASE_URL` (from the Termii dashboard; each account has its own), `TERMII_API_KEY` and `TERMII_SENDER_ID` once "Gaskiya" is approved. WhatsApp also needs `WHATSAPP_DRIVER=termii`, `TERMII_WHATSAPP_DEVICE_ID` and `TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER` (the channel stays off without it), plus `TERMII_WHATSAPP_TEMPLATE_CLIENT_UPDATE` for client updates. Templates to submit are in `apps/api/src/notifications/phone-messages.ts`.
- WhatsApp template to submit for approval (hearing reminder): "Gaskiya: {{1}} hearing {{2}}. {{3}}. Details: {{4}}" (case title, when, purpose, link). Client update and invoice reminder templates come with those Phase 2 features.
- Phase 2 notification settings: let people pick SMS/WhatsApp (refused by the API while a channel isn't available), and ask for a phone number when they do. Until then nobody receives SMS or WhatsApp even with Termii on.
- Delivery reports: Termii can POST delivery status to a webhook signed with `X-Termii-Signature` (HMAC SHA-512). Needs a public address; then move rows from SENT to DELIVERED/FAILED. SPEC asks for "each send logged with delivery status".
- Termii has no idempotency key. A send that times out is logged "Unknown outcome" and never retried, so a reminder can be lost but never doubled.

## From the 4 Jan security pass (28 Dec)

- Fixed on 28 Dec: auth routes always counted per address; 10 wrong passwords for one email pause it
  for 15 minutes; a sign-up for an existing two-step account creates its firm only after the code;
  a former firm can't reset someone's two-step login; an expired reset code reads as a wrong one;
  5 wrong passwords pause close-account and change-email/password; staging and production refuse
  to start on local drivers or non-Secure cookies; the web app refuses to be framed.
- Open, low: when a Lawyer or Staff member types a suit number already used on a case they aren't
  assigned to, the "already used" message shows that the case exists. Suit numbers have to stay
  unique per firm, so some hint is unavoidable; consider a softer message ("ask an Admin").
- 28 Dec: effect and mysql2 (Prisma command-line tool) and semver (BullMQ) are pinned to fixed
  versions with pnpm overrides in pnpm-workspace.yaml. Remove those lines once Prisma and BullMQ
  ship the fixes themselves (Prisma 7.10.1 still bundles the old effect; Prisma 8 is a major).
- Open, low: the 10 advisories `pnpm audit` still lists need major upgrades, and none of the code
  involved sees outside input:
  - Vitest 3 → 4 (path traversal and tinypool advisories, 2 marked critical): tests only, run
    locally. Do it as its own small task and re-run the whole suite.
  - BullMQ 5 → 6 (cron-parser): runs in the app, but only parses our own fixed schedules.
  - @nestjs/cli's glob and minimatch: build tool only, reads our own files.
- Decide: an Admin's two-step reset (decision A) clears it for the person's whole account, so it
  also affects their other firms. Options: keep; or only allow it when the person has no other
  firm; or make the reset ask them to set it up again at the next login.

## Firm switcher (28 Dec)

- Firms under one email already share one login and switch with no sign-out ("Add a firm" in the
  switcher explains joining by invite or creating a firm).
- Several accounts (different emails) signed in at once in one browser, Slack style: built 28 Dec.
  Up to 5; each has its own cookie pair (gsk_access_1 …) and its own refresh rotation. A firm's
  address picks the account that belongs to it. If two signed-in accounts are both members of the
  same firm, "Use this firm as" in the account menu (or that firm under the other email in the
  switcher) chooses; the choice is remembered per firm address.

## Closing a firm (28 Dec)

- Built: an Admin closes the firm (types its name and their password). Everyone loses access at
  once, members are emailed, invites are cancelled, a paid plan stops renewing, reminders stop.
  Admins can reopen it for 30 days; then a daily job (02:30 Lagos) deletes its records and files.
  The firm row stays as a stub ("Closed firm", web address freed) because the audit log can't be
  deleted and Gaskiya keeps its own subscription payment records.
- Later: offer the Phase 2 Excel export in the close dialog ("download everything first").
- Later: a support tool to reopen a firm that closed itself when its last member left.

## API docs (28 Dec)

- Not needed while the web app is the API's only caller: the contract lives once, in the Zod
  schemas of @gaskiya/shared. When a mobile app, a partner integration or a public API arrives,
  generate OpenAPI from those schemas (Zod 4 `toJSONSchema`) and serve a viewer behind login or in
  development only, never as a public map of the API.

## Chat between staff (asked 28 Dec, parked)

- Decided not to build Slack-style chat or channels: firms already use WhatsApp, it's a large build (live messages, unread counts, notifications, search), and chat about matters can hold privileged advice that needs keeping rules under the NDPA.
- Parked idea: **Case discussion + @mentions** (per-case threads, access follows case assignment, mentions inbox). Separate from case notes; history stays with the case when someone leaves; @mentions notify by email (SMS/WhatsApp once Termii is on).
- Ask the 6 testers from 5 Jan: where do you discuss matters today, and has anything been lost or leaked that way? Spec it for Phase 3 only if the answers show a real problem.

## From 28 Dec (notification settings)

- Termii delivery receipts: a webhook that moves SMS and WhatsApp entries in NotificationLog from SENT to DELIVERED or FAILED. Build it once the keys exist, so the signature check can be tested against real Termii requests.

## From invoicing 4a (28 Dec)

- 4b: Paystack subaccount per firm (Gaskiya takes 0%, the firm bears the fee), "Copy payment link", the pay page and webhook replays. Starts only once Paystack confirms split payments on the account.
- WhatsApp template for the overdue invoice reminder, once Termii is on.
- A client with invoices is never deleted for good by the trash purge (invoices are financial records); it stays in trash.

## From push notifications (28 Dec)

- iPhone push needs HTTPS (home-screen app on staging or production); untestable on the local `.localhost` setup. Check on staging once deployed.
- `pushsubscriptionchange` in the service worker: when a browser rotates its push address, resubscribe without the person turning push on again. Today the old one gets a 404/410 and is deleted, and the person sees "Turn on for this device" again.
- A notification bell (in-app list of recent reminders) if firms ask for it. Not in SPEC; push and email cover reminders today.
- Push for other events (a new assignment, a document shared) once the hearing pushes have run for a while.

## From the operator console (28 Dec)

- Before launch: email send priority + delayed-retry when the daily limit is hit (codes and invites first, then reminders, digests, client updates, invoices)
- Shared UI package (`packages/ui`) instead of the primitives copied into `apps/ops`.
- Sentry for `apps/ops`.
- Operator management in the console (add, disable operators); today it's the CLI and the database.

## From the case update link (28 Dec)

- Codes by SMS once Termii is on (SPEC: "phone once SMS is on").
- Email the lawyer 7 days before a client link expires.
- Share the link to WhatsApp from the case page.
- Nightly sweep of used or expired link codes and visits (small tables; links' own rows stay).
- The firm's logo and contact details on the client's page.

## From the holiday warning (29 Dec)

- **Movable public holidays (Phase 3 court calendar):** Good Friday, Easter Monday, Eid al-Fitr,
  Eid al-Adha and Mawlid move every year, and the Federal Government confirms the Eid and Mawlid
  dates only days ahead. The hearing forms warn only on the fixed dates
  (`NIGERIA_FIXED_HOLIDAYS` in `@gaskiya/shared`). The court calendar should keep a yearly table
  (operator-maintained) plus one-off closures (court vacations, strike days, state holidays).

## Court list (asked 29 Dec)

- Expand the court list beyond Lagos, FCT and Rivers before selling in other states.
