import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CASE_COLUMNS, CLIENT_COLUMNS, PARTY_COLUMNS } from '@gaskiya/shared';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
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
  await unscoped.court.createMany({
    data: [
      {
        state: 'Lagos',
        courtType: 'HIGH_COURT',
        division: 'Ikeja',
        name: 'High Court of Lagos State, Ikeja',
      },
      {
        state: 'FCT',
        courtType: 'FEDERAL_HIGH_COURT',
        division: 'Abuja',
        name: 'Federal High Court, Abuja',
      },
    ],
  });
});

afterAll(async () => {
  await app?.close();
});

async function workbook(c: Client, path = '/imports/template') {
  const res = await c.download(path);
  expect(res.status).toBe(200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.body as Buffer);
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
