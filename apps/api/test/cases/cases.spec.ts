import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { startOfLagosToday } from '../../src/cases/case-access.js';
import { TrashService } from '../../src/cases/trash.service.js';
import { configureApp } from '../../src/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { redisPrefix } from '../../src/config/env.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let court: { id: string };
let court2: { id: string };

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
  court = await unscoped.court.create({
    data: {
      state: 'Lagos',
      courtType: 'HIGH_COURT',
      division: 'Ikeja',
      name: 'High Court of Lagos State, Ikeja',
    },
  });
  court2 = await unscoped.court.create({
    data: {
      state: 'FCT',
      courtType: 'FEDERAL_HIGH_COURT',
      division: 'Abuja',
      name: 'Federal High Court, Abuja',
    },
  });
});

afterAll(async () => {
  await app?.close();
});

async function addClient(c: Client, name = `Client ${uniq('c')}`, extra: object = {}) {
  const res = await c.post('/clients', { type: 'INDIVIDUAL', name, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; name: string };
}

async function addCase(c: Client, clientId: string, extra: object = {}) {
  const res = await c.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId,
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as {
    id: string;
    title: string;
    assignees: { membershipId: string; name: string }[];
  };
}

async function hearing(firmId: string, caseId: string, inDays: number) {
  const at = new Date(Date.now() + inDays * 864e5);
  await unscoped.hearing.create({
    data: {
      firmId,
      caseId,
      date: at,
      startsAt: at,
      purpose: 'MENTION',
      createdByName: 'Ada Admin',
    },
  });
}

const ids = (res: { body: { cases?: { id: string }[]; clients?: { id: string }[] } }) =>
  (res.body.cases ?? res.body.clients ?? []).map((x) => x.id);

// ───────────────────────────── Clients ─────────────────────────────

describe('Clients', () => {
  it('individual or corporate, with name, phone (+234…), email, address, notes', async () => {
    const { admin, firm } = await h.newFirm();
    const res = await admin.post('/clients', {
      type: 'CORPORATE',
      name: '  Zenith Holdings Ltd ',
      phone: '0803 123 4567',
      email: 'Legal@Zenith.ng',
      address: '1 Marina, Lagos',
      notes: 'Referred by Mr Okafor',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      type: 'CORPORATE',
      name: 'Zenith Holdings Ltd',
      phone: '+2348031234567',
      email: 'legal@zenith.ng',
      address: '1 Marina, Lagos',
      notes: 'Referred by Mr Okafor',
      cases: [],
    });
    const row = await unscoped.client.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row).toMatchObject({ firmId: firm.id, nameNorm: 'ZENITHHOLDINGSLTD' });

    const blank = await admin.post('/clients', {
      type: 'INDIVIDUAL',
      name: 'Chidi Eze',
      phone: '',
      email: '',
    });
    expect(blank.status).toBe(201);
    expect(blank.body).toMatchObject({ phone: null, email: null, address: null, notes: null });

    const bad = await admin.post('/clients', {
      type: 'INDIVIDUAL',
      name: 'X',
      phone: '12',
      email: 'nope',
    });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['email', 'name', 'phone']);
  });

  it('view, edit, search by name or phone', async () => {
    const { admin } = await h.newFirm();
    const ngozi = await addClient(admin, 'Ngozi Okonjo', { phone: '0803 555 1212' });
    await addClient(admin, 'Tunde Bakare', { phone: '+234 909 111 2222' });

    expect((await admin.get(`/clients/${ngozi.id}`)).body.name).toBe('Ngozi Okonjo');
    const put = await admin.put(`/clients/${ngozi.id}`, {
      type: 'INDIVIDUAL',
      name: 'Ngozi Okonjo-Iweala',
      phone: '08035551212',
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body).toMatchObject({ name: 'Ngozi Okonjo-Iweala', phone: '+2348035551212' });

    for (const q of ['ngozi', 'OKONJO IWEALA', 'okonjo-iw', '0803 555', '+234803555', '8035551212'])
      expect(ids(await admin.get(`/clients?q=${encodeURIComponent(q)}`)), q).toEqual([ngozi.id]);
    expect(ids(await admin.get('/clients?q=0909'))).toHaveLength(1);
    expect(ids(await admin.get('/clients?q=zzz'))).toEqual([]);
    expect(ids(await admin.get('/clients'))).toHaveLength(2);
  });

  it('pages of 50', async () => {
    const { admin, firm } = await h.newFirm();
    await unscoped.client.createMany({
      data: Array.from({ length: 51 }, (_, i) => ({
        firmId: firm.id,
        type: 'INDIVIDUAL' as const,
        name: `Person ${String(i).padStart(2, '0')}`,
        nameNorm: `PERSON${i}`,
      })),
    });
    const p1 = await admin.get('/clients');
    expect(p1.body.clients).toHaveLength(50);
    expect(p1.body.hasMore).toBe(true);
    const p2 = await admin.get('/clients?page=2');
    expect(p2.body.clients).toHaveLength(1);
    expect(p2.body.hasMore).toBe(false);
  });

  it("a client's page lists their cases; trash is Admin-only and refused while they have cases", async () => {
    const { admin, slug } = await h.newFirm();
    const { person: lawyer } = await h.join(admin, slug, 'LAWYER');
    const client = await addClient(admin);
    const kase = await addCase(admin, client.id);

    expect(
      (await admin.get(`/clients/${client.id}`)).body.cases.map((c: { id: string }) => c.id),
    ).toEqual([kase.id]);
    expect((await admin.get('/clients')).body.clients[0].caseCount).toBe(1);

    expect((await lawyer.delete(`/clients/${client.id}`)).status).toBe(403);
    const refused = await admin.delete(`/clients/${client.id}`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toMatch(/1 case/);

    expect((await admin.delete(`/cases/${kase.id}`)).status).toBe(204);
    expect((await admin.delete(`/clients/${client.id}`)).status).toBe(204);
    expect((await admin.get(`/clients/${client.id}`)).status).toBe(404);
    expect(ids(await admin.get('/clients'))).toEqual([]);
    const put = await admin.put(`/clients/${client.id}`, { type: 'INDIVIDUAL', name: 'Again' });
    expect(put.status).toBe(404);
    // A trashed client can't get new cases.
    const r = await admin.post('/cases', {
      title: 'New v Old',
      caseType: 'CIVIL',
      clientId: client.id,
    });
    expect(r.status).toBe(400);
    expect(r.body.error.fields.clientId).toBeDefined();
  });

  it('clients are visible to every role; case counts only include cases the person may see', async () => {
    const { admin, slug } = await h.newFirm();
    const { person: staff } = await h.join(admin, slug, 'STAFF', 'Sade Staff');
    const client = await addClient(admin);
    const hidden = await addCase(admin, client.id);
    expect(ids(await staff.get('/clients'))).toEqual([client.id]);
    expect((await staff.get('/clients')).body.clients[0].caseCount).toBe(0);
    const page = await staff.get(`/clients/${client.id}`);
    expect(page.status).toBe(200);
    expect(page.body.cases).toEqual([]);
    expect(JSON.stringify(page.body)).not.toContain(hidden.id);
    // Staff can create and edit clients.
    const mine = await addClient(staff, 'Kemi Staffclient');
    const put = await staff.put(`/clients/${mine.id}`, { type: 'INDIVIDUAL', name: 'Kemi A' });
    expect(put.status).toBe(200);
  });
});

// ───────────────────────────── Cases ─────────────────────────────

describe('Cases', () => {
  it('title, suit number, type, status, court, judge, parties, client and assigned lawyers', async () => {
    const { admin, slug, firm } = await h.newFirm();
    const { membershipId: lawyerId } = await h.join(admin, slug, 'LAWYER', 'Bola Lawyer');
    const client = await addClient(admin, 'Adeyemi Holdings');
    const judge = await admin.post(`/courts/${court.id}/judges`, {
      name: 'Hon. Justice A. O. Ogunbanjo',
    });
    expect(judge.status).toBe(201);

    const res = await admin.post('/cases', {
      title: 'Adeyemi Holdings v. Okafor',
      suitNumber: 'LD/1234/2025',
      caseType: 'LAND_PROPERTY',
      status: 'PENDING',
      clientId: client.id,
      courtId: court.id,
      judgeId: judge.body.id,
      parties: [
        { name: 'Adeyemi Holdings Ltd', role: 'CLAIMANT' },
        { name: 'Emeka Okafor', role: 'DEFENDANT' },
      ],
      assigneeIds: [lawyerId],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      title: 'Adeyemi Holdings v. Okafor',
      suitNumber: 'LD/1234/2025',
      caseType: 'LAND_PROPERTY',
      status: 'PENDING',
      client: { id: client.id, name: 'Adeyemi Holdings' },
      court: { id: court.id, state: 'Lagos', courtType: 'HIGH_COURT', division: 'Ikeja' },
      judge: { id: judge.body.id, name: 'Hon. Justice A. O. Ogunbanjo' },
      parties: [
        { name: 'Adeyemi Holdings Ltd', role: 'CLAIMANT' },
        { name: 'Emeka Okafor', role: 'DEFENDANT' },
      ],
      assignees: [{ membershipId: lawyerId, name: 'Bola Lawyer' }],
      nextHearingAt: null,
      createdByName: 'Ada Admin',
    });
    const row = await unscoped.case.findUniqueOrThrow({
      where: { id: res.body.id },
      include: { parties: true },
    });
    expect(row).toMatchObject({ firmId: firm.id, suitNumberNorm: 'LD12342025' });
    expect(row.parties.map((p) => p.nameNorm).sort()).toEqual([
      'ADEYEMIHOLDINGSLTD',
      'EMEKAOKAFOR',
    ]);

    // Edit replaces the details and parties.
    const put = await admin.put(`/cases/${res.body.id}`, {
      title: 'Adeyemi Holdings v. Okafor & Anor',
      suitNumber: 'LD/1234/2025',
      caseType: 'OTHER',
      caseTypeDetail: 'Injunction',
      status: 'ADJOURNED',
      clientId: client.id,
      courtId: null,
      parties: [{ name: 'Emeka Okafor', role: 'RESPONDENT' }],
    });
    expect(put.status, JSON.stringify(put.body)).toBe(200);
    expect(put.body).toMatchObject({
      status: 'ADJOURNED',
      caseType: 'OTHER',
      caseTypeDetail: 'Injunction',
      court: null,
      judge: null,
      parties: [{ name: 'Emeka Okafor', role: 'RESPONDENT' }],
      assignees: [{ membershipId: lawyerId }],
    });
  });

  it('validation: OTHER needs a detail; a judge needs a court and must sit in it', async () => {
    const { admin } = await h.newFirm();
    const client = await addClient(admin);
    const judge = (await admin.post(`/courts/${court.id}/judges`, { name: 'Justice Bello' })).body;
    const base = { title: 'A v B', caseType: 'CIVIL', clientId: client.id };
    let r = await admin.post('/cases', { ...base, caseType: 'OTHER' });
    expect(r.body.error.fields.caseTypeDetail).toBeDefined();
    r = await admin.post('/cases', { ...base, judgeId: judge.id });
    expect(r.body.error.fields.judgeId).toBeDefined();
    r = await admin.post('/cases', { ...base, courtId: court2.id, judgeId: judge.id });
    expect(r.status).toBe(400);
    expect(r.body.error.fields.judgeId).toBeDefined();
    r = await admin.post('/cases', { ...base, courtId: '0190e4a0-0000-7000-8000-000000000000' });
    expect(r.body.error.fields.courtId).toBeDefined();
  });

  it("a Lawyer who can't see the case holding a suit number is told to ask an Admin, nothing more", async () => {
    const { admin, slug } = await h.newFirm();
    const lawyer = await h.join(admin, slug, 'LAWYER');
    const client = await addClient(admin);
    const hidden = await addCase(admin, client.id, { suitNumber: 'LD/77/2026' });
    const mine = await addCase(admin, client.id, {
      suitNumber: 'LD/78/2026',
      assigneeIds: [lawyer.membershipId],
    });
    const post = (suitNumber: string) =>
      lawyer.person.post('/cases', {
        title: 'A v B',
        caseType: 'CIVIL',
        clientId: client.id,
        suitNumber,
      });

    const r = await post('LD/77/2026');
    expect(r.status).toBe(409);
    expect(r.body.error.fields.suitNumber).toEqual([
      'This suit number is already in use in your firm. Ask an Admin to check.',
    ]);
    // Their own case: the usual message.
    expect((await post('LD/78/2026')).body.error.fields.suitNumber[0]).toMatch(
      /already has this suit number/,
    );
    // In trash: they aren't told it's in trash.
    expect((await admin.delete(`/cases/${hidden.id}`)).status).toBe(204);
    expect((await post('LD/77/2026')).body.error.fields.suitNumber[0]).toMatch(/Ask an Admin/);
    expect(mine).toBeDefined();
  });

  it('suit numbers are unique per firm in cleaned-up form', async () => {
    const { admin } = await h.newFirm();
    const other = await h.newFirm();
    const client = await addClient(admin);
    const first = await addCase(admin, client.id, { suitNumber: 'LD/1234/2025' });

    for (const s of ['ld 1234 2025', 'LD-1234-2025', ' ld/1234/2025 ']) {
      const r = await admin.post('/cases', {
        title: 'Dup v Dup',
        caseType: 'CIVIL',
        clientId: client.id,
        suitNumber: s,
      });
      expect(r.status, s).toBe(409);
      expect(r.body.error.fields.suitNumber[0]).toMatch(/already has this suit number/);
    }
    // Another firm may use the same number.
    const otherClient = await addClient(other.admin);
    await addCase(other.admin, otherClient.id, { suitNumber: 'LD/1234/2025' });

    // Editing another case onto the number is refused; re-saving the same case is fine.
    const second = await addCase(admin, client.id, { suitNumber: 'FHC/L/CS/9/2026' });
    const put = (id: string, suitNumber: string) =>
      admin.put(`/cases/${id}`, {
        title: 'T v T',
        caseType: 'CIVIL',
        clientId: client.id,
        suitNumber,
      });
    expect((await put(second.id, 'ld 1234 2025')).status).toBe(409);
    expect((await put(first.id, 'LD 1234 2025')).status).toBe(200);

    // A case in trash still holds its number, and the message says so.
    expect((await admin.delete(`/cases/${first.id}`)).status).toBe(204);
    const r = await admin.post('/cases', {
      title: 'X v Y',
      caseType: 'CIVIL',
      clientId: client.id,
      suitNumber: 'LD/1234/2025',
    });
    expect(r.status).toBe(409);
    expect(r.body.error.fields.suitNumber[0]).toMatch(/in trash/);

    // Cases without a suit number don't clash.
    await addCase(admin, client.id);
    await addCase(admin, client.id, { suitNumber: '' });
  });

  it('two people saving the same suit number at once: exactly one wins', async () => {
    const { admin, slug } = await h.newFirm();
    const { person: lawyer } = await h.join(admin, slug, 'LAWYER');
    const client = await addClient(admin);
    const body = {
      title: 'Race v Race',
      caseType: 'CIVIL',
      clientId: client.id,
      suitNumber: 'ID/77/2026',
    };
    const results = await Promise.all([
      admin.post('/cases', body),
      lawyer.post('/cases', body),
      admin.post('/cases', { ...body, suitNumber: 'id 77 2026' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('filter by status, court, assigned lawyer, client; sort by next hearing date', async () => {
    const { admin, slug, firm } = await h.newFirm();
    const { membershipId: bola } = await h.join(admin, slug, 'LAWYER', 'Bola Lawyer');
    const c1 = await addClient(admin, 'First Client');
    const c2 = await addClient(admin, 'Second Client');
    const a = await addCase(admin, c1.id, {
      status: 'ACTIVE',
      courtId: court.id,
      assigneeIds: [bola],
    });
    const b = await addCase(admin, c1.id, { status: 'CLOSED', courtId: court2.id });
    const c = await addCase(admin, c2.id, {
      status: 'ACTIVE',
      courtId: court.id,
      suitNumber: 'LD/55/2026',
    });
    const d = await addCase(admin, c2.id, { status: 'ADJOURNED' });

    const q = async (s: string) => ids(await admin.get(`/cases?${s}`)).sort();
    expect(await q('status=ACTIVE')).toEqual([a.id, c.id].sort());
    expect(await q(`courtId=${court.id}`)).toEqual([a.id, c.id].sort());
    expect(await q(`assigneeId=${bola}`)).toEqual([a.id]);
    expect(await q(`clientId=${c2.id}`)).toEqual([c.id, d.id].sort());
    expect(await q(`status=ACTIVE&clientId=${c2.id}`)).toEqual([c.id]);
    expect(await q('q=ld%2055')).toEqual([c.id]);
    expect((await admin.get('/cases?status=WON')).status).toBe(400);

    // Next hearing: soonest first, then cases with none. Past hearings don't count.
    await hearing(firm.id, b.id, 9);
    await hearing(firm.id, d.id, 2);
    await hearing(firm.id, d.id, 20);
    await hearing(firm.id, a.id, -3);
    const sorted = await admin.get('/cases');
    expect(ids(sorted).slice(0, 2)).toEqual([d.id, b.id]);
    expect(ids(sorted).slice(2).sort()).toEqual([a.id, c.id].sort());
    const first = sorted.body.cases[0];
    expect(new Date(first.nextHearingAt).getTime()).toBeGreaterThan(Date.now());
    expect(sorted.body.cases.find((x: { id: string }) => x.id === a.id).nextHearingAt).toBeNull();
    // Sort "recent" is by last change.
    expect(ids(await admin.get('/cases?sort=recent'))[0]).toBe(d.id);
  });

  it('a hearing earlier today still counts as the next hearing (Lagos day)', () => {
    // 23:30 UTC on 1 Jan is 00:30 on 2 Jan in Lagos: "today" starts at 23:00 UTC on 1 Jan.
    expect(startOfLagosToday(new Date('2027-01-01T23:30:00Z')).toISOString()).toBe(
      '2027-01-01T23:00:00.000Z',
    );
    expect(startOfLagosToday(new Date('2027-01-02T10:00:00Z')).toISOString()).toBe(
      '2027-01-01T23:00:00.000Z',
    );
  });

  it('next-hearing sort pages correctly across more than 50 cases', async () => {
    const { admin, firm } = await h.newFirm();
    const client = await addClient(admin);
    const made = await unscoped.case.createManyAndReturn({
      data: Array.from({ length: 55 }, (_, i) => ({
        firmId: firm.id,
        clientId: client.id,
        title: `Bulk ${i}`,
        caseType: 'CIVIL' as const,
      })),
    });
    // The last-created case gets the soonest hearing.
    await hearing(firm.id, made[54]!.id, 1);
    const p1 = await admin.get('/cases');
    expect(p1.body.cases).toHaveLength(50);
    expect(p1.body.hasMore).toBe(true);
    expect(p1.body.cases[0].id).toBe(made[54]!.id);
    const p2 = await admin.get('/cases?page=2');
    expect(p2.body.cases).toHaveLength(5);
    expect(p2.body.hasMore).toBe(false);
    expect(new Set([...ids(p1), ...ids(p2)]).size).toBe(55);
  });
  it('"Needs a date": open cases with no hearing from today on, longest waiting first, role-aware', async () => {
    const { admin, slug, firm } = await h.newFirm();
    const { person: lawyer, membershipId: bola } = await h.join(
      admin,
      slug,
      'LAWYER',
      'Bola Lawyer',
    );
    const cl = await addClient(admin);
    const recent = await addCase(admin, cl.id, { status: 'ADJOURNED', assigneeIds: [bola] });
    const old = await addCase(admin, cl.id, { status: 'ACTIVE' });
    const never = await addCase(admin, cl.id, { status: 'PENDING', assigneeIds: [bola] });
    const dated = await addCase(admin, cl.id, { status: 'ACTIVE', assigneeIds: [bola] });
    const closed = await addCase(admin, cl.id, { status: 'CLOSED' });
    await hearing(firm.id, recent.id, -2);
    await hearing(firm.id, old.id, -40);
    await hearing(firm.id, dated.id, -10);
    await hearing(firm.id, dated.id, 5);
    await hearing(firm.id, closed.id, -60);
    // A cancelled future hearing doesn't fix a date.
    const at = new Date(Date.now() + 3 * 864e5);
    await unscoped.hearing.create({
      data: {
        firmId: firm.id,
        caseId: recent.id,
        date: at,
        startsAt: at,
        purpose: 'MENTION',
        createdByName: 'Ada',
        cancelledAt: new Date(),
      },
    });
    // "never" was just added: it's waited since now, so it comes last.
    const res = await admin.get('/cases?sort=needs-date');
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([old.id, recent.id, never.id]);
    const byId = new Map(res.body.cases.map((c: { id: string }) => [c.id, c]));
    expect((byId.get(old.id) as { lastHearingAt: string }).lastHearingAt).not.toBeNull();
    expect((byId.get(never.id) as { lastHearingAt: string | null }).lastHearingAt).toBeNull();
    // A Lawyer sees only their own cases.
    expect(ids(await lawyer.get('/cases?sort=needs-date'))).toEqual([recent.id, never.id]);
  });

  it('dashboard hearing views can leave out closed cases (openCases)', async () => {
    const { admin, firm } = await h.newFirm();
    const cl = await addClient(admin);
    const open = await addCase(admin, cl.id, { status: 'ACTIVE' });
    const closed = await addCase(admin, cl.id, { status: 'CLOSED' });
    await hearing(firm.id, open.id, 1);
    await hearing(firm.id, closed.id, 1);
    await hearing(firm.id, closed.id, -2);
    const cases = (r: { body: { hearings: { case: { id: string } }[] } }) =>
      r.body.hearings.map((x) => x.case.id).sort();
    expect(cases(await admin.get('/hearings?view=upcoming&days=7'))).toEqual(
      [open.id, closed.id].sort(),
    );
    expect(cases(await admin.get('/hearings?view=upcoming&days=7&openCases=true'))).toEqual([
      open.id,
    ]);
    expect(cases(await admin.get('/hearings?view=missing'))).toEqual([closed.id]);
    expect(cases(await admin.get('/hearings?view=missing&openCases=true'))).toEqual([]);
  });
});

// ───────────────────────────── Case access ─────────────────────────────

describe('Case access: Lawyers and Staff see only assigned cases', () => {
  it('an unassigned Lawyer or Staff member cannot see a case anywhere', async () => {
    const { admin, slug, firm } = await h.newFirm();
    const { person: lawyer, membershipId: lawyerId } = await h.join(
      admin,
      slug,
      'LAWYER',
      'Bola Lawyer',
    );
    const { person: staff } = await h.join(admin, slug, 'STAFF', 'Sade Staff');
    const client = await addClient(admin);
    const mine = await addCase(admin, client.id, { assigneeIds: [lawyerId] });
    const hidden = await addCase(admin, client.id, { suitNumber: 'LD/9/2026' });
    await hearing(firm.id, hidden.id, 3);

    for (const [who, person] of [
      ['lawyer', lawyer],
      ['staff', staff],
    ] as const) {
      const list = await person.get('/cases');
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body), who).not.toContain(hidden.id);
      expect((await person.get(`/cases?q=LD%2F9`)).body.cases).toEqual([]);
      expect(
        (await person.get(`/cases?clientId=${client.id}`)).body.cases.map(
          (c: { id: string }) => c.id,
        ),
      ).not.toContain(hidden.id);
      expect((await person.get(`/cases/${hidden.id}`)).status, who).toBe(404);
      const put = await person.put(`/cases/${hidden.id}`, {
        title: 'Mine now',
        caseType: 'CIVIL',
        clientId: client.id,
      });
      expect(put.status, who).toBe(404);
      expect(JSON.stringify((await person.get(`/clients/${client.id}`)).body), who).not.toContain(
        hidden.id,
      );
    }
    expect(ids(await lawyer.get('/cases'))).toEqual([mine.id]);
    expect((await lawyer.get(`/cases/${mine.id}`)).status).toBe(200);
    expect((await staff.get('/cases')).body.cases).toEqual([]);

    // Assigning, trashing and restoring a hidden case all answer as if it didn't exist (or 403 by role).
    expect(
      (await lawyer.put(`/cases/${hidden.id}/assignees`, { membershipIds: [lawyerId] })).status,
    ).toBe(404);
    expect((await lawyer.delete(`/cases/${hidden.id}`)).status).toBe(403);
    // Unchanged.
    expect(await unscoped.case.findUniqueOrThrow({ where: { id: hidden.id } })).toMatchObject({
      title: hidden.title,
    });
    expect(await unscoped.caseAssignment.count({ where: { caseId: hidden.id } })).toBe(0);
  });

  it('a Lawyer or Staff member who creates a case is assigned to it', async () => {
    const { admin, slug, adminMembershipId } = await h.newFirm();
    const { person: lawyer, membershipId: lawyerId } = await h.join(
      admin,
      slug,
      'LAWYER',
      'Bola Lawyer',
    );
    const { person: staff, membershipId: staffId } = await h.join(
      admin,
      slug,
      'STAFF',
      'Sade Staff',
    );
    const client = await addClient(admin);

    const byLawyer = await addCase(lawyer, client.id);
    expect(byLawyer.assignees.map((a) => a.membershipId)).toEqual([lawyerId]);
    const byStaff = await addCase(staff, client.id);
    expect(byStaff.assignees.map((a) => a.membershipId)).toEqual([staffId]);
    expect((await staff.get(`/cases/${byStaff.id}`)).status).toBe(200);
    // Admins choose, and may leave themselves off.
    const byAdmin = await addCase(admin, client.id, { assigneeIds: [] });
    expect(byAdmin.assignees).toEqual([]);
    const byAdmin2 = await addCase(admin, client.id, { assigneeIds: [adminMembershipId] });
    expect(byAdmin2.assignees.map((a) => a.membershipId)).toEqual([adminMembershipId]);
    // Staff can't assign anyone else.
    const r = await staff.post('/cases', {
      title: 'S v T',
      caseType: 'CIVIL',
      clientId: client.id,
      assigneeIds: [lawyerId],
    });
    expect(r.status).toBe(403);
  });

  it('Admins and Lawyers assign; Staff cannot; only active members can be assigned', async () => {
    const { admin, slug } = await h.newFirm();
    const { person: lawyer, membershipId: lawyerId } = await h.join(
      admin,
      slug,
      'LAWYER',
      'Bola Lawyer',
    );
    const { membershipId: lawyer2Id, person: lawyer2 } = await h.join(
      admin,
      slug,
      'LAWYER',
      'Chika Lawyer',
    );
    const { person: staff, membershipId: staffId } = await h.join(
      admin,
      slug,
      'STAFF',
      'Sade Staff',
    );
    const client = await addClient(admin);
    const kase = await addCase(lawyer, client.id);
    const assign = (c: Client, membershipIds: string[]) =>
      c.put(`/cases/${kase.id}/assignees`, { membershipIds });

    expect((await assign(lawyer, [lawyerId, lawyer2Id, staffId])).status).toBe(204);
    expect((await lawyer2.get(`/cases/${kase.id}`)).status).toBe(200);
    expect((await staff.get(`/cases/${kase.id}`)).status).toBe(200);
    expect((await assign(staff, [staffId])).status).toBe(403);

    // A former member can't be assigned.
    const removed = await admin.post(`/members/${lawyer2Id}/remove`, {
      reassignments: [{ caseId: kase.id, toMembershipId: lawyerId }],
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(204);
    const r = await assign(admin, [lawyerId, lawyer2Id]);
    expect(r.status).toBe(400);
    expect(r.body.error.fields.assigneeIds).toBeDefined();
    // Taking someone off removes their access.
    expect((await assign(admin, [lawyerId])).status).toBe(204);
    expect((await staff.get(`/cases/${kase.id}`)).status).toBe(404);
    const detail = await admin.get(`/cases/${kase.id}`);
    expect(detail.body.assignees.map((a: { membershipId: string }) => a.membershipId)).toEqual([
      lawyerId,
    ]);
  });

  it('assigning colleagues needs the Chambers plan or higher (the trial has everything)', async () => {
    const { admin, slug, firm, adminMembershipId } = await h.newFirm();
    const { membershipId: lawyerId } = await h.join(admin, slug, 'LAWYER');
    const client = await addClient(admin);
    const kase = await addCase(admin, client.id, { assigneeIds: [lawyerId] }); // trial: allowed
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { plan: 'SOLO', subscriptionStatus: 'ACTIVE' },
    });
    const r = await admin.put(`/cases/${kase.id}/assignees`, { membershipIds: [lawyerId] });
    expect(r.status).toBe(403);
    expect(r.body.error.message).toMatch(/Chambers plan/);
    const self = await admin.put(`/cases/${kase.id}/assignees`, {
      membershipIds: [adminMembershipId],
    });
    expect(self.status).toBe(204);
    await unscoped.firm.update({ where: { id: firm.id }, data: { plan: 'FIRM' } });
    expect(
      (await admin.put(`/cases/${kase.id}/assignees`, { membershipIds: [lawyerId] })).status,
    ).toBe(204);
  });

  it('the colleagues list is open to every role and has no emails', async () => {
    const { admin, slug } = await h.newFirm();
    const { person: staff, email } = await h.join(admin, slug, 'STAFF', 'Sade Staff');
    const res = await staff.get('/members/directory');
    expect(res.status).toBe(200);
    expect(res.body.members.map((m: { fullName: string }) => m.fullName).sort()).toEqual([
      'Ada Admin',
      'Sade Staff',
    ]);
    expect(JSON.stringify(res.body)).not.toContain('@');
    expect(JSON.stringify(res.body)).not.toContain(email);
    expect(res.body.members.find((m: { isYou: boolean }) => m.isYou).fullName).toBe('Sade Staff');
  });
});

// ───────────────────────────── Judges ─────────────────────────────

describe('Courts and judges', () => {
  it('lists courts; a judge a firm adds is visible only to that firm', async () => {
    const A = await h.newFirm();
    const B = await h.newFirm();
    const courts = await A.admin.get('/courts');
    expect(courts.body.courts.map((c: { id: string }) => c.id)).toEqual(
      expect.arrayContaining([court.id, court2.id]),
    );

    const shared = await unscoped.judge.create({
      data: { courtId: court.id, name: 'Justice Shared', nameNorm: 'JUSTICESHARED' },
    });
    const added = await A.admin.post(`/courts/${court.id}/judges`, {
      name: 'Justice  Adaeze  Nwosu',
    });
    expect(added.status).toBe(201);
    expect(added.body.addedByYourFirm).toBe(true);
    // Same name again (any spacing or case) returns the same judge.
    const again = await A.admin.post(`/courts/${court.id}/judges`, {
      name: 'justice adaeze nwosu',
    });
    expect(again.body.id).toBe(added.body.id);
    // The shared entry wins over a new copy.
    expect(
      (await A.admin.post(`/courts/${court.id}/judges`, { name: 'JUSTICE SHARED' })).body.id,
    ).toBe(shared.id);

    const aList = (await A.admin.get(`/courts/${court.id}/judges`)).body.judges.map(
      (j: { id: string }) => j.id,
    );
    expect(aList.sort()).toEqual([added.body.id, shared.id].sort());
    const bList = (await B.admin.get(`/courts/${court.id}/judges`)).body.judges.map(
      (j: { id: string }) => j.id,
    );
    expect(bList).toEqual([shared.id]);

    // B can add the same name for itself, and can't use A's judge on a case.
    const bAdded = await B.admin.post(`/courts/${court.id}/judges`, {
      name: 'Justice Adaeze Nwosu',
    });
    expect(bAdded.status).toBe(201);
    expect(bAdded.body.id).not.toBe(added.body.id);
    const client = await addClient(B.admin);
    const r = await B.admin.post('/cases', {
      title: 'B v C',
      caseType: 'CIVIL',
      clientId: client.id,
      courtId: court.id,
      judgeId: added.body.id,
    });
    expect(r.status).toBe(400);
    expect(r.body.error.fields.judgeId).toBeDefined();
    expect((await A.admin.get('/courts/0190e4a0-0000-7000-8000-000000000000/judges')).status).toBe(
      404,
    );
  });
});

// ───────────────────────────── Firm isolation ─────────────────────────────

describe('Firm isolation: firm B never reads, changes or searches firm A', () => {
  it('clients, cases, parties, assignments and trash', async () => {
    const A = await h.newFirm();
    const B = await h.newFirm();
    const { membershipId: aLawyer } = await h.join(A.admin, A.slug, 'LAWYER');
    const aClient = await addClient(A.admin, 'Secret Client', { phone: '0803 777 8888' });
    const aCase = await addCase(A.admin, aClient.id, {
      suitNumber: 'LD/SECRET/1',
      parties: [{ name: 'Secret Party', role: 'CLAIMANT' }],
      assigneeIds: [aLawyer],
    });
    const aTrashed = await addCase(A.admin, aClient.id);
    await A.admin.delete(`/cases/${aTrashed.id}`);

    const b = B.admin;
    const bClient = await addClient(b, 'B Client');
    expect((await b.get(`/clients/${aClient.id}`)).status).toBe(404);
    expect((await b.get(`/cases/${aCase.id}`)).status).toBe(404);
    for (const q of ['Secret', '0803 777', 'SECRET'])
      expect(
        JSON.stringify((await b.get(`/clients?q=${encodeURIComponent(q)}`)).body),
      ).not.toContain(aClient.id);
    expect((await b.get('/cases?q=SECRET')).body.cases).toEqual([]);
    expect((await b.get(`/cases?clientId=${aClient.id}`)).body.cases).toEqual([]);
    expect((await b.get(`/cases?assigneeId=${aLawyer}`)).body.cases).toEqual([]);

    // Changes.
    const put = (path: string, body: object) => b.put(path, body);
    expect(
      (await put(`/clients/${aClient.id}`, { type: 'INDIVIDUAL', name: 'Hijacked' })).status,
    ).toBe(404);
    expect(
      (
        await put(`/cases/${aCase.id}`, {
          title: 'Hijacked',
          caseType: 'CIVIL',
          clientId: bClient.id,
        })
      ).status,
    ).toBe(404);
    expect(
      (await put(`/cases/${aCase.id}/assignees`, { membershipIds: [B.adminMembershipId] })).status,
    ).toBe(404);
    expect((await b.delete(`/cases/${aCase.id}`)).status).toBe(404);
    expect((await b.delete(`/clients/${aClient.id}`)).status).toBe(404);
    expect((await b.post(`/trash/cases/${aTrashed.id}/restore`)).status).toBe(404);
    expect(JSON.stringify((await b.get('/trash')).body)).not.toContain(aTrashed.id);

    // Using A's ids inside B's writes.
    let r = await b.post('/cases', { title: 'X v Y', caseType: 'CIVIL', clientId: aClient.id });
    expect(r.status).toBe(400);
    r = await b.post('/cases', {
      title: 'X v Y',
      caseType: 'CIVIL',
      clientId: bClient.id,
      assigneeIds: [aLawyer],
    });
    expect(r.status).toBe(400);
    const bCase = await addCase(b, bClient.id);
    expect(
      (await put(`/cases/${bCase.id}`, { title: 'X v Y', caseType: 'CIVIL', clientId: aClient.id }))
        .status,
    ).toBe(400);
    expect((await put(`/cases/${bCase.id}/assignees`, { membershipIds: [aLawyer] })).status).toBe(
      400,
    );
    expect(JSON.stringify((await b.get('/members/directory')).body)).not.toContain(aLawyer);

    // A's data is untouched.
    const row = await unscoped.case.findUniqueOrThrow({
      where: { id: aCase.id },
      include: { parties: true, assignments: true },
    });
    expect(row).toMatchObject({ title: aCase.title, deletedAt: null, clientId: aClient.id });
    expect(row.parties.map((p) => p.name)).toEqual(['Secret Party']);
    expect(row.assignments.map((x) => x.membershipId)).toEqual([aLawyer]);
    expect((await unscoped.client.findUniqueOrThrow({ where: { id: aClient.id } })).name).toBe(
      'Secret Client',
    );
  });
});

// ───────────────────────────── Trash ─────────────────────────────

describe('Trash', () => {
  it('Admins see and restore; restoring a case brings its client back; others get 403', async () => {
    const { admin, slug } = await h.newFirm();
    const { person: lawyer, membershipId: lawyerId } = await h.join(admin, slug, 'LAWYER');
    const client = await addClient(admin, 'Gone Client');
    const kase = await addCase(admin, client.id, {
      suitNumber: 'LD/1/2026',
      assigneeIds: [lawyerId],
    });
    expect((await lawyer.delete(`/cases/${kase.id}`)).status).toBe(403);
    expect((await admin.delete(`/cases/${kase.id}`)).status).toBe(204);
    expect((await admin.delete(`/cases/${kase.id}`)).status).toBe(404);
    expect((await admin.delete(`/clients/${client.id}`)).status).toBe(204);

    // Gone from every list, including for the assigned Lawyer.
    expect(ids(await admin.get('/cases'))).toEqual([]);
    expect(ids(await lawyer.get('/cases'))).toEqual([]);
    expect((await lawyer.get(`/cases/${kase.id}`)).status).toBe(404);

    expect((await lawyer.get('/trash')).status).toBe(403);
    expect((await lawyer.post(`/trash/cases/${kase.id}/restore`)).status).toBe(403);
    const trash = await admin.get('/trash');
    expect(trash.status).toBe(200);
    expect(trash.body.cases).toEqual([
      expect.objectContaining({ id: kase.id, detail: 'LD/1/2026', deletedByName: 'Ada Admin' }),
    ]);
    expect(trash.body.clients).toEqual([
      expect.objectContaining({ id: client.id, name: 'Gone Client' }),
    ]);
    const days =
      (Date.parse(trash.body.cases[0].purgeOn) - Date.parse(trash.body.cases[0].deletedAt)) / 864e5;
    expect(days).toBe(30);

    expect((await admin.post(`/trash/cases/${kase.id}/restore`)).status).toBe(204);
    expect((await admin.get(`/clients/${client.id}`)).status).toBe(200);
    expect((await lawyer.get(`/cases/${kase.id}`)).status).toBe(200); // assignments survive the trash
    expect((await admin.get('/trash')).body).toEqual({
      clients: [],
      cases: [],
      documents: [],
      invoices: [],
      documentBytes: 0,
      caseFileBytes: 0,
    });
    expect((await admin.post(`/trash/cases/${kase.id}/restore`)).status).toBe(404);

    // Clients restore on their own.
    const lone = await addClient(admin, 'Lone');
    await admin.delete(`/clients/${lone.id}`);
    expect((await admin.post(`/trash/clients/${lone.id}/restore`)).status).toBe(204);
    expect(ids(await admin.get('/clients?q=lone'))).toEqual([lone.id]);
  });

  it('the daily job deletes what has been in trash 30 days, and only that', async () => {
    const { admin, firm } = await h.newFirm();
    const other = await h.newFirm();
    const purge = () => app.get(TrashService).purge();
    const ago = (days: number) => new Date(Date.now() - days * 864e5);

    const oldClient = await addClient(admin, 'Old Client');
    const oldCase = await addCase(admin, oldClient.id);
    const recentCase = await addCase(admin, (await addClient(admin, 'Keep')).id);
    const keptClient = await addClient(admin, 'Has a restored case');
    const keptCase = await addCase(admin, keptClient.id);
    const otherClient = await addClient(other.admin, 'Other firm old');
    await hearing(firm.id, oldCase.id, -40);
    const invoice = (caseId: string, clientId: string, firmId = firm.id) =>
      unscoped.invoice.create({
        data: {
          firmId,
          clientId,
          caseId,
          number: `T-${caseId}`,
          status: 'SENT',
          issueDate: new Date(),
          dueDate: new Date(),
          createdByName: 'Test',
        },
      });
    const kept = await invoice(oldCase.id, keptClient.id);
    // An invoice can only point at a case in its own firm (composite key).
    await expect(invoice(oldCase.id, otherClient.id, other.firm.id)).rejects.toThrow();

    await unscoped.case.update({ where: { id: oldCase.id }, data: { deletedAt: ago(31) } });
    await unscoped.client.update({ where: { id: oldClient.id }, data: { deletedAt: ago(31) } });
    await unscoped.case.update({ where: { id: recentCase.id }, data: { deletedAt: ago(29) } });
    await unscoped.client.update({ where: { id: keptClient.id }, data: { deletedAt: ago(31) } }); // its case is live
    await unscoped.client.update({ where: { id: otherClient.id }, data: { deletedAt: ago(31) } });

    const first = await purge();
    expect(first.cases).toBe(1);
    expect(first.clients).toBe(2); // oldClient and the other firm's client
    expect(await unscoped.case.findUnique({ where: { id: oldCase.id } })).toBeNull();
    expect(await unscoped.hearing.count({ where: { caseId: oldCase.id } })).toBe(0);
    expect(await unscoped.client.findUnique({ where: { id: oldClient.id } })).toBeNull();
    expect(await unscoped.client.findUnique({ where: { id: otherClient.id } })).toBeNull();
    expect(await unscoped.case.findUnique({ where: { id: recentCase.id } })).not.toBeNull();
    expect(await unscoped.client.findUnique({ where: { id: keptClient.id } })).not.toBeNull();
    expect(await unscoped.case.findUnique({ where: { id: keptCase.id } })).not.toBeNull();
    // The invoice outlives its case, unlinked.
    expect((await unscoped.invoice.findUnique({ where: { id: kept.id } }))?.caseId).toBeNull();

    // Idempotent.
    expect(await purge()).toEqual({ cases: 0, clients: 0, documents: 0, invoices: 0 });
  });
});
