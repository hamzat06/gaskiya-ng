import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AUDIT_PAGE_SIZE, type AuditEntry, lagosDateKey } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { redisPrefix } from '../../src/config/env.js';

/** The audit log screen's API (SPEC "Audit log"): Admins view and filter; nobody edits. */
let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
  const redis = app.get(RedisService).client;
  const keys = await redis.keys(`${redisPrefix()}:*`);
  if (keys.length) await redis.del(...keys.map((k) => k.slice(redisPrefix().length + 1)));
});

afterAll(async () => {
  await app?.close();
});

/** A firm with a client, a case (status changed), and a note on the case. */
async function busyFirm() {
  const f = await h.newFirm();
  const clientName = `Chief ${uniq('Okoro')}`;
  const client = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: clientName });
  const kase = await f.admin.post('/cases', {
    title: `Okoro ${uniq('v')} State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
  });
  await f.admin.put(`/cases/${kase.body.id}`, {
    title: kase.body.title,
    caseType: 'CIVIL',
    clientId: client.body.id,
    status: 'CLOSED',
  });
  const note = await f.admin.post(`/cases/${kase.body.id}/notes`, { body: 'Privileged strategy' });
  expect(note.status).toBe(201);
  return { ...f, client: client.body, kase: kase.body, clientName };
}

const list = async (
  c: { get: (p: string) => Promise<{ status: number; body: unknown }> },
  q = '',
) => {
  const res = await c.get(`/audit${q}`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { entries: AuditEntry[]; nextCursor: string | null };
};

describe('audit log screen', () => {
  it('lists the firm’s entries newest first, in plain words, with live record names', async () => {
    const f = await busyFirm();
    const { entries } = await list(f.admin);
    const actions = entries.map((e) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining(['firm.created', 'client.created', 'case.created', 'case.updated']),
    );
    const times = entries.map((e) => e.at);
    expect([...times].sort().reverse()).toEqual(times);

    const updated = entries.find((e) => e.action === 'case.updated')!;
    expect(updated.sentence).toBe('Edited a case');
    expect(updated.details).toEqual(['Changed: status', 'Status: Active → Closed']);
    expect(updated.record).toMatchObject({
      kind: 'case',
      name: f.kase.title,
      href: `/cases/${f.kase.id}`,
    });
    expect(updated.actor.name).toBe('Ada Admin');
    expect(updated.ip).toBeTruthy();

    const signedIn = entries.find((e) => e.action === 'firm.signed_in')!;
    expect(signedIn.area).toBe('security');
    expect(signedIn.details).toEqual(['How: at login']);

    // The record name is looked up live: rename the client and the old entry shows the new name.
    await f.admin.put(`/clients/${f.client.id}`, {
      type: 'INDIVIDUAL',
      name: `${f.clientName} Jnr`,
    });
    const again = (await list(f.admin)).entries.find((e) => e.action === 'client.created')!;
    expect(again.record?.name).toBe(`${f.clientName} Jnr`);

    // The note's text never appears; ids, session ids and payment references aren't shown.
    const all = JSON.stringify(entries);
    expect(all).not.toContain('Privileged strategy');
    expect(all).not.toMatch(/"session"|reference|gsk_co_/);
  });

  it('only Admins: Lawyers and Staff get 403', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');
    for (const c of [lawyer.person, staff.person]) {
      expect((await c.get('/audit')).status).toBe(403);
      expect((await c.get('/audit/people')).status).toBe(403);
    }
  });

  it('firm B never sees firm A’s entries, even asking for A’s case by id', async () => {
    const a = await busyFirm();
    const b = await h.newFirm();
    const { entries } = await list(b.admin);
    const aIds = new Set(
      (
        await unscoped.auditLog.findMany({ where: { firmId: a.firm.id }, select: { id: true } })
      ).map((r) => r.id),
    );
    expect(entries.some((e) => aIds.has(e.id))).toBe(false);
    expect(JSON.stringify(entries)).not.toContain(a.kase.title);
    expect((await list(b.admin, `?record=case&recordId=${a.kase.id}`)).entries).toEqual([]);
    expect(
      (
        await list(
          b.admin,
          `?userId=${(await unscoped.user.findUniqueOrThrow({ where: { email: a.adminEmail } })).id}`,
        )
      ).entries,
    ).toEqual([]);
  });

  it('filters by area, person, dates and one record (a case includes its notes)', async () => {
    const f = await busyFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const lawyerId = (await unscoped.user.findUniqueOrThrow({ where: { email: lawyer.email } })).id;

    const cases = (await list(f.admin, '?area=cases')).entries;
    expect(cases.length).toBeGreaterThan(0);
    expect(cases.every((e) => e.action.startsWith('case.'))).toBe(true);

    const security = (await list(f.admin, '?area=security')).entries;
    expect(security.every((e) => e.area === 'security')).toBe(true);
    expect(security.some((e) => e.actor.id === lawyerId && e.action === 'firm.signed_in')).toBe(
      true,
    );
    const firm = (await list(f.admin, '?area=firm')).entries;
    expect(firm.some((e) => e.action === 'firm.created')).toBe(true);
    expect(firm.some((e) => e.action === 'firm.signed_in')).toBe(false);

    const byLawyer = (await list(f.admin, `?userId=${lawyerId}`)).entries;
    expect(byLawyer.length).toBeGreaterThan(0);
    expect(byLawyer.every((e) => e.actor.id === lawyerId)).toBe(true);

    const today = lagosDateKey();
    expect((await list(f.admin, `?from=${today}&to=${today}`)).entries.length).toBeGreaterThan(0);
    expect((await list(f.admin, '?from=2030-01-01')).entries).toEqual([]);
    expect((await list(f.admin, '?to=2020-01-01')).entries).toEqual([]);
    expect((await f.admin.get(`/audit?from=${today}&to=2020-01-01`)).status).toBe(400);

    const history = (await list(f.admin, `?record=case&recordId=${f.kase.id}`)).entries;
    expect(history.map((e) => e.action).sort()).toEqual([
      'case.created',
      'case.updated',
      'note.created',
    ]);
    const clientHistory = (await list(f.admin, `?record=client&recordId=${f.client.id}`)).entries;
    expect(clientHistory.map((e) => e.action)).toEqual(['client.created']);

    // The Person filter lists current and former members.
    await f.admin.post(`/members/${lawyer.membershipId}/remove`, { reassignments: [] });
    const people = (await f.admin.get('/audit/people')).body.people as {
      userId: string;
      name: string;
    }[];
    expect(people.find((p) => p.userId === lawyerId)?.name).toBe('Bola Lawyer (former member)');
  });

  it('pages 50 at a time with no repeats and no gaps', async () => {
    const f = await h.newFirm();
    for (let i = 0; i < 60; i++)
      await f.admin.post('/clients', { type: 'INDIVIDUAL', name: `Client ${i}` });
    const total = await unscoped.auditLog.count({ where: { firmId: f.firm.id } });
    expect(total).toBeGreaterThan(AUDIT_PAGE_SIZE);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { entries: AuditEntry[]; nextCursor: string | null } = await list(
        f.admin,
        cursor ? `?cursor=${cursor}` : '',
      );
      expect(page.entries.length).toBeLessThanOrEqual(AUDIT_PAGE_SIZE);
      seen.push(...page.entries.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen.length).toBe(total);
    expect(new Set(seen).size).toBe(total);
    expect((await f.admin.get('/audit?cursor=not-a-cursor')).status).toBe(400);
  });

  it('nobody can edit or delete entries: no route, and the database refuses', async () => {
    const f = await h.newFirm();
    const one = (await list(f.admin)).entries[0]!;
    for (const method of ['put', 'patch', 'delete'] as const) {
      const res = await f.admin.send(method, `/audit/${one.id}`, { action: 'x' });
      expect([404, 405]).toContain(res.status);
    }
    await expect(
      unscoped.auditLog.update({ where: { id: one.id }, data: { action: 'tampered' } }),
    ).rejects.toThrow();
    await expect(unscoped.auditLog.delete({ where: { id: one.id } })).rejects.toThrow();
    expect((await unscoped.auditLog.findUniqueOrThrow({ where: { id: one.id } })).action).toBe(
      one.action,
    );
  });

  it('stays readable when the firm is read-only (trial ended)', async () => {
    const f = await h.newFirm();
    await unscoped.firm.update({
      where: { id: f.firm.id },
      data: { trialEndsAt: new Date(Date.now() - 1000) },
    });
    expect((await f.admin.get('/audit')).status).toBe(200);
  });
});
