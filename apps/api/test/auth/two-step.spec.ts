import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { rekeyAuthenticatorKeys } from '../../src/auth/totp-rekey.js';
import { codeForStep, stepAt } from '../../src/auth/totp.js';
import { env } from '../../src/config/env.js';
import { randomBytes } from 'node:crypto';
import { configureApp } from '../../src/configure-app.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { Client, parseSetCookie } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD } from '../helpers/firms.js';

/** Lets a test change TOTP_ENCRYPTION_KEY(_PREVIOUS) as if the server restarted with new values. */
const keys = vi.hoisted(
  () => ({}) as { TOTP_ENCRYPTION_KEY?: string; TOTP_ENCRYPTION_KEY_PREVIOUS?: string },
);
vi.mock('../../src/config/env.js', async (load) => {
  const real = await load<typeof import('../../src/config/env.js')>();
  return { ...real, env: () => ({ ...real.env(), ...keys }) };
});

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let email: EmailService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  email = app.get(EmailService);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

afterEach(() => {
  vi.useRealTimers();
  delete keys.TOTP_ENCRYPTION_KEY;
  delete keys.TOTP_ENCRYPTION_KEY_PREVIOUS;
});

const settle = () => new Promise((r) => setTimeout(r, 80));
const sent = (to: string, template: string) =>
  [...email.outbox].reverse().find((m) => m.to === to && m.template === template);

/** Moves the clock on by whole 30-second steps (only Date is faked; timers and IO stay real). */
let offsetMs = 0;
function nextStep() {
  offsetMs += 30_000;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 30_000);
}
const code = (secret: string) => codeForStep(secret, stepAt());

/** Turns two-step login on for a signed-in client; returns the key and backup codes. */
async function enable(c: Client) {
  const setup = await c.post('/me/two-step/setup');
  expect(setup.status).toBe(200);
  const { secret, otpauthUrl } = setup.body as { secret: string; otpauthUrl: string };
  expect(otpauthUrl).toMatch(/^otpauth:\/\/totp\/Gaskiya%3A.+\?secret=[A-Z2-7]+&issuer=Gaskiya/);
  const on = await c.post('/me/two-step/enable', { code: code(secret) });
  expect(on.status).toBe(200);
  return { secret, backupCodes: on.body.backupCodes as string[] };
}

async function login(email: string, ip?: Client) {
  const c = ip ?? new Client(app);
  const res = await c.post('/auth/login', { email, password: PASSWORD });
  expect(res.status).toBe(200);
  return { c, res };
}

describe('Setting up two-step login', () => {
  it('a wrong first code is refused; the right one turns it on, returns 10 backup codes and ends other sessions', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const otherDevice = (await login(adminEmail)).c;
    expect((await otherDevice.get('/me')).status).toBe(200);

    const { secret } = (await admin.post('/me/two-step/setup')).body;
    const wrong = await admin.post('/me/two-step/enable', {
      code: '000000' === code(secret) ? '111111' : '000000',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('CODE_INVALID');
    expect((await admin.get('/me/two-step')).body.enabled).toBe(false);

    const on = await admin.post('/me/two-step/enable', { code: code(secret) });
    expect(on.status).toBe(200);
    expect(on.body.backupCodes).toHaveLength(10);
    for (const b of on.body.backupCodes) expect(b).toMatch(/^[a-z0-9]{5}-[a-z0-9]{5}$/);
    expect(new Set(on.body.backupCodes).size).toBe(10);

    const status = (await admin.get('/me/two-step')).body;
    expect(status).toMatchObject({ enabled: true, backupCodesLeft: 10, requiredBy: [] });
    expect((await admin.get('/me')).body.user.twoStepEnabled).toBe(true);
    expect((await otherDevice.get('/me')).status).toBe(401);
    expect((await admin.get('/me')).status).toBe(200);

    await settle();
    expect(sent(adminEmail, 'auth.two-step-on')).toBeTruthy();

    // The key is stored encrypted, never as the base32 the app shows; backup codes only as hashes.
    const user = await unscoped.user.findUniqueOrThrow({ where: { email: adminEmail } });
    expect(user.totpSecret).toMatch(/^v2:[0-9a-f]{8}:/);
    expect(user.totpSecret).not.toContain(secret);
    const stored = await unscoped.backupCode.findMany({ where: { userId: user.id } });
    expect(stored.map((s) => s.codeHash)).not.toContain(on.body.backupCodes[0].replace('-', ''));

    expect((await admin.post('/me/two-step/setup')).status).toBe(409);
  });

  it('five wrong first codes lock the setup until it is started again', async () => {
    const { admin } = await h.newFirm();
    const { secret } = (await admin.post('/me/two-step/setup')).body;
    const bad = code(secret) === '123456' ? '654321' : '123456';
    for (let i = 0; i < 4; i++) {
      expect((await admin.post('/me/two-step/enable', { code: bad })).body.error.code).toBe(
        'CODE_INVALID',
      );
    }
    expect((await admin.post('/me/two-step/enable', { code: bad })).body.error.code).toBe(
      'CODE_LOCKED',
    );
    expect((await admin.post('/me/two-step/enable', { code: code(secret) })).body.error.code).toBe(
      'CODE_LOCKED',
    );
    const again = (await admin.post('/me/two-step/setup')).body.secret;
    expect((await admin.post('/me/two-step/enable', { code: code(again) })).status).toBe(200);
  });
});

describe('Logging in with two-step login', () => {
  it('the password alone gives no session: the code screen comes next, then a full session', async () => {
    const { admin, adminEmail, slug } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();

    const { c, res } = await login(adminEmail);
    expect(res.body).toEqual({ next: 'two-step', firm: null });
    const cookies = c.setCookieHeaders().map(parseSetCookie);
    expect(cookies.map((x) => x.name)).toEqual(['gsk_2fa']);
    const ticket = cookies[0]!;
    expect(ticket.attributes.httponly).toBe(true);
    expect(ticket.attributes.samesite).toBe('Lax');
    expect(Number(ticket.attributes['max-age'])).toBe(300);
    expect((await c.get('/me')).status).toBe(401);

    const wrong = await c.post('/auth/two-step', {
      code: code(secret) === '000000' ? '111111' : '000000',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatchObject({
      code: 'CODE_INVALID',
      message: "That code didn't work. Check your app and try again.",
    });

    const ok = await c.post('/auth/two-step', { code: code(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ next: 'firm', firm: { slug } });
    expect(c.cookies.has('gsk_access')).toBe(true);
    expect(c.cookies.has('gsk_2fa')).toBe(false);
    expect((await c.get('/me')).status).toBe(200);
  });

  it('a code works once: the same code cannot log in again', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const now = code(secret);
    const first = (await login(adminEmail)).c;
    expect((await first.post('/auth/two-step', { code: now })).status).toBe(200);
    const second = (await login(adminEmail)).c;
    const again = await second.post('/auth/two-step', { code: now });
    expect(again.body.error.code).toBe('CODE_INVALID');
  });

  it('5 wrong codes end the login; the right code then needs the password again', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const { c } = await login(adminEmail);
    const bad = code(secret) === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i++) {
      expect((await c.post('/auth/two-step', { code: bad })).body.error.code).toBe('CODE_INVALID');
    }
    const fifth = await c.post('/auth/two-step', { code: bad });
    expect(fifth.body.error.code).toBe('CODE_LOCKED');
    expect(c.cookies.has('gsk_2fa')).toBe(false);
    const after = await c.post('/auth/two-step', { code: code(secret) });
    expect(after.body.error.code).toBe('CODE_EXPIRED');
  });

  it('10 wrong codes across logins lock the code step for the account', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const bad = code(secret) === '000000' ? '111111' : '000000';
    for (let round = 0; round < 2; round++) {
      const { c } = await login(adminEmail);
      for (let i = 0; i < 5; i++) await c.post('/auth/two-step', { code: bad });
    }
    const { c } = await login(adminEmail);
    const right = await c.post('/auth/two-step', { code: code(secret) });
    expect(right.body.error).toMatchObject({
      code: 'CODE_LOCKED',
      message: expect.stringContaining('15 minutes'),
    });
  });

  it('without the code-screen cookie there is nothing to complete', async () => {
    const c = new Client(app);
    const res = await c.post('/auth/two-step', { code: '123456' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CODE_EXPIRED');
  });

  it('a backup code works once, and the owner is emailed with how many are left', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { backupCodes } = await enable(admin);
    const one = backupCodes[0]!;

    const { c } = await login(adminEmail);
    const ok = await c.post('/auth/two-step', { backupCode: one.toUpperCase() });
    expect(ok.status).toBe(200);
    await settle();
    expect(sent(adminEmail, 'auth.backup-code-used')?.text).toContain('You have 9 left');
    expect((await c.get('/me/two-step')).body.backupCodesLeft).toBe(9);

    const again = (await login(adminEmail)).c;
    expect((await again.post('/auth/two-step', { backupCode: one })).body.error.code).toBe(
      'CODE_INVALID',
    );
    expect(
      (await again.post('/auth/two-step', { backupCode: backupCodes[1]!.replace('-', '') })).status,
    ).toBe(200);
  });

  it('"don\'t ask again on this device" skips the code for 30 days, for that account only', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const { c } = await login(adminEmail);
    expect((await c.post('/auth/two-step', { code: code(secret), trustDevice: true })).status).toBe(
      200,
    );
    const trust = c
      .setCookieHeaders()
      .map(parseSetCookie)
      .find((x) => x.name === 'gsk_trust')!;
    expect(trust.attributes.httponly).toBe(true);
    expect(Number(trust.attributes['max-age'])).toBe(30 * 24 * 3600);

    expect((await c.post('/auth/logout')).status).toBe(204);
    expect(c.cookies.has('gsk_trust')).toBe(true);
    const back = await c.post('/auth/login', { email: adminEmail, password: PASSWORD });
    expect(back.body.next).toBe('firm');

    // Someone else logging in on the same browser still gets asked.
    const other = await h.newFirm();
    const otherKey = await enable(other.admin);
    expect(otherKey.secret).toBeTruthy();
    await c.post('/auth/logout');
    expect(
      (await c.post('/auth/login', { email: other.adminEmail, password: PASSWORD })).body.next,
    ).toBe('two-step');

    // Expired trust asks again.
    await c.post('/auth/logout');
    await unscoped.trustedDevice.updateMany({
      where: { user: { email: adminEmail } },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await c.post('/auth/login', { email: adminEmail, password: PASSWORD })).body.next).toBe(
      'two-step',
    );
  });

  it('Settings lists trusted devices; each can be forgotten, or all at once', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    const trusted = async () => {
      nextStep();
      const { c } = await login(adminEmail);
      expect(
        (await c.post('/auth/two-step', { code: code(secret), trustDevice: true })).status,
      ).toBe(200);
      return c;
    };
    const laptop = await trusted();
    const phone = await trusted();

    const list = await laptop.get('/me/trusted-devices');
    expect(list.status).toBe(200);
    expect(list.body.devices).toHaveLength(2);
    expect(list.body.devices.filter((d: { current: boolean }) => d.current)).toHaveLength(1);
    const phoneId = (await phone.get('/me/trusted-devices')).body.devices.find(
      (d: { current: boolean }) => d.current,
    ).id;

    // Someone else can't forget my device.
    const other = await h.newFirm();
    expect((await other.admin.delete(`/me/trusted-devices/${phoneId}`)).status).toBe(404);

    // Forget the phone from the laptop: the phone is asked for a code again.
    expect((await laptop.delete(`/me/trusted-devices/${phoneId}`)).status).toBe(204);
    await phone.post('/auth/logout');
    expect(
      (await phone.post('/auth/login', { email: adminEmail, password: PASSWORD })).body.next,
    ).toBe('two-step');
    // The laptop still skips it.
    await laptop.post('/auth/logout');
    expect(
      (await laptop.post('/auth/login', { email: adminEmail, password: PASSWORD })).body.next,
    ).toBe('firm');

    // "Forget this device" on the laptop itself clears its cookie too.
    const mine = (await laptop.get('/me/trusted-devices')).body.devices[0];
    expect(mine.current).toBe(true);
    expect((await laptop.delete(`/me/trusted-devices/${mine.id}`)).status).toBe(204);
    expect(laptop.cookies.has('gsk_trust')).toBe(false);

    // Forget all.
    const tablet = await trusted();
    await trusted();
    expect((await tablet.delete('/me/trusted-devices')).status).toBe(204);
    expect((await tablet.get('/me/trusted-devices')).body.devices).toEqual([]);
  });

  it('a password reset forgets trusted devices', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const { c } = await login(adminEmail);
    await c.post('/auth/two-step', { code: code(secret), trustDevice: true });
    await c.post('/auth/password/forgot', { email: adminEmail });
    await settle();
    const resetCode = sent(adminEmail, 'auth.reset-password')!.text.match(/\b(\d{6})\b/)![1];
    expect(
      (
        await c.post('/auth/password/reset', {
          email: adminEmail,
          code: resetCode,
          password: PASSWORD,
        })
      ).status,
    ).toBe(204);
    expect((await c.post('/auth/login', { email: adminEmail, password: PASSWORD })).body.next).toBe(
      'two-step',
    );
  });

  it('signing up again with an existing account and its right password still asks for the code; the firm is created only after it', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const c = new Client(app);
    const s = `again${Date.now() % 100000}`;
    const res = await c.post('/auth/signup', {
      type: 'SOLO',
      fullName: 'Ada Admin',
      email: adminEmail,
      password: PASSWORD,
      firmName: 'Second firm',
      slug: s,
      firmEmail: adminEmail,
    });
    expect(res.body).toEqual({ next: 'two-step', firm: null });
    expect(c.cookies.has('gsk_access')).toBe(false);
    // The password alone created nothing.
    expect(await unscoped.firm.count({ where: { slug: s } })).toBe(0);

    const ok = await c.post('/auth/two-step', { code: code(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ next: 'firm', firm: { slug: s } });
    const created = await unscoped.firm.findUniqueOrThrow({
      where: { slug: s },
      include: { memberships: { include: { user: true } } },
    });
    expect(created.memberships.map((m) => [m.role, m.user.email])).toEqual([['ADMIN', adminEmail]]);
  });
});

describe('Turning it off and new backup codes', () => {
  it('turning off needs the password and a current code; the owner is emailed', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    nextStep();
    const wrongPw = await admin.post('/me/two-step/disable', {
      password: 'not the password',
      code: code(secret),
    });
    expect(wrongPw.status).toBe(400);
    expect(wrongPw.body.error.fields.password).toBeTruthy();
    const wrongCode = await admin.post('/me/two-step/disable', {
      password: PASSWORD,
      code: code(secret) === '000000' ? '111111' : '000000',
    });
    expect(wrongCode.body.error.code).toBe('CODE_INVALID');
    expect(
      (await admin.post('/me/two-step/disable', { password: PASSWORD, code: code(secret) })).status,
    ).toBe(204);
    expect((await admin.get('/me/two-step')).body).toMatchObject({
      enabled: false,
      backupCodesLeft: 0,
    });
    await settle();
    expect(sent(adminEmail, 'auth.two-step-off')).toBeTruthy();
    expect((await login(adminEmail)).res.body.next).toBe('firm');
  });

  it('new backup codes need the password and replace the old ones', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const { backupCodes: old } = await enable(admin);
    expect(
      (await admin.post('/me/two-step/backup-codes', { password: 'nope nope nope' })).status,
    ).toBe(400);
    const fresh = await admin.post('/me/two-step/backup-codes', { password: PASSWORD });
    expect(fresh.status).toBe(200);
    expect(fresh.body.backupCodes).toHaveLength(10);
    const { c } = await login(adminEmail);
    expect((await c.post('/auth/two-step', { backupCode: old[0] })).body.error.code).toBe(
      'CODE_INVALID',
    );
    expect((await c.post('/auth/two-step', { backupCode: fresh.body.backupCodes[0] })).status).toBe(
      200,
    );
  });
});

describe('Firms that require two-step login', () => {
  it('only an Admin who has it on can require it; then members must set it up before any firm data', async () => {
    const { admin, slug, firm, adminEmail } = await h.newFirm();
    const { person: lawyer, email: lawyerEmail } = await h.join(
      admin,
      slug,
      'LAWYER',
      'Bola Lawyer',
    );

    const notYet = await admin.put('/firm/two-step', { required: true });
    expect(notYet.status).toBe(409);
    expect(notYet.body.error.message).toContain('your own account first');

    await enable(admin);
    expect((await lawyer.put('/firm/two-step', { required: true })).status).toBe(403);
    expect((await admin.put('/firm/two-step', { required: true })).status).toBe(204);
    expect((await admin.get('/firms/current')).body.requireTwoStep).toBe(true);

    // Members without it are asked by email; the Admin (who has it) is not. Saving again sends nothing.
    await settle();
    const asked = () =>
      email.outbox.filter((m) => m.template === 'firm.two-step-required').map((m) => m.to);
    expect(asked()).toContain(lawyerEmail);
    expect(asked()).not.toContain(adminEmail);
    const count = asked().length;
    expect((await admin.put('/firm/two-step', { required: true })).status).toBe(204);
    await settle();
    expect(asked().length).toBe(count);

    const blocked = await lawyer.get('/clients');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error).toEqual({
      code: 'TWO_STEP_REQUIRED',
      message: `${firm.name} requires two-step login. Set it up to continue.`,
    });
    expect((await lawyer.get('/firms/current')).body.error.code).toBe('TWO_STEP_REQUIRED');

    // Account routes still work, so the member can set it up.
    expect((await lawyer.get('/me/two-step')).body.requiredBy).toEqual([firm.name]);
    const { secret } = await enable(lawyer);
    expect((await lawyer.get('/clients')).status).toBe(200);

    nextStep();
    const off = await lawyer.post('/me/two-step/disable', {
      password: PASSWORD,
      code: code(secret),
    });
    expect(off.status).toBe(403);
    expect(off.body.error.message).toContain(firm.name);
    expect(lawyerEmail).toBeTruthy();
  });

  it('another firm is unaffected by one firm requiring it', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    await enable(a.admin);
    expect((await a.admin.put('/firm/two-step', { required: true })).status).toBe(204);
    expect((await b.admin.get('/firms/current')).body.requireTwoStep).toBe(false);
    const { person } = await h.join(b.admin, b.slug, 'LAWYER');
    expect((await person.get('/clients')).status).toBe(200);
  });
});

describe('An Admin resets a member who lost their phone (decision A)', () => {
  it('resets it, emails the member naming the Admin and firm, and the next login needs only the password', async () => {
    const { admin, slug, firm } = await h.newFirm();
    const {
      person,
      email: lawyerEmail,
      membershipId,
    } = await h.join(admin, slug, 'LAWYER', 'Bola Lawyer');
    await enable(person);
    // The Admin needs two-step login on before they can reset anyone's.
    expect((await admin.post(`/members/${membershipId}/reset-two-step`)).status).toBe(403);
    await enable(admin);
    expect(
      (await admin.get('/members')).body.members.find(
        (m: { membershipId: string }) => m.membershipId === membershipId,
      ).twoStepEnabled,
    ).toBe(true);

    expect((await person.post(`/members/${membershipId}/reset-two-step`)).status).toBe(403);
    expect((await admin.post(`/members/${membershipId}/reset-two-step`)).status).toBe(204);
    await settle();
    const mail = sent(lawyerEmail, 'auth.two-step-reset');
    expect(mail?.text).toContain('Ada Admin, an Admin at');
    expect(mail?.text).toContain(firm.name);
    expect((await login(lawyerEmail)).res.body.next).toBe('firm');
    expect(await unscoped.backupCode.count({ where: { user: { email: lawyerEmail } } })).toBe(0);

    expect((await admin.post(`/members/${membershipId}/reset-two-step`)).status).toBe(409);
  });

  it('an Admin without two-step login of their own is refused, and nothing changes', async () => {
    const { admin, slug } = await h.newFirm();
    const { person, membershipId } = await h.join(admin, slug, 'LAWYER');
    await enable(person);
    const res = await admin.post(`/members/${membershipId}/reset-two-step`);
    expect(res.status).toBe(403);
    expect(res.body.error.message).toContain('Turn on two-step login for yourself first');
    expect((await person.get('/me/two-step')).body.enabled).toBe(true);
  });

  it("Admins of the person's other firms are told, without naming the firm that did it; the app asks the person to set it up again", async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const {
      person,
      email: personEmail,
      membershipId,
    } = await h.join(a.admin, a.slug, 'LAWYER', 'Chidi Two-Firms');
    const user = await unscoped.user.findUniqueOrThrow({ where: { email: personEmail } });
    await unscoped.membership.create({
      data: { firmId: b.firm.id, userId: user.id, role: 'LAWYER' },
    });
    await enable(person);
    await enable(a.admin);
    expect((await a.admin.post(`/members/${membershipId}/reset-two-step`)).status).toBe(204);
    await settle();

    const told = sent(b.adminEmail, 'auth.two-step-reset-elsewhere');
    expect(told?.subject).toBe("Chidi Two-Firms's two-step login was reset");
    expect(told?.text).toContain(b.firm.name);
    expect(told?.text).not.toContain(a.firm.name);
    // Firm A's own Admin did it, so isn't emailed about it.
    expect(sent(a.adminEmail, 'auth.two-step-reset-elsewhere')).toBeUndefined();

    expect((await person.get('/me')).body.user).toMatchObject({
      twoStepEnabled: false,
      twoStepWasReset: true,
    });
    nextStep();
    await enable(person);
    expect((await person.get('/me')).body.user).toMatchObject({
      twoStepEnabled: true,
      twoStepWasReset: false,
    });
  });

  it("can't reset yourself, or anyone outside the firm", async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    await enable(a.admin);
    await enable(b.admin);
    const self = await a.admin.post(`/members/${a.adminMembershipId}/reset-two-step`);
    expect(self.status).toBe(403);
    const cross = await b.admin.post(`/members/${a.adminMembershipId}/reset-two-step`);
    expect(cross.status).toBe(404);
    expect((await a.admin.get('/me/two-step')).body.enabled).toBe(true);
  });

  it('a former firm cannot reset the two-step login of someone who has left', async () => {
    const { admin, slug } = await h.newFirm();
    const { person, membershipId } = await h.join(admin, slug, 'LAWYER', 'Bola Leaving');
    await enable(person);
    await enable(admin);
    expect(
      (await admin.post(`/members/${membershipId}/remove`, { reassignments: [] })).status,
    ).toBe(204);
    expect((await admin.post(`/members/${membershipId}/reset-two-step`)).status).toBe(404);
    expect((await person.get('/me/two-step')).body.enabled).toBe(true);
  });
});

describe('Closing an account', () => {
  it('erases the authenticator key, backup codes and trusted devices', async () => {
    const { admin, adminEmail } = await h.newFirm('SOLO');
    const { secret } = await enable(admin);
    nextStep();
    const { c } = await login(adminEmail);
    await c.post('/auth/two-step', { code: code(secret), trustDevice: true });
    const userId = (await unscoped.user.findUniqueOrThrow({ where: { email: adminEmail } })).id;
    expect((await c.post('/me/close', { password: PASSWORD })).status).toBe(204);
    const u = await unscoped.user.findUniqueOrThrow({ where: { id: userId } });
    expect([u.totpSecret, u.totpEnabledAt]).toEqual([null, null]);
    expect(await unscoped.backupCode.count({ where: { userId } })).toBe(0);
    expect(await unscoped.trustedDevice.count({ where: { userId } })).toBe(0);
  });
});

void offsetMs;

describe('Changing the encryption key (README "Changing the two-step key")', () => {
  const newKey = () => randomBytes(32).toString('base64');
  const stored = async (email: string) =>
    (await unscoped.user.findFirstOrThrow({ where: { email }, select: { totpSecret: true } }))
      .totpSecret!;
  const keyId = (v: string) => v.split(':')[1];

  it('with the old key as previous, logins keep working and move each key to the new one', async () => {
    const oldKey = newKey();
    keys.TOTP_ENCRYPTION_KEY = oldKey;
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);
    const before = await stored(adminEmail);

    keys.TOTP_ENCRYPTION_KEY = newKey();
    keys.TOTP_ENCRYPTION_KEY_PREVIOUS = oldKey;
    nextStep();
    const { c } = await login(adminEmail);
    expect((await c.post('/auth/two-step', { code: code(secret) })).status).toBe(200);
    const after = await stored(adminEmail);
    expect(keyId(after)).not.toBe(keyId(before));

    // The old key can go now: this account no longer needs it.
    delete keys.TOTP_ENCRYPTION_KEY_PREVIOUS;
    nextStep();
    const again = await login(adminEmail);
    expect((await again.c.post('/auth/two-step', { code: code(secret) })).status).toBe(200);
  });

  it('the rekey command moves everyone at once, and runs again with nothing to do', async () => {
    const oldKey = newKey();
    keys.TOTP_ENCRYPTION_KEY = oldKey;
    const { admin, adminEmail } = await h.newFirm();
    const { secret } = await enable(admin);

    keys.TOTP_ENCRYPTION_KEY = newKey();
    keys.TOTP_ENCRYPTION_KEY_PREVIOUS = oldKey;
    // Keys saved by other tests under other keys can't be read here; only ours matters.
    const first = await rekeyAuthenticatorKeys(unscoped);
    expect(first.moved).toBeGreaterThanOrEqual(1);
    const second = await rekeyAuthenticatorKeys(unscoped);
    expect(second.moved).toBe(0);
    expect(second.unreadable).toBe(first.unreadable);

    delete keys.TOTP_ENCRYPTION_KEY_PREVIOUS;
    nextStep();
    const { c } = await login(adminEmail);
    expect((await c.post('/auth/two-step', { code: code(secret) })).status).toBe(200);
  });

  it('without the old key, its accounts are counted as unreadable (keep the old key until 0)', async () => {
    const oldKey = newKey();
    keys.TOTP_ENCRYPTION_KEY = oldKey;
    const { admin, adminEmail } = await h.newFirm();
    await enable(admin);
    const lockedWith = keyId(await stored(adminEmail));

    keys.TOTP_ENCRYPTION_KEY = newKey();
    const r = await rekeyAuthenticatorKeys(unscoped);
    expect(r.unreadable).toBeGreaterThanOrEqual(1);
    expect(keyId(await stored(adminEmail))).toBe(lockedWith); // left untouched

    keys.TOTP_ENCRYPTION_KEY_PREVIOUS = oldKey;
    const fixed = await rekeyAuthenticatorKeys(unscoped);
    expect(fixed.unreadable).toBe(r.unreadable - 1);
    expect(env().TOTP_ENCRYPTION_KEY).toBe(keys.TOTP_ENCRYPTION_KEY);
  });
});
