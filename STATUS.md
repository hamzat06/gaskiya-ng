# Gaskiya 2.0: what's built and what isn't

As of 28 Dec 2026. Everything runs locally: nothing is deployed and nothing is pushed.
Source of truth: SPEC.md (each box ticked there was checked against the code and tests). Parked
ideas live in LATER.md.

**Summary:** Phase 1 is fully built and tested locally (all its feature boxes are ticked). The
open items are the deploy tasks, the outside approvals, Phase 2 (one item done: Chambers and
founding firms), smart search and Phase 3.

---

## Built

### Phase 1 (all SPEC boxes ticked)

| Area | What works |
| --- | --- |
| Sign-up | "Just me" and "My firm", email code verification enforced by the API, firm web address per subdomain |
| Login | Email and password with one generic error, per-address and per-email limits, password reset |
| Sessions | httpOnly cookies, refresh tokens hashed and rotated, reuse revokes the family, sessions list with sign-out elsewhere |
| Two-step login | Authenticator codes, backup codes, trusted devices (list, forget one or all), firm can require it, Admin reset, key rotation |
| Invites | 7-day hashed links, resend pace, hourly cap per firm, seat limits |
| Members | Roles, removal, reactivation, emails on removal/reactivation, seat counts |
| Closing | Close an account; an Admin closes a firm (30 days to reopen, then deleted); a firm left with no members closes itself |
| Clients | Create, edit, search, trash and restore |
| Cases | Parties, assignments (Lawyers and Staff see only their cases), suit number clash check, trash |
| Hearings | Outcomes, adjournments, cancelling (kept with who, when and why), filters, month calendar |
| Reminders | Email reminders 24 hours before and a daily digest (BullMQ, idempotent) |
| Case notes | With author snapshots; the author can edit for 24 hours |
| Documents | Private storage, 5-minute signed downloads, text extraction (PDF, .docx, text), rename/retype, virus scan (ClamAV), 3 uploads at a time, storage alerts at 80% and 95% |
| Dashboard | What needs you today, recently updated cases |
| Search and conflict check | Search across clients, cases and document text (respects case access); conflict check with printable record |
| Onboarding and settings | Checklist, account, firm (colour presets, logo), members, storage, notifications (view only) |
| Subscriptions | Paystack checkout, trial, upgrades now with prorated charge, downgrades at renewal with seat picks, cancel/keep, grace, read-only when ended, past payments list |
| Platform | Firm isolation layer with tests, soft delete with 30-day purge, UTC storage with Lagos display, rate limits, author snapshots, nightly encrypted backup job and restore check (local) |

### Built early or beyond the spec (extras)

- **Inspector** (Telescope-style) at `localhost:4000/inspector`: requests, SQL without values, jobs, errors, notifications, payments, and the dev-only Mail tab.
- **Audit log recording**: firm work and account events are recorded now and cannot be edited or deleted (database triggers). The screen to view them is Phase 2.
- **Termii plumbing**: SMS and WhatsApp clients, services, job handlers and logs are built but switched off. Adding keys turns them on.
- **Several accounts in one browser** (Slack style): up to the account limit, with an account picker when two of your accounts share a firm.
- **Firm switcher** with "Invites for you", "Sign in with another email" and "Create a firm"; a no-firm page with the same choices.
- **Help**: the Help menu, trial welcome emails on days 1, 3 and 7, and pages at `/help` and `/help/accounts-and-firms`.
- **Marketing site**: landing, pricing, privacy and terms (drafts), sitemap, share image.
- **Security pass**: findings fixed; pinned packages for known advisories.

### Phase 2, done so far

- **Chambers plan** (₦25k a month, 3 people, 10 GB, team features). Every plan number lives in one `PLANS` config. Invites, role changes and case assignment need Chambers or higher, enforced by the API.
- **Founding firms**: 50% off every self-serve plan. You mark firms with `pnpm --filter api founding:mark <slug>` (at most 10 firms). The price ends only when a cancelled plan's paid period ends, or after 30 days expired without paying.
- **Renewal moves**: when the plan or price changes, the Paystack subscription is moved without a gap or a double charge. A step that fails is retried and reported to Sentry and the inspector.
- **Plan codes** can be set per plan in the environment (`PAYSTACK_PLAN_*`); otherwise they are found or created by name.
- **Plans page and public pricing**: four cards (one column on a phone), a "Most firms" badge on Chambers, the founding price with the full price struck through, and "Coming soon" lines (client update links, analytics).

---

## Not built yet

### Phase 2 (in the approved order)

1. **Full test run.** The whole API suite and every browser script, before anything else.
2. **Audit log screen.** Admins view and filter entries.
3. **Notification settings and SMS/WhatsApp.** Each person picks channels and timing; Admins switch client notifications on or off; SMS and WhatsApp hearing reminders once the Termii keys arrive.
4. **Invoicing the firm's clients.** Line items, VAT, statuses, Paystack payment links, manual payments, PDF with the firm's logo, daily overdue job and reminders.
5. **Case update link for clients.** No login; a 6-digit code on every visit; off by default; expires after 90 days; never shows outcomes or notes; every view audited.
6. **Excel import and export.** Import clients and cases with a preview and row errors; export clients, cases, hearings and invoices.
7. **Analytics (Pro).** Cases by status and type, hearings per month, adjournments, invoices billed against paid.

### After Phase 2

- **Smart search (Pro):** meaning plus keyword search over documents, notes and hearings, access-filtered, grouped by case. Optional AI answer, and OCR for scanned files.
- **Phase 3:** client portal, time tracking, "my hearings" across firms, court calendar (vacations and holidays), dark mode, mobile apps.

### Needs the deploy (on hold until you say)

- Railway database backups switched on, and one restore tested from the Bunny backup zone.
- Sentry DSNs set, and uptime checks on the API and the login page.
- Every account (repo, domain, hosting, Paystack, Termii, Resend, Bunny) confirmed in your own name.
- Real Paystack webhooks (they need a public address).
- Wildcard subdomain and SSL test on the host.

### Outside approvals

- `gaskiya.ng` domain, wildcard DNS and SSL.
- Resend domain verification (SPF, DKIM).
- Termii sender ID "Gaskiya", WhatsApp business account and templates.
- Paystack live-mode verification.
- Bunny private storage zone and token auth.
- Lawyer review of the terms and privacy policy before live payments.

### Smaller open items (from LATER.md)

- "Show me how" guides on each onboarding step.
- OCR for scanned PDFs and photos; text from old `.doc` files.
- Bulk trash (with Excel import).
- Changing a firm's web address.
- Passkeys as a second sign-in option.
- Business address, CAC number and a VAT statement on the site.
- `Invoice.case` relation to fix before invoicing.
- Tune the conflict-check thresholds with real names.
