import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LOGIN_ERROR_MESSAGE, RESERVED_SLUGS } from '@gaskiya/shared';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client, jwtPayload, parseSetCookie } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { redisPrefix } from '../../src/config/env.js';

let app: INestApplication;
let email: EmailService;
let n = 0;

const uniq = (label: string) => `${label}${Date.now() % 1_000_000}${++n}`;
const PASSWORD = 'correct horse battery';

function solo(overrides: Record<string, unknown> = {}) {
  const s = uniq('solo');
  return {
    type: 'SOLO',
    fullName: 'Ada Obi',
    email: `${s}@example.ng`,
    password: PASSWORD,
    firmName: 'Ada Obi',
    slug: s,
    firmEmail: `${s}@example.ng`,
    ...overrides,
  };
}

function firm(overrides: Record<string, unknown> = {}) {
  const s = uniq('firm');
  return {
    type: 'FIRM',
    firmName: 'Obi & Partners',
    slug: s,
    firmEmail: `info@${s}.ng`,
    firmPhone: '0803 123 4567',
    nbaNumber: 'NBA/123',
    city: 'Ikeja',
    state: 'Lagos',
    fullName: 'Chidi Obi',
    email: `${s}@example.ng`,
    password: PASSWORD,
    ...overrides,
  };
}

/** The 6-digit code in the newest email to `to` with this template. */
function codeFor(to: string, template = 'auth.verify-email'): string {
  const msg = [...email.outbox].reverse().find((m) => m.to === to && m.template === template);
  const code = msg?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`No ${template} code for ${to}`);
  return code;
}

/** Wait for fire-and-forget emails to land in the outbox. */
const settle = () => new Promise((r) => setTimeout(r, 50));

/** Signs up and verifies; returns a logged-in client on the new firm. */
async function verifiedUser(body = solo()) {
  const c = new Client(app);
  await c.post('/auth/signup', body);
  await settle();
  await c.post('/auth/verify-email', { code: codeFor(body.email as string) });
  return { c, body };
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  email = app.get(EmailService);
  await resetDatabase();
  const redis = app.get(RedisService).client;
  const keys = await redis.keys(`${redisPrefix()}:*`);
  if (keys.length) await redis.del(...keys.map((k) => k.slice(redisPrefix().length + 1)));
});

afterAll(async () => {
  await app?.close();
});

describe('Sign-up', () => {
  it('"Just me" creates user, TRIAL firm (14 days) and ADMIN membership, and emails a code', async () => {
    const body = solo();
    const c = new Client(app);
    const res = await c.post('/auth/signup', body);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ next: 'verify', firm: null });
    // Until the code is confirmed there is no session, only the verification ticket.
    expect([...c.cookies.keys()]).toEqual(['gsk_verify']);

    const user = await unscoped.user.findUniqueOrThrow({
      where: { email: body.email },
      include: { memberships: { include: { firm: true } } },
    });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.memberships).toHaveLength(1);
    const m = user.memberships[0]!;
    expect(m).toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
    expect(m.firm).toMatchObject({
      slug: body.slug,
      signupType: 'SOLO',
      subscriptionStatus: 'TRIAL',
      plan: null,
    });
    const days = (m.firm.trialEndsAt.getTime() - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(13.99);
    expect(days).toBeLessThanOrEqual(14);

    await settle();
    expect(codeFor(body.email)).toMatch(/^\d{6}$/);
    const code = await unscoped.emailCode.findFirstOrThrow({
      where: { userId: user.id, purpose: 'VERIFY' },
    });
    const hours = (code.expiresAt.getTime() - Date.now()) / 36e5;
    expect(hours).toBeGreaterThan(23.9);
    expect(code.codeHash).not.toContain(codeFor(body.email));
  });

  it('"My firm" stores the phone in E.164 and the optional details', async () => {
    const body = firm();
    const res = await new Client(app).post('/auth/signup', body);
    expect(res.status).toBe(200);
    const f = await unscoped.firm.findUniqueOrThrow({ where: { slug: body.slug } });
    expect(f).toMatchObject({
      signupType: 'FIRM',
      phone: '+2348031234567',
      nbaNumber: 'NBA/123',
      city: 'Ikeja',
      state: 'Lagos',
      address: null,
    });
  });

  it('checks slugs: format, reserved names and taken names', async () => {
    const taken = solo();
    await new Client(app).post('/auth/signup', taken);
    const c = new Client(app);

    expect((await c.get(`/auth/slug-available?slug=${taken.slug}`)).body).toMatchObject({
      available: false,
      reason: 'taken',
    });
    expect((await c.get('/auth/slug-available?slug=www')).body).toMatchObject({
      available: false,
      reason: 'reserved',
    });
    expect((await c.get('/auth/slug-available?slug=Bad_Slug')).body).toMatchObject({
      available: false,
      reason: 'invalid',
    });
    expect((await c.get(`/auth/slug-available?slug=${uniq('free')}`)).body).toMatchObject({
      available: true,
    });

    // Every reserved name (SPEC list of 28 Dec 2026): "Not available", and sign-up refuses it.
    const required =
      'www api app admin staging test dev help support mail email status billing pricing login signup docs blog static assets cdn'.split(
        ' ',
      );
    expect(RESERVED_SLUGS).toEqual(expect.arrayContaining(required));
    for (const slug of RESERVED_SLUGS) {
      expect((await c.get(`/auth/slug-available?slug=${slug}`)).body).toMatchObject({
        available: false,
        reason: 'reserved',
      });
    }
    for (const slug of ['test', 'pricing', 'dev']) {
      const res = await c.post('/auth/signup', solo({ slug }));
      expect(res.status).toBe(400);
      expect(res.body.error.fields.slug).toEqual(['This name is reserved']);
    }
    // Upper case and spaces are read the same way.
    expect((await c.get('/auth/slug-available?slug=%20Admin%20')).body.reason).toBe('reserved');

    const bad = await c.post('/auth/signup', solo({ slug: 'ab' }));
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION');
    expect(bad.body.error.fields.slug).toBeDefined();

    const clash = await c.post('/auth/signup', solo({ slug: taken.slug }));
    expect(clash.status).toBe(409);
    expect(clash.body.error.code).toBe('SLUG_TAKEN');
  });

  it('rejects weak passwords', async () => {
    const res = await new Client(app).post('/auth/signup', solo({ password: 'password123' }));
    expect(res.status).toBe(400);
    expect(res.body.error.fields.password).toBeDefined();
  });

  it('is all-or-nothing: two sign-ups racing for one slug leave no stray account', async () => {
    const slug = uniq('race');
    const a = solo({ slug });
    const b = solo({ slug });
    const [ra, rb] = await Promise.all([
      new Client(app).post('/auth/signup', a),
      new Client(app).post('/auth/signup', b),
    ]);
    expect([ra.status, rb.status].sort()).toEqual([200, 409]);
    const loser = ra.status === 409 ? a : b;
    expect(await unscoped.user.count({ where: { email: loser.email } })).toBe(0);
    expect(await unscoped.firm.count({ where: { slug } })).toBe(1);
  });

  it('confirms the code and starts a session on the new firm', async () => {
    const body = solo();
    const c = new Client(app);
    await c.post('/auth/signup', body);
    await settle();

    const wrong = await c.post('/auth/verify-email', {
      code: '000000' === codeFor(body.email) ? '111111' : '000000',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('CODE_INVALID');

    const ok = await c.post('/auth/verify-email', { code: codeFor(body.email) });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ next: 'firm', firm: { slug: body.slug } });
    expect(c.cookies.has('gsk_access')).toBe(true);
    expect(c.cookies.has('gsk_refresh')).toBe(true);
    expect(c.cookies.has('gsk_verify')).toBe(false);
    expect(
      (await unscoped.user.findUniqueOrThrow({ where: { email: body.email } })).emailVerifiedAt,
    ).not.toBeNull();
  });

  it('codes are single-use', async () => {
    const body = solo();
    const c = new Client(app);
    await c.post('/auth/signup', body);
    await settle();
    const code = codeFor(body.email);
    const ticket = c.cookies.get('gsk_verify')!;
    expect((await c.post('/auth/verify-email', { code })).status).toBe(200);

    const replay = new Client(app);
    replay.cookies.set('gsk_verify', ticket);
    const again = await replay.post('/auth/verify-email', { code });
    expect(again.status).toBe(400);
  });

  it('locks a code after 5 wrong tries, even if the right code comes next', async () => {
    const body = solo();
    const c = new Client(app);
    await c.post('/auth/signup', body);
    await settle();
    const right = codeFor(body.email);
    const wrong = right === '123456' ? '654321' : '123456';
    const codes = [];
    for (let i = 0; i < 5; i++)
      codes.push((await c.post('/auth/verify-email', { code: wrong })).body.error.code);
    expect(codes).toEqual([
      'CODE_INVALID',
      'CODE_INVALID',
      'CODE_INVALID',
      'CODE_INVALID',
      'CODE_LOCKED',
    ]);
    const after = await c.post('/auth/verify-email', { code: right });
    expect(after.body.error.code).toBe('CODE_LOCKED');
  });
});

describe('Sign-up with an email that already has an account', () => {
  it('wrong password: looks exactly like a new sign-up, creates nothing, emails the owner', async () => {
    const { body: owner } = await verifiedUser();
    const firmsBefore = await unscoped.firm.count();

    const fresh = new Client(app);
    const freshRes = await fresh.post('/auth/signup', solo({ password: 'some other long pass' }));
    const probe = new Client(app);
    const probeRes = await probe.post(
      '/auth/signup',
      solo({ email: owner.email, password: 'some other long pass' }),
    );

    expect(probeRes.status).toBe(freshRes.status);
    expect(probeRes.body).toEqual(freshRes.body);
    expect([...probe.cookies.keys()]).toEqual([...fresh.cookies.keys()]);
    const shape = (c: Client) =>
      c.setCookieHeaders().map((h) => {
        const { name, attributes } = parseSetCookie(h);
        return { name, ...attributes, expires: undefined };
      });
    expect(shape(probe)).toEqual(shape(fresh));
    expect(probe.cookies.get('gsk_verify')!.length).toBe(fresh.cookies.get('gsk_verify')!.length);

    expect(await unscoped.firm.count()).toBe(firmsBefore + 1); // only the fresh sign-up's firm
    await settle();
    expect(
      email.outbox.some((m) => m.to === owner.email && m.template === 'auth.account-exists'),
    ).toBe(true);

    // The decoy's code screen behaves like a real one: invalid, then locked after 5.
    const results = [];
    for (let i = 0; i < 5; i++)
      results.push((await probe.post('/auth/verify-email', { code: '123456' })).body.error.code);
    expect(results).toEqual([
      'CODE_INVALID',
      'CODE_INVALID',
      'CODE_INVALID',
      'CODE_INVALID',
      'CODE_LOCKED',
    ]);
  });

  it('right password: signs in and adds the new firm to the same account', async () => {
    const { body: owner } = await verifiedUser();
    const second = solo({ email: owner.email, password: PASSWORD, fullName: 'Ada Obi' });
    const c = new Client(app);
    const res = await c.post('/auth/signup', second);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ next: 'firm', firm: { slug: second.slug } });
    expect(c.cookies.has('gsk_access')).toBe(true);

    const user = await unscoped.user.findUniqueOrThrow({
      where: { email: owner.email },
      include: { memberships: true },
    });
    expect(user.memberships).toHaveLength(2);
    expect(await unscoped.user.count({ where: { email: owner.email } })).toBe(1);
  });
});

describe('Verification is enforced by the API', () => {
  it('an unverified login gets 403 everywhere except verify, resend-code and logout', async () => {
    const body = solo();
    await new Client(app).post('/auth/signup', body);
    const c = new Client(app);
    const login = await c.post('/auth/login', { email: body.email, password: PASSWORD });
    expect(login.body).toEqual({ next: 'verify', firm: null });
    expect(c.cookies.has('gsk_access')).toBe(true);

    for (const [method, path] of [
      ['get', '/me'],
      ['get', '/me/sessions'],
      ['post', '/auth/switch-firm'],
    ] as const) {
      const res = await c.send(
        method,
        path,
        method === 'post' ? { firmId: '0195f2a8-7c41-7e3a-9d1b-3f2e4c5a6b7c' } : undefined,
      );
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    }
    c.forFirm(body.slug);
    expect((await c.get('/firms/current')).body.error.code).toBe('EMAIL_NOT_VERIFIED');
    c.forFirm(undefined);

    const resend = await c.post('/auth/resend-code');
    expect([204, 429]).toContain(resend.status); // 429 only if the 60-second gap hasn't passed

    await settle();
    const verify = await c.post('/auth/verify-email', { code: codeFor(body.email) });
    expect(verify.status).toBe(200);
    expect((await c.get('/me')).status).toBe(200);
    expect((await c.post('/auth/logout')).status).toBe(204);
  });
});

describe('Login', () => {
  it('wrong password and unknown email give the same answer', async () => {
    const { body } = await verifiedUser();
    const a = await new Client(app).post('/auth/login', {
      email: body.email,
      password: 'wrong password here',
    });
    const b = await new Client(app).post('/auth/login', {
      email: `nobody-${uniq('x')}@example.ng`,
      password: 'wrong password here',
    });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body).toEqual(b.body);
    expect(a.body).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: LOGIN_ERROR_MESSAGE },
    });
  });

  it('takes about as long for an unknown email as for a wrong password', async () => {
    const { body } = await verifiedUser();
    const time = async (emailAddr: string) => {
      const start = performance.now();
      await new Client(app).post('/auth/login', {
        email: emailAddr,
        password: 'wrong password here',
      });
      return performance.now() - start;
    };
    const median = (xs: number[]) => xs.sort((x, y) => x - y)[Math.floor(xs.length / 2)]!;
    const known = [];
    const unknown = [];
    for (let i = 0; i < 5; i++) {
      known.push(await time(body.email));
      unknown.push(await time(`ghost-${uniq('g')}@example.ng`));
    }
    const ratio = median(known) / median(unknown);
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  it('one firm goes straight to it; several go to the chooser; switching needs no password', async () => {
    const { body } = await verifiedUser();
    const one = new Client(app);
    expect(
      (await one.post('/auth/login', { email: body.email, password: PASSWORD })).body,
    ).toMatchObject({
      next: 'firm',
      firm: { slug: body.slug },
    });

    const second = solo({ email: body.email, password: PASSWORD });
    await new Client(app).post('/auth/signup', second);

    const many = new Client(app);
    const res = await many.post('/auth/login', { email: body.email, password: PASSWORD });
    expect(res.body).toEqual({ next: 'choose-firm', firm: null });
    expect(jwtPayload(many.cookies.get('gsk_access')!).active_firm_id).toBeNull();

    const me = await many.get('/me');
    expect(me.body.firms.map((f: { slug: string }) => f.slug).sort()).toEqual(
      [body.slug, second.slug].sort(),
    );

    const target = me.body.firms.find((f: { slug: string }) => f.slug === second.slug);
    const switched = await many.post('/auth/switch-firm', { firmId: target.firmId });
    expect(switched.body).toMatchObject({ next: 'firm', firm: { slug: second.slug } });
    const claims = jwtPayload(many.cookies.get('gsk_access')!);
    expect(claims).toMatchObject({
      active_firm_id: target.firmId,
      membership_id: target.membershipId,
      role: 'ADMIN',
    });

    // A firm you don't belong to can't be switched to.
    const { body: other } = await verifiedUser();
    const otherFirm = await unscoped.firm.findUniqueOrThrow({ where: { slug: other.slug } });
    const denied = await many.post('/auth/switch-firm', { firmId: otherFirm.id });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('NO_FIRM_ACCESS');
  });

  it('allows 10 login attempts a minute per IP, then answers 429', async () => {
    const c = new Client(app);
    const statuses = [];
    for (let i = 0; i < 11; i++) {
      statuses.push(
        (await c.post('/auth/login', { email: 'nobody@example.ng', password: 'whatever pass' }))
          .status,
      );
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect(c.last!.body.error.code).toBe('RATE_LIMITED');
    // Another IP is unaffected for other emails...
    expect(
      (
        await new Client(app).post('/auth/login', {
          email: 'somebody-else@example.ng',
          password: 'whatever pass',
        })
      ).status,
    ).toBe(401);
    // ...but this email has had 10 wrong passwords, from anywhere: it pauses for 15 minutes.
    const other = new Client(app);
    expect(
      (await other.post('/auth/login', { email: 'nobody@example.ng', password: 'whatever pass' }))
        .status,
    ).toBe(429);
  });

  it('10 wrong passwords for one email pause it, from any address, account or not; the right one is then refused too', async () => {
    const body = solo();
    await verifiedUser(body);
    const adminEmail = body.email;
    for (let i = 0; i < 10; i++) {
      const r = await new Client(app).post('/auth/login', {
        email: adminEmail,
        password: 'wrong password!',
      });
      expect(r.status).toBe(401);
    }
    const right = await new Client(app).post('/auth/login', {
      email: adminEmail,
      password: PASSWORD,
    });
    expect(right.status).toBe(429);
    expect(right.body.error.code).toBe('RATE_LIMITED');
    // An email with no account answers exactly the same way.
    const ghost = `ghost-${Date.now()}@example.ng`;
    for (let i = 0; i < 10; i++)
      await new Client(app).post('/auth/login', { email: ghost, password: 'wrong password!' });
    const g = await new Client(app).post('/auth/login', {
      email: ghost,
      password: 'wrong password!',
    });
    expect(g.status).toBe(429);
    expect(g.body.error.message).toBe(right.body.error.message);
  });
});

describe('Sessions and cookies', () => {
  it('sets httpOnly, Secure, SameSite=Lax cookies on the parent domain', async () => {
    const { c } = await verifiedUser();
    const byName = Object.fromEntries(
      c.setCookieHeaders().map((h) => [parseSetCookie(h).name, parseSetCookie(h).attributes]),
    );
    for (const name of ['gsk_access', 'gsk_refresh']) {
      expect(byName[name]).toMatchObject({
        httponly: true,
        secure: true,
        samesite: 'Lax',
        domain: '.gaskiya.localhost',
        path: '/',
      });
    }
    expect(byName.gsk_access!['max-age']).toBe('900');
    expect(byName.gsk_refresh!['max-age']).toBe('604800');
  });

  it('the access token lasts 15 minutes and carries the spec claims', async () => {
    const { c, body } = await verifiedUser();
    const claims = jwtPayload(c.cookies.get('gsk_access')!);
    const f = await unscoped.firm.findUniqueOrThrow({
      where: { slug: body.slug },
      include: { memberships: true },
    });
    expect(claims).toMatchObject({
      active_firm_id: f.id,
      membership_id: f.memberships[0]!.id,
      role: 'ADMIN',
    });
    expect(typeof claims.sub).toBe('string');
    expect(typeof claims.sid).toBe('string');
    expect(Number(claims.exp) - Number(claims.iat)).toBe(900);
  });

  it('refresh rotates the token; reusing an old one ends the whole session', async () => {
    const { c } = await verifiedUser();
    const first = c.cookies.get('gsk_refresh')!;
    expect((await c.post('/auth/refresh')).status).toBe(204);
    const second = c.cookies.get('gsk_refresh')!;
    expect(second).not.toBe(first);
    const stored = await unscoped.refreshToken.findMany({
      where: { familyId: jwtPayload(second).sid as string },
    });
    expect(stored.every((t) => /^[0-9a-f]{64}$/.test(t.tokenHash) && t.tokenHash !== second)).toBe(
      true,
    );

    // A thief replays the first token.
    const thief = new Client(app);
    thief.cookies.set('gsk_refresh', first);
    expect((await thief.post('/auth/refresh')).status).toBe(401);

    // The whole chain is dead: the owner's newer refresh token and current access token too.
    expect((await c.get('/me')).status).toBe(401);
    expect((await c.post('/auth/refresh')).status).toBe(401);
  });

  it('checks the active membership for the subdomain on every request', async () => {
    const { c, body } = await verifiedUser();
    const { body: other } = await verifiedUser();

    expect((await c.forFirm(body.slug).get('/firms/current')).body).toMatchObject({
      slug: body.slug,
      membership: { role: 'ADMIN' },
    });

    const noAccess = await c.forFirm(other.slug).get('/firms/current');
    const noFirm = await c.forFirm('no-such-firm-here').get('/firms/current');
    const noSlug = await c.forFirm(undefined).get('/firms/current');
    for (const res of [noAccess, noFirm, noSlug]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        error: { code: 'NO_FIRM_ACCESS', message: "You don't have access to this firm." },
      });
    }

    // Deactivation takes effect on the very next request, with the same access token.
    await unscoped.membership.updateMany({
      where: { firm: { slug: body.slug } },
      data: { status: 'DEACTIVATED', deactivatedAt: new Date() },
    });
    expect((await c.forFirm(body.slug).get('/firms/current')).status).toBe(403);
  });

  it('lists sessions and ends one at once', async () => {
    const { c, body } = await verifiedUser();
    const phone = new Client(app);
    await phone.post('/auth/login', { email: body.email, password: PASSWORD });

    const list = await c.get('/me/sessions');
    expect(list.body.sessions).toHaveLength(2);
    expect(list.body.sessions.filter((s: { current: boolean }) => s.current)).toHaveLength(1);

    const other = list.body.sessions.find((s: { current: boolean }) => !s.current);
    expect((await c.delete(`/me/sessions/${other.id}`)).status).toBe(204);
    expect((await phone.get('/me')).status).toBe(401);
    expect((await c.get('/me')).status).toBe(200);
  });

  it('logout ends the session', async () => {
    const { c } = await verifiedUser();
    const access = c.cookies.get('gsk_access')!;
    expect((await c.post('/auth/logout')).status).toBe(204);
    expect(c.cookies.size).toBe(0);
    const stale = new Client(app);
    stale.cookies.set('gsk_access', access);
    expect((await stale.get('/me')).status).toBe(401);
  });

  it("logging in again in the same browser ends the browser's old session", async () => {
    const { c, body } = await verifiedUser();
    const oldRefresh = c.cookies.get('gsk_refresh')!;
    await c.post('/auth/login', { email: body.email, password: PASSWORD });
    expect(c.last!.status).toBe(200);

    const list = await c.get('/me/sessions');
    expect(list.body.sessions).toHaveLength(1);
    expect(list.body.sessions[0].current).toBe(true);

    const stale = new Client(app);
    stale.cookies.set('gsk_refresh', oldRefresh);
    expect((await stale.post('/auth/refresh')).status).toBe(401);
  });
});

describe('Password reset', () => {
  beforeEach(() => settle());

  it('answers the same for unknown emails and wrong codes', async () => {
    const { body } = await verifiedUser();
    const c = new Client(app);
    expect(
      (await c.post('/auth/password/forgot', { email: `ghost-${uniq('g')}@example.ng` })).status,
    ).toBe(204);
    expect((await c.post('/auth/password/forgot', { email: body.email })).status).toBe(204);
    await settle();
    const realCode = codeFor(body.email, 'auth.reset-password');
    const wrong = realCode === '111111' ? '222222' : '111111';

    const a = await c.post('/auth/password/reset', {
      email: body.email,
      code: wrong,
      password: 'brand new password',
    });
    const b = await c.post('/auth/password/reset', {
      email: `ghost-${uniq('g')}@example.ng`,
      code: wrong,
      password: 'brand new password',
    });
    expect(a.status).toBe(400);
    expect(a.body).toEqual(b.body);
  });

  it('a 1-hour code resets the password and logs out every session', async () => {
    const { c, body } = await verifiedUser();
    const laptop = new Client(app);
    await laptop.post('/auth/login', { email: body.email, password: PASSWORD });

    await new Client(app).post('/auth/password/forgot', { email: body.email });
    await settle();
    const user = await unscoped.user.findUniqueOrThrow({ where: { email: body.email } });
    const row = await unscoped.emailCode.findFirstOrThrow({
      where: { userId: user.id, purpose: 'RESET', usedAt: null },
    });
    const minutes = (row.expiresAt.getTime() - Date.now()) / 6e4;
    expect(minutes).toBeGreaterThan(59);
    expect(minutes).toBeLessThanOrEqual(60);

    const reset = await new Client(app).post('/auth/password/reset', {
      email: body.email,
      code: codeFor(body.email, 'auth.reset-password'),
      password: 'brand new password',
    });
    expect(reset.status).toBe(204);

    expect((await c.get('/me')).status).toBe(401);
    expect((await laptop.get('/me')).status).toBe(401);
    expect((await laptop.post('/auth/refresh')).status).toBe(401);
    expect(
      (await new Client(app).post('/auth/login', { email: body.email, password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (
        await new Client(app).post('/auth/login', {
          email: body.email,
          password: 'brand new password',
        })
      ).status,
    ).toBe(200);
  });
});

describe('Request hygiene', () => {
  it('refuses form-encoded writes (CSRF)', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .set('X-Forwarded-For', '10.250.0.1')
      .type('form')
      .send('email=a@b.ng&password=x');
    expect(res.status).toBe(415);
  });

  it('CORS allows firm subdomains with credentials and nobody else', async () => {
    const ok = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://myfirm.gaskiya.localhost:3000');
    expect(ok.headers['access-control-allow-origin']).toBe('http://myfirm.gaskiya.localhost:3000');
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const bad = await request(app.getHttpServer())
      .get('/health')
      .set('Origin', 'http://evil.example.com');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('notification logs record the email but never the code', async () => {
    const body = solo();
    await new Client(app).post('/auth/signup', body);
    await settle();
    const code = codeFor(body.email);
    const logs = await unscoped.notificationLog.findMany({ where: { recipient: body.email } });
    expect(logs.length).toBeGreaterThan(0);
    expect(JSON.stringify(logs)).not.toContain(code);
    expect(logs[0]).toMatchObject({
      channel: 'EMAIL',
      template: 'auth.verify-email',
      status: 'LOGGED',
      driver: 'log',
    });
  });
});
