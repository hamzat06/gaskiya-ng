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
- Kept 48 hours (hourly prune job). On in development and staging, off in production and tests
  unless `INSPECTOR_ENABLED=true`.
- Access: development from this machine with no token; anywhere else needs `INSPECTOR_TOKEN`
  (browser Basic auth). When login exists, replace with an allow-list of user emails and mark the
  routes public to the global auth guards (they have their own guard).

## Design polish pass (4 Jan, with the end-to-end phone/laptop run)

- Pages built so far are functional, not final. Review layout, spacing and empty states across every screen together.
- Decide the evergreen: logo files use `#012821`, CLAUDE.md token is `#0B2F29`. The token stays until the user decides.

## From Day 3 (invites and members)

- Firms left with no members (their only member closed the account): decide whether to export, then delete, their data after a grace period. Today they stay, untouched.
- Invite sending has a per-invite resend pace (1 a minute) and seat limits, but no per-firm hourly cap. Add one if invite spam shows up.
- Email a member when they are removed or reactivated ("You no longer have access to X"). Not in the spec; not built.
- Members list for case assignment pickers (Lawyers need to see colleagues' names on 30 Dec); `GET /members` is Admin-only today.
