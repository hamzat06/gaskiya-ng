# LATER

Ideas and out-of-scope work parked during build sessions.

## Queued (approved, scheduled)

### Inspector (Laravel Telescope-style) — build at the end of Day 1 (27 Dec), after foundations pass
Approved 26 Dec 2026. Our own NestJS module, not a third-party package.
- Records: requests (method, path, status, duration, user, firm, request id), Prisma queries
  (SQL shape and timing, **no parameter values**), BullMQ jobs (name, attempts, result, timing,
  no payload), outgoing notifications (channel, template, recipient, driver, status, no body),
  exceptions (stack trace).
- Never stores request or response bodies, cookies, auth headers, passwords, codes or tokens.
- Stored in Postgres, pruned after 48 hours by a job.
- Web page `/inspector`, behind a separate allow-list (not firm Admins).
- On in dev and staging; production only when `INSPECTOR_ENABLED=true`.
