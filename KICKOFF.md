# Gaskiya 2.0 — getting started with Claude Code

## Before the first session (about 30 minutes)

1. Create a new empty folder `gaskiya/` next to your old repo, and rename the old one to `gaskiya-v1`
   so CLAUDE.md can point at it.
2. Open the spec doc → export it as Markdown → save it as `gaskiya/SPEC.md`.
3. Put `CLAUDE.md` in `gaskiya/`, and create an empty `LATER.md`.
4. Create a new GitHub repo under your own account and push these three files.
5. Make sure your Railway, Cloudflare, Resend, Termii and Paystack accounts are in your own name.
6. Start the approvals in the spec's "External approvals" section today (Termii and WhatsApp take
   the longest).

Then open Claude Code inside `gaskiya/`.

## Session 1 — Day 1 (27 Dec): foundations

Paste this:

```
Read CLAUDE.md and SPEC.md fully before doing anything.

Today is the first row of the Build order: foundations. Do it in this order and stop for my approval
after steps 2 and 4:

1. Scaffold the pnpm 10 workspace: apps/api (NestJS 11, ES modules), apps/web (Next.js 16, React 19,
   Tailwind v4, shadcn/ui), packages/shared (Zod 4). Root scripts as listed in CLAUDE.md.
2. Write the full Prisma 7 schema from the SPEC.md Data model section (Phase 1 models, plus Invoice,
   Payment and AuditLog stubs so Phase 2 needs no big migration). Include the raw SQL migration that
   enables the vector extension and adds the DocumentText tsvector + GIN index. Show me the schema
   before migrating.
3. Build the firm-isolation Prisma extension and the request context that carries user, active
   membership, firm and role.
4. Write isolation tests that create two firms and prove firm A cannot read, update or delete firm B's
   clients or cases. Show me the test plan before writing them.
5. Seed shared Court data: High Courts, Federal High Court, Magistrate Courts and Courts of Appeal for
   Lagos, Abuja (FCT) and Rivers, with divisions.
6. Add BullMQ + Redis wiring with one test job, Sentry on api and web, a /health endpoint, and
   railway.toml for the API.
7. Add a minimal web page that shows the subdomain slug proxy.ts read, so I can test wildcard domains.

When done, list which "Done when" items for Day 1 pass and how you checked each.
```

After it's deployed, test `test1.gaskiya.ng` and `test2.gaskiya.ng` over HTTPS yourself. That decides
whether the web app stays on Railway or goes to Vercel.

## Every session after that

Paste this, changing the day:

```
Read CLAUDE.md, then the SPEC.md sections for Build order row "<DATE>".
List every acceptance box that row must tick, propose the plan (schema changes, modules, endpoints,
screens, tests), and wait for my approval. Then build it, run typecheck, lint and tests, and report
which boxes pass and how you verified each. Do not start the next row.
```

## Using the old build as a reference

When a screen or behaviour should match v1, add:

```
For reference, look at how ../gaskiya does <feature> (read only). Keep the behaviour, but follow
CLAUDE.md and SPEC.md wherever they differ, especially auth, invites and documents.
```

## When something goes off track

- Claude starts building something not in today's row → "Stop. Put that in LATER.md and continue
  today's row only."
- A box can't pass → "Explain what's blocking this box and the smallest fix."
- End of a long session → "Summarise what's done, what's left in this row, and any decisions I need
  to make" and paste that summary into the next session.
