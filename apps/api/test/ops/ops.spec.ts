import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  addDays,
  formatDateKey,
  lagosDateKey,
  lagosInstant,
  MAX_FOUNDING_FIRMS,
} from '@gaskiya/shared';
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
import { MetricsService } from '../../src/metrics/metrics.service.js';
import { EmailUsageService } from '../../src/notifications/email-usage.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { redactError } from '../../src/ops/redact.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client, parseSetCookie } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { createCourt, createFirmFixture } from '../helpers/fixtures.js';
import { firmHelpers } from '../helpers/firms.js';
import { waitForEmail } from '../helpers/mail.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
const OP_EMAIL = 'ops@example.test';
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
    '/ops/firms?health=AT_RISK&sort=lastWork',
    '/ops/firms?trialEnds=7d&sort=trialEnds',
    '/ops/firms?founding=false&sort=storage',
    '/ops/operations',
    '/ops/enquiries?status=all',
    '/ops/activity',
    '/ops/metrics',
    '/ops/funnel',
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

/** Stored files for a firm adding up to `bytes`: one on a case, the rest in Trash (both count). */
async function storedFiles(firmId: string, bytes: number) {
  const court = await createCourt();
  const client = await unscoped.client.create({
    data: { firmId, type: 'INDIVIDUAL', name: 'Storage client', nameNorm: 'STORAGECLIENT' },
  });
  const kase = await unscoped.case.create({
    data: {
      firmId,
      clientId: client.id,
      title: 'Storage v State',
      suitNumber: `ST/${firmId.slice(0, 8)}`,
      suitNumberNorm: `ST${firmId.slice(0, 8)}`,
      caseType: 'CIVIL',
      courtId: court.id,
    },
  });
  const half = Math.floor(bytes / 2);
  for (const [size, deletedAt] of [
    [half, null],
    [bytes - half, new Date()],
  ] as const)
    await unscoped.document.create({
      data: {
        firmId,
        caseId: kase.id,
        docType: 'OTHER',
        storageKey: `${firmId}/${kase.id}/${size}-${deletedAt ? 't' : 'a'}`,
        fileName: 'file.pdf',
        mimeType: 'application/pdf',
        sizeBytes: BigInt(size),
        uploadedByName: 'Test',
        deletedAt,
      },
    });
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
        email: 'new-op@example.test',
        name: 'New Op',
        passwordHash: await app.get(PasswordsService).hash(OP_PASSWORD),
      },
    });
    const c = consoleClient();
    const step = await c.post('/ops/auth/login', {
      email: 'new-op@example.test',
      password: OP_PASSWORD,
    });
    expect(step.body.next).toBe('setup');
    expect(c.cookies.has('gsk_ops_access')).toBe(false);
    expect((await c.get('/ops/dashboard')).status).toBe(401);
    // The code route refuses an operator who hasn't set two-step up.
    expect(
      (await c.post('/ops/auth/code', { ticket: step.body.ticket, code: '123456' })).status,
    ).toBe(400);
    await signIn(c, 'new-op@example.test');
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
      email: 'nobody@example.test',
      password: 'nope nope nope',
    });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.message).toBe('Email or password is incorrect.');
    expect(b.body.error.message).toBe(a.body.error.message);
    for (let i = 0; i < 4; i++)
      await c.post('/ops/auth/login', { email: 'nobody@example.test', password: 'nope' });
    expect(
      (await c.post('/ops/auth/login', { email: 'nobody@example.test', password: 'nope' })).status,
    ).toBe(429);
    await app
      .get(RedisService)
      .client.del('attempts:ops-login:nobody@example.test', `attempts:ops-login:${OP_EMAIL}`);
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
    // In grace, so it also appears in Needs attention (by name only).
    await unscoped.firm.update({
      where: { id: fx.firm.id },
      data: { subscriptionStatus: 'GRACE' },
    });
    const c = await signIn();
    const all = await everyRead(c, [fx.firm.id]);
    const attention = (await c.get('/ops/dashboard')).body.attention.items;
    expect(attention.some((i: { firm: { id: string } | null }) => i.firm?.id === fx.firm.id)).toBe(
      true,
    );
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
  it('extend a trial to a chosen day (tomorrow to 60 days); Admins emailed; paying firms refused', async () => {
    const { firm, admin, adminEmail } = await h.newFirm();
    const second = await h.join(admin, firm.slug, 'ADMIN', 'Second Admin');
    const lawyer = await h.join(admin, firm.slug, 'LAWYER', 'Bola Lawyer');
    const c = await signIn();
    const path = `/ops/firms/${firm.id}/extend-trial`;
    const today = lagosDateKey();
    const reason = 'Waiting for Paystack live mode';
    expect((await c.post(path, { endsOn: addDays(today, 30) })).status).toBe(400); // no reason
    for (const endsOn of [today, addDays(today, -3), addDays(today, 61), '2027-02-30', 'soon']) {
      const r = await c.post(path, { endsOn, reason });
      expect(r.status, endsOn).toBe(400);
    }
    // Never earlier than it already runs: a new trial ends in 14 days.
    const early = await c.post(path, { endsOn: addDays(today, 5), reason });
    expect(early.status).toBe(400);
    expect(early.body.error.fields.endsOn[0]).toMatch(/already runs to/);

    const endsOn = addDays(today, 60);
    const r = await c.post(path, { endsOn, reason });
    expect(r.status).toBe(200);
    // It works through the whole of that Lagos day, and shows as that day.
    expect(r.body.trialEndsAt).toBe(
      new Date(lagosInstant(addDays(endsOn, 1), '00:00').getTime() - 1).toISOString(),
    );
    expect(lagosDateKey(new Date(r.body.trialEndsAt))).toBe(endsOn);
    const entry = await unscoped.operatorAuditLog.findFirst({
      where: { action: 'ops.trial_extended', firmId: firm.id },
    });
    expect(entry?.reason).toBe(reason);
    expect(entry?.operatorName).toBe('Precious Ops');
    expect(entry?.detail).toMatchObject({ endsOn });
    const firmLog = await unscoped.auditLog.findFirst({
      where: { firmId: firm.id, action: 'firm.trial_extended' },
    });
    expect(firmLog?.userName).toBe('Gaskiya');

    // Every active Admin is told the new date; never the reason. Lawyers aren't emailed.
    const mail = app.get(EmailService);
    for (const to of [adminEmail, second.email]) {
      const m = await waitForEmail(mail, to, 'billing.trial_extended');
      expect(m?.subject).toContain(formatDateKey(endsOn));
      expect(m?.text).not.toContain(reason);
    }
    expect(
      mail.outbox.some((m) => m.to === lawyer.email && m.template === 'billing.trial_extended'),
    ).toBe(false);

    await unscoped.firm.update({
      where: { id: firm.id },
      data: { subscriptionStatus: 'ACTIVE', plan: 'FIRM' },
    });
    expect(
      (await c.post(path, { endsOn: addDays(today, 10), reason: 'Should not be allowed' })).status,
    ).toBe(409);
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
      endsOn: addDays(lagosDateKey(), 5),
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
    const ids = async (q = '') =>
      (await c.get(`/ops/enquiries${q}`)).body.enquiries.map((x: { id: string }) => x.id);
    expect(await ids()).toContain(e.id);
    expect((await c.put(`/ops/enquiries/${e.id}/handled`, { handled: true })).status).toBe(200);
    expect(await ids()).not.toContain(e.id);
    const handled = (await c.get('/ops/enquiries?status=handled')).body.enquiries.find(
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
    const r = await c.get('/ops/activity?kind=all');
    expect(r.status).toBe(200);
    expect(r.body.entries.length).toBeGreaterThan(5);
    const ids = r.body.entries.map((e: { id: string }) => e.id);
    expect([...ids].sort().reverse()).toEqual(ids);
    // Pages of 25 by default; page 2 follows page 1 with no overlap and the same total.
    expect(r.body.pageSize).toBe(25);
    const total = await unscoped.operatorAuditLog.count();
    expect(r.body.total).toBe(total);
    if (total > 25) {
      const p2 = (await c.get('/ops/activity?kind=all&page=2')).body;
      expect(p2.total).toBe(total);
      expect(p2.entries[0].id < ids[ids.length - 1]).toBe(true);
    }
    expect((await c.get('/ops/activity?kind=all&pageSize=50')).body.entries.length).toBe(
      Math.min(50, total),
    );
    expect((await c.get('/ops/activity?pageSize=30')).status).toBe(400);
  });

  it('every list pages the same way: 25, 50 or 100 rows, with a total', async () => {
    const c = await signIn();
    await unscoped.enterpriseEnquiry.createMany({
      data: Array.from({ length: 27 }, (_, i) => ({
        name: 'Ngozi',
        firmName: `Paging Chambers ${String(i).padStart(2, '0')}`,
        email: `paging${i}@example.ng`,
        firmSize: '11-50',
        createdAt: new Date(Date.UTC(2026, 0, 1 + i)),
      })),
    });
    const open = await unscoped.enterpriseEnquiry.count({ where: { handledAt: null } });
    const p1 = (await c.get('/ops/enquiries')).body;
    expect(p1).toMatchObject({ total: open, page: 1, pageSize: 25 });
    expect(p1.enquiries).toHaveLength(25);
    const p2 = (await c.get('/ops/enquiries?page=2')).body;
    expect(p2.enquiries).toHaveLength(Math.min(25, open - 25));
    const seen = new Set([...p1.enquiries, ...p2.enquiries].map((e: { id: string }) => e.id));
    expect(seen.size).toBe(p1.enquiries.length + p2.enquiries.length);
    // Newest first by default; the server sorts across every page.
    const dates = p1.enquiries.map((e: { createdAt: string }) => e.createdAt);
    expect([...dates].sort().reverse()).toEqual(dates);
    const byFirm = (await c.get('/ops/enquiries?sort=firm&pageSize=100')).body.enquiries.map(
      (e: { firmName: string }) => e.firmName,
    );
    const paging = byFirm.filter((n: string) => n.startsWith('Paging Chambers'));
    expect(paging).toEqual([...paging].sort());
    const zToA = (await c.get('/ops/enquiries?sort=firm&dir=desc&pageSize=100')).body.enquiries;
    const pagingDesc = zToA
      .map((e: { firmName: string }) => e.firmName)
      .filter((n: string) => n.startsWith('Paging Chambers'));
    expect(pagingDesc).toEqual([...pagingDesc].sort().reverse());
    expect(zToA[0].firmName >= byFirm[0]).toBe(true);
    // Firms: the page size is honoured and past the last page is empty, not an error.
    const firms = (await c.get('/ops/firms?pageSize=50')).body;
    expect(firms.pageSize).toBe(50);
    expect(firms.firms.length).toBe(Math.min(50, firms.total));
    const past = (await c.get('/ops/firms?page=9999')).body;
    expect(past.firms).toEqual([]);
    expect(past.total).toBe(firms.total);
    expect((await c.get('/ops/firms?pageSize=7')).status).toBe(400);
  });

  it('Activity filter: actions by default, sign-ins, or all', async () => {
    const c = await signIn();
    type E = { action: string };
    const signIns = [
      'ops.signed_in',
      'ops.sign_in_failed',
      'ops.signed_out',
      'ops.two_step_set_up',
      'ops.session_reuse',
    ];
    const actions: E[] = (await c.get('/ops/activity')).body.entries;
    expect(actions.length).toBeGreaterThan(0);
    expect(actions.some((e) => signIns.includes(e.action))).toBe(false);
    const only: E[] = (await c.get('/ops/activity?kind=signins')).body.entries;
    expect(only.length).toBeGreaterThan(0);
    expect(only.every((e) => signIns.includes(e.action))).toBe(true);
    const total = async (kind: string) =>
      (await c.get(`/ops/activity?kind=${kind}`)).body.total as number;
    expect(await total('all')).toBe((await total('actions')) + (await total('signins')));
    expect((await c.get('/ops/activity?kind=nonsense')).status).toBe(400);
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
    expect(dash.attention.items.find((i: { kind: string }) => i.kind === 'EMAIL')).toMatchObject({
      level: 'URGENT',
      title: 'Emails today: 90 of 100 (90%)',
    });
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

// ───────────── Needs attention, KPI history, activation (29 Dec 2026) ─────────────

describe('insights', () => {
  const DAY = 86400_000;
  const SIGN_IN = 'firm.signed_in';
  const entry = (firmId: string, action: string, at: Date, userId: string | null) =>
    unscoped.auditLog.create({
      data: { firmId, userId, userName: 'Someone', action, entity: 'firm', createdAt: at },
    });
  const adminId = async (firmId: string) =>
    (await unscoped.membership.findFirstOrThrow({ where: { firmId, role: 'ADMIN' } })).userId;
  type Item = { kind: string; level: string; title: string; firm: { id: string } | null };

  it('Needs attention: each rule, urgent first; quiet means no work, not no sign-ins', async () => {
    const now = Date.now();
    const graceF = (await h.newFirm()).firm;
    await unscoped.firm.update({
      where: { id: graceF.id },
      data: { subscriptionStatus: 'GRACE', plan: 'CHAMBERS' },
    });
    await unscoped.subscription.create({
      data: {
        firmId: graceF.id,
        plan: 'CHAMBERS',
        interval: 'MONTHLY',
        status: 'GRACE',
        graceUntil: new Date(now + 3 * DAY),
      },
    });
    const failedF = (await h.newFirm()).firm;
    await unscoped.firm.update({
      where: { id: failedF.id },
      data: { subscriptionStatus: 'ACTIVE' },
    });
    await entry(failedF.id, 'billing.payment_failed', new Date(now - DAY), null);
    await entry(failedF.id, SIGN_IN, new Date(now - DAY), await adminId(failedF.id));
    await entry(failedF.id, 'case.created', new Date(now - DAY), await adminId(failedF.id));
    const guardF = (await h.newFirm()).firm;
    await entry(guardF.id, 'billing.double_renewal_stopped', new Date(now - 2 * DAY), null);
    // Trials ending in 2 days: quiet (sign-ins only) is listed; one with work isn't.
    const quietT = (await h.newFirm()).firm;
    const busyT = (await h.newFirm()).firm;
    for (const f of [quietT, busyT])
      await unscoped.firm.update({
        where: { id: f.id },
        data: { trialEndsAt: new Date(now + 2 * DAY) },
      });
    await entry(quietT.id, SIGN_IN, new Date(now - DAY), await adminId(quietT.id));
    await entry(busyT.id, 'note.created', new Date(now - DAY), await adminId(busyT.id));
    // Paying: signing in with no work for 14 days is listed; work, or no sign-ins, isn't.
    const noWork = (await h.newFirm()).firm;
    const working = (await h.newFirm()).firm;
    const silent = (await h.newFirm()).firm;
    for (const f of [noWork, working, silent])
      await unscoped.firm.update({ where: { id: f.id }, data: { subscriptionStatus: 'ACTIVE' } });
    await entry(noWork.id, SIGN_IN, new Date(now - 2 * DAY), await adminId(noWork.id));
    await entry(noWork.id, 'case.created', new Date(now - 20 * DAY), await adminId(noWork.id));
    await entry(working.id, SIGN_IN, new Date(now - 2 * DAY), await adminId(working.id));
    await entry(
      working.id,
      'hearing.outcome_recorded',
      new Date(now - 3 * DAY),
      await adminId(working.id),
    );
    await entry(silent.id, 'case.link_viewed', new Date(now - DAY), null);

    await unscoped.backupRun.deleteMany();
    const c = await signIn();
    let items: Item[] = (await c.get('/ops/dashboard')).body.attention.items;
    const all: Item[] = (await c.get('/ops/dashboard')).body.attention.items;
    const of = (id: string) => all.filter((i) => i.firm?.id === id).map((i) => i.kind);
    expect(of(graceF.id)).toEqual(['GRACE']);
    expect(all.find((i) => i.firm?.id === graceF.id)!.level).toBe('URGENT');
    expect(of(failedF.id)).toEqual(['PAYMENT_FAILED']);
    expect(of(guardF.id)).toEqual(['RENEWAL_GUARD']);
    expect(of(quietT.id)).toEqual(['QUIET_TRIAL']);
    expect(of(busyT.id)).toEqual([]);
    expect(of(noWork.id)).toEqual(['NO_WORK']);
    expect(all.find((i) => i.firm?.id === noWork.id)!.title).toMatch(/^Signing in, no work · /);
    expect(of(working.id)).toEqual([]);
    // Signed in (at sign-up); a client viewing its case link isn't the firm working.
    expect(of(silent.id)).toEqual(['NO_WORK']);
    // No backup at all: urgent.
    expect(items.find((i) => i.kind === 'BACKUP')).toMatchObject({
      level: 'URGENT',
      title: 'Backup missing',
    });
    // Urgent before check.
    const levels = items.map((i) => i.level);
    expect(levels).toEqual([...levels].sort((a, b) => (a === b ? 0 : a === 'URGENT' ? -1 : 1)));

    // A good backup clears it; a later failed one is urgent again.
    await unscoped.backupRun.create({
      data: {
        name: 'ok.dump',
        status: 'ok',
        startedAt: new Date(now - 3600_000),
        finishedAt: new Date(now - 3500_000),
      },
    });
    items = (await c.get('/ops/dashboard')).body.attention.items;
    expect(items.find((i) => i.kind === 'BACKUP')).toBeUndefined();
    await unscoped.backupRun.create({
      data: { name: 'bad.dump', status: 'failed', startedAt: new Date(now - 60_000), error: 'x' },
    });
    items = (await c.get('/ops/dashboard')).body.attention.items;
    expect(items.find((i) => i.kind === 'BACKUP')).toMatchObject({ title: 'Latest backup failed' });
  });

  it('snapshots: nightly upsert by date; backfill fills only missing days, marked estimated', async () => {
    const metrics = app.get(MetricsService);
    await unscoped.metricSnapshot.deleteMany();
    const now = new Date();
    const yesterday = addDays(lagosDateKey(now), -1);
    // A firm that paid 10 days ago (monthly CHAMBERS).
    const { firm } = await h.newFirm();
    await unscoped.firm.update({
      where: { id: firm.id },
      data: { createdAt: new Date(now.getTime() - 20 * DAY) },
    });
    await unscoped.subscriptionPayment.create({
      data: {
        firmId: firm.id,
        key: `k-${firm.id}`,
        kind: 'NEW_PLAN',
        plan: 'CHAMBERS',
        interval: 'MONTHLY',
        amountKobo: 1n,
        paidAt: new Date(now.getTime() - 10 * DAY),
      },
    });

    expect(await metrics.snapshot(now)).toBe(yesterday);
    expect(await metrics.snapshot(now)).toBe(yesterday); // a retry writes the same row
    expect(await unscoped.metricSnapshot.count()).toBe(1);
    const nightly = await unscoped.metricSnapshot.findUniqueOrThrow({ where: { date: yesterday } });
    expect(nightly.estimated).toBe(false);

    const filled = await metrics.backfill(30, now);
    expect(filled).toHaveLength(29); // yesterday already had its row
    expect(filled).not.toContain(yesterday);
    expect(await metrics.backfill(30, now)).toEqual([]);
    const rows = await unscoped.metricSnapshot.findMany({ orderBy: { date: 'asc' } });
    expect(rows).toHaveLength(30);
    expect(rows.filter((r) => r.estimated)).toHaveLength(29);
    expect(
      (await unscoped.metricSnapshot.findUniqueOrThrow({ where: { date: yesterday } })).estimated,
    ).toBe(false);
    // 5 days ago the firm was paying (estimated from the payment); 15 days ago it wasn't yet.
    const day = (n: number) => rows.find((r) => r.date === addDays(lagosDateKey(now), -n))!;
    expect(day(5).paying).toBeGreaterThanOrEqual(1);
    expect(day(5).mrrKobo).toBeGreaterThan(0n);
    expect(day(5).atRiskKobo).toBeNull();
    const conversionsDay = day(10).conversions + day(11).conversions + day(9).conversions;
    expect(conversionsDay).toBeGreaterThanOrEqual(1);
  });

  it('/ops/metrics: 8 tiles, 90 days each, today last and live', async () => {
    const c = await signIn();
    const r = await c.get('/ops/metrics');
    expect(r.status).toBe(200);
    expect(r.body.metrics.map((m: { key: string }) => m.key)).toEqual([
      'firms',
      'trials',
      'paying',
      'mrr',
      'atRisk',
      'signups',
      'conversions',
      'cancellations',
    ]);
    for (const m of r.body.metrics) {
      expect(m.series).toHaveLength(90);
      expect(m.series.at(-1)).toEqual({ date: lagosDateKey(), value: m.value, estimated: false });
    }
    const firms = r.body.metrics[0];
    expect(firms.value).toBe(await unscoped.firm.count({ where: { purgedAt: null } }));
  });

  it('/ops/funnel: firms that signed up in 90 days and reached each step (any order)', async () => {
    const c = await signIn();
    const before = (await c.get('/ops/funnel')).body;
    const count = (f: { steps: { step: string; count: number }[] }, step: string) =>
      f.steps.find((s) => s.step === step)!.count;
    const { admin, firm } = await h.newFirm();
    const client = await admin.post('/clients', { type: 'INDIVIDUAL', name: 'Funnel Client' });
    expect(client.status).toBe(201);
    // An old firm with a case doesn't count: it signed up before the period.
    const old = (await h.newFirm()).firm;
    await unscoped.firm.update({
      where: { id: old.id },
      data: { createdAt: new Date(Date.now() - 120 * DAY) },
    });
    const after = (await c.get('/ops/funnel')).body;
    expect(after.days).toBe(90);
    expect(count(after, 'SIGNED_UP')).toBe(count(before, 'SIGNED_UP') + 1);
    expect(count(after, 'VERIFIED')).toBe(count(before, 'VERIFIED') + 1);
    expect(count(after, 'FIRST_CLIENT')).toBe(count(before, 'FIRST_CLIENT') + 1);
    expect(count(after, 'FIRST_CASE')).toBe(count(before, 'FIRST_CASE'));
    expect(firm.id).toBeTruthy();
  });

  it('firm health: work only (not sign-ins), 7- and 14-day edges, grace, closed firms', async () => {
    const now = Date.now();
    const HOUR = 3600_000;
    const make = async (name: string, status: string, workAgo: number | null) => {
      const { firm } = await h.newFirm();
      await unscoped.firm.update({
        where: { id: firm.id },
        data: { name, subscriptionStatus: status as 'TRIAL' },
      });
      if (workAgo !== null)
        await entry(firm.id, 'note.created', new Date(now - workAgo), await adminId(firm.id));
      return firm.id;
    };
    const ids = {
      fresh: await make('Hlth A fresh', 'TRIAL', 7 * DAY - HOUR),
      quiet: await make('Hlth B quiet', 'TRIAL', 7 * DAY + HOUR),
      // A trial is never "at risk", however long it's quiet.
      trialOld: await make('Hlth C trial old', 'TRIAL', 30 * DAY),
      payQuiet: await make('Hlth D paying quiet', 'ACTIVE', 14 * DAY - HOUR),
      payRisk: await make('Hlth E paying risk', 'ACTIVE', 14 * DAY + HOUR),
      grace: await make('Hlth F grace', 'GRACE', HOUR),
      expired: await make('Hlth G expired', 'EXPIRED', HOUR),
    };
    // Sign-ins (every firm has one from sign-up) and a client's link visit aren't work.
    await entry(ids.quiet, SIGN_IN, new Date(now - HOUR), await adminId(ids.quiet));
    await entry(ids.quiet, 'case.link_viewed', new Date(now - HOUR), null);
    // Counts for the week.
    const admin = await adminId(ids.fresh);
    await entry(ids.fresh, 'case.created', new Date(now - DAY), admin);
    await entry(ids.fresh, 'hearing.outcome_recorded', new Date(now - DAY), admin);
    await entry(ids.fresh, 'hearing.outcome_recorded', new Date(now - 2 * DAY), admin);
    await entry(ids.fresh, 'case.created', new Date(now - 10 * DAY), admin); // last week

    const c = await signIn();
    const res = await c.get('/ops/firms?q=Hlth&sort=name');
    expect(res.status).toBe(200);
    type Row = { id: string; name: string; health: Record<string, unknown> };
    const rows: Row[] = res.body.firms;
    const of = (id: string) => rows.find((r) => r.id === id)!.health;
    // Counts cover the last 7 Lagos days; the note at "7 days less an hour" may fall before them.
    const weekStart = lagosInstant(addDays(lagosDateKey(), -6), '00:00').getTime();
    const edgeIn = now - (7 * DAY - HOUR) >= weekStart ? 1 : 0;
    expect(of(ids.fresh)).toMatchObject({
      status: 'HEALTHY',
      work7: 3 + edgeIn,
      cases7: 1,
      hearings7: 2,
      signIns7: 1,
    });
    expect(of(ids.quiet)).toMatchObject({ status: 'QUIET', work7: 0, signIns7: 2 });
    expect(of(ids.trialOld).status).toBe('QUIET');
    expect(of(ids.payQuiet)).toMatchObject({ status: 'QUIET', signingInNoWork: false });
    // Paying, signed in during 14 days (at sign-up), no work: "Signing in, no work".
    expect(of(ids.payRisk)).toMatchObject({ status: 'AT_RISK', signingInNoWork: true });
    expect(of(ids.grace).status).toBe('AT_RISK');
    expect(of(ids.expired).status).toBeNull();

    const detail = (await c.get(`/ops/firms/${ids.payRisk}`)).body;
    expect(detail.health).toMatchObject({ status: 'AT_RISK', signingInNoWork: true });

    // Eight weekly rows, newest first.
    const weeks = (await c.get(`/ops/firms/${ids.fresh}`)).body.weeks;
    expect(weeks).toHaveLength(8);
    expect(weeks[0]).toMatchObject({ cases: 1, hearings: 2, work: 3 + edgeIn, signIns: 1 });
    expect(weeks[1]).toMatchObject({ cases: 1, work: 2 - edgeIn, signIns: 0 });
    // Lagos dates: today in the first week; each week 7 days, no overlap, no gap.
    const today = lagosDateKey();
    expect(weeks[0]).toMatchObject({ from: addDays(today, -6), to: today });
    for (let i = 1; i < 8; i++) {
      expect(weeks[i].to).toBe(addDays(weeks[i - 1].from, -1));
      expect(weeks[i].from).toBe(addDays(weeks[i].to, -6));
    }

    // Filter by health; the Dashboard counts open firms by health.
    const risk = (await c.get('/ops/firms?q=Hlth&health=AT_RISK&sort=name')).body;
    expect(risk.firms.map((r: Row) => r.name)).toEqual(['Hlth E paying risk', 'Hlth F grace']);
    expect(risk.total).toBe(2);
    const dash = (await c.get('/ops/dashboard')).body;
    expect(dash.health.atRisk).toBeGreaterThanOrEqual(2);
    expect(dash.foundingUsed).toBe(
      await unscoped.firm.count({ where: { isFoundingMember: true } }),
    );
  });

  it('MRR counts each founding firm at its tier now; the Dashboard splits founding firms 50% / 25%', async () => {
    const c = await signIn();
    const before = (await c.get('/ops/dashboard')).body;
    // Room for three more founding firms under the cap.
    const marked = await unscoped.firm.findMany({ where: { isFoundingMember: true } });
    for (const f of marked.slice(0, Math.max(0, marked.length - 7)))
      await unscoped.firm.update({ where: { id: f.id }, data: { isFoundingMember: false } });
    const base = (await c.get('/ops/dashboard')).body;
    const now = Date.now();
    const paying = async (founding: { startedAt: Date; stepDownAt: Date } | null, start: Date) => {
      const { firm } = await h.newFirm();
      await unscoped.firm.update({
        where: { id: firm.id },
        data: {
          plan: 'CHAMBERS',
          subscriptionStatus: 'ACTIVE',
          isFoundingMember: true,
          foundingDiscountStartedAt: founding?.startedAt ?? null,
          foundingStepDownAt: founding?.stepDownAt ?? null,
        },
      });
      await unscoped.subscription.create({
        data: {
          firmId: firm.id,
          plan: 'CHAMBERS',
          interval: 'MONTHLY',
          status: 'ACTIVE',
          currentPeriodStart: start,
          currentPeriodEnd: new Date(start.getTime() + 30 * DAY),
        },
      });
      return firm;
    };
    // At 50%: in its 3rd month. At 25%: its 13th month. Marked but not paid yet: 50%, no MRR.
    const half = await paying(
      { startedAt: new Date(now - 70 * DAY), stepDownAt: new Date(now + 295 * DAY) },
      new Date(now - 10 * DAY),
    );
    const quarter = await paying(
      { startedAt: new Date(now - 380 * DAY), stepDownAt: new Date(now - 15 * DAY) },
      new Date(now - 15 * DAY),
    );
    const unpaid = (await h.newFirm()).firm;
    await unscoped.firm.update({ where: { id: unpaid.id }, data: { isFoundingMember: true } });

    const dash = (await c.get('/ops/dashboard')).body;
    expect(dash.mrrKobo - base.mrrKobo).toBe(12_500_00 + 18_750_00);
    expect(dash.foundingUsed).toBe(base.foundingUsed + 3);
    expect(dash.foundingAtHalf).toBe(base.foundingAtHalf + 2);
    expect(dash.foundingAtQuarter).toBe(base.foundingAtQuarter + 1);
    expect(before.foundingUsed).toBeGreaterThanOrEqual(0);

    const detail = (await c.get(`/ops/firms/${quarter.id}`)).body;
    expect(detail).toMatchObject({
      founding: true,
      foundingTier: 'QUARTER',
      foundingStepDownAt: new Date(now - 15 * DAY).toISOString(),
    });
    expect((await c.get(`/ops/firms/${half.id}`)).body.foundingTier).toBe('HALF');
    expect((await c.get(`/ops/firms/${unpaid.id}`)).body).toMatchObject({
      foundingTier: 'HALF',
      foundingDiscountStartedAt: null,
    });
    for (const f of [half, quarter, unpaid])
      await unscoped.firm.update({ where: { id: f.id }, data: { isFoundingMember: false } });
  });

  it('Firms list: sort by name, last work (never-worked last), storage; saved filters', async () => {
    const now = Date.now();
    const made: Record<string, string> = {};
    for (const [name, workAgo, bytes] of [
      ['Srt b', 3 * DAY, 10],
      ['Srt a', DAY, 30],
      ['Srt c', null, 20],
    ] as const) {
      const { firm } = await h.newFirm();
      await unscoped.firm.update({ where: { id: firm.id }, data: { name } });
      await storedFiles(firm.id, bytes);
      if (workAgo !== null)
        await entry(firm.id, 'client.created', new Date(now - workAgo), await adminId(firm.id));
      made[name] = firm.id;
    }
    const c = await signIn();
    const names = async (qs: string) =>
      ((await c.get(`/ops/firms?q=Srt&${qs}`)).body.firms as { name: string }[]).map((f) => f.name);
    expect(await names('sort=name')).toEqual(['Srt a', 'Srt b', 'Srt c']);
    expect(await names('sort=name&dir=desc')).toEqual(['Srt c', 'Srt b', 'Srt a']);
    expect(await names('sort=lastWork')).toEqual(['Srt a', 'Srt b', 'Srt c']);
    expect(await names('sort=lastWork&dir=asc')).toEqual(['Srt b', 'Srt a', 'Srt c']);
    expect(await names('sort=storage')).toEqual(['Srt a', 'Srt c', 'Srt b']);
    // The same live sum as Settings → Storage: every document, Trash included.
    const rows = (await c.get('/ops/firms?q=Srt&sort=storage')).body.firms as {
      name: string;
      storage: { usedBytes: number };
    }[];
    expect(rows.map((r) => [r.name, r.storage.usedBytes])).toEqual([
      ['Srt a', 30],
      ['Srt c', 20],
      ['Srt b', 10],
    ]);
    expect((await c.get(`/ops/firms/${made['Srt a']}`)).body.storage.usedBytes).toBe(30);
    expect((await c.get('/ops/firms?sort=nonsense')).status).toBe(400);

    // Saved filters: founding firms; trials ending this week.
    await unscoped.firm.update({ where: { id: made['Srt b'] }, data: { isFoundingMember: true } });
    expect(await names('founding=true')).toEqual(['Srt b']);
    await unscoped.firm.update({
      where: { id: made['Srt c'] },
      data: { trialEndsAt: new Date(now + 3 * DAY) },
    });
    await unscoped.firm.update({
      where: { id: made['Srt a'] },
      data: { trialEndsAt: new Date(now + 10 * DAY) },
    });
    expect(await names('trialEnds=7d&sort=trialEnds')).toEqual(['Srt c']);
    expect(await names('trialEnds=7d&status=ACTIVE')).toEqual([]);
  });

  it('production never holds test firms: signup leaves the flag off; start-up refuses them', async () => {
    const { signupIsTest, assertNoTestFirms } = await import('../../src/config/test-firm-check.js');
    expect(signupIsTest('production')).toBe(false);
    expect(signupIsTest('test')).toBe(false);
    expect(signupIsTest('development')).toBe(true);
    expect(signupIsTest('staging')).toBe(true);
    const { firm } = await h.newFirm();
    expect((await unscoped.firm.findUniqueOrThrow({ where: { id: firm.id } })).isTest).toBe(false);
    await unscoped.firm.update({ where: { id: firm.id }, data: { isTest: true } });
    await expect(assertNoTestFirms(unscoped, 'production')).rejects.toThrow(
      /Refusing to start: \d+ firm\(s\) are marked as test firms/,
    );
    await expect(assertNoTestFirms(unscoped, 'staging')).resolves.toBeUndefined();
  });

  it('the email count starts at midnight Lagos, not 09:00', async () => {
    await unscoped.notificationLog.deleteMany({ where: { channel: 'EMAIL' } });
    const early = lagosInstant(lagosDateKey(), '00:01');
    if (Date.now() < early.getTime()) return; // the first minute of the day
    await unscoped.notificationLog.create({
      data: {
        channel: 'EMAIL',
        recipient: 'x@y.ng',
        template: 't',
        status: 'SENT',
        driver: 'resend',
        createdAt: early,
      },
    });
    expect((await app.get(EmailUsageService).today()).sent).toBe(1);
  });
});
