import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { StorageService } from '../../src/storage/storage.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let storage: StorageService;

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, '../fixtures', name));
const pdf = { name: 'Statement of claim.pdf', data: fixture('claim.pdf') };
const docx = { name: 'letter.docx', data: fixture('letter.docx') };
const png = { name: 'scan.png', data: fixture('scan.png') };

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  storage = app.get(StorageService);
  await resetDatabase();
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await app?.close();
});

async function addCase(c: Client) {
  const client = await c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  const res = await c.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; title: string };
}

async function upload(c: Client, caseId: string, file = pdf, docType = 'PROCESS') {
  const res = await c.upload(`/cases/${caseId}/documents`, { docType }, file);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; fileName: string; sizeBytes: number };
}

const keyOf = async (id: string) =>
  (await unscoped.document.findUniqueOrThrow({ where: { id } })).storageKey;
const exists = (key: string) =>
  stat(resolve('.storage-test', key)).then(
    () => true,
    () => false,
  );

// ───────────────────────────── Trash: delete for good ─────────────────────────────

describe('Trash: sizes, Delete forever and Empty Trash (documents only)', () => {
  it('Trash shows each file’s size, a trashed case’s files, and the totals', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    const other = await addCase(f.admin);
    const a = await upload(f.admin, kase.id, pdf);
    await upload(f.admin, other.id, docx);
    await f.admin.delete(`/documents/${a.id}`);
    await f.admin.delete(`/cases/${other.id}`);

    const t = (await f.admin.get('/trash')).body;
    expect(t.documents).toEqual([
      expect.objectContaining({ id: a.id, sizeBytes: pdf.data.length }),
    ]);
    expect(t.cases).toEqual([
      expect.objectContaining({ id: other.id, sizeBytes: docx.data.length }),
    ]);
    expect(t.clients.every((c: { sizeBytes: null }) => c.sizeBytes === null)).toBe(true);
    expect(t).toMatchObject({ documentBytes: pdf.data.length, caseFileBytes: docx.data.length });
  });

  it('Delete forever: Admins only; the file goes, then the row; audited with counts and sizes only', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const kase = await addCase(f.admin);
    const doc = await upload(f.admin, kase.id, pdf);
    const key = await keyOf(doc.id);
    await f.admin.delete(`/documents/${doc.id}`);

    expect((await lawyer.person.delete(`/trash/documents/${doc.id}`)).status).toBe(403);
    expect((await lawyer.person.delete('/trash/documents')).status).toBe(403);

    // Not in Trash (a live document) → 404; nothing changes.
    const live = await upload(f.admin, kase.id, png);
    expect((await f.admin.delete(`/trash/documents/${live.id}`)).status).toBe(404);
    expect(await exists(await keyOf(live.id))).toBe(true);

    const res = await f.admin.delete(`/trash/documents/${doc.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ documents: 1, bytes: pdf.data.length });
    expect(await exists(key)).toBe(false);
    expect(await unscoped.document.findUnique({ where: { id: doc.id } })).toBeNull();
    expect((await f.admin.post(`/trash/documents/${doc.id}/restore`)).status).toBe(404);
    expect((await f.admin.get('/storage')).body.usedBytes).toBe(png.data.length);

    const entry = await unscoped.auditLog.findFirstOrThrow({
      where: { firmId: f.firm.id, action: 'document.deleted_forever' },
    });
    expect(entry.changes).toEqual({ documents: 1, bytes: pdf.data.length });
    expect(JSON.stringify(entry)).not.toContain('Statement of claim');
  });

  it('Empty Trash deletes every document in Trash, and nothing else', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    const gone = await addCase(f.admin);
    const a = await upload(f.admin, kase.id, pdf);
    const b = await upload(f.admin, kase.id, docx);
    const kept = await upload(f.admin, kase.id, png);
    const inCase = await upload(f.admin, gone.id, png);
    for (const d of [a, b]) await f.admin.delete(`/documents/${d.id}`);
    await f.admin.delete(`/cases/${gone.id}`);
    const keys = { a: await keyOf(a.id), b: await keyOf(b.id), inCase: await keyOf(inCase.id) };

    const res = await f.admin.delete('/trash/documents');
    expect(res.body).toEqual({ documents: 2, bytes: pdf.data.length + docx.data.length });
    expect(await exists(keys.a)).toBe(false);
    expect(await exists(keys.b)).toBe(false);
    // The trashed case keeps its files (they come back with it); live documents stay.
    expect(await exists(keys.inCase)).toBe(true);
    const t = (await f.admin.get('/trash')).body;
    expect(t.documents).toEqual([]);
    expect(t.cases).toHaveLength(1);
    expect(t.clients).toEqual([]);
    expect((await f.admin.get(`/cases/${kase.id}/documents`)).body.documents).toEqual([
      expect.objectContaining({ id: kept.id }),
    ]);
    const entry = await unscoped.auditLog.findFirstOrThrow({
      where: { firmId: f.firm.id, action: 'trash.emptied' },
    });
    expect(entry.changes).toEqual({ documents: 2, bytes: pdf.data.length + docx.data.length });

    // Again: nothing left to delete.
    expect((await f.admin.delete('/trash/documents')).body).toEqual({ documents: 0, bytes: 0 });
  });

  it('a storage failure deletes nothing and says so; trying again works', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    const doc = await upload(f.admin, kase.id, pdf);
    await f.admin.delete(`/documents/${doc.id}`);
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('Storage delete failed (500)'));
    const res = await f.admin.delete('/trash/documents');
    expect(res.status).toBe(503);
    expect(res.body.error.message).toMatch(/Nothing was deleted/);
    expect(await unscoped.document.findUnique({ where: { id: doc.id } })).not.toBeNull();
    expect((await f.admin.delete('/trash/documents')).body).toEqual({
      documents: 1,
      bytes: pdf.data.length,
    });
  });

  it('another firm’s Trash is out of reach', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const kase = await addCase(a.admin);
    const doc = await upload(a.admin, kase.id, pdf);
    await a.admin.delete(`/documents/${doc.id}`);
    expect((await b.admin.delete(`/trash/documents/${doc.id}`)).status).toBe(404);
    expect((await b.admin.delete('/trash/documents')).body).toEqual({ documents: 0, bytes: 0 });
    expect(await exists(await keyOf(doc.id))).toBe(true);
  });
});
