import { readFileSync } from 'node:fs';
import { stat, utimes } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// The operator console's module only exists with OPS_ENABLED (src/app.module.ts): this file reads
// its alerts, so it switches it on itself, before AppModule is imported.
vi.hoisted(() => {
  process.env.OPS_ENABLED = 'true';
  process.env.OPS_JWT_SECRET = 'ops-jwt-secret-for-tests-0123456789abcdef';
  process.env.OPS_PROXY_SECRET = 'ops-proxy-secret-for-tests-0123456789abcd';
});
import { AppModule } from '../../src/app.module.js';
import { TRIAL } from '@gaskiya/shared';
import { TrashService } from '../../src/cases/trash.service.js';
import { configureApp } from '../../src/configure-app.js';
import { StorageJobsService } from '../../src/documents/storage-jobs.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { OpsReadService } from '../../src/ops/ops-read.service.js';
import { getQueueToken } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { QUEUES } from '../../src/jobs/queues.js';
import { StorageService } from '../../src/storage/storage.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { env } from '../../src/config/env.js';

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
  stat(resolve(env().STORAGE_LOCAL_DIR, key)).then(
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

// ───────────────────────────── Plan changes ─────────────────────────────

const GB = 1024 ** 3;

async function payFor(admin: Client, plan: 'SOLO' | 'CHAMBERS' | 'FIRM') {
  const chosen = await admin.post('/billing/choose', { plan, interval: 'MONTHLY' });
  expect(chosen.body.kind, JSON.stringify(chosen.body)).toBe('CHECKOUT');
  await admin.post('/billing/test-checkout', {
    reference: chosen.body.reference,
    outcome: 'success',
  });
  expect(
    (await admin.post('/billing/verify', { reference: chosen.body.reference })).body.result,
  ).toBe('paid');
}

describe('Plan changes check storage like seats', () => {
  it('a downgrade below what the firm stores is blocked until it fits; bigger plans are fine', async () => {
    const f = await h.newFirm();
    await unscoped.firm.update({
      where: { id: f.firm.id },
      data: { trialEndsAt: new Date(Date.now() - 864e5) },
    });
    await payFor(f.admin, 'FIRM');
    const kase = await addCase(f.admin);
    const big = await filler(f.firm.id, kase.id, 12 * GB);

    const q = (await f.admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body;
    expect(q).toMatchObject({
      kind: 'SCHEDULED',
      storage: { usedBytes: 12 * GB, limitBytes: 10 * GB },
      storageToFreeBytes: 2 * GB,
    });
    const res = await f.admin.post('/billing/choose', { plan: 'CHAMBERS', interval: 'MONTHLY' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatchObject({
      code: 'STORAGE_LIMIT',
      message: 'You’re using 12 GB; Chambers includes 10 GB. Free 2 GB or choose a bigger plan.',
    });
    expect(
      (await unscoped.subscription.findUniqueOrThrow({ where: { firmId: f.firm.id } })).pendingPlan,
    ).toBeNull();
    expect(
      (await f.admin.get('/billing/quote?plan=PRO&interval=MONTHLY')).body.storageToFreeBytes,
    ).toBe(0);

    // Freed (in Trash still counts; deleted for good doesn't): now it can be scheduled.
    await f.admin.delete(`/documents/${big.id}`);
    expect(
      (await f.admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body.storageToFreeBytes,
    ).toBe(2 * GB);
    await f.admin.delete(`/trash/documents/${big.id}`);
    const ok = await f.admin.post('/billing/choose', { plan: 'CHAMBERS', interval: 'MONTHLY' });
    expect(ok.body).toMatchObject({ kind: 'SCHEDULED' });
  });

  it('trial → plan: a plan smaller than what the trial firm stores is blocked; paying again for the same plan never is', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    await filler(f.firm.id, kase.id, 6 * GB);
    const solo = await f.admin.post('/billing/choose', { plan: 'SOLO', interval: 'MONTHLY' });
    expect(solo.status).toBe(409);
    expect(solo.body.error.message).toBe(
      'You’re using 6 GB; Solo includes 5 GB. Free 1 GB or choose a bigger plan.',
    );
    // Chambers (10 GB) fits.
    expect(
      (await f.admin.get('/billing/quote?plan=CHAMBERS&interval=MONTHLY')).body.storageToFreeBytes,
    ).toBe(0);

    // A firm whose Solo plan ended while over 5 GB can still pay for Solo again (nothing gets
    // worse), so it can get back in and free space.
    await unscoped.firm.update({
      where: { id: f.firm.id },
      data: {
        plan: 'SOLO',
        subscriptionStatus: 'EXPIRED',
        trialEndsAt: new Date(Date.now() - 864e5),
      },
    });
    const again = (await f.admin.get('/billing/quote?plan=SOLO&interval=MONTHLY')).body;
    expect(again).toMatchObject({ kind: 'CHECKOUT', storageToFreeBytes: 0 });
  });
});

describe('Trial ending with more stored than the next plan allows', () => {
  const at = (days: number) => new Date(Date.now() + days * 864e5);

  it('Admins see it in the firm context in the last 7 days (the plan paid for, else the cheapest)', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const kase = await addCase(f.admin);
    await filler(f.firm.id, kase.id, 7 * GB);

    await unscoped.firm.update({ where: { id: f.firm.id }, data: { trialEndsAt: at(10) } });
    expect((await f.admin.get('/firms/current')).body.trialStorage).toBeNull();

    await unscoped.firm.update({ where: { id: f.firm.id }, data: { trialEndsAt: at(6) } });
    expect((await f.admin.get('/firms/current')).body.trialStorage).toEqual({
      plan: 'SOLO',
      usedBytes: 7 * GB,
      limitBytes: 5 * GB,
    });
    expect((await lawyer.person.get('/firms/current')).body.trialStorage).toBeNull();

    // Chose Chambers during the trial (10 GB): fits.
    await unscoped.firm.update({ where: { id: f.firm.id }, data: { plan: 'CHAMBERS' } });
    expect((await f.admin.get('/firms/current')).body.trialStorage).toBeNull();
  });

  it('emails Admins 7 days and 1 day before the end, once each, only when over', async () => {
    const jobs = app.get(StorageJobsService);
    const over = await h.newFirm();
    const fits = await h.newFirm();
    await filler(over.firm.id, (await addCase(over.admin)).id, 7 * GB);
    await filler(fits.firm.id, (await addCase(fits.admin)).id, 1 * GB);
    // Trials ending at 23:00 Lagos on Mon 11 Jan 2027.
    const ends = new Date('2027-01-11T22:00:00Z');
    for (const f of [over, fits])
      await unscoped.firm.update({ where: { id: f.firm.id }, data: { trialEndsAt: ends } });
    const nineAm = (dateKey: string) => new Date(`${dateKey}T08:00:00Z`);
    const mail = () => sent(over.adminEmail, 'storage.trial-ending');

    await jobs.trialCheck(nineAm('2027-01-03')); // 8 days before: nothing
    expect(mail()).toHaveLength(0);
    await jobs.trialCheck(nineAm('2027-01-04')); // 7 days
    expect(mail()).toHaveLength(1);
    expect(mail()[0]!.text).toContain(
      'You’re using 7 GB; Solo includes 5 GB. Free 2 GB or choose a bigger plan.',
    );
    expect(mail()[0]!.text).toContain('/trash');
    await jobs.trialCheck(nineAm('2027-01-04')); // a retry: no second copy
    await jobs.trialCheck(nineAm('2027-01-07')); // 4 days: nothing
    expect(mail()).toHaveLength(1);
    await jobs.trialCheck(nineAm('2027-01-10')); // 1 day
    expect(mail()).toHaveLength(2);
    expect(sent(fits.adminEmail, 'storage.trial-ending')).toHaveLength(0);
  });
});

// ───────────────────────────── Two uploads at once; orphans and the storage check ─────────────────────────────

describe('Two uploads at once against the limit', () => {
  it('only one fits: the other is refused, its file deleted, no intent left behind', async () => {
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    // Room for one more copy of the PDF, not two.
    await filler(f.firm.id, kase.id, TRIAL.storageBytes - Math.floor(pdf.data.length * 1.5));
    const [a, b] = await Promise.all([
      f.admin.upload(`/cases/${kase.id}/documents`, { docType: 'OTHER' }, pdf),
      f.admin.upload(`/cases/${kase.id}/documents`, { docType: 'OTHER' }, pdf),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 403]);
    expect([a, b].find((r) => r.status === 403)!.body.error.code).toBe('STORAGE_LIMIT');
    const usage = (await f.admin.get('/storage')).body;
    expect(usage.usedBytes).toBeLessThanOrEqual(TRIAL.storageBytes);
    expect(usage.documents).toBe(2); // the filler and one PDF
    // On disk: only the saved one (the filler has no file).
    const files = await storage.list([`${f.firm.id}/`]);
    expect(files).toHaveLength(1);
    expect(await unscoped.pendingUpload.count({ where: { firmId: f.firm.id } })).toBe(0);
  });
});

describe('Orphans: upload intents, retried cleanup, the weekly storage check', () => {
  const DAY = 864e5;
  const age = async (key: string, days: number) => {
    const t = new Date(Date.now() - days * DAY);
    await utimes(resolve(env().STORAGE_LOCAL_DIR, key), t, t);
  };

  it('a failed cleanup delete is retried by a job, not ignored', async () => {
    const queue = app.get<Queue>(getQueueToken(QUEUES.storage));
    await storage.put('retry-test/file', Buffer.from('x'), 'text/plain');
    vi.spyOn(storage, 'delete').mockRejectedValueOnce(new Error('Storage delete failed (500)'));
    await storage.deleteOrRetry('retry-test/file');
    const job = (await queue.getJobs(['waiting', 'active', 'completed', 'delayed'])).find(
      (x) => x.name === 'storage-delete' && x.data.key === 'retry-test/file',
    );
    expect(job).toBeDefined();
    // The storage worker runs it: the file goes.
    for (let i = 0; i < 50 && (await exists('retry-test/file')); i++)
      await new Promise((r) => setTimeout(r, 100));
    expect(await exists('retry-test/file')).toBe(false);
  });

  it('dry run lists, deletes nothing; the real run deletes old orphans and reports missing files', async () => {
    const jobs = app.get(StorageJobsService);
    const ops = app.get(OpsReadService, { strict: false });
    const f = await h.newFirm();
    const kase = await addCase(f.admin);
    const kept = await upload(f.admin, kase.id, pdf);
    const lost = await upload(f.admin, kase.id, docx);
    expect(await unscoped.pendingUpload.count({ where: { firmId: f.firm.id } })).toBe(0);
    await storage.delete(await keyOf(lost.id)); // a row whose file is gone
    // An infected file's row has no file on purpose: never reported.
    const infected = await upload(f.admin, kase.id, png);
    await storage.delete(await keyOf(infected.id));
    await unscoped.document.update({
      where: { id: infected.id },
      data: { scanStatus: 'INFECTED' },
    });

    // Files no row points at: an old one, a young one (a write may be under way), and an old
    // unfinished write recorded as an intent.
    const oldOrphan = `${f.firm.id}/${kase.id}/old-orphan`;
    const youngOrphan = `${f.firm.id}/${kase.id}/young-orphan`;
    const unfinished = `${f.firm.id}/${kase.id}/unfinished`;
    for (const k of [oldOrphan, youngOrphan, unfinished])
      await storage.put(k, Buffer.from('xx'), 'text/plain');
    await age(oldOrphan, 3);
    await age(unfinished, 2);
    await unscoped.pendingUpload.create({
      data: {
        firmId: f.firm.id,
        storageKey: unfinished,
        kind: 'DOCUMENT',
        createdAt: new Date(Date.now() - 2 * DAY),
      },
    });

    const dry = await jobs.reconcile({ dryRun: true, firmIds: [f.firm.id] });
    expect(dry.orphans.sort()).toEqual([oldOrphan, unfinished].sort());
    expect(dry.deleted).toBe(0);
    expect(dry.missing).toEqual([{ firmId: f.firm.id, kind: 'DOCUMENT', count: 1 }]);
    for (const k of [oldOrphan, youngOrphan, unfinished]) expect(await exists(k)).toBe(true);
    expect(await unscoped.pendingUpload.count({ where: { firmId: f.firm.id } })).toBe(1);

    const real = await jobs.reconcile({ firmIds: [f.firm.id] });
    expect(real.deleted).toBe(2);
    expect(await exists(oldOrphan)).toBe(false);
    expect(await exists(unfinished)).toBe(false);
    expect(await exists(youngOrphan)).toBe(true);
    expect(await exists(await keyOf(kept.id))).toBe(true);
    expect(await unscoped.pendingUpload.count({ where: { firmId: f.firm.id } })).toBe(0);

    // Recorded for the console: Operations shows it; Needs attention flags the missing file.
    const o = await ops.operations();
    expect(o.storageCheck).toMatchObject({
      dryRun: false,
      status: 'ok',
      orphans: 2,
      deleted: 2,
      missingTotal: 1,
      missing: [{ firmSlug: f.slug, kind: 'DOCUMENT', count: 1 }],
    });
    expect(JSON.stringify(o.storageCheck)).not.toContain('letter');
    const item = (await ops.attention()).find((i) => i.kind === 'STORAGE_CHECK');
    expect(item).toMatchObject({
      level: 'CHECK',
      title: 'Stored files missing: 1',
      href: '/operations',
    });

    // Again: nothing more to delete.
    expect((await jobs.reconcile({ firmIds: [f.firm.id] })).orphans).toEqual([]);
    await storage.delete(youngOrphan);
  });

  it('logos, imports and exports on record are kept; a replaced logo’s old file goes', async () => {
    const jobs = app.get(StorageJobsService);
    const f = await h.newFirm();
    const logo = await f.admin.upload('/firm/logo', {}, png);
    expect(logo.status, JSON.stringify(logo.body)).toBe(201);
    const firm = await unscoped.firm.findUniqueOrThrow({ where: { id: f.firm.id } });
    const [, firmId, name, ext] = /^\/logos\/([^/]+)\/([^.]+)\.(\w+)$/.exec(firm.logoUrl!)!;
    const key = `${firmId}/branding/${name}.${ext}`;
    await age(key, 3);
    const r = await jobs.reconcile({ firmIds: [f.firm.id] });
    expect(r.orphans).toEqual([]);
    expect(r.missing).toEqual([]);
    expect(await exists(key)).toBe(true);
    // Replaced: the old file is deleted at once (retried if storage fails).
    await f.admin.upload('/firm/logo', {}, png);
    expect(await exists(key)).toBe(false);
  });
});
