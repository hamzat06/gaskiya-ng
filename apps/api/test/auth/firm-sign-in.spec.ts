import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { firmRedirect } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { codeForStep, stepAt } from '../../src/auth/totp.js';
import { configureApp } from '../../src/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD } from '../helpers/firms.js';
import { redisPrefix } from '../../src/config/env.js';

/**
 * Signing in to each firm separately (decision 28 Dec 2026, Slack style): a session is signed in
 * to the firms it signed in to, not to every firm the email belongs to.
 */
let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
  const redis = app.get(RedisService).client;
  const keys = await redis.keys(`${redisPrefix()}:*`);
  if (keys.length) await redis.del(...keys.map((k) => k.slice(redisPrefix().length + 1)));
});

afterAll(async () => {
  await app?.close();
});

/** Admin of firm A, and also a Lawyer of firm B (added directly), signed in to A only. */
async function twoFirms() {
  const a = await h.newFirm();
  const b = await h.newFirm();
  const user = await unscoped.user.findUniqueOrThrow({ where: { email: a.adminEmail } });
  await unscoped.membership.create({
    data: { userId: user.id, firmId: b.firm.id, role: 'LAWYER' },
  });
  return { a, b, user, me: a.admin };
}

/** One person's entries in a firm's audit log (the firm's own Admin has some too). */
const audits = (firmId: string, action: string, userId?: string) =>
  unscoped.auditLog.findMany({
    where: { firmId, action, ...(userId ? { userId } : {}) },
    orderBy: { createdAt: 'asc' },
  });

async function enableTwoStep(c: Client) {
  const setup = await c.post('/me/two-step/setup');
  const secret = setup.body.secret as string;
  expect(
    (await c.post('/me/two-step/enable', { code: codeForStep(secret, stepAt()) })).status,
  ).toBe(200);
  return secret;
}

describe('a session is signed in to specific firms', () => {
  it('being a member is not enough: firm B refuses a session signed in to firm A, everywhere', async () => {
    const { a, b, me } = await twoFirms();
    me.forFirm(b.slug);
    for (const path of [
      '/firms/current',
      '/clients',
      '/cases',
      '/search?q=okafor',
      '/hearings',
      '/hearings/calendar',
      '/cases/0190a000-0000-7000-8000-000000000000/documents',
      '/members',
    ]) {
      const res = await me.get(path);
      expect(res.status, path).toBe(403);
      expect(res.body.error.code, path).toBe('FIRM_SIGN_IN_REQUIRED');
    }
    // Switching doesn't get round it.
    const sw = await me.post('/auth/switch-firm', { firmId: b.firm.id });
    expect(sw.body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');

    // The switcher's data: A signed in, B to sign in to.
    me.forFirm(a.slug);
    const firms = (await me.get('/me')).body.firms as { slug: string; signedIn: boolean }[];
    expect(firms.map((f) => [f.slug, f.signedIn])).toEqual([
      [a.slug, true],
      [b.slug, false],
    ]);
    expect((await me.get('/clients')).status).toBe(200);

    // Someone who isn't a member still gets the same "no access" as before.
    const stranger = (await h.newFirm()).admin.forFirm(b.slug);
    expect((await stranger.get('/firms/current')).body.error.code).toBe('NO_FIRM_ACCESS');
  });

  it('signing in to firm B asks for the password; each try is in B’s audit log, once', async () => {
    const { b, me, user } = await twoFirms();
    const wrong = await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: 'nope nope' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.message).toBe('That password is not right.');
    expect(await audits(b.firm.id, 'firm.sign_in_failed')).toHaveLength(1);

    const ok = await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ next: 'firm', firm: { slug: b.slug } });
    me.forFirm(b.slug);
    expect((await me.get('/clients')).status).toBe(200);

    // "Opened the firm": firm-scoped, with who, when and the IP.
    const opened = await audits(b.firm.id, 'firm.signed_in', user.id);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ userId: user.id, entity: 'firm' });
    expect(opened[0]!.ip).toBeTruthy();
    expect(opened[0]!.changes).toMatchObject({ method: 'firm-sign-in' });

    // Signing in again changes nothing and logs nothing new.
    expect(
      (await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD })).status,
    ).toBe(200);
    expect(await audits(b.firm.id, 'firm.signed_in', user.id)).toHaveLength(1);

    // Refreshing keeps the firms signed in.
    me.forFirm(undefined);
    expect((await me.post('/auth/refresh')).status).toBe(204);
    me.forFirm(b.slug);
    expect((await me.get('/clients')).status).toBe(200);
  });

  it('with two-step on: the code after the password; a remembered device skips it', async () => {
    const { a, b, me, user } = await twoFirms();
    me.forFirm(a.slug);
    const secret = await enableTwoStep(me);
    // Turning two-step on ended other sessions but kept this one, still signed in to A.
    expect((await me.get('/clients')).status).toBe(200);

    const first = await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD });
    expect(first.body).toEqual({ next: 'two-step', firm: null });
    me.forFirm(b.slug);
    expect((await me.get('/clients')).body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');

    // The firm sign-in's ticket can't be used to start a fresh login.
    const stranger = new Client(app);
    stranger.cookies.set('gsk_2fa', me.cookies.get('gsk_2fa')!);
    const misuse = await stranger.post('/auth/two-step', { code: '000000' });
    expect(misuse.status).toBe(400);
    expect(stranger.cookies.has('gsk_access')).toBe(false);

    const bad = await me.post('/auth/firm-sign-in/two-step', { code: '000000' });
    expect(bad.body.error.code).toBe('CODE_INVALID');
    const good = await me.post('/auth/firm-sign-in/two-step', {
      // The next step's code: this step's was used to turn two-step on.
      code: codeForStep(secret, stepAt() + 1),
      trustDevice: true,
    });
    expect(good.status, JSON.stringify(good.body)).toBe(200);
    expect(good.body).toMatchObject({ next: 'firm', firm: { slug: b.slug } });
    expect((await me.get('/clients')).status).toBe(200);

    // Remembered now: a third firm asks for the password only.
    const c = await h.newFirm();
    await unscoped.membership.create({
      data: { userId: user.id, firmId: c.firm.id, role: 'STAFF' },
    });
    const third = await me.post('/auth/firm-sign-in', { firmId: c.firm.id, password: PASSWORD });
    expect(third.body).toMatchObject({ next: 'firm', firm: { slug: c.slug } });
  });

  it('a firm that requires two-step refuses until it is turned on, even if other firms don’t', async () => {
    const { b, me, user } = await twoFirms();
    await unscoped.firm.update({ where: { id: b.firm.id }, data: { requireTwoStep: true } });
    const res = await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('TWO_STEP_REQUIRED');
    me.forFirm(b.slug);
    expect((await me.get('/clients')).body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');
    expect(await audits(b.firm.id, 'firm.signed_in', user.id)).toHaveLength(0);

    // Set up two-step (an account route, no firm needed), then sign in with password and code.
    me.forFirm(undefined);
    const secret = await enableTwoStep(me);
    expect(
      (await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD })).body.next,
    ).toBe('two-step');
    const step = await me.post('/auth/firm-sign-in/two-step', {
      code: codeForStep(secret, stepAt() + 1),
    });
    expect(step.status, JSON.stringify(step.body)).toBe(200);
  });

  it('after login with several firms, "Choose a firm" signs in one firm, once', async () => {
    const { a, b, user } = await twoFirms();
    const browser = new Client(app);
    const login = await browser.post('/auth/login', { email: a.adminEmail, password: PASSWORD });
    expect(login.body).toEqual({ next: 'choose-firm', firm: null });
    expect((await browser.post('/auth/switch-firm', { firmId: b.firm.id })).status).toBe(200);
    // The free pick is used up: the other firm needs its own sign-in.
    const second = await browser.post('/auth/switch-firm', { firmId: a.firm.id });
    expect(second.body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');
    browser.forFirm(b.slug);
    expect((await browser.get('/clients')).status).toBe(200);
    browser.forFirm(a.slug);
    expect((await browser.get('/clients')).body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');
    expect((await audits(b.firm.id, 'firm.signed_in', user.id))[0]!.changes).toMatchObject({
      method: 'pick',
    });
  });

  it('logging in again in the same browser keeps the firms it was signed in to', async () => {
    const { a, b, me } = await twoFirms();
    await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD });
    expect((await me.post('/auth/login', { email: a.adminEmail, password: PASSWORD })).status).toBe(
      200,
    );
    for (const slug of [a.slug, b.slug]) {
      me.forFirm(slug);
      expect((await me.get('/clients')).status, slug).toBe(200);
    }
  });

  it('"Log out of this firm" leaves the others; the last one ends the session', async () => {
    const { a, b, me } = await twoFirms();
    await me.post('/auth/firm-sign-in', { firmId: b.firm.id, password: PASSWORD });
    const out = await me.post('/auth/firm-sign-out', { firmId: b.firm.id });
    expect(out.body).toEqual({ ended: false, nextSlug: a.slug });
    expect(await audits(b.firm.id, 'firm.signed_out')).toHaveLength(1);
    me.forFirm(b.slug);
    expect((await me.get('/clients')).body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');
    me.forFirm(a.slug);
    expect((await me.get('/clients')).status).toBe(200);

    expect((await me.post('/auth/firm-sign-out', { firmId: a.firm.id })).body).toEqual({
      ended: true,
      nextSlug: null,
    });
    expect((await me.get('/me')).status).toBe(401);
  });

  it('ending a session from settings clears its firms', async () => {
    const { a, me } = await twoFirms();
    const other = new Client(app);
    await other.post('/auth/login', { email: a.adminEmail, password: PASSWORD });
    await other.post('/auth/switch-firm', { firmId: a.firm.id });
    me.forFirm(a.slug);
    const sessions = (await me.get('/me/sessions')).body.sessions as {
      id: string;
      current: boolean;
      firms: string[];
    }[];
    const theirs = sessions.find((s) => !s.current)!;
    expect(theirs.firms).toEqual([a.firm.name]);
    expect((await me.delete(`/me/sessions/${theirs.id}`)).status).toBe(204);
    expect(await unscoped.sessionFirm.count({ where: { familyId: theirs.id } })).toBe(0);
  });

  it('with two accounts in one browser, a firm uses the account signed in to it', async () => {
    const { b, user } = await twoFirms();
    // Account 0: the Lawyer of B, not signed in to B. Account 1: B's Admin, signed in.
    const browser = new Client(app);
    await browser.post('/auth/login', { email: user.email!, password: PASSWORD });
    browser.headers['x-gsk-add-account'] = '1';
    await browser.post('/auth/login', { email: b.adminEmail, password: PASSWORD });
    delete browser.headers['x-gsk-add-account'];
    browser.forFirm(b.slug);
    const me = await browser.get('/me');
    expect(me.body.user.email).toBe(b.adminEmail);
    expect((await browser.get('/clients')).status).toBe(200);
  });
});

describe('landing on the page a link pointed to', () => {
  const web = 'https://gaskiya.ng';
  it('keeps pages on the firm’s own address', () => {
    expect(firmRedirect('https://okafor.gaskiya.ng/hearings/123?x=1#n', 'okafor', web)).toBe(
      'https://okafor.gaskiya.ng/hearings/123?x=1#n',
    );
    expect(firmRedirect('/cases/9', 'okafor', web)).toBe('https://okafor.gaskiya.ng/cases/9');
    expect(
      firmRedirect(
        'http://okafor.gaskiya.localhost:3000/x',
        'okafor',
        'http://gaskiya.localhost:3000',
      ),
    ).toBe('http://okafor.gaskiya.localhost:3000/x');
  });

  it('ignores outside URLs, other firms and tricks', () => {
    for (const next of [
      'https://evil.com/hearings',
      'https://okafor.evil.com/',
      'https://okafor.gaskiya.ng.evil.com/',
      'https://other.gaskiya.ng/hearings',
      'https://gaskiya.ng/login',
      'http://okafor.gaskiya.ng/',
      'https://okafor.gaskiya.ng:8443/',
      'https://user:pw@okafor.gaskiya.ng/',
      '//evil.com/x',
      '/\\evil.com',
      'javascript:alert(1)',
      '',
      null,
    ]) {
      expect(firmRedirect(next, 'okafor', web), String(next)).toBeNull();
    }
  });
});
