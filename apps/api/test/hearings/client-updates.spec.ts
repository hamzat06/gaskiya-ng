import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, formatDateKey, lagosDateKey } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { ClientUpdatesService } from '../../src/hearings/client-updates.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { expectRepliesToFirm } from '../helpers/mail.js';

/** "Tell the client" (decided 28 Dec 2026): firm switch, who can send, client consent. */
let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let updates: ClientUpdatesService;
let email: EmailService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  updates = app.get(ClientUpdatesService);
  email = app.get(EmailService);
  await resetDatabase();
});
afterAll(async () => {
  await app?.close();
});

/** A firm (client updates on), a Lawyer and Staff on a case, and a hearing in 3 days at 10:00. */
async function setUp({ on = true, agreed = true, clientEmail = true } = {}) {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
  const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');
  const outsider = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Other');
  if (on)
    expect(
      (await f.admin.put('/notifications/firm', { clientUpdates: true, staffCanSend: false }))
        .status,
    ).toBe(200);
  const to = `${uniq('client')}@example.ng`;
  const client = await f.admin.post('/clients', {
    type: 'INDIVIDUAL',
    name: 'Chief Okoro',
    email: clientEmail ? to : undefined,
    agreedToUpdates: agreed,
  });
  expect(client.status).toBe(201);
  const title = `Okoro ${uniq('v')} State`;
  const kase = await f.admin.post('/cases', {
    title,
    caseType: 'CIVIL',
    clientId: client.body.id,
    assigneeIds: [lawyer.membershipId, staff.membershipId],
  });
  const day = addDays(lagosDateKey(), 3);
  const hearing = await f.admin.post(`/cases/${kase.body.id}/hearings`, {
    purpose: 'MENTION',
    date: day,
    time: '10:00',
  });
  expect(hearing.status).toBe(201);
  return {
    ...f,
    lawyer,
    staff,
    outsider,
    to,
    title,
    day,
    clientId: client.body.id as string,
    caseId: kase.body.id as string,
    hearingId: hearing.body.id as string,
  };
}

/** Waits for the queue worker to send `n` updates to `to`. */
async function arrived(to: string, n = 1) {
  for (let i = 0; i < 60 && sentTo(to).length < n; i++)
    await new Promise((r) => setTimeout(r, 100));
  return sentTo(to);
}

/** Runs the queued send again, as a retry would. */
async function deliver(firmId: string, hearingId: string) {
  const row = await unscoped.hearing.findUniqueOrThrow({ where: { id: hearingId } });
  return updates.deliver(firmId, hearingId, row.startsAt.toISOString());
}
const sentTo = (to: string) =>
  email.outbox.filter((m) => m.to === to && m.template === 'client.hearing-update');

describe('Tell the client', () => {
  it('sends the fixed words, once, starting with the firm’s name; no notes, no reasons', async () => {
    const s = await setUp();
    await s.admin.post(`/cases/${s.caseId}/notes`, { body: 'Privileged: weak on limitation' });
    const status = await s.admin.get(`/cases/${s.caseId}/client-update`);
    expect(status.body).toEqual({
      blocked: null,
      client: { id: s.clientId, name: 'Chief Okoro' },
      channels: ['EMAIL'],
    });

    const res = await s.admin.post(`/hearings/${s.hearingId}/tell-client`);
    expect(res.status, JSON.stringify(res.body)).toBe(202);
    expect(res.body.channels).toEqual(['EMAIL']);
    expect((await s.admin.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(409);

    await arrived(s.to);
    expect(await deliver(s.firm.id, s.hearingId)).toBe(0); // the job retried: nothing twice
    const mail = sentTo(s.to);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.text.split('\n')[0]).toBe(
      `${s.firm.name}: Your matter ${s.title} is next in court on ${formatDateKey(s.day)} at 10:00 am for mention.`,
    );
    expect(mail[0]!.subject).toBe(`${s.firm.name}: update on your matter`);
    await expectRepliesToFirm(mail[0]);
    expect(mail[0]!.text).not.toContain('Privileged');

    const hearing = (await s.admin.get(`/cases/${s.caseId}/hearings`)).body.hearings.find(
      (x: { id: string }) => x.id === s.hearingId,
    );
    expect(hearing.clientToldByName).toBe('Ada Admin');

    const audit = await s.admin.get(`/audit?record=case&recordId=${s.caseId}`);
    const told = audit.body.entries.find(
      (e: { action: string }) => e.action === 'hearing.client_told',
    );
    expect(told).toMatchObject({
      sentence: 'Sent the client an update about a hearing',
      details: ['By: Email'],
    });
  });

  it('a moved hearing can be sent again; the old queued send is dropped', async () => {
    const s = await setUp();
    await s.admin.post(`/hearings/${s.hearingId}/tell-client`);
    const old = (await unscoped.hearing.findUniqueOrThrow({ where: { id: s.hearingId } })).startsAt;
    await s.admin.put(`/hearings/${s.hearingId}`, {
      purpose: 'MENTION',
      date: s.day,
      time: '12:00',
    });
    expect(await updates.deliver(s.firm.id, s.hearingId, old.toISOString())).toBe(0);
    expect((await s.admin.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(202);
    const before = sentTo(s.to).length;
    const mails = await arrived(s.to, before + 1);
    expect(mails.at(-1)!.text).toContain('at 12:00 pm');
    expect(mails.filter((m) => m.text.includes('at 12:00 pm'))).toHaveLength(1);
  });

  it('who can send: Admins and Lawyers on the case; Staff only when the Admin allows it', async () => {
    const s = await setUp();
    expect((await s.outsider.person.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(404);
    expect((await s.outsider.person.get(`/cases/${s.caseId}/client-update`)).status).toBe(404);

    expect((await s.staff.person.get(`/cases/${s.caseId}/client-update`)).body.blocked).toBe(
      'NOT_ALLOWED',
    );
    expect((await s.staff.person.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(403);
    await s.admin.put('/notifications/firm', { clientUpdates: true, staffCanSend: true });
    expect((await s.staff.person.get(`/cases/${s.caseId}/client-update`)).body.blocked).toBeNull();
    expect((await s.staff.person.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(202);

    const t = await setUp();
    expect((await t.lawyer.person.post(`/hearings/${t.hearingId}/tell-client`)).status).toBe(202);
  });

  it('firm switch off: refused for everyone, Admins included', async () => {
    const s = await setUp({ on: false });
    expect((await s.admin.get(`/cases/${s.caseId}/client-update`)).body.blocked).toBe('OFF');
    expect((await s.admin.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(403);
  });

  it('consent: refused until the client agreed; who and when are recorded and audited', async () => {
    const s = await setUp({ agreed: false });
    expect((await s.lawyer.person.get(`/cases/${s.caseId}/client-update`)).body.blocked).toBe(
      'NO_CONSENT',
    );
    const refused = await s.lawyer.person.post(`/hearings/${s.hearingId}/tell-client`);
    expect(refused.status).toBe(409);
    expect(refused.body.error.message).toBe('Mark this client as agreeing to updates first.');

    // Anyone who can edit the client can record it: here the Lawyer.
    const client = (await s.lawyer.person.get(`/clients/${s.clientId}`)).body;
    const put = await s.lawyer.person.put(`/clients/${s.clientId}`, {
      type: client.type,
      name: client.name,
      email: client.email,
      agreedToUpdates: true,
    });
    expect(put.status).toBe(200);
    expect(put.body.updates).toMatchObject({ agreed: true, byName: 'Bola Lawyer' });
    expect(put.body.updates.at).toBeTruthy();
    // Leaving it out of an edit keeps it.
    const kept = await s.admin.put(`/clients/${s.clientId}`, {
      type: client.type,
      name: client.name,
      email: client.email,
    });
    expect(kept.body.updates.agreed).toBe(true);
    expect((await s.lawyer.person.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(202);

    // Withdrawn before the job runs: nothing is sent.
    await s.admin.put(`/clients/${s.clientId}`, {
      type: client.type,
      name: client.name,
      email: client.email,
      agreedToUpdates: false,
    });
    expect(await deliver(s.firm.id, s.hearingId)).toBe(0);
    const actions = (
      await unscoped.auditLog.findMany({
        where: { firmId: s.firm.id, entityId: s.clientId },
        orderBy: { createdAt: 'asc' },
      })
    ).map((r) => r.action);
    expect(actions.filter((a) => a.startsWith('client.updates'))).toEqual([
      'client.updates_agreed',
      'client.updates_withdrawn',
    ]);
  });

  it('a client with no email can’t be told; a past or cancelled hearing can’t either', async () => {
    const s = await setUp({ clientEmail: false });
    expect((await s.admin.get(`/cases/${s.caseId}/client-update`)).body.blocked).toBe('NO_CONTACT');
    expect((await s.admin.post(`/hearings/${s.hearingId}/tell-client`)).status).toBe(409);

    const t = await setUp();
    await t.admin.post(`/hearings/${t.hearingId}/cancel`, {});
    expect((await t.admin.post(`/hearings/${t.hearingId}/tell-client`)).status).toBe(409);
  });

  it('firm B can never tell firm A’s client or see A’s status', async () => {
    const a = await setUp();
    const b = await h.newFirm();
    await b.admin.put('/notifications/firm', { clientUpdates: true, staffCanSend: true });
    expect((await b.admin.get(`/cases/${a.caseId}/client-update`)).status).toBe(404);
    expect((await b.admin.post(`/hearings/${a.hearingId}/tell-client`)).status).toBe(404);
    expect(
      (await unscoped.hearing.findUniqueOrThrow({ where: { id: a.hearingId } })).clientToldAt,
    ).toBeNull();
  });
});
