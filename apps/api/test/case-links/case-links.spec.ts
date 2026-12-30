import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, ANTI_PHISHING_LINE, lagosDateKey } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { caseLinkCodeTemplate, caseLinkTemplate } from '../../src/notifications/email.templates.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { expectRepliesToFirm } from '../helpers/mail.js';

/** SPEC "Case update link for clients" (built 28 Dec 2026). */
let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let email: EmailService;
let redis: RedisService;
const SECRET = 'MARKEDSECRET';

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  email = app.get(EmailService);
  redis = app.get(RedisService);
  await resetDatabase();
});
afterAll(async () => {
  await app?.close();
});

/**
 * A firm with a Lawyer and Staff on a case, an outsider Lawyer, a client who agreed to updates,
 * and a hearing yesterday whose outcome holds private text plus a client update.
 */
async function setUp({ agreed = true, clientEmail = true } = {}) {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
  const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');
  const outsider = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Other');
  const to = `${uniq('client')}@example.ng`;
  const client = await f.admin.post('/clients', {
    type: 'INDIVIDUAL',
    name: `Chief Okoro ${SECRET}`,
    email: clientEmail ? to : undefined,
    agreedToUpdates: agreed,
  });
  expect(client.status).toBe(201);
  const title = `Okoro v State ${SECRET}`;
  const kase = await f.admin.post('/cases', {
    title,
    suitNumber: `LD/${SECRET}/2026`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    assigneeIds: [lawyer.membershipId, staff.membershipId],
    parties: [{ name: `Party ${SECRET}`, role: 'DEFENDANT' }],
  });
  expect(kase.status).toBe(201);
  const caseId = kase.body.id as string;
  const yesterday = addDays(lagosDateKey(), -1);
  const next = addDays(lagosDateKey(), 5);
  const hearing = await f.admin.post(`/cases/${caseId}/hearings`, {
    purpose: 'MENTION',
    date: yesterday,
    time: '09:00',
  });
  expect(hearing.status).toBe(201);
  const outcome = await lawyer.person.post(`/hearings/${hearing.body.id}/outcome`, {
    outcome: `Witness cross-examined ${SECRET}`,
    adjourned: true,
    adjournmentReason: `Judge away ${SECRET}`,
    next: { date: next, time: '10:30', purpose: 'HEARING' },
    clientUpdate: 'The court heard your witness. The next date is fixed.',
  });
  expect(outcome.status).toBe(200);
  expect((await f.admin.post(`/cases/${caseId}/notes`, { body: `Note ${SECRET}` })).status).toBe(
    201,
  );
  return { ...f, lawyer, staff, outsider, to, title, caseId, next, yesterday };
}

type Setup = Awaited<ReturnType<typeof setUp>>;

async function turnOn(s: Setup, who = s.lawyer.person) {
  const res = await who.post(`/cases/${s.caseId}/link`, {
    clientTitle: 'Your land matter',
    confirmed: true,
  });
  expect(res.status).toBe(200);
  return tokenOf(res.body.url as string);
}
const tokenOf = (url: string) => url.split('#')[1]!;
const pub = () => new Client(app);
const lastTo = (to: string, template: string) =>
  [...email.outbox].reverse().find((m) => m.to === to && m.template === template);
const codeFor = (to: string) => lastTo(to, 'client.case-link-code')!.text.match(/\b(\d{6})\b/)![1]!;
async function freshCode(s: Setup, token: string) {
  const link = await unscoped.caseLink.findFirstOrThrow({ where: { caseId: s.caseId } });
  await redis.client.del(`send-gap:case-link:${link.id}`, `send-hour:case-link:${link.id}`);
  const sent = await pub().post('/case-link/code', { token });
  expect(sent.status).toBe(200);
  return codeFor(s.to);
}
const actions = async (caseId: string) =>
  (
    await unscoped.auditLog.findMany({
      where: { entity: 'case', entityId: caseId, action: { startsWith: 'case.link_' } },
      orderBy: { createdAt: 'asc' },
    })
  ).map((a) => `${a.action}:${a.userName}`);

describe('Case update link: firm side', () => {
  it('off by default; Lawyers on the case and Admins turn it on with a confirmed client title', async () => {
    const s = await setUp();
    const st = await s.staff.person.get(`/cases/${s.caseId}/link`);
    expect(st.status).toBe(200);
    expect(st.body).toMatchObject({
      state: 'OFF',
      canManage: false,
      caseTitle: s.title,
      blocked: null,
      url: null,
    });
    expect(st.body.clientEmail).toMatch(/^c\*\*\*@example\.ng$/);

    // The lawyer must confirm what the client will see.
    const unconfirmed = await s.lawyer.person.post(`/cases/${s.caseId}/link`, {
      clientTitle: 'Your land matter',
    });
    expect(unconfirmed.status).toBe(400);
    expect(unconfirmed.body.error.fields.confirmed).toBeDefined();
    // Staff can't; an unassigned Lawyer can't even see the case.
    expect(
      (
        await s.staff.person.post(`/cases/${s.caseId}/link`, {
          clientTitle: 'X y',
          confirmed: true,
        })
      ).status,
    ).toBe(403);
    expect((await s.outsider.person.get(`/cases/${s.caseId}/link`)).status).toBe(404);
    expect(
      (
        await s.outsider.person.post(`/cases/${s.caseId}/link`, {
          clientTitle: 'X y',
          confirmed: true,
        })
      ).status,
    ).toBe(404);

    const on = await s.lawyer.person.post(`/cases/${s.caseId}/link`, {
      clientTitle: 'Your land matter',
      confirmed: true,
    });
    expect(on.status).toBe(200);
    expect(on.body).toMatchObject({ state: 'ON', clientTitle: 'Your land matter' });
    expect(on.body.url).toMatch(/\/case-update#[A-Za-z0-9_-]{43}$/);
    const days = (Date.parse(on.body.expiresAt) - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(89.9);
    // Only the hash is kept: the link isn't shown again.
    const again = await s.admin.get(`/cases/${s.caseId}/link`);
    expect(again.body.url).toBeNull();
    const row = await unscoped.caseLink.findFirstOrThrow({ where: { caseId: s.caseId } });
    expect(row.tokenHash).not.toContain(tokenOf(on.body.url));
    expect(await actions(s.caseId)).toEqual(['case.link_turned_on:Bola Lawyer']);
  });

  it('needs the client’s consent and an email address', async () => {
    const noConsent = await setUp({ agreed: false });
    expect((await noConsent.admin.get(`/cases/${noConsent.caseId}/link`)).body.blocked).toBe(
      'NO_CONSENT',
    );
    expect(
      (
        await noConsent.admin.post(`/cases/${noConsent.caseId}/link`, {
          clientTitle: 'Your matter',
          confirmed: true,
        })
      ).status,
    ).toBe(409);
    const noEmail = await setUp({ clientEmail: false });
    expect((await noEmail.admin.get(`/cases/${noEmail.caseId}/link`)).body.blocked).toBe(
      'NO_EMAIL',
    );
  });

  it('Firm plan and above: refused on Solo or Chambers, and existing links stop working', async () => {
    const s = await setUp();
    const token = await turnOn(s);
    await unscoped.firm.update({
      where: { id: s.firm.id },
      data: { plan: 'CHAMBERS', subscriptionStatus: 'ACTIVE' },
    });
    expect((await s.admin.get(`/cases/${s.caseId}/link`)).body.blocked).toBe('PLAN');
    const renew = await s.admin.post(`/cases/${s.caseId}/link/renew`, {});
    expect(renew.status).toBe(403);
    expect(renew.body.error.code).toBe('PLAN_REQUIRED');
    expect((await pub().post('/case-link/code', { token })).body.error.code).toBe('LINK_GONE');
    // Turning it off still works.
    expect((await s.admin.delete(`/cases/${s.caseId}/link`)).status).toBe(200);
  });
});

describe('Case update link: the client’s page', () => {
  it('code by email (with the anti-phishing line), then only what SPEC allows', async () => {
    const s = await setUp();
    const token = await turnOn(s);
    const sent = await pub().post('/case-link/code', { token });
    expect(sent.status).toBe(200);
    expect(sent.body.sentTo).toMatch(/^c\*\*\*@example\.ng$/);
    const mail = lastTo(s.to, 'client.case-link-code')!;
    expect(mail.text).toContain(ANTI_PHISHING_LINE);
    await expectRepliesToFirm(mail);

    const view = await pub().post('/case-link/view', { token, code: codeFor(s.to) });
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({
      clientTitle: 'Your land matter',
      status: 'ACTIVE',
      nextHearing: { date: s.next, time: '10:30' },
      update: { text: 'The court heard your witness. The next date is fixed.', date: s.yesterday },
    });
    expect(Object.keys(view.body).sort()).toEqual(
      [
        'clientTitle',
        'court',
        'firmName',
        'nextHearing',
        'status',
        'update',
        'visit',
        'visitExpiresAt',
      ].sort(),
    );
    // Never outcomes, reasons, notes, parties, suit number, the firm's case title or client name.
    expect(JSON.stringify(view.body)).not.toContain(SECRET);

    // The 30-minute visit reopens the page without a new code; each view is audited.
    const reopen = await pub().post('/case-link/view', { token, visit: view.body.visit });
    expect(reopen.status).toBe(200);
    const st = await s.admin.get(`/cases/${s.caseId}/link`);
    expect(st.body.viewCount).toBe(2);
    expect(st.body.lastViewedAt).not.toBeNull();
    expect(await actions(s.caseId)).toEqual([
      'case.link_turned_on:Bola Lawyer',
      'case.link_code_sent:Client (case link)',
      'case.link_viewed:Client (case link)',
      'case.link_viewed:Client (case link)',
    ]);
    const viewed = await unscoped.auditLog.findFirstOrThrow({
      where: { entityId: s.caseId, action: 'case.link_viewed' },
    });
    expect(viewed.ip).toBeTruthy();
    // A visit doesn't open another link.
    const other = await setUp();
    const otherToken = await turnOn(other);
    expect(
      (await pub().post('/case-link/view', { token: otherToken, visit: view.body.visit })).body
        .error.code,
    ).toBe('VISIT_ENDED');
  });

  it('codes: single use, 10 minutes, and 5 wrong tries lock the link for an hour', async () => {
    const s = await setUp();
    const token = await turnOn(s);
    const code = await freshCode(s, token);
    expect((await pub().post('/case-link/view', { token, code })).status).toBe(200);
    // Used once already.
    expect((await pub().post('/case-link/view', { token, code })).status).toBe(400);
    // A minute between codes.
    await freshCode(s, token);
    const tooSoon = await pub().post('/case-link/code', { token });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.error.code).toBe('RESEND_TOO_SOON');

    const expired = await freshCode(s, token);
    await unscoped.caseLinkCode.updateMany({
      where: { link: { caseId: s.caseId }, usedAt: null },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await pub().post('/case-link/view', { token, code: expired })).body.error.code).toBe(
      'CODE_EXPIRED',
    );

    const right = await freshCode(s, token);
    const wrong = right === '000000' ? '111111' : '000000';
    // The reused code above was the first wrong try; tries only reset after a right code.
    for (let i = 3; i >= 1; i--) {
      const r = await pub().post('/case-link/view', { token, code: wrong });
      expect(r.status).toBe(400);
      expect(r.body.error.message).toContain(`${i} ${i === 1 ? 'try' : 'tries'} left`);
    }
    const fifth = await pub().post('/case-link/view', { token, code: wrong });
    expect(fifth.status).toBe(429);
    expect(fifth.body.error.code).toBe('CODE_LOCKED');
    expect(fifth.body.error.message).toMatch(/locked until .*\(Lagos time\)/);
    // Even the right code, and new codes, wait for the hour.
    expect((await pub().post('/case-link/view', { token, code: right })).status).toBe(429);
    expect((await pub().post('/case-link/code', { token })).status).toBe(429);
    const st = await s.admin.get(`/cases/${s.caseId}/link`);
    expect(st.body.lockedUntil).not.toBeNull();
    const acts = await actions(s.caseId);
    expect(acts.filter((a) => a.startsWith('case.link_code_wrong'))).toHaveLength(4); // reused + 3
    expect(acts).toContain('case.link_locked:Client (case link)');
  });

  it('a new link, emailing it, turning off, expiry, trash and withdrawn consent all stop the old one', async () => {
    const s = await setUp();
    const first = await turnOn(s);
    const fresh = await s.lawyer.person.post(`/cases/${s.caseId}/link/new`, {});
    expect(fresh.status).toBe(200);
    const second = tokenOf(fresh.body.url);
    expect((await pub().post('/case-link/code', { token: first })).body.error.code).toBe(
      'LINK_GONE',
    );

    const sent = await s.admin.post(`/cases/${s.caseId}/link/send`, {});
    expect(sent.status).toBe(200);
    const third = tokenOf(sent.body.url);
    const mail = lastTo(s.to, 'client.case-link')!;
    expect(mail.text).toContain(third);
    await expectRepliesToFirm(mail);
    expect(mail.text).toContain(ANTI_PHISHING_LINE);
    expect(mail.text).not.toContain(SECRET);
    expect((await pub().post('/case-link/code', { token: second })).status).toBe(404);
    expect((await pub().post('/case-link/code', { token: third })).status).toBe(200);

    // Expired: shows as such, then renewing brings it back.
    await unscoped.caseLink.updateMany({
      where: { caseId: s.caseId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await s.admin.get(`/cases/${s.caseId}/link`)).body.state).toBe('EXPIRED');
    expect((await pub().post('/case-link/view', { token: third, code: '123456' })).status).toBe(
      404,
    );
    expect((await s.lawyer.person.post(`/cases/${s.caseId}/link/renew`, {})).status).toBe(200);
    expect((await s.admin.get(`/cases/${s.caseId}/link`)).body.state).toBe('ON');

    // Consent withdrawn.
    await unscoped.client.updateMany({
      where: { cases: { some: { id: s.caseId } } },
      data: { updatesAgreed: false },
    });
    expect((await pub().post('/case-link/view', { token: third, code: '123456' })).status).toBe(
      404,
    );
    await unscoped.client.updateMany({
      where: { cases: { some: { id: s.caseId } } },
      data: { updatesAgreed: true },
    });

    // Trash.
    await unscoped.case.update({ where: { id: s.caseId }, data: { deletedAt: new Date() } });
    expect((await pub().post('/case-link/view', { token: third, code: '123456' })).status).toBe(
      404,
    );
    await unscoped.case.update({ where: { id: s.caseId }, data: { deletedAt: null } });

    // Turned off: gone for good; turning on again makes a different link.
    expect((await s.lawyer.person.delete(`/cases/${s.caseId}/link`)).body.state).toBe('OFF');
    expect((await pub().post('/case-link/code', { token: third })).status).toBe(404);
    const fourth = await turnOn(s);
    expect(fourth).not.toBe(third);
    expect(await actions(s.caseId)).toEqual(
      expect.arrayContaining([
        'case.link_new:Bola Lawyer',
        'case.link_sent:Ada Admin',
        'case.link_renewed:Bola Lawyer',
        'case.link_turned_off:Bola Lawyer',
      ]),
    );
  });

  it('both emails carry the anti-phishing line in text and HTML', () => {
    const link = caseLinkTemplate({
      firmName: 'Okafor & Co',
      firmEmail: 'info@okafor.ng',
      clientTitle: 'Your land matter',
      url: 'https://gaskiya.ng/case-update#x',
    });
    const code = caseLinkCodeTemplate({
      firmName: 'Okafor & Co',
      firmEmail: 'info@okafor.ng',
      code: '123456',
    });
    for (const m of [link, code]) {
      expect(m.text).toContain(ANTI_PHISHING_LINE);
      expect(m.html).toContain(ANTI_PHISHING_LINE);
    }
    expect(link.replyTo).toBe('info@okafor.ng');
  });

  it('firm isolation: another firm can’t see or change the link', async () => {
    const a = await setUp();
    await turnOn(a);
    const b = await h.newFirm();
    expect((await b.admin.get(`/cases/${a.caseId}/link`)).status).toBe(404);
    expect((await b.admin.delete(`/cases/${a.caseId}/link`)).status).toBe(404);
    expect((await a.admin.get(`/cases/${a.caseId}/link`)).body.state).toBe('ON');
  });

  it('a malformed or unknown token gets the same answer as a dead link', async () => {
    expect((await pub().post('/case-link/code', { token: 'short' })).status).toBe(400);
    const unknown = await pub().post('/case-link/code', { token: 'A'.repeat(43) });
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.message).toBe(
      "This link doesn't work any more. Ask your lawyer for a new one.",
    );
  });
});
