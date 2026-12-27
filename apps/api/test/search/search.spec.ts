import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MARK_END, MARK_START } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { configureApp } from '../../src/configure-app.js';
import { DocumentsProcessor } from '../../src/documents/documents.processor.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let processor: DocumentsProcessor;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  processor = app.get(DocumentsProcessor);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

async function addClient(c: Client, name: string, extra: object = {}) {
  const res = await c.post('/clients', { type: 'INDIVIDUAL', name, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; name: string };
}

async function addCase(c: Client, title: string, extra: object = {}) {
  const client = await addClient(c, `Client ${uniq('c')}`);
  const res = await c.post('/cases', { title, caseType: 'CIVIL', clientId: client.id, ...extra });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; title: string };
}

/** Uploads a text file and runs extraction, as the background job would. */
async function textDoc(c: Client, caseId: string, name: string, text: string) {
  const res = await c.upload(`/cases/${caseId}/documents`, { docType: 'EVIDENCE' }, { name, data: Buffer.from(text) });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const row = await unscoped.document.findUniqueOrThrow({ where: { id: res.body.id } });
  await runAsFirm({ id: row.firmId }, () => processor.extract(row.id));
  return res.body as { id: string };
}

const ids = (list: { id: string }[]) => list.map((x) => x.id).sort();

async function team() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const staff = await h.join(f.admin, f.slug, 'STAFF', 'Tobi Staff');
  return { ...f, lawyer, staff };
}

describe('Search', () => {
  it('finds cases by title, suit number and party, clients by name and phone', async () => {
    const { admin } = await team();
    const k = await addCase(admin, 'Okonkwo v. Lagos State', {
      suitNumber: 'LD/4521/2026',
      parties: [{ name: 'Zenith Haulage Ltd', role: 'DEFENDANT' }],
    });
    const cl = await addClient(admin, 'Ngozi Okonkwo', { phone: '0803 555 0199' });

    const byTitle = (await admin.get('/search?q=okonkwo')).body;
    expect(ids(byTitle.cases)).toEqual([k.id]);
    expect(byTitle.cases[0]).toMatchObject({ matchedParty: null });
    expect(byTitle.clients.map((c: { id: string }) => c.id)).toContain(cl.id);

    expect(ids((await admin.get('/search?q=ld 4521 2026')).body.cases)).toEqual([k.id]);
    const byParty = (await admin.get('/search?q=zenith')).body.cases;
    expect(byParty).toEqual([expect.objectContaining({ id: k.id, matchedParty: 'Zenith Haulage Ltd' })]);
    expect(ids((await admin.get('/search?q=0803 555 0199')).body.clients)).toEqual([cl.id]);
  });

  it('finds documents by name and by the words inside them, with a marked snippet', async () => {
    const { admin } = await team();
    const k = await addCase(admin, 'Words v. Inside');
    const named = await textDoc(admin, k.id, 'Tenancy agreement.txt', 'Nothing special here.');
    const inside = await textDoc(admin, k.id, 'scan-001.txt', 'The landlord served a quit notice on the tenant in March. The covenant was breached.');

    expect(ids((await admin.get('/search?q=tenancy')).body.documents)).toEqual([named.id]);
    const found = (await admin.get('/search?q=quit notice')).body.documents;
    expect(found).toEqual([expect.objectContaining({ id: inside.id, caseId: k.id, caseTitle: 'Words v. Inside' })]);
    expect(found[0].snippet).toContain(`${MARK_START}quit${MARK_END}`);
    expect(found[0].snippet).not.toMatch(/<b>|<\/b>/);
    // Stemming: "breaching" still finds "breached".
    expect(ids((await admin.get('/search?q=breaching')).body.documents)).toEqual([inside.id]);
  });

  it('trashed cases, clients and documents are not found', async () => {
    const { admin } = await team();
    const k = await addCase(admin, 'Gone v. Away');
    const d = await textDoc(admin, k.id, 'goneaway.txt', 'gonewords appear here');
    await admin.delete(`/documents/${d.id}`);
    expect((await admin.get('/search?q=gonewords')).body.documents).toEqual([]);
    expect((await admin.delete(`/cases/${k.id}`)).status).toBe(204);
    expect((await admin.get('/search?q=gone v')).body.cases).toEqual([]);
  });

  it('an unassigned Lawyer or Staff member finds nothing of a case: title, party or words in its documents', async () => {
    const { admin, lawyer, staff } = await team();
    const secret = await addCase(admin, 'Hidden Matter v. Bank', {
      parties: [{ name: 'Quintessa Holdings', role: 'CLAIMANT' }],
    });
    await textDoc(admin, secret.id, 'brief.txt', 'confidential settlement figure marmalade');
    const mine = await addCase(admin, 'Visible Matter v. Bank', { assigneeIds: [lawyer.membershipId] });

    for (const who of [lawyer.person, staff.person]) {
      expect((await who.get('/search?q=hidden matter')).body.cases).toEqual([]);
      expect((await who.get('/search?q=quintessa')).body.cases).toEqual([]);
      expect((await who.get('/search?q=marmalade')).body.documents).toEqual([]);
      expect((await who.get('/search?q=brief')).body.documents).toEqual([]);
    }
    expect(ids((await lawyer.person.get('/search?q=matter v')).body.cases)).toEqual([mine.id]);
    expect((await admin.get('/search?q=marmalade')).body.documents).toHaveLength(1);
  });

  it('firm A never finds firm B’s cases, clients or document text', async () => {
    const a = await team();
    const b = await team();
    const k = await addCase(b.admin, 'Firm B Secret v. Someone');
    await addClient(b.admin, 'Firm B Client Xylophone');
    await textDoc(b.admin, k.id, 'b.txt', 'xylophonic memorandum');
    for (const q of ['firm b secret', 'xylophone', 'xylophonic']) {
      const r = (await a.admin.get(`/search?q=${encodeURIComponent(q)}`)).body;
      expect(r).toEqual({ cases: [], clients: [], documents: [] });
    }
  });

  it('needs at least 2 letters', async () => {
    const { admin } = await team();
    expect((await admin.get('/search?q=a')).status).toBe(400);
  });
});

describe('Conflict check', () => {
  it('finds clients and parties with closeness, including closed cases and trash', async () => {
    const { admin } = await team();
    const exact = await addClient(admin, 'Adeyemi Holdings Ltd');
    const trashed = await addClient(admin, 'Adeyemi Holding Limited');
    expect((await admin.delete(`/clients/${trashed.id}`)).status).toBe(204);
    const closed = await addCase(admin, 'Old v. Matter', {
      status: 'CLOSED',
      parties: [{ name: 'ADEYEMI HOLDINGS LTD.', role: 'DEFENDANT' }],
    });
    const trashedCase = await addCase(admin, 'Binned v. Matter', {
      parties: [{ name: 'Adeyemi Holdngs', role: 'CLAIMANT' }],
    });
    expect((await admin.delete(`/cases/${trashedCase.id}`)).status).toBe(204);
    await addClient(admin, 'Completely Different Name');

    const r = (await admin.get('/conflicts?name=Adeyemi Holdings Ltd')).body;
    const byName = new Map(r.matches.map((m: { name: string }) => [m.name, m]));
    expect(byName.get('Adeyemi Holdings Ltd')).toMatchObject({ kind: 'CLIENT', id: exact.id, closeness: 'EXACT', trashed: false });
    expect(byName.get('ADEYEMI HOLDINGS LTD.')).toMatchObject({
      kind: 'PARTY',
      closeness: 'EXACT',
      role: 'DEFENDANT',
      case: { id: closed.id, status: 'CLOSED', trashed: false },
    });
    expect(byName.get('Adeyemi Holding Limited')).toMatchObject({ trashed: true });
    expect(byName.get('Adeyemi Holdngs')).toMatchObject({ case: { id: trashedCase.id, trashed: true } });
    expect(byName.has('Completely Different Name')).toBe(false);
    // Exact matches come first.
    expect(r.matches.slice(0, 2).every((m: { closeness: string }) => m.closeness === 'EXACT')).toBe(true);
  });

  it('a surname alone finds the full name; word order doesn’t hide a match', async () => {
    const { admin } = await team();
    await addClient(admin, 'Chidi Okafor');
    await addClient(admin, 'Okafor Chidinma');
    const names = (await admin.get('/conflicts?name=Okafor')).body.matches.map((m: { name: string }) => m.name);
    expect(names).toEqual(expect.arrayContaining(['Chidi Okafor', 'Okafor Chidinma']));
    const flipped = (await admin.get('/conflicts?name=Okafor Chidi')).body.matches;
    expect(flipped.find((m: { name: string }) => m.name === 'Chidi Okafor')?.closeness).not.toBe('POSSIBLE');
  });

  it('Lawyers and Staff see that a match exists on a case they can’t see, but not the case', async () => {
    const { admin, lawyer, staff } = await team();
    const hidden = await addCase(admin, 'Private v. Matter', { parties: [{ name: 'Folashade Bankole', role: 'RESPONDENT' }] });
    const shown = await addCase(admin, 'Shared v. Matter', {
      parties: [{ name: 'Folashade Bankole', role: 'CLAIMANT' }],
      assigneeIds: [lawyer.membershipId],
    });
    const lawyerView = (await lawyer.person.get('/conflicts?name=Folashade Bankole')).body.matches;
    expect(lawyerView).toHaveLength(2);
    expect(lawyerView.find((m: { role: string }) => m.role === 'RESPONDENT')).toMatchObject({ case: null, closeness: 'EXACT' });
    expect(lawyerView.find((m: { role: string }) => m.role === 'CLAIMANT')).toMatchObject({ case: { id: shown.id } });
    expect(JSON.stringify(lawyerView)).not.toContain(hidden.id);
    expect(JSON.stringify(lawyerView)).not.toContain('Private v. Matter');

    const staffView = (await staff.person.get('/conflicts?name=Folashade Bankole')).body.matches;
    expect(staffView.every((m: { case: unknown }) => m.case === null)).toBe(true);
    const adminView = (await admin.get('/conflicts?name=Folashade Bankole')).body.matches;
    expect(adminView.every((m: { case: unknown }) => m.case !== null)).toBe(true);
  });

  it('firm A’s conflict check never shows firm B’s clients or parties', async () => {
    const a = await team();
    const b = await team();
    await addClient(b.admin, 'Oluwaseun Badmus-Thompson');
    await addCase(b.admin, 'B v. C', { parties: [{ name: 'Oluwaseun Badmus-Thompson', role: 'DEFENDANT' }] });
    expect((await a.admin.get('/conflicts?name=Oluwaseun Badmus-Thompson')).body.matches).toEqual([]);
    expect((await b.admin.get('/conflicts?name=Oluwaseun Badmus-Thompson')).body.matches).toHaveLength(2);
  });
});
