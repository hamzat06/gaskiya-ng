// Files are firm-isolated and never public (decided 30 Dec 2026), on the s3 driver against the
// local Garage (R2 on staging and production):
// - one firm's file can never be signed for, or served to, another firm;
// - code acting for a firm can't touch another firm's keys;
// - nothing in the bucket can be read, listed or written without its key, and no API response
//   ever names the bucket or the storage host.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { configureApp } from '../../src/configure-app.js';
import { createFileToken } from '../../src/documents/file-links.js';
import {
  firmOfKey,
  ForeignStorageKeyError,
  StorageService,
} from '../../src/storage/storage.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { LOCAL_S3, useLocalS3Storage } from '../helpers/local-s3.js';

const bucket = await useLocalS3Storage();

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
const pdf = readFileSync(resolve(import.meta.dirname, '../fixtures/claim.pdf'));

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

/** A firm with one uploaded, clean document. */
async function firmWithDocument() {
  const f = await h.newFirm();
  const admin: Client = f.admin;
  const client = await admin.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  const kase = await admin.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
  });
  const up = await admin.upload(
    `/cases/${kase.body.id}/documents`,
    { docType: 'PROCESS' },
    { name: 'claim.pdf', data: pdf },
  );
  expect(up.status, JSON.stringify(up.body)).toBe(201);
  const row = await unscoped.document.findUniqueOrThrow({ where: { id: up.body.id } });
  return { ...f, admin, docId: row.id, key: row.storageKey, caseId: kase.body.id as string };
}
const open = (path: string) => request(app.getHttpServer()).get(path).buffer(true);

describe('firm isolation for files', () => {
  it('keys name their firm', () => {
    const id = '01a2c3fc-d873-71f4-af75-d1146fda6bd3';
    expect(firmOfKey(`${id}/case/doc`)).toBe(id);
    expect(firmOfKey(`${id}/branding/logo.png`)).toBe(id);
    expect(firmOfKey(`imports/${id}/x.xlsx`)).toBe(id);
    expect(firmOfKey(`exports/${id}/x.xlsx`)).toBe(id);
    expect(firmOfKey('db/gaskiya-2027-01-04.dump.age')).toBeNull();
    expect(firmOfKey(`imports/not-a-firm/${id}`)).toBeNull();
  });

  it("a link signed for firm A's document can never serve it as firm B's, or be altered", async () => {
    const a = await firmWithDocument();
    const b = await h.newFirm();
    const good = createFileToken({ d: a.docId, f: a.firm.id, x: 'attachment' });
    expect((await open(`/files/${good.token}`)).status).toBe(200);

    // Signed, but naming firm B: no row of B's has that id.
    const asB = createFileToken({ d: a.docId, f: b.firm.id, x: 'attachment' });
    expect((await open(`/files/${asB.token}`)).status).toBe(404);

    // Firm A's link with its firm changed by hand: the signature no longer matches.
    const [payload, mac] = good.token.split('.');
    const forged = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    forged.f = b.firm.id;
    const forgedToken = `${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${mac}`;
    expect((await open(`/files/${forgedToken}`)).status).toBe(404);

    // An export's link never opens a document.
    const asExport = createFileToken({ d: a.docId, f: a.firm.id, x: 'attachment', k: 'export' });
    expect((await open(`/files/${asExport.token}`)).status).toBe(404);

    // Firm B's Admin can't get a link for it at all.
    expect((await b.admin.get(`/documents/${a.docId}/link`)).status).toBe(404);
  });

  it("a document row pointing at another firm's file is never served", async () => {
    const a = await firmWithDocument();
    const b = await firmWithDocument();
    // As if A's row had been changed to point at a real file of B's (keys are unique: a copy).
    const storage = app.get(StorageService);
    const foreign = `${b.firm.id}/${b.caseId}/copy-${uniq('k')}`;
    await storage.put(foreign, await storage.get(b.key), 'application/pdf');
    await unscoped.document.update({ where: { id: a.docId }, data: { storageKey: foreign } });
    const link = createFileToken({ d: a.docId, f: a.firm.id, x: 'attachment' });
    expect((await open(`/files/${link.token}`)).status).toBe(404);
  });

  it("code acting for a firm can't read, write or delete another firm's files", async () => {
    const a = await firmWithDocument();
    const b = await firmWithDocument();
    const storage = app.get(StorageService);
    await runAsFirm({ id: a.firm.id }, async () => {
      expect((await storage.get(a.key)).length).toBe(pdf.length);
      await expect(storage.get(b.key)).rejects.toBeInstanceOf(ForeignStorageKeyError);
      await expect(storage.getStream(b.key)).rejects.toBeInstanceOf(ForeignStorageKeyError);
      await expect(storage.delete(b.key)).rejects.toBeInstanceOf(ForeignStorageKeyError);
      await expect(
        storage.put(`${b.firm.id}/x/y`, Buffer.from('x'), 'text/plain'),
      ).rejects.toBeInstanceOf(ForeignStorageKeyError);
      await expect(storage.get('db/gaskiya-2027-01-04.dump.age')).rejects.toBeInstanceOf(
        ForeignStorageKeyError,
      );
    });
    // B's file is untouched.
    expect((await storage.get(b.key)).length).toBe(pdf.length);
  });
});

describe('nothing is ever public', () => {
  it('without the key, the bucket refuses to read, list or write', async () => {
    const a = await firmWithDocument();
    const base = `${LOCAL_S3.endpoint}/${bucket}`;
    const read = await fetch(`${base}/${a.key}`);
    expect(read.status).toBe(403);
    const list = await fetch(`${base}?list-type=2`);
    expect(list.status).toBe(403);
    const write = await fetch(`${base}/${a.firm.id}/planted`, { method: 'PUT', body: 'x' });
    expect(write.status).toBe(403);
    expect(await read.text()).not.toContain('%PDF');
  });

  it('no API response names the bucket or the storage host', async () => {
    const a = await firmWithDocument();
    const bodies = [
      (await a.admin.get(`/cases/${a.caseId}/documents`)).body,
      (await a.admin.get(`/documents/${a.docId}/link`)).body,
      (await a.admin.get(`/documents/${a.docId}/link?disposition=inline`)).body,
      (await a.admin.get('/storage')).body,
      (await a.admin.get('/trash')).body,
    ];
    const text = JSON.stringify(bodies);
    expect(text).toContain('/files/');
    for (const host of [bucket, '127.0.0.1:3900', 'cloudflarestorage', 'r2.dev', a.key])
      expect(text).not.toContain(host);
  });
});
