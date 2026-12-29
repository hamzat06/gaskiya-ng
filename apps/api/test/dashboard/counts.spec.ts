// The dashboard's counts (30 Dec 2026): GET /hearings/counts and GET /cases/counts. Each count
// must equal what its list shows, with case access (a Lawyer counts only their cases) and firm
// isolation applied the same way.
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, lagosDateKey } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

const today = () => lagosDateKey();

async function addCase(c: Client, extra: object = {}) {
  const client = await c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  expect(client.status, JSON.stringify(client.body)).toBe(201);
  const res = await c.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

async function addHearing(c: Client, caseId: string, date: string) {
  const res = await c.post(`/cases/${caseId}/hearings`, { purpose: 'MENTION', date, time: '09:00' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
}

/**
 * Case A (the Lawyer's): today, in 3 days, 2 days ago with no outcome.
 * Case B (Admin only): today, in 2 days, in 10 days, yesterday with no outcome.
 * Cases C (the Lawyer's) and D (Admin only): no hearings, so they need a date.
 */
async function firmWithHearings() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const outsider = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Unassigned');
  const a = await addCase(f.admin, { assigneeIds: [lawyer.membershipId] });
  const b = await addCase(f.admin);
  await addCase(f.admin, { assigneeIds: [lawyer.membershipId] });
  await addCase(f.admin);
  for (const d of [0, 3, -2]) await addHearing(f.admin, a.id, addDays(today(), d));
  for (const d of [0, 2, 10, -1]) await addHearing(f.admin, b.id, addDays(today(), d));
  return { ...f, lawyer: lawyer.person, outsider: outsider.person };
}

/** What the lists themselves show, counted page by page. */
async function listed(c: Client) {
  const all = async (path: string, key: 'hearings' | 'cases') => {
    let n = 0;
    for (let page = 1; ; page++) {
      const r = await c.get(`${path}&page=${page}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      n += r.body[key].length;
      if (!r.body.hasMore) return n;
    }
  };
  return {
    today: await all('/hearings?view=upcoming&days=1&openCases=true', 'hearings'),
    next7Days: await all('/hearings?view=upcoming&days=7&openCases=true', 'hearings'),
    missing: await all('/hearings?view=missing&openCases=true', 'hearings'),
    needsDate: await all('/cases?sort=needs-date', 'cases'),
  };
}

async function counts(c: Client) {
  const hearings = await c.get('/hearings/counts');
  const cases = await c.get('/cases/counts');
  expect(hearings.status, JSON.stringify(hearings.body)).toBe(200);
  expect(cases.status, JSON.stringify(cases.body)).toBe(200);
  return { ...hearings.body, ...cases.body };
}

describe('Dashboard counts', () => {
  it('an Admin counts the whole firm, and each count equals its list', async () => {
    const { admin } = await firmWithHearings();
    const got = await counts(admin);
    expect(got).toEqual({ today: 2, next7Days: 4, missing: 2, needsDate: 2 });
    expect(got).toEqual(await listed(admin));
  });

  it('a Lawyer counts only the cases they are assigned to', async () => {
    const { lawyer } = await firmWithHearings();
    const got = await counts(lawyer);
    expect(got).toEqual({ today: 1, next7Days: 2, missing: 1, needsDate: 1 });
    expect(got).toEqual(await listed(lawyer));
  });

  it('an unassigned Lawyer counts nothing', async () => {
    const { outsider } = await firmWithHearings();
    expect(await counts(outsider)).toEqual({ today: 0, next7Days: 0, missing: 0, needsDate: 0 });
  });

  it("another firm's Admin counts nothing of this firm's", async () => {
    await firmWithHearings();
    const other = await h.newFirm();
    expect(await counts(other.admin)).toEqual({
      today: 0,
      next7Days: 0,
      missing: 0,
      needsDate: 0,
    });
  });

  it('a recorded outcome leaves "missing", and a hearing ahead takes a case off "needs a date"', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    await addHearing(f.admin, kase.id, addDays(today(), -1));
    expect(await counts(f.admin)).toMatchObject({ missing: 1, needsDate: 1 });
    const past = (await f.admin.get('/hearings?view=missing')).body.hearings[0];
    const done = await f.admin.post(`/hearings/${past.id}/outcome`, { outcome: 'Adjourned' });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    await addHearing(f.admin, kase.id, addDays(today(), 5));
    expect(await counts(f.admin)).toMatchObject({ missing: 0, needsDate: 0, next7Days: 1 });
  });
});
