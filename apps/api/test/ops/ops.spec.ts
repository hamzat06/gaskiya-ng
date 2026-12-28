import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { lagosDateKey, MAX_FOUNDING_FIRMS } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const SECRETS = vi.hoisted(() => {
  process.env.OPS_ENABLED = 'true';
  process.env.OPS_JWT_SECRET = 'ops-jwt-secret-for-tests-0123456789abcdef';
  process.env.OPS_PROXY_SECRET = 'ops-proxy-secret-for-tests-0123456789abcd';
  process.env.EMAIL_DAILY_LIMIT = '100';
  return { proxy: process.env.OPS_PROXY_SECRET };
});
import { AppModule } from '../../src/app.module.js';
import { PasswordsService } from '../../src/auth/passwords.service.js';
import { codeForStep, readSecret, stepAt } from '../../src/auth/totp.js';
import { configureApp } from '../../src/configure-app.js';
import { EmailUsageService } from '../../src/notifications/email-usage.service.js';
import { redactError } from '../../src/ops/redact.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client, parseSetCookie } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { createCourt, createFirmFixture } from '../helpers/fixtures.js';
import { firmHelpers } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
const OP_EMAIL = 'ops@gaskiya.ng';
const OP_PASSWORD = 'operator password 123';
let n = 0;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
  await unscoped.operatorUser.create({
    data: {
      email: OP_EMAIL,
      name: 'Precious Ops',
      passwordHash: await app.get(PasswordsService).hash(OP_PASSWORD),
    },
  });
});

afterAll(async () => {
  await app?.close();
});

/** The console's proxy: the shared secret on every request. */
function consoleClient(): Client {
  const c = new Client(app);
  c.headers['x-ops-proxy'] = SECRETS.proxy!;
  return c;
}

async function codeFor(email: string) {
  // Tests sign in many times inside one 30-second step; let the same step be used again.
  const op = await unscoped.operatorUser.update({ where: { email }, data: { totpLastStep: null } });
  return codeForStep(readSecret(op.totpSecret!).secret, stepAt());
}

/** Signs in (setting up two-step the first time). */
async function signIn(c = consoleClient(), email = OP_EMAIL, password = OP_PASSWORD) {
  const step = await c.post('/ops/auth/login', { email, password });
  expect(step.status).toBe(200);
  if (step.body.next === 'setup') {
    const setup = await c.post('/ops/auth/setup', { ticket: step.body.ticket });
    expect(setup.status).toBe(200);
    const confirm = await c.post('/ops/auth/setup/confirm', {
      ticket: step.body.ticket,
      code: codeForStep(setup.body.secret, stepAt()),
    });
    expect(confirm.status).toBe(200);
  } else {
    const done = await c.post('/ops/auth/code', {
      ticket: step.body.ticket,
      code: await codeFor(email),
    });
    expect(done.status).toBe(200);
  }
  return c;
}

/** All text the console's screens can return for these firms. */
async function everyRead(c: Client, firmIds: string[]): Promise<string> {
  const paths = [
    '/ops/dashboard',
    '/ops/firms',
    '/ops/firms?q=zqx',
    '/ops/operations',
    '/ops/enquiries?status=all',
    '/ops/activity',
    '/ops/auth/me',
    ...firmIds.map((id) => `/ops/firms/${id}`),
  ];
  const out: string[] = [];
  for (const p of paths) {
    const r = await c.get(p);
    expect(r.status, p).toBe(200);
    out.push(JSON.stringify(r.body));
  }
  return out.join('\n');
}

describe('console-only', () => {
  it('/ops answers 404 without the console’s proxy secret, and with a wrong one', async () => {
    const plain = new Client(app);
    expect(
      (await plain.post('/ops/auth/login', { email: OP_EMAIL, password: OP_PASSWORD })).status,
    ).toBe(404);
    expect((await plain.get('/ops/dashboard')).status).toBe(404);
    const wrong = new Client(app);
    wrong.headers['x-ops-proxy'] = 'x'.repeat(41);
    expect((await wrong.get('/ops/dashboard')).status).toBe(404);
  });

  it('trusts X-Forwarded-For from the console: the audit log has the operator’s address', async () => {
    const c = await signIn();
    const row = await unscoped.operatorAuditLog.findFirst({
      where: { action: 'ops.signed_in' },
      orderBy: { id: 'desc' },
    });
    expect(row?.ip).toBe(c.ip);
  });
});

describe('operator sign-in', () => {
  it('first sign-in must set up two-step; no session before that', async () => {
    await unscoped.operatorUser.create({
      data: {
        email: 'new-op@gaskiya.ng',
        name: 'New Op',
        passwordHash: await app.get(PasswordsService).hash(OP_PASSWORD),
      },
    });
    const c = consoleClient();
    const step = await c.post('/ops/auth/login', {
      email: 'new-op@gaskiya.ng',
      password: OP_PASSWORD,
    });
    expect(step.body.next).toBe('setup');
    expect(c.cookies.has('gsk_ops_access')).toBe(false);
    expect((await c.get('/ops/dashboard')).status).toBe(401);
    // The code route refuses an operator who hasn't set two-step up.
    expect(
      (await c.post('/ops/auth/code', { ticket: step.body.ticket, code: '123456' })).status,
    ).toBe(400);
    await signIn(c, 'new-op@gaskiya.ng');
    expect((await c.get('/ops/dashboard')).status).toBe(200);
  });

  it('cookies are host-only, httpOnly and SameSite=Strict; never the firm cookie names', async () => {
    const c = consoleClient();
    await signIn(c);
    const cookies = c.setCookieHeaders().map(parseSetCookie);
    expect(cookies.map((k) => k.name).sort()).toEqual(['gsk_ops_access', 'gsk_ops_refresh']);
    for (const k of cookies) {
      expect(k.attributes.domain).toBeUndefined();
      expect(k.attributes.httponly).toBe(true);
      expect(String(k.attributes.samesite).toLowerCase()).toBe('strict');
    }
  });

  it('wrong password and unknown email get the same answer; 5 wrong tries pause both', async () => {
    const c = consoleClient();
    const a = await c.post('/ops/auth/login', { email: OP_EMAIL, password: 'nope nope nope' });
    const b = await c.post('/ops/auth/login', {
      email: 'nobody@gaskiya.ng',
      password: 'nope nope nope',
    });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe('Email or password is incorrect.');
    expect(b.body.error.message).toBe(a.body.error.message);
    for (let i = 0; i < 4; i++)
      await c.post('/ops/auth/login', { email: 'nobody@gaskiya.ng', password: 'nope' });
    expect(
      (await c.post('/ops/auth/login', { email: 'nobody@gaskiya.ng', password: 'nope' })).status,
    ).toBe(429);
    await app
      .get(RedisService)
      .client.del('attempts:ops-login:nobody@gaskiya.ng', `attempts:ops-login:${OP_EMAIL}`);
  });

  it('a wrong code is refused, and a code can’t be used twice', async () => {
    const c = consoleClient();
    const step = await c.post('/ops/auth/login', { email: OP_EMAIL, password: OP_PASSWORD });
    expect(
      (await c.post('/ops/auth/code', { ticket: step.body.ticket, code: '000000' })).status,
    ).toBe(400);
    const code = await codeFor(OP_EMAIL);
    expect((await c.post('/ops/auth/code', { ticket: step.body.ticket, code })).status).toBe(200);
    const again = consoleClient();
    const step2 = await again.post('/ops/auth/login', { email: OP_EMAIL, password: OP_PASSWORD });
    expect((await again.post('/ops/auth/code', { ticket: step2.body.ticket, code })).status).toBe(
      400,
    );
  });

  it('refresh rotates; reusing an old refresh token ends the sign-in', async () => {
    const c = await signIn();
    const first = c.cookies.get('gsk_ops_refresh')!;
    expect((await c.post('/ops/auth/refresh')).status).toBe(200);
    expect(c.cookies.get('gsk_ops_refresh')).not.toBe(first);
    expect((await c.get('/ops/dashboard')).status).toBe(200);
    const thief = consoleClient();
    thief.cookies.set('gsk_ops_refresh', first);
    expect((await thief.post('/ops/auth/refresh')).status).toBe(401);
    // The whole family is gone, so the real browser is signed out too.
    expect((await c.get('/ops/dashboard')).status).toBe(401);
    expect(await unscoped.operatorAuditLog.count({ where: { action: 'ops.session_reuse' } })).toBe(
      1,
    );
  });

  it('log out ends the session', async () => {
    const c = await signIn();
    const access = c.cookies.get('gsk_ops_access')!;
    expect((await c.post('/ops/auth/logout')).status).toBe(200);
    const replay = consoleClient();
    replay.cookies.set('gsk_ops_access', access);
    expect((await replay.get('/ops/dashboard')).status).toBe(401);
  });
});

describe('operator and firm sign-in stay apart', () => {
  it('firm cookies are ignored on /ops, even a valid firm token under the operator cookie name', async () => {
    const { admin } = await h.newFirm();
    const firmAccess = admin.cookies.get('gsk_access')!;
    const c = consoleClient();
    for (const [k, v] of admin.cookies) c.cookies.set(k, v);
    expect((await c.get('/ops/dashboard')).status).toBe(401);
    c.cookies.set('gsk_ops_access', firmAccess);
    expect((await c.get('/ops/dashboard')).status).toBe(401);
  });

  it('an operator token is refused on firm routes, under any cookie name', async () => {
    const { slug } = await h.newFirm();
    const op = await signIn();
    const opsAccess = op.cookies.get('gsk_ops_access')!;
    const c = new Client(app).forFirm(slug);
    c.cookies.set('gsk_ops_access', opsAccess);
    expect((await c.get('/me')).status).toBe(401);
    c.cookies.set('gsk_access', opsAccess);
    expect((await c.get('/me')).status).toBe(401);
    expect((await c.get('/members')).status).toBe(401);
  });
});

describe('no client data in any /ops answer', () => {
  it('a firm full of marked client data shows only counts and statuses', async () => {
    const court = await createCourt();
    const fx = await createFirmFixture('Zqx', court);
    const MARK = 'MARKED-SECRET';
    await unscoped.client.update({ where: { id: fx.client.id }, data: { name: `${MARK} client` } });
    await unscoped.case.update({ where: { id: fx.case.id }, data: { title: `${MARK} case` } });
    await unscoped.caseParty.update({
      where: { id: fx.party.id },
      data: { name: `${MARK} party` },
    });
    await unscoped.caseNote.update({ where: { id: fx.note.id }, data: { body: `${MARK} note` } });
    await unscoped.document.update({
      where: { id: fx.document.id },
      data: { fileName: `${MARK}-doc.pdf` },
    });
    await unscoped.documentText.updateMany({
      where: { documentId: fx.document.id },
      data: { content: `${MARK} words` },
    });
    await unscoped.invoiceItem.updateMany({
      where: { invoiceId: fx.invoice.id },
      data: { description: `${MARK} line` },
    });
    await unscoped.user.update({ where: { id: fx.user.id }, data: { fullName: `${MARK} member` } });
    const c = await signIn();
    const all = await everyRead(c, [fx.firm.id]);
    expect(all).toContain(fx.firm.name); // the firm itself is shown
    expect(all).not.toContain(MARK);
    expect(all).not.toContain(fx.user.email!);
    expect(all).not.toContain(fx.invite.email);
    // Counts are there.
    const detail = (await c.get(`/ops/firms/${fx.firm.id}`)).body;
    expect(detail.members.find((m: { role: string }) => m.role === 'ADMIN').active).toBe(1);
    expect(detail.pendingInvites).toBeGreaterThanOrEqual(0);
  });
});

describe('actions: reason required, audited, insert-only log', () => {
  it('extend a trial by 1–30 days; paying firms refused; firm’s own log names Gaskiya', async () => {
    const { firm } = await h.newFirm();
    const c = await signIn();
    const path = `/ops/firms/${firm.id}/extend-trial`;
    expect((await c.post(path, { days: 7 })).status).toBe(400); // no reason
    expect((await c.post(path, { days: 31, reason: 'Asked for more time' })).status).toBe(400);
    expect((await c.post(path, { days: 0, reason: 'Asked for more time' })).status).toBe(400);
    const before = (await unscoped.firm.findUniqueOrThrow({ where: { id: firm.id } })).trialEndsAt;
    const r = await c.post(path, { days: 7, reason: 'Asked for more time on a call' });
    expect(r.status).toBe(200);
    expect(new Date(r.body.trialEndsAt).getTime() - before.getTime()).toBe(7 * 86400_000);
    const entry = await unscoped.operatorAuditLog.findFirst({
      where: { action: 'ops.trial_extended', firmId: firm.id },
    });
    expect(entry?.reason).toBe('Asked for more time on a call');
    expect(entry?.operatorName).toBe('Precious Ops');
    const firmLog = await unscoped.auditLog.findFirst({
      where: { firmId: firm.id, action: 'firm.trial_extended' },
    });
    expect(firmLog?.userName).toBe('Gaskiya');

    await unscoped.firm.update({
      where: { id: firm.id },
      data: { subscriptionStatus: 'ACTIVE', plan: 'FIRM' },
    });
    expect((await c.post(path, { days: 3, reason: 'Should not be allowed' })).status).toBe(409);
  });

  it('an expired firm that never paid goes back to its trial', async () => {
    const { firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: {
        subscriptionStatus: 'EXPIRED',
        expiredAt: new Date(),
        trialEndsAt: new Date(Date.now() - 86400_000),
      },
    });
    const c = await signIn();
    const r = await c.post(`/ops/firms/${firm.id}/extend-trial`, {
      days: 5,
      reason: 'Came back after the trial',
    });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('TRIAL');
  });

  it('founding: mark and unmark with a reason; the 11th is refused', async () => {
    const { firm } = await h.newFirm();
    const c = await signIn();
    const path = `/ops/firms/${firm.id}/founding`;
    expect((await c.put(path, { on: true })).status).toBe(400);
    const r = await c.put(path, { on: true, reason: 'One of the first ten firms' });
    expect(r.status).toBe(200);
    expect(r.body.founding).toBe(true);
    expect((await c.put(path, { on: true, reason: 'One of the first ten firms' })).status).toBe(
      409,
    );
    expect((await c.put(path, { on: false, reason: 'Marked the wrong firm' })).body.founding).toBe(
      false,
    );
    expect(
      await unscoped.operatorAuditLog.count({
        where: {
          firmId: firm.id,
          action: { in: ['ops.founding_marked', 'ops.founding_unmarked'] },
        },
      }),
    ).toBe(2);

    const others = await unscoped.firm.findMany({
      where: { id: { not: firm.id } },
      take: MAX_FOUNDING_FIRMS,
      select: { id: true },
    });
    for (let i = others.length; i < MAX_FOUNDING_FIRMS; i++) others.push((await h.newFirm()).firm);
    await unscoped.firm.updateMany({
      where: { id: { in: others.map((o) => o.id) } },
      data: { isFoundingMember: true },
    });
    const full = await c.put(path, { on: true, reason: 'Trying an eleventh firm' });
    expect(full.status).toBe(409);
    expect(full.body.error.message).toMatch(/already 10 founding firms/);
    await unscoped.firm.updateMany({ data: { isFoundingMember: false } });
  });

  it('resend: verification for an unverified member, an invite, or nothing; email masked in the log', async () => {
    const { admin, slug, firm } = await h.newFirm();
    const c = await signIn();
    const path = `/ops/firms/${firm.id}/resend`;
    // A pending invite.
    const inviteEmail = `zz-invitee${++n}@okafor.com`;
    expect(
      (await admin.forFirm(slug).post('/invites', { email: inviteEmail, role: 'LAWYER' })).status,
    ).toBe(201);
    expect((await c.post(path, { email: inviteEmail })).status).toBe(400); // no reason
    const inv = await c.post(path, { email: inviteEmail, reason: 'They lost the first email' });
    expect(inv.body).toEqual({ sent: 'invite', masked: 'z***@okafor.com' });
    // An unverified member.
    const member = await unscoped.membership.findFirstOrThrow({
      where: { firmId: firm.id },
      include: { user: true },
    });
    await unscoped.user.update({ where: { id: member.userId }, data: { emailVerifiedAt: null } });
    await app.get(RedisService).client.del(`send-gap:user:${member.userId}:VERIFY`);
    const ver = await c.post(path, {
      email: member.user.email!,
      reason: 'Code never arrived for them',
    });
    expect(ver.body.sent).toBe('verification');
    // Nothing pending.
    const none = await c.post(path, {
      email: 'stranger@okafor.com',
      reason: 'Checking an address they gave',
    });
    expect(none.body.sent).toBe('nothing');
    const rows = await unscoped.operatorAuditLog.findMany({
      where: {
        firmId: firm.id,
        action: { in: ['ops.invite_resent', 'ops.verification_resent', 'ops.resend_nothing'] },
      },
    });
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.target).toMatch(/^.\*\*\*@/);
      expect(JSON.stringify(r)).not.toContain(inviteEmail);
      expect(JSON.stringify(r)).not.toContain(member.user.email!);
    }
  });

  it('enquiries: list and mark handled (audited)', async () => {
    const e = await unscoped.enterpriseEnquiry.create({
      data: { name: 'Ade', firmName: 'Big Chambers', email: 'ade@big.ng', firmSize: '50+' },
    });
    const c = await signIn();
    expect((await c.get('/ops/enquiries')).body.map((x: { id: string }) => x.id)).toContain(e.id);
    expect((await c.put(`/ops/enquiries/${e.id}/handled`, { handled: true })).status).toBe(200);
    expect((await c.get('/ops/enquiries')).body.map((x: { id: string }) => x.id)).not.toContain(
      e.id,
    );
    const handled = (await c.get('/ops/enquiries?status=handled')).body.find(
      (x: { id: string }) => x.id === e.id,
    );
    expect(handled.handledByName).toBe('Precious Ops');
    expect(
      await unscoped.operatorAuditLog.count({
        where: { action: 'ops.enquiry_handled', target: `enquiry:${e.id}` },
      }),
    ).toBe(1);
  });

  it('the operator audit log can’t be changed or deleted, by anyone', async () => {
    const row = await unscoped.operatorAuditLog.findFirstOrThrow();
    await expect(
      unscoped.operatorAuditLog.update({ where: { id: row.id }, data: { reason: 'edited' } }),
    ).rejects.toThrow();
    await expect(unscoped.operatorAuditLog.delete({ where: { id: row.id } })).rejects.toThrow();
    await expect(unscoped.$executeRawUnsafe('TRUNCATE operator_audit_logs')).rejects.toThrow();
  });

  it('Activity lists entries newest first, with pages', async () => {
    const c = await signIn();
    const r = await c.get('/ops/activity');
    expect(r.status).toBe(200);
    expect(r.body.entries.length).toBeGreaterThan(5);
    const ids = r.body.entries.map((e: { id: string }) => e.id);
    expect([...ids].sort().reverse()).toEqual(ids);
  });
});

describe('email limit and redaction', () => {
  it('today’s emails against the limit: ok, then 70 %, then 90 %, each alerting once a day', async () => {
    const usage = app.get(EmailUsageService);
    const redis = app.get(RedisService).client;
    await unscoped.notificationLog.deleteMany({ where: { channel: 'EMAIL' } });
    const add = (count: number, driver = 'resend', status: 'SENT' | 'LOGGED' = 'SENT') =>
      unscoped.notificationLog.createMany({
        data: Array.from({ length: count }, () => ({
          channel: 'EMAIL' as const,
          recipient: 'x@y.ng',
          template: 't',
          status,
          driver,
        })),
      });
    // The log driver sends nothing, so it never uses up Resend's allowance.
    await add(500, 'log', 'LOGGED');
    expect((await usage.today()).sent).toBe(0);
    await add(69);
    expect((await usage.today()).level).toBe('ok');
    await add(1);
    expect((await usage.today()).level).toBe('warn');
    const key = (p: number) => `email-usage:${lagosDateKey()}:${p}`;
    await redis.del(key(70), key(90));
    await usage.check();
    expect(await redis.get(key(70))).toBe('1');
    await add(20);
    await usage.check();
    expect(await redis.get(key(90))).toBe('1');
    const c = await signIn();
    const dash = (await c.get('/ops/dashboard')).body;
    expect(dash.email).toEqual({ sent: 90, limit: 100, level: 'high' });
    const ops = (await c.get('/ops/operations')).body;
    expect(ops.email.days).toHaveLength(30);
    expect(ops.email.days.at(-1).sent).toBe(90);
  });

  it('job errors: first line only; emails, numbers, tokens and query strings hidden', () => {
    const msg = redactError(
      'Resend 422 for ada@okafor.com phone +2348031234567 acct 0123456789 key sk_live_abc123XYZ url https://x.com/a?token=abc jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc firm 01a2be1e-b66d-712b-b228-18ee71688559\nstack line',
    );
    expect(msg).not.toMatch(/ada@|2348031234567|0123456789|sk_live|token=abc|eyJhbGci|stack/);
    expect(msg).toContain('Resend 422');
    expect(msg).toContain('01a2be1e-b66d-712b-b228-18ee71688559');
    expect(msg).toContain('https://x.com/a?[hidden]');
  });
});
