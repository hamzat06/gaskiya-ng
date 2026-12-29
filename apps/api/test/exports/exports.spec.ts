import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { ExportsProcessor } from '../../src/exports/exports.processor.js';
import { ExportsService } from '../../src/exports/exports.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
  // The tests build each export themselves. The queue's worker is closed, not paused: a paused
  // worker still takes the job its waiting fetch returns.
  await app.get(ExportsProcessor).worker.close();
});

afterAll(async () => {
  await app?.close();
});

type Firm = Awaited<ReturnType<typeof h.newFirm>>;

/** Asks for an export, builds it, downloads it through its link: the workbook. */
async function exportAs(c: Client, body: object) {
  const res = await c.post('/exports', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await app.get(ExportsService).runBuild(res.body.id);
  const done = (await c.get(`/exports/${res.body.id}`)).body;
  return { id: res.body.id as string, done };
}

async function download(c: Client, id: string) {
  const link = await c.post(`/exports/${id}/link`);
  expect(link.status, JSON.stringify(link.body)).toBe(201);
  // The link alone is the permission: no cookies.
  const file = await new Client(app).download(link.body.path);
  expect(file.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(file.body as unknown as ArrayBuffer);
  return { wb, path: link.body.path as string, file };
}

const column = (ws: ExcelJS.Worksheet, header: string) => {
  let col = 0;
  ws.getRow(1).eachCell((c, i) => {
    if (c.value === header) col = i;
  });
  expect(col, `no column ${header}`).toBeGreaterThan(0);
  const out: unknown[] = [];
  ws.eachRow((r, n) => {
    if (n > 1) out.push(r.getCell(col).value);
  });
  return out;
};

const allText = (wb: ExcelJS.Workbook) => {
  const out: string[] = [];
  wb.eachSheet((ws) => ws.eachRow((r) => r.eachCell((c) => out.push(String(c.value)))));
  return out.join('\n');
};

async function seedCases(f: Firm, n: number, prefix: string, assignTo: string[]) {
  const client = await unscoped.client.create({
    data: {
      firmId: f.firm.id,
      type: 'INDIVIDUAL',
      name: `${prefix} Client`,
      nameNorm: `${prefix} client`.toUpperCase(),
    },
  });
  const rows = Array.from({ length: n }, (_, i) => ({
    id: crypto.randomUUID(),
    firmId: f.firm.id,
    clientId: client.id,
    title: `${prefix} v. Party ${i + 1}`,
    caseType: 'CIVIL' as const,
  }));
  await unscoped.case.createMany({ data: rows });
  await unscoped.caseAssignment.createMany({
    data: rows.flatMap((r) =>
      assignTo.map((membershipId) => ({ firmId: f.firm.id, caseId: r.id, membershipId })),
    ),
  });
  return { client, caseIds: rows.map((r) => r.id) };
}

describe('who may export what', () => {
  it('every role exports cases and hearings; clients are Admins’, unless they let Lawyers', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Chidi Lawyer');
    const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');

    expect((await f.admin.get('/exports/access')).body).toEqual({
      clients: true,
      cases: true,
      hearings: true,
      invoices: true,
      everything: true,
      lawyersExportClients: false,
    });
    expect((await lawyer.person.get('/exports/access')).body).toMatchObject({
      clients: false,
      cases: true,
      hearings: true,
      invoices: true,
      everything: false,
    });
    expect((await staff.person.get('/exports/access')).body).toMatchObject({
      clients: false,
      cases: true,
      hearings: true,
      invoices: false,
      everything: false,
    });

    const refused = await lawyer.person.post('/exports', { kind: 'CLIENTS' });
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toMatch(/An Admin can let Lawyers do it/);
    expect((await lawyer.person.post('/exports', { kind: 'EVERYTHING' })).status).toBe(403);
    expect((await staff.person.post('/exports', { kind: 'INVOICES' })).status).toBe(403);

    // The Admin setting, audited; only Admins change it.
    expect(
      (await lawyer.person.put('/exports/settings', { lawyersExportClients: true })).status,
    ).toBe(403);
    const on = await f.admin.put('/exports/settings', { lawyersExportClients: true });
    expect(on.status).toBe(200);
    expect(on.body.lawyersExportClients).toBe(true);
    expect((await lawyer.person.get('/exports/access')).body.clients).toBe(true);
    expect((await staff.person.get('/exports/access')).body.clients).toBe(false);
    const audit = await unscoped.auditLog.findMany({
      where: { firmId: f.firm.id, action: { startsWith: 'firm.lawyers_export' } },
    });
    expect(audit.map((a) => a.action)).toEqual(['firm.lawyers_export_clients_on']);

    // Staff with billing access may export invoices.
    await unscoped.membership.update({
      where: { id: staff.membershipId },
      data: { billingAccess: true },
    });
    expect((await staff.person.get('/exports/access')).body.invoices).toBe(true);
  });

  it('the setting can be turned off again, and a queued client export then stops', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    await f.admin.put('/exports/settings', { lawyersExportClients: true });
    const res = await lawyer.person.post('/exports', { kind: 'CLIENTS' });
    expect(res.status).toBe(201);
    await f.admin.put('/exports/settings', { lawyersExportClients: false });
    await app.get(ExportsService).runBuild(res.body.id);
    expect((await lawyer.person.get(`/exports/${res.body.id}`)).body).toMatchObject({
      status: 'FAILED',
      error: 'Your role can’t export this list.',
    });
  });
});

describe('list exports', () => {
  it('cases: only the cases the person can see, as the list is filtered; Admins told past 50 rows', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Ada Okafor');
    await seedCases(f, 55, 'Lagos', [lawyer.membershipId]);
    await seedCases(f, 3, 'Hidden', [f.adminMembershipId]);

    const { id, done } = await exportAs(lawyer.person, { kind: 'CASES' });
    expect(done).toMatchObject({ status: 'READY', progress: 100, rowCount: 55 });
    expect(done.fileName).toMatch(/ - Cases - \d+ \w+ \d{4}\.xlsx$/);
    const { wb } = await download(lawyer.person, id);
    const titles = column(wb.getWorksheet('Cases')!, 'Case title') as string[];
    expect(titles).toHaveLength(55);
    expect(titles.some((t) => t.startsWith('Hidden'))).toBe(false);
    expect(column(wb.getWorksheet('Cases')!, 'Assigned to')[0]).toBe('Ada Okafor');

    // The Admins hear about it: who, how many, nothing else.
    const mail = app
      .get(EmailService)
      .outbox.find((m) => m.to === f.adminEmail && m.template === 'exports.notice');
    expect(mail?.subject).toBe(`Ada Okafor exported 55 cases from ${f.firm.name}`);
    expect(mail?.text).not.toMatch(/Lagos v\./);

    // Filtered as on screen: only the matching rows, and no email under 50.
    await unscoped.dataExport.update({ where: { id }, data: { status: 'EXPIRED' } });
    const before = app.get(EmailService).outbox.length;
    const narrow = await exportAs(lawyer.person, { kind: 'CASES', filters: { q: 'Party 1' } });
    expect(narrow.done.rowCount).toBe(11); // 1, 10–19
    expect(app.get(EmailService).outbox.length).toBe(before);

    // Audited: asked for and downloaded, with the kind and rows only.
    const audit = await unscoped.auditLog.findMany({
      where: { firmId: f.firm.id, entity: 'export' },
      orderBy: { createdAt: 'asc' },
    });
    expect(audit.map((a) => [a.action, a.changes])).toEqual([
      ['export.requested', { kind: 'CASES' }],
      ['export.downloaded', { kind: 'CASES', rows: 55 }],
      ['export.requested', { kind: 'CASES' }],
    ]);
  });

  it('hearings follow the view; clients count only the cases the person can see', async () => {
    const f = await h.newFirm();
    const { caseIds } = await seedCases(f, 2, 'Court', [f.adminMembershipId]);
    const day = (d: number) => new Date(Date.now() + d * 864e5);
    for (const [i, d] of [5, -5, 9].entries())
      await unscoped.hearing.create({
        data: {
          firmId: f.firm.id,
          caseId: caseIds[i % 2]!,
          date: day(d),
          startsAt: day(d),
          purpose: 'MENTION',
          createdByName: 'Ada Admin',
        },
      });
    const up = await exportAs(f.admin, { kind: 'HEARINGS', filters: { view: 'upcoming' } });
    expect(up.done.rowCount).toBe(2);
    await unscoped.dataExport.update({ where: { id: up.id }, data: { status: 'EXPIRED' } });
    const past = await exportAs(f.admin, { kind: 'HEARINGS', filters: { view: 'past' } });
    expect(past.done.rowCount).toBe(1);
    const { wb } = await download(f.admin, past.id);
    expect(column(wb.getWorksheet('Hearings')!, 'Status')).toEqual(['Needs an outcome']);
    expect(column(wb.getWorksheet('Hearings')!, 'Date')[0]).toBeInstanceOf(Date);
    await unscoped.dataExport.update({ where: { id: past.id }, data: { status: 'EXPIRED' } });

    const clients = await exportAs(f.admin, { kind: 'CLIENTS' });
    const cw = (await download(f.admin, clients.id)).wb.getWorksheet('Clients')!;
    expect(column(cw, 'Client name')).toEqual(['Court Client']);
    expect(column(cw, 'Cases')).toEqual([2]);
  });

  it('one at a time per person; read-only firms can still export', async () => {
    const f = await h.newFirm();
    expect((await f.admin.post('/exports', { kind: 'CASES' })).status).toBe(201);
    const second = await f.admin.post('/exports', { kind: 'HEARINGS' });
    expect(second.status).toBe(409);
    expect(second.body.error.message).toMatch(/still being made/);

    const g = await h.newFirm();
    await unscoped.firm.update({
      where: { id: g.firm.id },
      data: { subscriptionStatus: 'EXPIRED', trialEndsAt: new Date(Date.now() - 864e5) },
    });
    const { id, done } = await exportAs(g.admin, { kind: 'CASES' });
    expect(done.status).toBe('READY');
    expect((await g.admin.post(`/exports/${id}/link`)).status).toBe(201);
    // Changing the setting is a write: refused while read-only.
    expect((await g.admin.put('/exports/settings', { lawyersExportClients: true })).status).toBe(
      402,
    );
  });
});

describe('export everything', () => {
  it('Admins get every sheet of their own firm, and nothing of another firm’s', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    await seedCases(a, 2, 'Alpha', [a.adminMembershipId]);
    await seedCases(b, 2, 'Bravo', [b.adminMembershipId]);
    const { id, done } = await exportAs(a.admin, { kind: 'EVERYTHING' });
    expect(done.status).toBe('READY');
    const { wb } = await download(a.admin, id);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Clients',
      'Cases',
      'Parties',
      'Hearings',
      'Notes',
      'Documents list',
      'Invoices',
      'Invoice items',
      'Payments',
      'Members',
    ]);
    const all = allText(wb);
    expect(all).toMatch(/Alpha v\. Party 1/);
    expect(all).not.toMatch(/Bravo/);
    expect(column(wb.getWorksheet('Members')!, 'Email')).toEqual([a.adminEmail]);
    // A big export by an Admin tells nobody.
    expect(
      app
        .get(EmailService)
        .outbox.some((m) => m.template === 'exports.notice' && m.to === a.adminEmail),
    ).toBe(false);
  });
});

describe('the file', () => {
  it('only its owner sees it; the link lasts 5 minutes and opens exports only', async () => {
    const f = await h.newFirm();
    const other = await h.join(f.admin, f.slug, 'ADMIN', 'Second Admin');
    const b = await h.newFirm();
    const { id } = await exportAs(f.admin, { kind: 'CASES' });
    expect((await other.person.get(`/exports/${id}`)).status).toBe(404);
    expect((await other.person.post(`/exports/${id}/link`)).status).toBe(404);
    expect((await b.admin.get(`/exports/${id}`)).status).toBe(404);
    expect((await other.person.get('/exports')).body.exports).toEqual([]);

    const { path } = await download(f.admin, id);
    const token = path.split('/').pop()!;
    // An export's token never opens a document, and a tampered one opens nothing.
    expect((await new Client(app).download(`/files/${token}`)).status).toBe(404);
    expect((await new Client(app).download(`/export-files/${token.slice(0, -2)}xx`)).status).toBe(
      404,
    );

    // Past 24 hours: no link, no file, and the sweep deletes it.
    const row = await unscoped.dataExport.update({
      where: { id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await f.admin.post(`/exports/${id}/link`)).status).toBe(409);
    expect((await new Client(app).download(path)).status).toBe(404);
    expect(await app.get(ExportsService).sweep()).toBeGreaterThanOrEqual(1);
    const after = await unscoped.dataExport.findUniqueOrThrow({ where: { id } });
    expect([after.status, after.fileKey]).toEqual(['EXPIRED', null]);
    expect(row.fileKey).toBeTruthy();
  });

  it('a person removed before their export is built gets nothing', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    const res = await lawyer.person.post('/exports', { kind: 'CASES' });
    await unscoped.membership.update({
      where: { id: lawyer.membershipId },
      data: { status: 'DEACTIVATED' },
    });
    await app.get(ExportsService).runBuild(res.body.id);
    const row = await unscoped.dataExport.findUniqueOrThrow({ where: { id: res.body.id } });
    expect([row.status, row.fileKey]).toEqual(['FAILED', null]);
    expect(row.error).toMatch(/no longer a member/);
  });
});
