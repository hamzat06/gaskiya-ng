import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CASE_COLUMNS, CLIENT_COLUMNS, PARTY_COLUMNS } from '@gaskiya/shared';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { ImportsService } from '../../src/imports/imports.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';
import { importFile, readXlsx, sheetRows } from '../helpers/xlsx.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let ikeja: { id: string };

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
  ikeja = await unscoped.court.create({
    data: {
      state: 'Lagos',
      courtType: 'HIGH_COURT',
      division: 'Ikeja',
      name: 'High Court of Lagos State, Ikeja',
    },
  });
  await unscoped.court.create({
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

async function workbook(c: Client, path = '/imports/template') {
  const res = await c.download(path);
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body as unknown as ArrayBuffer);
  return { res, wb };
}

const headers = (ws: ExcelJS.Worksheet) =>
  (ws.getRow(1).values as unknown[]).slice(1).map((v) => String(v));

describe('import template', () => {
  it('Admins download it: instructions, three data sheets, court list, hidden lists', async () => {
    const a = await h.newFirm();
    await h.join(a.admin, a.slug, 'LAWYER', 'Chidi Lawyer');
    const { res, wb } = await workbook(a.admin);
    expect(res.headers['content-type']).toContain('spreadsheetml');
    expect(res.headers['content-disposition']).toContain('gaskiya-import-template.xlsx');
    expect(res.headers['cache-control']).toContain('no-store');
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Instructions',
      'Clients',
      'Cases',
      'Parties',
      'Court list',
      'Lists',
    ]);
    expect(headers(wb.getWorksheet('Clients')!)).toEqual(CLIENT_COLUMNS.map((c) => c.header));
    expect(headers(wb.getWorksheet('Cases')!)).toEqual(CASE_COLUMNS.map((c) => c.header));
    expect(headers(wb.getWorksheet('Parties')!)).toEqual(PARTY_COLUMNS.map((c) => c.header));
    expect(wb.getWorksheet('Lists')!.state).toBe('veryHidden');
    const courts = wb.getWorksheet('Court list')!;
    expect(courts.getRow(2).values).toContain('Abuja');
    // The case type column has a dropdown from the hidden list, refusing other values.
    const cases = wb.getWorksheet('Cases')!;
    const typeCol = cases.getColumn(CASE_COLUMNS.findIndex((c) => c.key === 'caseType') + 1).letter;
    const v = cases.getCell(`${typeCol}2`).dataValidation;
    expect(v?.type).toBe('list');
    expect(v?.formulae?.[0]).toMatch(/^Lists!\$/);
    expect(v?.errorStyle ?? 'stop').toBe('stop');
    // The phone and suit number columns stay text (0803… keeps its 0).
    const clients = wb.getWorksheet('Clients')!;
    expect(clients.getColumn(CLIENT_COLUMNS.findIndex((c) => c.key === 'phone') + 1).numFmt).toBe(
      '@',
    );
  });

  it('lists only this firm’s members (firm isolation)', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    await h.join(a.admin, a.slug, 'LAWYER', 'Amaka OnlyInA');
    await h.join(b.admin, b.slug, 'LAWYER', 'Bisi OnlyInB');
    const { wb } = await workbook(a.admin);
    const lists = wb.getWorksheet('Lists')!;
    const all = JSON.stringify(lists.getSheetValues());
    expect(all).toContain('Amaka OnlyInA');
    expect(all).not.toContain('Bisi OnlyInB');
  });

  it('Lawyers and Staff can’t download it (Admins only)', async () => {
    const a = await h.newFirm();
    const lawyer = await h.join(a.admin, a.slug, 'LAWYER');
    const staff = await h.join(a.admin, a.slug, 'STAFF', 'Sade Staff');
    expect((await lawyer.person.get('/imports/template')).status).toBe(403);
    expect((await staff.person.get('/imports/template')).status).toBe(403);
    expect((await new Client(app).get('/imports/template')).status).toBe(401);
  });
});

type Sheets = Parameters<typeof importFile>[0];
type Firm = Awaited<ReturnType<ReturnType<typeof firmHelpers>['newFirm']>>;

/** Uploads a file and runs the check job (as the worker would). */
async function upload(f: Firm, sheets: Sheets) {
  const res = await f.admin.upload(
    '/imports',
    {},
    { name: 'clients.xlsx', data: await importFile(sheets) },
  );
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await runAsFirm({ id: f.firm.id }, () => app.get(ImportsService).runCheck(res.body.id));
  return res.body.id as string;
}

async function preview(f: Firm, sheets: Sheets) {
  const id = await upload(f, sheets);
  const res = await f.admin.get(`/imports/${id}/preview`);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return {
    id,
    ...(res.body as {
      import: { counts: Record<string, Record<string, number>> };
      preview: Record<string, any[]>;
      choices: Record<string, string>;
    }),
  };
}

const cancel = (f: Firm, id: string) => f.admin.post(`/imports/${id}/cancel`);

describe('upload and check', () => {
  it('a good file: every row New, counts, phone and hearing read, nothing saved yet', async () => {
    const f = await h.newFirm();
    const p = await preview(f, {
      clients: [
        {
          name: 'Ngozi Okafor',
          type: 'Individual',
          phone: '0803 123 4567',
          email: 'ngozi@example.ng',
        },
        { name: 'Zenith Holdings', type: 'company', agreedToUpdates: 'Yes' },
      ],
      cases: [
        {
          title: 'Okafor v. Adeyemi',
          suitNumber: 'LD/1234/2025',
          clientName: 'Ngozi Okafor',
          caseType: 'Land and property',
          courtType: 'High Court',
          state: 'Lagos',
          division: 'Ikeja',
          hearingDate: '14/01/2099',
          hearingTime: '9:30am',
          hearingPurpose: 'Mention',
        },
        {
          title: 'Zenith v. Bello',
          clientName: 'zenith holdings',
          caseType: 'Commercial',
          status: 'Pending',
        },
      ],
      parties: [
        { case: 'LD/1234/2025', name: 'Ngozi Okafor', role: 'Claimant' },
        { case: 'ld 1234 2025', name: 'Tunde Adeyemi', role: 'Defendant' },
        { case: 'Zenith v. Bello', name: 'Musa Bello', role: 'Respondent' },
      ],
    });
    expect(p.preview.clients.map((r) => [r.row, r.state, r.type])).toEqual([
      [2, 'NEW', 'Individual'],
      [3, 'NEW', 'Company or organisation'],
    ]);
    expect(p.preview.cases.map((r) => [r.state, r.court, r.parties])).toEqual([
      ['NEW', 'High Court of Lagos State, Ikeja', 2],
      ['NEW', null, 1],
    ]);
    expect(p.preview.cases[0].hearing).toBe('Wed 14 Jan 2099, 9:30 am · Mention');
    expect(p.preview.cases[0].assignedTo).toEqual(['Ada Admin']);
    expect(p.preview.parties.every((r) => r.state === 'NEW')).toBe(true);
    expect(p.import.counts.cases).toMatchObject({ rows: 2, new: 2, problems: 0 });
    expect(p.import.counts.hearings).toBe(1);
    expect(await unscoped.client.count({ where: { firmId: f.firm.id } })).toBe(0);
    expect(await unscoped.case.count({ where: { firmId: f.firm.id } })).toBe(0);
    // Audited without the file name or any client text.
    const audit = await unscoped.auditLog.findFirstOrThrow({
      where: { firmId: f.firm.id, action: 'import.uploaded' },
    });
    expect(JSON.stringify(audit)).not.toMatch(/clients\.xlsx|Okafor/);
    await cancel(f, p.id);
  });

  it('duplicates: existing clients and suit numbers, twice in the file, close names', async () => {
    const f = await h.newFirm();
    const existing = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Chinedu Eze' });
    await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Folasade Adebayo-Williams' });
    await f.admin.post('/cases', {
      title: 'Eze v. State',
      suitNumber: 'LD/9/2025',
      caseType: 'CRIMINAL',
      clientId: existing.body.id,
    });
    const p = await preview(f, {
      clients: [
        { name: 'CHINEDU  EZE', type: 'Individual' },
        { name: 'Amina Yusuf', type: 'Individual' },
        { name: 'amina yusuf', type: 'Individual' },
        { name: 'Folasade Adebayo-William', type: 'Individual' },
      ],
      cases: [
        {
          title: 'Eze v. State (again)',
          suitNumber: 'ld 9 2025',
          clientName: 'Chinedu Eze',
          caseType: 'Criminal',
        },
        {
          title: 'Yusuf v. Musa',
          suitNumber: 'FHC/ABJ/1/2026',
          clientName: 'Amina Yusuf',
          caseType: 'Civil',
        },
        {
          title: 'Yusuf v. Musa II',
          suitNumber: 'FHC-ABJ-1-2026',
          clientName: 'Amina Yusuf',
          caseType: 'Civil',
        },
        { title: 'Eze v. State', clientName: 'Chinedu Eze', caseType: 'Criminal' },
      ],
    });
    const [eze, amina, amina2, fola] = p.preview.clients;
    expect(eze).toMatchObject({ state: 'EXISTING', existing: { id: existing.body.id } });
    expect(amina.state).toBe('NEW');
    expect(amina2).toMatchObject({ state: 'EXISTING', sameAsRow: 3 });
    expect(fola.state).toBe('NEW');
    expect(fola.warnings[0]).toMatch(/Close to “Folasade Adebayo-Williams”/);
    expect(fola.choice).toMatchObject({ key: 'client:5', defaultValue: 'new' });
    const [c1, c2, c3, c4] = p.preview.cases;
    expect(c1.problems).toEqual(['Already in Gaskiya as “Eze v. State”']);
    expect(c2.state).toBe('NEW');
    expect(c3.problems).toEqual(['Same suit number as row 3']);
    expect(c4.warnings[0]).toMatch(/already has a case with this title/);
    await cancel(f, p.id);
  });

  it('courts: suggestions and choices; choices saved only from the options', async () => {
    const f = await h.newFirm();
    await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Kemi Ade' });
    const p = await preview(f, {
      cases: [
        {
          title: 'Ade v. Obi',
          clientName: 'Kemi Ade',
          caseType: 'Civil',
          courtType: 'High Court',
          state: 'Lagos',
          division: 'Ikejja',
          judge: 'Hon. Justice Bola Ade',
        },
        {
          title: 'Ade v. Kano',
          clientName: 'Kemi Ade',
          caseType: 'Civil',
          courtType: 'High Court',
          state: 'Kano',
          division: 'Kano',
        },
        {
          title: 'Ade v. Judge',
          clientName: 'Kemi Ade',
          caseType: 'Civil',
          judge: 'Hon. Justice Lone',
        },
      ],
    });
    const [typo, kano, noCourt] = p.preview.cases;
    expect(typo.state).toBe('CHOICE');
    expect(typo.choice.question).toMatch(/did you mean High Court of Lagos State, Ikeja/);
    expect(typo.choice.options.map((o: { value: string }) => o.value)).toEqual([
      `court:${ikeja.id}`,
      'none',
      'skip',
    ]);
    expect(typo.choice.options[1].label).toMatch(/without the judge/);
    expect(kano.choice.question).toMatch(/doesn’t have High Court in “Kano” yet/);
    expect(noCourt.problems).toEqual(['Judge: add the court too (court type, state and division)']);
    expect(p.import.counts.cases).toMatchObject({ choices: 2, problems: 1 });
    const ok = await f.admin.put(`/imports/${p.id}/choices`, {
      choices: { [typo.choice.key]: `court:${ikeja.id}` },
    });
    expect(ok.status).toBe(200);
    expect((await f.admin.get(`/imports/${p.id}/preview`)).body.choices).toEqual({
      [typo.choice.key]: `court:${ikeja.id}`,
    });
    const bad = await f.admin.put(`/imports/${p.id}/choices`, {
      choices: { [typo.choice.key]: 'court:somewhere-else' },
    });
    expect(bad.status).toBe(400);
    expect(
      (await f.admin.put(`/imports/${p.id}/choices`, { choices: { 'court:999': 'none' } })).status,
    ).toBe(400);
    await cancel(f, p.id);
  });

  it('row problems in plain words, with their Excel rows; dependents left out too', async () => {
    const f = await h.newFirm();
    const p = await preview(f, {
      clients: [
        { name: 'Ade', type: 'Martian' },
        { name: 'Bayo Ojo', type: 'Individual', phone: '12345' },
      ],
      cases: [
        { title: 'Ade v. Ojo', clientName: 'Ade', caseType: 'Civil' },
        { title: 'Nobody v. State', clientName: 'Nobody Here', caseType: 'Civil' },
        {
          title: 'Ojo v. Date',
          clientName: 'Ojo Missing',
          caseType: 'Wizardry',
          hearingDate: '01/14/2027',
          hearingPurpose: 'Mention',
        },
        { title: 'Ojo v. Time', clientName: 'Nobody', caseType: 'Civil', hearingTime: '09:30' },
        { title: 'Who', clientName: 'Nobody', caseType: 'Civil', assignedTo: 'Mystery Person' },
      ],
      parties: [
        { case: 'Ade v. Ojo', name: 'Bayo Ojo', role: 'Defendant' },
        { case: 'No such case', name: 'X', role: 'Wizard' },
      ],
    });
    const [ade, bayo] = p.preview.clients;
    expect(ade).toMatchObject({ row: 2, state: 'PROBLEM' });
    expect(ade.problems[0]).toMatch(/Type: “Martian” isn’t on the list/);
    expect(bayo.problems[0]).toMatch(/^Phone: /);
    const [c1, c2, c3, c4, c5] = p.preview.cases;
    expect(c1.problems).toEqual([
      'Its client is on row 2 of the Clients sheet, which has a problem',
    ]);
    expect(c2.problems).toEqual([
      'Client “Nobody Here” isn’t on the Clients sheet or in Gaskiya: add them to the Clients sheet',
    ]);
    expect(c3.problems).toEqual(
      expect.arrayContaining([
        'Case type: “Wizardry” isn’t on the list',
        expect.stringMatching(/^Next hearing date: write the date as day\/month\/year.*month 14/),
      ]),
    );
    expect(c4.problems).toContain('Next hearing date: add the date, or clear the time and purpose');
    expect(c5.problems).toContain('Assigned to: no member of your firm is called “Mystery Person”');
    const [p1, p2] = p.preview.parties;
    expect(p1.problems).toEqual(['Its case is on row 2 of the Cases sheet, which has a problem']);
    expect(p2.problems).toEqual(
      expect.arrayContaining([
        'Role: “Wizard” isn’t on the list',
        'Case: no case on the Cases sheet has the suit number or title “No such case”',
      ]),
    );

    // "Download problem rows": the template's sheets, only the rows left out, each with its reason.
    const dl = await f.admin.download(`/imports/${p.id}/problems`);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toContain('problem-rows.xlsx');
    const wb = await readXlsx(dl.body);
    const clients = sheetRows(wb, 'Clients');
    expect(clients[0]!.at(-1)).toBe('Error');
    expect(clients.slice(1).map((r) => r[0])).toEqual(['Ade', 'Bayo Ojo']);
    expect(clients[1]!.at(-1)).toMatch(/Martian/);
    expect(sheetRows(wb, 'Cases')).toHaveLength(6);
    await cancel(f, p.id);
  });

  it('firm isolation: another firm’s clients and suit numbers are never matched', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const bc = await b.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Shared Name Person' });
    await b.admin.post('/cases', {
      title: 'B case',
      suitNumber: 'ID/77/2026',
      caseType: 'CIVIL',
      clientId: bc.body.id,
    });
    const p = await preview(a, {
      clients: [{ name: 'Shared Name Person', type: 'Individual' }],
      cases: [
        {
          title: 'A case',
          suitNumber: 'ID/77/2026',
          clientName: 'Shared Name Person',
          caseType: 'Civil',
        },
      ],
    });
    expect(p.preview.clients[0]).toMatchObject({ state: 'NEW', existing: null, choice: null });
    expect(p.preview.cases[0].state).toBe('NEW');
    // B can't see A's import.
    expect((await b.admin.get(`/imports/${p.id}`)).status).toBe(404);
    expect((await b.admin.get(`/imports/${p.id}/preview`)).status).toBe(404);
    await cancel(a, p.id);
  });

  it('refuses: not Excel, too big, a second import, a file that isn’t the template', async () => {
    const f = await h.newFirm();
    const notXlsx = await f.admin.upload(
      '/imports',
      {},
      { name: 'list.csv', data: Buffer.from('a,b\n1,2') },
    );
    expect(notXlsx.status).toBe(400);
    expect(notXlsx.body.error.message).toMatch(/Excel workbook/);
    const big = await f.admin.upload(
      '/imports',
      {},
      { name: 'big.xlsx', data: Buffer.alloc(5 * 1024 * 1024 + 10, 1) },
    );
    expect(big.status).toBe(413);

    const other = new ExcelJS.Workbook();
    other.addWorksheet('Sheet1').addRow(['Name', 'Phone']);
    const res = await f.admin.upload(
      '/imports',
      {},
      { name: 'mine.xlsx', data: Buffer.from(await other.xlsx.writeBuffer()) },
    );
    expect(res.status).toBe(201);
    await runAsFirm({ id: f.firm.id }, () => app.get(ImportsService).runCheck(res.body.id));
    const failed = (await f.admin.get(`/imports/${res.body.id}`)).body;
    expect(failed).toMatchObject({
      status: 'FAILED',
      error: expect.stringMatching(/isn’t the Gaskiya template/),
    });
    const row = await unscoped.dataImport.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.fileKey).toBeNull();
    expect((await f.admin.get(`/imports/${res.body.id}/preview`)).status).toBe(404);
    // One at a time: an open import (checking or waiting to be confirmed) blocks another.
    const open = await upload(f, { clients: [{ name: 'A B', type: 'Individual' }] });
    const second = await f.admin.upload(
      '/imports',
      {},
      {
        name: 'x.xlsx',
        data: await importFile({ clients: [{ name: 'C D', type: 'Individual' }] }),
      },
    );
    expect(second.status).toBe(409);
    await cancel(f, open);
  });

  it('cancel deletes the file and the rows, keeping the counts', async () => {
    const f = await h.newFirm();
    const id = await upload(f, { clients: [{ name: 'Gone Soon', type: 'Individual' }] });
    const before = await unscoped.dataImport.findUniqueOrThrow({ where: { id } });
    expect(before.fileKey).toBeTruthy();
    const res = await cancel(f, id);
    expect(res.body).toMatchObject({ status: 'CANCELLED', counts: { clients: { rows: 1 } } });
    const after = await unscoped.dataImport.findUniqueOrThrow({ where: { id } });
    expect([after.fileKey, after.preview, after.choices]).toEqual([null, null, null]);
    expect(JSON.stringify(after)).not.toContain('Gone Soon');
    expect((await cancel(f, id)).status).toBe(409);
    const list = (await f.admin.get('/imports')).body.imports;
    expect(list[0]).toMatchObject({ id, status: 'CANCELLED' });
  });

  it('Admins only, and not while the firm is read-only', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    const data = await importFile({ clients: [{ name: 'A B', type: 'Individual' }] });
    expect((await lawyer.person.upload('/imports', {}, { name: 'a.xlsx', data })).status).toBe(403);
    expect((await lawyer.person.get('/imports')).status).toBe(403);
    await unscoped.firm.update({
      where: { id: f.firm.id },
      data: { subscriptionStatus: 'EXPIRED', trialEndsAt: new Date(Date.now() - 86_400_000) },
    });
    const res = await f.admin.upload('/imports', {}, { name: 'a.xlsx', data });
    expect(res.status).toBe(402);
    // The template still downloads (reading).
    expect((await f.admin.download('/imports/template')).status).toBe(200);
  });
});
