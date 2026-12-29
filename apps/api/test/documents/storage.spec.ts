import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { TRIAL } from '@gaskiya/shared';
import { TrashService } from '../../src/cases/trash.service.js';
import { configureApp } from '../../src/configure-app.js';
import { StorageJobsService } from '../../src/documents/storage-jobs.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let storage: StorageService;
let email: EmailService;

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
  email = app.get(EmailService);
  await resetDatabase();
});

afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
  await app?.close();
});

async function addCase(c: Client, extra: object = {}) {
  const client = await c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  const res = await c.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    ...extra,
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

// ───────────────────────────── Warnings: re-arm and weekly reminder ─────────────────────────────

/** A stored row standing for `bytes` of files (no real file), on the case; in Trash if asked. */
async function filler(firmId: string, caseId: string, bytes: number, trashed = false) {
  return unscoped.document.create({
    data: {
      firmId,
      caseId,
      docType: 'OTHER',
      storageKey: `${firmId}/${caseId}/filler-${uniq('f')}`,
      fileName: 'filler.pdf',
      mimeType: 'application/pdf',
      sizeBytes: BigInt(bytes),
      uploadedByName: 'x',
      deletedAt: trashed ? new Date() : null,
    },
  });
}
const level = async (firmId: string) =>
  (await unscoped.firm.findUniqueOrThrow({ where: { id: firmId } })).storageWarnLevel;
const sent = (to: string, template: string) =>
  email.outbox.filter((m) => m.to === to && m.template === template);

describe('Storage warnings re-arm when space is freed; a weekly reminder at 95%', () => {
  const L = TRIAL.storageBytes;

  it('Delete forever brings the level down at once, so the next rise emails again', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    const big = await filler(f.firm.id, kase.id, Math.floor(L * 0.96));
    await upload(f.admin, kase.id);
    expect(await level(f.firm.id)).toBe(95);
    expect(sent(f.adminEmail, 'storage.warning')).toHaveLength(1);
    expect(sent(f.adminEmail, 'storage.warning')[0]!.text).toMatch(
      /delete documents for good in Trash/,
    );
    expect(sent(f.adminEmail, 'storage.warning')[0]!.text).toContain('/trash');

    await f.admin.delete(`/documents/${big.id}`); // to Trash: still counts, level stays
    expect(await level(f.firm.id)).toBe(95);
    await f.admin.delete(`/trash/documents/${big.id}`);
    expect(await level(f.firm.id)).toBe(0);

    await filler(f.firm.id, kase.id, Math.floor(L * 0.85));
    await upload(f.admin, kase.id);
    expect(sent(f.adminEmail, 'storage.warning')).toHaveLength(2);
  });

  it('the 30-day purge re-arms too', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    await filler(f.firm.id, kase.id, Math.floor(L * 0.9), true);
    await upload(f.admin, kase.id);
    expect(await level(f.firm.id)).toBe(80);
    await app.get(TrashService).purge(new Date(Date.now() + 31 * 864e5));
    expect(await level(f.firm.id)).toBe(0);
  });

  it('the upload error points Admins to Trash, and others to an Admin', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const kase = await addCase(f.admin, { assigneeIds: [lawyer.membershipId] });
    await filler(f.firm.id, kase.id, L - 10);
    const asAdmin = await f.admin.upload(`/cases/${kase.id}/documents`, { docType: 'OTHER' }, pdf);
    expect(asAdmin.body.error).toMatchObject({ code: 'STORAGE_LIMIT' });
    expect(asAdmin.body.error.message).toMatch(
      /Free space by deleting documents for good in Trash/,
    );
    const asLawyer = await lawyer.person.upload(
      `/cases/${kase.id}/documents`,
      { docType: 'OTHER' },
      pdf,
    );
    expect(asLawyer.body.error).toMatchObject({ code: 'STORAGE_LIMIT' });
    expect(asLawyer.body.error.message).toMatch(/Ask an Admin/);
  });

  it('weekly reminder: firms at 95% or more, once a week, to Admins only', async () => {
    const jobs = app.get(StorageJobsService);
    const full = await h.newFirm();
    const lawyer = await h.join(full.admin, full.slug, 'LAWYER', 'Bola Lawyer');
    const calm = await h.newFirm();
    await filler(full.firm.id, (await addCase(full.admin)).id, Math.floor(L * 0.97), true);
    await filler(calm.firm.id, (await addCase(calm.admin)).id, Math.floor(L * 0.5));

    const monday = new Date('2027-01-04T08:00:00Z'); // 09:00 Lagos
    await jobs.remindFull(monday);
    const mine = sent(full.adminEmail, 'storage.reminder');
    expect(mine).toHaveLength(1);
    expect(mine[0]!.subject).toContain('still almost out of storage');
    expect(mine[0]!.text).toMatch(/\(97%\)/);
    expect(mine[0]!.text).toContain('/trash');
    expect(sent(lawyer.email, 'storage.reminder')).toHaveLength(0);
    expect(sent(calm.adminEmail, 'storage.reminder')).toHaveLength(0);

    await jobs.remindFull(new Date(monday.getTime() + 3600_000)); // a retry: same week
    expect(sent(full.adminEmail, 'storage.reminder')).toHaveLength(1);
    await jobs.remindFull(new Date(monday.getTime() + 7 * 864e5)); // next Monday
    expect(sent(full.adminEmail, 'storage.reminder')).toHaveLength(2);
  });
});

describe('Usage above the upload area', () => {
  it('everyone who can upload sees the firm’s total and limit (Trash included), nothing more', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const kase = await addCase(f.admin, { assigneeIds: [lawyer.membershipId] });
    const other = await addCase(f.admin); // not the lawyer's: still counts in the firm's total
    await upload(f.admin, kase.id, pdf);
    const t = await upload(f.admin, other.id, docx);
    await f.admin.delete(`/documents/${t.id}`);
    const res = await lawyer.person.get(`/cases/${kase.id}/documents`);
    expect(res.body.storage).toEqual({
      usedBytes: pdf.data.length + docx.data.length,
      limitBytes: TRIAL.storageBytes,
    });
  });
});
