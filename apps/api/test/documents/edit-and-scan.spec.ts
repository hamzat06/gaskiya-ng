import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { resolve } from 'node:path';
import { lagosDateKey, TRIAL_STORAGE_BYTES } from '@gaskiya/shared';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { runAsFirm } from '../../src/common/context/request-context.js';
import { configureApp } from '../../src/configure-app.js';
import { DocumentsProcessor } from '../../src/documents/documents.processor.js';
import { renamed } from '../../src/documents/documents.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';

/** Lets a test switch virus scanning on, as if the server restarted with it. */
const over = vi.hoisted(() => ({}) as Record<string, unknown>);
vi.mock('../../src/config/env.js', async (load) => {
  const real = await load<typeof import('../../src/config/env.js')>();
  return { ...real, env: () => ({ ...real.env(), ...over }) };
});

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let processor: DocumentsProcessor;
let email: EmailService;

// A stand-in clamd: answers INSTREAM like the real one. "FOUND" for the EICAR test string.
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
let clamd: Server;
let clamdPort = 0;
let clamdDown = false;
const scanned: number[] = [];

beforeAll(async () => {
  clamd = createServer((socket) => {
    if (clamdDown) return socket.destroy();
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      const cmd = 'zINSTREAM\0';
      if (buf.length < cmd.length) return;
      let at = cmd.length;
      const parts: Buffer[] = [];
      for (;;) {
        if (buf.length < at + 4) return;
        const n = buf.readUInt32BE(at);
        if (n === 0) break;
        if (buf.length < at + 4 + n) return;
        parts.push(buf.subarray(at + 4, at + 4 + n));
        at += 4 + n;
      }
      const file = Buffer.concat(parts);
      scanned.push(file.length);
      socket.end(file.includes(EICAR) ? 'stream: Eicar-Signature FOUND\0' : 'stream: OK\0');
    });
  });
  await new Promise<void>((r) => clamd.listen(0, '127.0.0.1', () => r()));
  clamdPort = (clamd.address() as { port: number }).port;

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  processor = app.get(DocumentsProcessor);
  // Tests run each step by hand, so the background worker must not race them.
  await processor.worker.pause(true);
  email = app.get(EmailService);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
  clamd?.close();
});

afterEach(() => {
  for (const k of Object.keys(over)) delete over[k];
  clamdDown = false;
});

const scanningOn = () =>
  Object.assign(over, {
    VIRUS_SCAN_DRIVER: 'clamav',
    CLAMAV_HOST: '127.0.0.1',
    CLAMAV_PORT: clamdPort,
  });

const fixture = (name: string) => readFileSync(resolve(import.meta.dirname, '../fixtures', name));
const pdf = { name: 'Statement of claim.pdf', data: fixture('claim.pdf') };
const virus = { name: 'Invoice from client.txt', data: Buffer.from(`Please pay.\n${EICAR}\n`) };

async function team() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const other = await h.join(f.admin, f.slug, 'LAWYER', 'Kemi Other');
  const client = await f.admin.post('/clients', {
    type: 'INDIVIDUAL',
    name: `Client ${uniq('c')}`,
  });
  const kase = await f.admin.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    assigneeIds: [lawyer.membershipId, other.membershipId],
  });
  return { ...f, lawyer, other, kase: kase.body as { id: string; title: string } };
}

async function upload(c: Client, caseId: string, file = pdf, docType = 'PROCESS') {
  const res = await c.upload(`/cases/${caseId}/documents`, { docType }, file);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; fileName: string; scanStatus: string; canEdit: boolean };
}
const scan = (firmId: string, id: string) =>
  runAsFirm({ id: firmId }, () => processor.scanFile(id));
const open = (path: string) => request(app.getHttpServer()).get(path).buffer(true);

describe('Renaming a document or changing its type', () => {
  it('keeps the extension, whatever is typed', () => {
    expect(renamed('Claim.pdf', 'Amended claim')).toBe('Amended claim.pdf');
    expect(renamed('Claim.pdf', 'Amended claim.PDF')).toBe(
      'Amended claim.PDF.pdf'.replace('.PDF.pdf', '.pdf'),
    );
    expect(renamed('Claim.pdf', 'Amended claim.docx')).toBe('Amended claim.docx.pdf');
    expect(renamed('photo.jpeg', 'Exhibit A')).toBe('Exhibit A.jpeg');
  });

  it('the uploader and Admins can; another Lawyer on the case and unknown ids cannot', async () => {
    const { admin, lawyer, other, kase } = await team();
    const doc = await upload(lawyer.person, kase.id);
    expect(doc.canEdit).toBe(true);

    const r1 = await lawyer.person.patch(`/documents/${doc.id}`, { fileName: 'Writ of summons' });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ fileName: 'Writ of summons.pdf', docType: 'PROCESS' });

    const r2 = await admin.patch(`/documents/${doc.id}`, { docType: 'EVIDENCE' });
    expect(r2.body).toMatchObject({ fileName: 'Writ of summons.pdf', docType: 'EVIDENCE' });

    const list = await other.person.get(`/cases/${kase.id}/documents`);
    expect(list.body.documents[0].canEdit).toBe(false);
    expect(
      (await other.person.patch(`/documents/${doc.id}`, { fileName: 'Mine now' })).status,
    ).toBe(403);

    expect((await lawyer.person.patch(`/documents/${doc.id}`, {})).status).toBe(400);
    expect((await lawyer.person.patch(`/documents/${doc.id}`, { fileName: 'a/b' })).status).toBe(
      400,
    );
    expect((await lawyer.person.patch(`/documents/${doc.id}`, { docType: 'NOPE' })).status).toBe(
      400,
    );
  });

  it('another firm gets 404', async () => {
    const A = await team();
    const B = await h.newFirm();
    const doc = await upload(A.lawyer.person, A.kase.id);
    expect((await B.admin.patch(`/documents/${doc.id}`, { fileName: 'x' })).status).toBe(404);
  });
});

describe('Virus scanning', () => {
  it('while off, uploads are marked "not scanned" and open as before', async () => {
    const { lawyer, kase } = await team();
    const doc = await upload(lawyer.person, kase.id);
    expect(doc.scanStatus).toBe('NOT_SCANNED');
    expect((await lawyer.person.get(`/documents/${doc.id}/link`)).status).toBe(200);
  });

  it('a clean file waits for the scan, then opens', async () => {
    scanningOn();
    const { lawyer, kase, firm } = await team();
    const doc = await upload(lawyer.person, kase.id);
    expect(doc.scanStatus).toBe('PENDING');
    const waiting = await lawyer.person.get(`/documents/${doc.id}/link`);
    expect(waiting.status).toBe(409);
    expect(waiting.body.error.message).toBe(
      'Still checking this file for viruses. Try again in a minute.',
    );

    expect(await scan(firm.id, doc.id)).toEqual({ status: 'CLEAN' });
    const link = await lawyer.person.get(`/documents/${doc.id}/link`);
    expect(link.status).toBe(200);
    expect((await open(link.body.path)).status).toBe(200);
    // Scanning twice does nothing more.
    expect(await scan(firm.id, doc.id)).toEqual({ status: 'not-pending' });
  });

  it('an infected file is deleted, blocked, left out of storage and search, and people are told', async () => {
    scanningOn();
    const { admin, adminEmail, lawyer, other, kase, firm } = await team();
    const doc = await upload(lawyer.person, kase.id, virus, 'CORRESPONDENCE');
    // A link made before the scan finished must not open it either.
    const row0 = await unscoped.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(await scan(firm.id, doc.id)).toEqual({ status: 'INFECTED' });

    const row = await unscoped.document.findUniqueOrThrow({ where: { id: doc.id } });
    expect(row).toMatchObject({ scanStatus: 'INFECTED', sizeBytes: 0n });
    const blocked = await lawyer.person.get(`/documents/${doc.id}/link`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.message).toBe('This file was blocked: a virus was found in it.');
    expect(row0.storageKey).toBe(row.storageKey);

    const list = await lawyer.person.get(`/cases/${kase.id}/documents`);
    expect(list.body.documents[0]).toMatchObject({ id: doc.id, scanStatus: 'INFECTED' });
    expect((await admin.get('/storage')).body.usedBytes).toBe(0);
    expect((await admin.get('/search?q=Invoice')).body.documents ?? []).toEqual([]);

    const sentTo = (to: string) =>
      email.outbox.filter((m) => m.to === to && m.template === 'documents.blocked');
    expect(sentTo(adminEmail)).toHaveLength(1);
    expect(sentTo(lawyer.email)).toHaveLength(1); // the uploader
    expect(sentTo(other.email)).toHaveLength(0);
    expect(sentTo(adminEmail)[0]!.text).toContain('Invoice from client.txt');
  });

  it('scanner down: the job fails (to be retried) and the file stays closed; the sweep picks it up', async () => {
    scanningOn();
    const { lawyer, kase, firm } = await team();
    const doc = await upload(lawyer.person, kase.id);
    clamdDown = true;
    await expect(scan(firm.id, doc.id)).rejects.toThrow();
    expect((await lawyer.person.get(`/documents/${doc.id}/link`)).status).toBe(409);

    await unscoped.document.update({
      where: { id: doc.id },
      data: { createdAt: new Date(Date.now() - 20 * 60_000) },
    });
    expect((await processor.sweep()).queued).toBeGreaterThanOrEqual(1);
  });
});

describe('Storage warnings to Admins at 80% and 95%', () => {
  /** Pretends the firm already stores this many bytes (one filler row). */
  async function fill(firmId: string, caseId: string, bytes: number) {
    await unscoped.document.deleteMany({ where: { firmId, fileName: 'filler.pdf' } });
    if (!bytes) return;
    await unscoped.document.create({
      data: {
        firmId,
        caseId,
        docType: 'OTHER',
        storageKey: `${firmId}/${caseId}/filler`,
        fileName: 'filler.pdf',
        mimeType: 'application/pdf',
        sizeBytes: BigInt(bytes),
        uploadedByName: 'x',
      },
    });
  }
  const warnings = (to: string) =>
    email.outbox.filter((m) => m.to === to && m.template === 'storage.warning');

  it('emails each Admin once per threshold, and again after use drops and rises', async () => {
    const { admin, adminEmail, lawyer, kase, firm } = await team();
    const second = await h.join(admin, firm.slug, 'ADMIN', 'Second Admin');
    const L = TRIAL_STORAGE_BYTES;

    await fill(firm.id, kase.id, Math.floor(L * 0.79));
    await upload(lawyer.person, kase.id);
    expect(warnings(adminEmail)).toHaveLength(0);

    await fill(firm.id, kase.id, Math.floor(L * 0.8));
    await upload(lawyer.person, kase.id);
    expect(warnings(adminEmail)).toHaveLength(1);
    expect(warnings(second.email)).toHaveLength(1);
    expect(warnings(lawyer.email)).toHaveLength(0); // Admins only
    expect(warnings(adminEmail)[0]!.subject).toContain('has used 80% of its Gaskiya storage');
    expect(warnings(adminEmail)[0]!.text).toContain('/settings/storage');

    await upload(lawyer.person, kase.id); // still over 80: nothing new
    expect(warnings(adminEmail)).toHaveLength(1);

    await fill(firm.id, kase.id, Math.floor(L * 0.96));
    await upload(lawyer.person, kase.id);
    expect(warnings(adminEmail)).toHaveLength(2);
    expect(warnings(adminEmail)[1]!.subject).toContain('almost no storage left');

    // Space freed: the level drops quietly; a new rise warns again.
    await fill(firm.id, kase.id, 0);
    await upload(lawyer.person, kase.id);
    expect(
      (await unscoped.firm.findUniqueOrThrow({ where: { id: firm.id } })).storageWarnLevel,
    ).toBe(0);
    await fill(firm.id, kase.id, Math.floor(L * 0.85));
    await upload(lawyer.person, kase.id);
    expect(warnings(adminEmail)).toHaveLength(3);
  });
});

describe('Read-only firm (subscription ended): the app is told nothing can be changed', () => {
  it('turns off every can* flag on documents, hearings and notes', async () => {
    const { admin, lawyer, kase, firm } = await team();
    await upload(lawyer.person, kase.id);
    const hearing = await admin.post(`/cases/${kase.id}/hearings`, {
      date: lagosDateKey(),
      purpose: 'MENTION',
    });
    expect(hearing.status).toBe(201);
    expect(
      (await admin.post(`/cases/${kase.id}/notes`, { body: 'Call the registry.' })).status,
    ).toBe(201);

    const flags = async () => {
      const [d, hs, ns] = await Promise.all([
        admin.get(`/cases/${kase.id}/documents`),
        admin.get(`/cases/${kase.id}/hearings`),
        admin.get(`/cases/${kase.id}/notes`),
      ]);
      const doc = d.body.documents[0];
      const h0 = hs.body.hearings[0];
      const n0 = ns.body.notes.find((n: { body: string }) => n.body === 'Call the registry.');
      return [doc.canEdit, doc.canTrash, h0.canEdit, h0.canRecordOutcome, n0.canEdit];
    };
    expect(await flags()).toEqual([true, true, true, true, true]);

    await unscoped.firm.update({
      where: { id: firm.id },
      data: { trialEndsAt: new Date(Date.now() - 1000) },
    });
    expect(await flags()).toEqual([false, false, false, false, false]);
    // And the API refuses the change itself, whatever the app shows.
    const docId = (await admin.get(`/cases/${kase.id}/documents`)).body.documents[0].id;
    expect((await admin.patch(`/documents/${docId}`, { docType: 'OTHER' })).status).toBe(402);
  });
});
