import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { FirmClosureService } from '../../src/firms/firm-closure.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD, uniq } from '../helpers/firms.js';
import { redisPrefix } from '../../src/config/env.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let closure: FirmClosureService;
let email: EmailService;
const pdf = {
  name: 'claim.pdf',
  data: readFileSync(resolve(import.meta.dirname, '../fixtures/claim.pdf')),
};

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  closure = app.get(FirmClosureService);
  email = app.get(EmailService);
  await resetDatabase();
  const redis = app.get(RedisService).client;
  const keys = await redis.keys(`${redisPrefix()}:*`);
  if (keys.length) await redis.del(...keys.map((k) => k.slice(redisPrefix().length + 1)));
});

afterAll(async () => {
  await app?.close();
});

const settle = () => new Promise((r) => setTimeout(r, 80));

/** A firm with a client, a case and a document, plus a Lawyer on it. */
async function busyFirm() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const client = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Chief Okafor' });
  const kase = await f.admin.post('/cases', {
    title: 'Okafor v State',
    caseType: 'CIVIL',
    clientId: client.body.id,
    assigneeIds: [lawyer.membershipId],
  });
  const doc = await f.admin.upload(`/cases/${kase.body.id}/documents`, { docType: 'PROCESS' }, pdf);
  expect(doc.status, JSON.stringify(doc.body)).toBe(201);
  return { ...f, lawyer, clientId: client.body.id as string, caseId: kase.body.id as string };
}

describe('closing a firm', () => {
  it('needs an Admin, the firm name typed, and the password', async () => {
    const f = await busyFirm();
    expect(
      (await f.lawyer.person.post('/firm/close', { firmName: f.firm.name, password: PASSWORD }))
        .status,
    ).toBe(403);
    const wrongName = await f.admin.post('/firm/close', {
      firmName: 'Some other firm',
      password: PASSWORD,
    });
    expect(wrongName.status).toBe(400);
    expect(wrongName.body.error.fields.firmName).toBeDefined();
    const wrongPassword = await f.admin.post('/firm/close', {
      firmName: f.firm.name,
      password: 'not my password',
    });
    expect(wrongPassword.status).toBe(400);
    expect(wrongPassword.body.error.fields.password).toBeDefined();
    expect((await f.admin.get('/clients')).status).toBe(200);
  });

  it('closes everything but reopening, tells members, and can be undone', async () => {
    const f = await busyFirm();
    expect(
      (await f.admin.post('/invites', { email: `${uniq('later')}@example.ng`, role: 'STAFF' }))
        .status,
    ).toBe(201);
    // Case and spacing don't matter when typing the name.
    const res = await f.admin.post('/firm/close', {
      firmName: `  ${f.firm.name.toUpperCase()} `,
      password: PASSWORD,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(204);
    await settle();

    for (const c of [f.admin, f.lawyer.person]) {
      const r = await c.get('/clients');
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe('FIRM_CLOSED');
      expect((await c.get(`/cases/${f.caseId}`)).body.error.code).toBe('FIRM_CLOSED');
    }
    const current = await f.admin.get('/firms/current');
    expect(current.status).toBe(200);
    expect(current.body.closed).toMatchObject({ closedByName: 'Ada Admin' });
    const days = (Date.parse(current.body.closed.purgeAfter) - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    // The Admin still sees it (to reopen); the Lawyer no longer does.
    const adminFirms = (await f.admin.get('/me')).body.firms;
    expect(adminFirms.find((x: { slug: string }) => x.slug === f.slug)).toMatchObject({
      closed: true,
    });
    expect((await f.lawyer.person.get('/me')).body.firms).toEqual([]);

    expect(
      await unscoped.invite.count({
        where: { firmId: f.firm.id, cancelledAt: null, acceptedAt: null },
      }),
    ).toBe(0);
    const sent = email.outbox.filter((m) => m.template === 'firm.closed');
    expect(sent.some((m) => m.to === f.adminEmail && /reopen it/.test(m.text))).toBe(true);
    expect(sent.some((m) => m.to === f.lawyer.email && /ask an Admin/.test(m.text))).toBe(true);
    expect(
      await unscoped.auditLog.count({ where: { firmId: f.firm.id, action: 'firm.closed' } }),
    ).toBe(1);

    // Reopening: Admins only, with the password.
    expect((await f.lawyer.person.post('/firm/reopen', { password: PASSWORD })).status).toBe(403);
    expect((await f.admin.post('/firm/reopen', { password: 'not my password' })).status).toBe(400);
    expect((await f.admin.post('/firm/reopen', { password: PASSWORD })).status).toBe(204);
    expect((await f.admin.get('/firms/current')).body.closed).toBeNull();
    const clients = await f.lawyer.person.get(`/cases/${f.caseId}`);
    expect(clients.status).toBe(200);
    await settle();
    expect(
      email.outbox.some((m) => m.template === 'firm.reopened' && m.to === f.lawyer.email),
    ).toBe(true);
  });

  it('after 30 days deletes the records and files, keeps the audit log, and frees the address', async () => {
    const f = await busyFirm();
    const other = await busyFirm();
    expect(
      (await f.admin.post('/firm/close', { firmName: f.firm.name, password: PASSWORD })).status,
    ).toBe(204);
    const storage = app.get(StorageService);
    const deleted = vi.spyOn(storage, 'delete');

    // Not yet due: nothing happens.
    expect(await closure.purgeDue()).toBe(0);
    expect(await unscoped.case.count({ where: { firmId: f.firm.id } })).toBe(1);

    const due = new Date(Date.now() + 31 * 864e5);
    expect(await closure.purgeDue(due)).toBe(1);
    expect(deleted).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${f.firm.id}/`)));
    for (const model of [
      'case',
      'client',
      'document',
      'hearing',
      'caseNote',
      'membership',
      'invite',
    ] as const) {
      // @ts-expect-error: each delegate has count({ where })
      expect(await unscoped[model].count({ where: { firmId: f.firm.id } }), model).toBe(0);
    }
    const stub = await unscoped.firm.findUniqueOrThrow({ where: { id: f.firm.id } });
    expect(stub).toMatchObject({ name: 'Closed firm', slug: `closed-${f.firm.id}`, email: '' });
    expect(stub.purgedAt).not.toBeNull();
    expect(await unscoped.auditLog.count({ where: { firmId: f.firm.id } })).toBeGreaterThan(3);
    expect(
      await unscoped.auditLog.count({ where: { firmId: f.firm.id, action: 'firm.purged' } }),
    ).toBe(1);

    // The Admin's account is untouched; the firm is simply gone for them.
    expect((await f.admin.get('/firms/current')).body.error.code).toBe('NO_FIRM_ACCESS');
    expect((await f.admin.get('/me')).status).toBe(200);
    // The web address can be used by a new firm.
    expect((await new Client(app).get(`/auth/slug-available?slug=${f.slug}`)).body).toMatchObject({
      available: true,
    });

    // Another firm is untouched; running again does nothing.
    expect(await unscoped.case.count({ where: { firmId: other.firm.id } })).toBe(1);
    expect((await other.admin.get(`/cases/${other.caseId}`)).status).toBe(200);
    expect(await closure.purgeDue(due)).toBe(0);
    deleted.mockRestore();
  });

  it('a firm left empty when its only member closes their account is closed too', async () => {
    const f = await h.newFirm('SOLO');
    expect((await f.admin.post('/me/close', { password: PASSWORD })).status).toBe(204);
    const firm = await unscoped.firm.findUniqueOrThrow({ where: { id: f.firm.id } });
    expect(firm.closedAt).not.toBeNull();
    expect(firm.purgeAfter!.getTime()).toBeGreaterThan(Date.now() + 29 * 864e5);
    expect(await closure.purgeDue(new Date(Date.now() + 31 * 864e5))).toBeGreaterThanOrEqual(1);
    expect(
      (await unscoped.firm.findUniqueOrThrow({ where: { id: f.firm.id } })).purgedAt,
    ).not.toBeNull();
  });
});
