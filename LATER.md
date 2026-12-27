# LATER

Ideas and out-of-scope work parked during build sessions.

## Built outside the build order

### Inspector (Laravel Telescope-style) — built 26 Dec 2026
Our own NestJS module (`apps/api/src/inspector`), approved by the user on 26 Dec 2026.
- Open it at `http://localhost:4000/inspector` (served by the API, not the web app).
- Records requests, Prisma SQL (no values), BullMQ jobs (no data) and 5xx exceptions.
  Nothing yet writes NOTIFICATION entries: the email/SMS services (28 Dec onwards) must call
  `InspectorService.record({ type: 'NOTIFICATION', ... })` with channel, template, recipient,
  driver and status, never the message body or codes.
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

- Firms left with no members (their only member closed the account): decide whether to export, then delete, their data after a grace period. Today they stay, untouched.
- Invite sending has a per-invite resend pace (1 a minute) and seat limits, but no per-firm hourly cap. Add one if invite spam shows up.
- Email a member when they are removed or reactivated ("You no longer have access to X"). Not in the spec; not built.
- Members list for case assignment pickers (Lawyers need to see colleagues' names on 30 Dec); `GET /members` is Admin-only today.

## From 30 Dec (clients and cases)

- "Sort by next hearing" ranks the firm's matching cases in memory, then loads one page. Fine for a few thousand cases. If a firm grows past that, add a `next_hearing_at` column on `cases`, kept up to date by hearing writes (31 Dec onwards).
- The trash purge deletes case rows (hearings, notes and document rows cascade). Done 1 Jan: it deletes each document's stored file first.
- `Invoice.case` references `cases.id` alone, not `(firm_id, id)` like the other firm-owned relations. Fix the relation before invoicing is built (Phase 2).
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

- Downloads stream through the API from a 5-minute HMAC-signed link (decision 1). If large files strain the API, switch to a private Bunny pull zone with Bunny token authentication (5-minute expiry), using `BUNNY_SIGNING_KEY`.
- Renaming a document or changing its type after upload (decision 5). Today: trash it and upload again.
- OCR for scanned PDFs and photos. Today they get `NO_TEXT` and won't appear in document search.
- Text from old Word `.doc` files: accepted and stored, but no text is pulled out (only `.docx`, PDF and plain text are).
- Virus scanning of uploads (for example ClamAV in a job) before a file can be opened.
- Storage use near the limit: warn Admins by email at 80% and 95%. Today they see it only in Settings → Storage and as an error at the limit.
- Uploading many files at once runs them one after another. Fine for a handful; consider 2–3 at a time if people upload whole bundles.

## Design notes (27 Dec)

- Stat boxes live on the dashboard only (each answers "what needs me today?" and links to its list). List pages (Cases, Clients, Hearings, Trash, Settings) don't get them. If counts are wanted on Cases, put them in the status filter ("Active 12 · Closed 3") so the number is also the way in. Firm-wide figures belong to Phase 2 analytics.

## From 2 Jan (search, conflict check, onboarding, settings)

- Changing a firm's web address (slug): needs redirects from the old address and new links in emails (decision 6). Today the name changes, the address stays.
- Changing your sign-in email: needs a code sent to the new address before it switches. Today it's read-only in Settings.
- Notification choices per person (channels, timing) and the firm-wide client-notification switch: Phase 2. Settings → Notifications shows what's sent today, and "Looks good" ticks the onboarding step.
- Search across words in scanned files waits for OCR (see 1 Jan). Search also can't find trashed items; Admins use Trash for those.
- Conflict check: export or print the result as a record for the file ("checked on … by …, no matches"). Firms often keep this.
- Conflict check thresholds (pg_trgm similarity 0.3, word similarity 0.6; "very close" from 0.6) are first guesses. Tune them with testers' real names.

## Bulk trash (asked 27 Dec)

- Admins select several cases (Cases table) or clients (Clients list) and move them to Trash at once; Trash gets bulk Restore. Confirm names the count and lists them; clients with live cases are skipped and named; the toast's Undo restores them all; at most 50 per action. Never bulk permanent delete: the 30-day purge stays the only way. Build with Phase 2 Excel import, where bulk mistakes (a duplicate import) happen.

## Help and first-run guidance (asked 27 Dec)

- No product tour in Phase 1: the onboarding checklist teaches by doing, and empty states say what goes there and offer the button. Explainer cards only where a rule isn't visible on screen (conflict check: trash included, what each match label means).
- After testers start (5 Jan), note where they get stuck. If a pattern shows, add a small "What's this?" hint on that screen, or a short first-visit tip that can be dismissed for good. Not a step-by-step tour.
- Before public launch (agreed 27 Dec), in this order: "Show me how" link on each onboarding step (60-second video or short guide); a Help menu in the top bar (guides, contact support, shortcuts); trial welcome emails on day 1, 3 and 7 with one tip each. An optional 5-step tour only if those aren't enough.

## From 3 Jan (subscriptions)

- Real Paystack webhooks need a public address (deploy, or a tunnel while local). Until then the browser's return confirms new payments, and the daily job asks Paystack about renewals it hasn't heard of. Register `https://api.gaskiya.ng/billing/webhook` in the Paystack dashboard at deploy.
- Paystack's checkout sits behind a Cloudflare bot check, so browser tests use the fake driver. Paid once by hand with Paystack's test card on 27 Dec (test mode: Paystack issued the subscription and customer codes). Repeat once with live keys at launch.
- No credit for downgrades or a mid-period interval change: both start at the next billing date, so nothing is refunded. Upgrades charge the difference for the rest of the period.
- Receipts: Paystack emails them. A list of past payments in Settings → Billing could come later.
- While read-only, Add/Edit buttons still show; the API refuses with a clear message and the banner explains. Hide or disable them when expired.
- Seats picked for a scheduled downgrade are deactivated by the system at the renewal; the membership records the person themselves as "deactivated by". Store who scheduled it.
- If someone joins between choosing a smaller plan and paying, the firm can end up over its seats: adding more is blocked until someone is removed. Consider re-checking at payment.
- CLAUDE.md lists PAYSTACK_WEBHOOK_SECRET, but Paystack signs webhooks with the secret key itself; that variable isn't used.
- Plan-only features today: team invites and assigning colleagues (Firm and up). The Pro analytics dashboard isn't built (Phase 2).

## From the marketing pages (27 Dec)

- Legal review: privacy policy and terms are marked "Draft" on the page. A tester lawyer reviews both before live payments (SPEC "Outside services"), then remove the Draft note and update the date.
- Business address and registration (CAC) number: not shown anywhere yet. Add to the footer, terms and privacy once settled; the NDPA expects a controller to say who it is.
- VAT: prices are shown without any VAT statement. Confirm with an accountant whether Gaskiya charges VAT and say "prices include/exclude VAT" on the pricing page and receipts.
- Data locations: the privacy policy says some providers store data outside Nigeria. Name the regions (Railway, Bunny, Resend, Sentry) once the hosting regions are chosen at deploy, and check NDPA transfer rules.
- Privacy promises to make good on: database backups kept 14 days (built in the 4 Jan row); a way to export and delete a leaving firm's records (today by request to support).
- Price-change notice: the terms promise 30 days' email notice before a price change. There's no tooling for that yet; do it by hand if prices change.
- Dark mode (app and website): light only for now (CLAUDE.md). Needs dark brand tokens that still pass 4.5:1, dark screenshots, and checks in both modes. Revisit if testers ask.
- Marketing screenshots come from a demo firm with made-up names (script kept outside the repo). Retake them when the screens change.
- Share image uses the default font; load Outfit as a font file for it if the brand needs to match exactly.
- Check og:image and canonical URLs on the real domain after deploy (in dev, Next writes the og:image host as localhost).

## From two-step login (27 Dec)

- `TOTP_ENCRYPTION_KEY` must be set on staging and production (the API won't start without it there). Changing it later: README "Changing the two-step key" (built 28 Dec).
- Passkeys or security keys (WebAuthn) as a second option; SMS codes stay off (SIM-swap risk).
- A list of trusted devices in Settings with "Forget this device". Today a password reset or turning two-step off forgets them all.
- An Admin can see who has two-step on in Members, but there's no reminder email to those who haven't set it up when the firm starts requiring it; they see the setup screen on their next visit.
- Marketing: the landing page's confidentiality section and the pricing FAQ can now mention two-step login (it works).
- Audit entries for turning two-step on/off and Admin resets once the audit log row lands, if it isn't covered already.

## From the Termii plumbing (28 Dec)

- To switch on: set `SMS_DRIVER=termii`, `TERMII_BASE_URL` (from the Termii dashboard; each account has its own), `TERMII_API_KEY` and `TERMII_SENDER_ID` once "Gaskiya" is approved. WhatsApp also needs `WHATSAPP_DRIVER=termii`, `TERMII_WHATSAPP_DEVICE_ID` and `TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER`.
- WhatsApp template to submit for approval (hearing reminder): "Gaskiya: {{1}} hearing {{2}}. {{3}}. Details: {{4}}" (case title, when, purpose, link). Client update and invoice reminder templates come with those Phase 2 features.
- Phase 2 notification settings: let people pick SMS/WhatsApp (refused by the API while a channel isn't available), and ask for a phone number when they do. Until then nobody receives SMS or WhatsApp even with Termii on.
- Delivery reports: Termii can POST delivery status to a webhook signed with `X-Termii-Signature` (HMAC SHA-512). Needs a public address; then move rows from SENT to DELIVERED/FAILED. SPEC asks for "each send logged with delivery status".
- Termii has no idempotency key. A send that times out is logged "Unknown outcome" and never retried, so a reminder can be lost but never doubled.
- CLAUDE.md's environment list doesn't yet name TOTP_ENCRYPTION_KEY(_PREVIOUS), TERMII_WHATSAPP_DEVICE_ID or TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER (`.env.example` does).
