import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { MAX_UPLOAD_BYTES, TRIAL } from '@gaskiya/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { TrashService } from '../../src/cases/trash.service.js';
import { configureApp } from '../../src/configure-app.js';
import { DocumentsProcessor } from '../../src/documents/documents.processor.js';
import { createFileToken } from '../../src/documents/file-links.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { env } from '../../src/config/env.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let processor: DocumentsProcessor;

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
  processor = app.get(DocumentsProcessor);
  await resetDatabase();
});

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

/** Follows a signed link the way a browser would: no cookies, no firm header. */
const open = (path: string) => request(app.getHttpServer()).get(path).buffer(true);

async function team() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const outsider = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Unassigned');
  const outsiderStaff = await h.join(f.admin, f.slug, 'STAFF', 'Tobi Unassigned');
  const kase = await addCase(f.admin, { assigneeIds: [lawyer.membershipId] });
  return { ...f, lawyer, outsider, outsiderStaff, kase };
}

// ───────────────────────────── Upload ─────────────────────────────

describe('Uploading documents', () => {
  it('upload with a document type; stored privately under a random key, never the file name', async () => {
    const { lawyer, kase, firm } = await team();
    const doc = await upload(lawyer.person, kase.id, pdf, 'MOTION');
    expect(doc).toMatchObject({
      docType: 'MOTION',
      fileName: 'Statement of claim.pdf',
      mimeType: 'application/pdf',
      sizeBytes: pdf.data.length,
      uploadedByName: 'Bola Lawyer',
      textStatus: 'PENDING',
      canTrash: false,
    });
    const row = await unscoped.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(row.storageKey).toMatch(new RegExp(`^${firm.id}/${kase.id}/[0-9a-f-]{36}$`));
    expect(row.storageKey).not.toContain('claim');
    expect((await stat(resolve(env().STORAGE_LOCAL_DIR, row.storageKey))).size).toBe(
      pdf.data.length,
    );

    const list = (await lawyer.person.get(`/cases/${kase.id}/documents`)).body.documents;
    expect(list.map((d: { id: string }) => d.id)).toEqual([doc.id]);
  });

  it('checks what the file really is, the type field, and the 50 MB limit', async () => {
    const { admin, kase } = await team();
    const exe = await admin.upload(
      `/cases/${kase.id}/documents`,
      { docType: 'OTHER' },
      { name: 'claim.pdf', data: fixture('not-allowed.exe') },
    );
    expect(exe.status).toBe(400);
    expect(exe.body.error.fields.file).toBeDefined();

    const renamed = await admin.upload(
      `/cases/${kase.id}/documents`,
      { docType: 'OTHER' },
      { name: 'notes.txt', data: fixture('scan.png') },
    );
    expect(renamed.status).toBe(201);
    expect(renamed.body).toMatchObject({ mimeType: 'image/png', fileName: 'notes.png' });

    const noType = await admin.upload(`/cases/${kase.id}/documents`, {}, pdf);
    expect(noType.status).toBe(400);
    const noFile = await admin.upload(`/cases/${kase.id}/documents`, { docType: 'OTHER' });
    expect(noFile.status).toBe(400);

    const big = Buffer.concat([pdf.data, Buffer.alloc(MAX_UPLOAD_BYTES - pdf.data.length + 1)]);
    const tooBig = await admin.upload(
      `/cases/${kase.id}/documents`,
      { docType: 'OTHER' },
      { name: 'big.pdf', data: big },
    );
    expect(tooBig.status).toBe(413);
    expect(tooBig.body.error.message).toContain('50 MB');
  });

  it('multipart is refused without the upload header, and on every other route (CSRF)', async () => {
    const { admin, kase } = await team();
    const cookie = [...admin.cookies].map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
    const form = (path: string) =>
      request(app.getHttpServer())
        .post(path)
        .set('Cookie', cookie)
        .set('x-firm-slug', admin.slug!)
        .field('docType', 'OTHER')
        .attach('file', pdf.data, pdf.name);
    expect((await form(`/cases/${kase.id}/documents`)).status).toBe(415);
    expect((await form(`/cases/${kase.id}/notes`).set('x-gaskiya-upload', '1')).status).toBe(415);
  });

  it('the plan’s storage limit is enforced in the API, trash included', async () => {
    const { admin, kase, firm } = await team();
    // Pretend the firm already stores 25 GB less 10 bytes (one trashed file).
    await runAsFirm({ id: firm.id }, () =>
      unscoped.document.create({
        data: {
          firmId: firm.id,
          caseId: kase.id,
          docType: 'OTHER',
          storageKey: `${firm.id}/${kase.id}/filler`,
          fileName: 'filler.pdf',
          mimeType: 'application/pdf',
          sizeBytes: BigInt(TRIAL.storageBytes - 10),
          uploadedByName: 'x',
          deletedAt: new Date(),
        },
      }),
    );
    const res = await admin.upload(`/cases/${kase.id}/documents`, { docType: 'OTHER' }, pdf);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('STORAGE_LIMIT');
    expect(res.body.error.message).toContain('deleting documents for good in Trash');

    const usage = (await admin.get('/storage')).body;
    expect(usage).toMatchObject({
      usedBytes: TRIAL.storageBytes - 10,
      trashBytes: TRIAL.storageBytes - 10,
      limitBytes: TRIAL.storageBytes,
    });
    await unscoped.document.deleteMany({ where: { firmId: firm.id } });
  });

  it('storage usage is for Admins only', async () => {
    const { admin, lawyer, kase } = await team();
    await upload(admin, kase.id, pdf);
    await upload(admin, kase.id, docx, 'CORRESPONDENCE');
    const usage = (await admin.get('/storage')).body;
    expect(usage).toMatchObject({
      usedBytes: pdf.data.length + docx.data.length,
      documents: 2,
      trashBytes: 0,
    });
    expect(usage.byType).toHaveLength(2);
    expect((await lawyer.person.get('/storage')).status).toBe(403);
  });
});

// ───────────────────────────── Text ─────────────────────────────

describe('Text extraction', () => {
  it('PDF and Word text is stored; a picture is “no text found”', async () => {
    const { admin, kase } = await team();
    const a = await upload(admin, kase.id, pdf);
    const b = await upload(admin, kase.id, docx);
    const c = await upload(admin, kase.id, png);
    const run = async (id: string) => {
      const row = await unscoped.document.findUniqueOrThrow({ where: { id } });
      return runAsFirm({ id: row.firmId }, () => processor.extract(id));
    };
    expect(await run(a.id)).toEqual({ status: 'EXTRACTED' });
    expect(await run(b.id)).toEqual({ status: 'EXTRACTED' });
    expect(await run(c.id)).toEqual({ status: 'NO_TEXT' });
    expect(await run(a.id)).toEqual({ status: 'EXTRACTED' }); // idempotent

    const texts = await unscoped.documentText.findMany({
      where: { documentId: { in: [a.id, b.id, c.id] } },
    });
    const byDoc = new Map(texts.map((t) => [t.documentId, t]));
    expect(byDoc.get(a.id)?.content).toContain('Statement of claim');
    expect(byDoc.get(b.id)?.content).toContain('hearing bundle');
    expect(byDoc.get(c.id)).toMatchObject({ status: 'NO_TEXT', content: '' });
    expect(texts).toHaveLength(3);

    const list = (await admin.get(`/cases/${kase.id}/documents`)).body.documents;
    expect(new Set(list.map((d: { textStatus: string }) => d.textStatus))).toEqual(
      new Set(['EXTRACTED', 'NO_TEXT']),
    );
  });
});

// ───────────────────────────── Download links ─────────────────────────────

describe('Private files and signed links', () => {
  it('a signed link downloads the file; a copied link stops working after 5 minutes', async () => {
    const { lawyer, kase, firm } = await team();
    const doc = await upload(lawyer.person, kase.id, pdf);
    const link = await lawyer.person.get(`/documents/${doc.id}/link`);
    expect(link.status).toBe(200);
    expect(link.body.path).toMatch(/^\/files\//);
    expect(link.body.path).not.toMatch(/b-cdn|bunny/);
    const ttl = new Date(link.body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(4.5 * 60_000);
    expect(ttl).toBeLessThanOrEqual(5 * 60_000);

    const got = await open(link.body.path);
    expect(got.status).toBe(200);
    expect(got.headers['content-type']).toBe('application/pdf');
    expect(got.headers['content-disposition']).toMatch(
      /^attachment; filename="Statement of claim.pdf"/,
    );
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    expect(got.headers['cache-control']).toContain('no-store');
    expect(Buffer.compare(got.body as Buffer, pdf.data)).toBe(0);

    const inline = await lawyer.person.get(`/documents/${doc.id}/link?disposition=inline`);
    expect((await open(inline.body.path)).headers['content-disposition']).toMatch(/^inline;/);

    // A link made 5 minutes and a second ago has expired.
    const old = createFileToken(
      { d: doc.id, f: firm.id, x: 'attachment' },
      Date.now() - 5 * 60_000 - 1000,
    );
    expect((await open(`/files/${old.token}`)).status).toBe(404);

    // Tampering with the link (another document, same signature) fails.
    const [payload, mac] = link.body.path.slice('/files/'.length).split('.');
    const forged = Buffer.from(
      JSON.stringify({
        ...JSON.parse(Buffer.from(payload, 'base64url').toString()),
        d: '0'.repeat(36),
      }),
    ).toString('base64url');
    expect((await open(`/files/${forged}.${mac}`)).status).toBe(404);
    expect((await open('/files/nonsense')).status).toBe(404);
  });

  it('a link stops working as soon as the document goes to trash', async () => {
    const { admin, kase } = await team();
    const doc = await upload(admin, kase.id, pdf);
    const link = (await admin.get(`/documents/${doc.id}/link`)).body.path;
    expect((await open(link)).status).toBe(200);
    expect((await admin.delete(`/documents/${doc.id}`)).status).toBe(204);
    expect((await open(link)).status).toBe(404);
  });
});

// ───────────────────────────── Case access and isolation ─────────────────────────────

describe('Case access for documents', () => {
  it('an unassigned Lawyer or Staff member cannot see, upload to or get a link for them', async () => {
    const { lawyer, outsider, outsiderStaff, kase } = await team();
    const doc = await upload(lawyer.person, kase.id, pdf);
    for (const p of [outsider.person, outsiderStaff.person]) {
      expect((await p.get(`/cases/${kase.id}/documents`)).status).toBe(404);
      expect(
        (await p.upload(`/cases/${kase.id}/documents`, { docType: 'OTHER' }, pdf)).status,
      ).toBe(404);
      expect((await p.get(`/documents/${doc.id}/link`)).status).toBe(404);
    }
  });

  it('only Admins move documents to trash', async () => {
    const { lawyer, kase } = await team();
    const doc = await upload(lawyer.person, kase.id, pdf);
    expect((await lawyer.person.delete(`/documents/${doc.id}`)).status).toBe(403);
  });
});

describe('Firm isolation for documents', () => {
  it('firm B can never list, upload to, link or trash firm A’s documents', async () => {
    const a = await team();
    const b = await h.newFirm();
    const doc = await upload(a.admin, a.kase.id, pdf);
    expect((await b.admin.get(`/cases/${a.kase.id}/documents`)).status).toBe(404);
    expect(
      (await b.admin.upload(`/cases/${a.kase.id}/documents`, { docType: 'OTHER' }, pdf)).status,
    ).toBe(404);
    expect((await b.admin.get(`/documents/${doc.id}/link`)).status).toBe(404);
    expect((await b.admin.delete(`/documents/${doc.id}`)).status).toBe(404);
    expect((await b.admin.post(`/trash/documents/${doc.id}/restore`)).status).toBe(404);
    expect((await b.admin.get('/storage')).body.usedBytes).toBe(0);
    // A link signed for firm B's id can't reach firm A's document.
    const wrongFirm = createFileToken({ d: doc.id, f: b.firm.id, x: 'attachment' });
    expect((await open(`/files/${wrongFirm.token}`)).status).toBe(404);
  });
});

// ───────────────────────────── Trash ─────────────────────────────

describe('Documents in trash', () => {
  it('trash, list, restore; restoring needs its case back first', async () => {
    const { admin, kase } = await team();
    const doc = await upload(admin, kase.id, pdf);
    await admin.delete(`/documents/${doc.id}`);
    expect((await admin.get(`/cases/${kase.id}/documents`)).body.documents).toEqual([]);
    const trash = (await admin.get('/trash')).body;
    expect(trash.documents).toHaveLength(1);
    expect(trash.documents[0]).toMatchObject({
      id: doc.id,
      name: 'Statement of claim.pdf',
      deletedByName: 'Ada Admin',
    });
    expect(trash.documents[0].detail).toContain(kase.title);

    expect((await admin.post(`/trash/documents/${doc.id}/restore`)).status).toBe(204);
    expect((await admin.get(`/cases/${kase.id}/documents`)).body.documents).toHaveLength(1);

    await admin.delete(`/documents/${doc.id}`);
    await admin.delete(`/cases/${kase.id}`);
    expect((await admin.post(`/trash/documents/${doc.id}/restore`)).status).toBe(409);
  });

  it('the purge deletes stored files before the rows, for trashed documents and trashed cases', async () => {
    const { admin, kase, firm } = await team();
    const other = await addCase(admin);
    const lone = await upload(admin, kase.id, pdf);
    const inCase = await upload(admin, other.id, docx);
    const kept = await upload(admin, kase.id, png);
    await admin.delete(`/documents/${lone.id}`);
    await admin.delete(`/cases/${other.id}`);
    const keys = await unscoped.document.findMany({
      where: { firmId: firm.id },
      select: { id: true, storageKey: true },
    });
    const key = (id: string) => keys.find((k) => k.id === id)!.storageKey;
    const exists = (k: string) =>
      stat(resolve(env().STORAGE_LOCAL_DIR, k)).then(
        () => true,
        () => false,
      );

    const later = new Date(Date.now() + 31 * 864e5);
    const result = await app.get(TrashService).purge(later);
    expect(result.documents).toBeGreaterThanOrEqual(2);
    expect(await exists(key(lone.id))).toBe(false);
    expect(await exists(key(inCase.id))).toBe(false);
    expect(await exists(key(kept.id))).toBe(true);
    expect(await unscoped.document.findUnique({ where: { id: lone.id } })).toBeNull();
    expect(await unscoped.document.findUnique({ where: { id: kept.id } })).not.toBeNull();
    expect(await app.get(TrashService).purge(later)).toMatchObject({ documents: 0 }); // idempotent
  });
});
