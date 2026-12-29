import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD } from '../helpers/firms.js';
import { redisPrefix } from '../../src/config/env.js';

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

/** One browser: a cookie jar that signs in to several accounts. */
async function addAccount(browser: Client, email: string) {
  browser.headers['x-gsk-add-account'] = '1';
  const res = await browser.post('/auth/login', { email, password: PASSWORD });
  delete browser.headers['x-gsk-add-account'];
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { account?: number; userId?: string };
}
const whoOn = async (browser: Client, slug: string | undefined) => {
  browser.forFirm(slug);
  const res = await browser.get('/me');
  return res.status === 200 ? (res.body.user.email as string) : res.status;
};

describe('several accounts in one browser', () => {
  it('each firm acts as the account that belongs to it, at the same time', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const browser = new Client(app);
    expect(
      (await browser.post('/auth/login', { email: a.adminEmail, password: PASSWORD })).body,
    ).not.toHaveProperty('account');
    expect(await addAccount(browser, b.adminEmail)).toMatchObject({ account: 1 });
    expect(browser.cookies.has('gsk_access')).toBe(true);
    expect(browser.cookies.has('gsk_access_1')).toBe(true);

    // Two "tabs": firm A acts as A, firm B as B, with no switching in between.
    expect(await whoOn(browser, a.slug)).toBe(a.adminEmail);
    expect(await whoOn(browser, b.slug)).toBe(b.adminEmail);
    expect(await whoOn(browser, a.slug)).toBe(a.adminEmail);
    browser.forFirm(b.slug);
    expect((await browser.get('/clients')).status).toBe(200);
    // Each account still only reaches its own firm's data.
    browser.headers['x-gsk-account'] = '0';
    expect((await browser.get('/clients')).body.error.code).toBe('NO_FIRM_ACCESS');
    delete browser.headers['x-gsk-account'];

    // The switcher's list: both accounts with their firms.
    const list = (await browser.get('/auth/accounts')).body.accounts;
    expect(list.map((x: { account: number; email: string }) => [x.account, x.email])).toEqual([
      [0, a.adminEmail],
      [1, b.adminEmail],
    ]);
    expect(list[1].firms.map((f: { slug: string }) => f.slug)).toEqual([b.slug]);
  });

  it('refresh and sign-out touch only the account in use', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const browser = new Client(app);
    await browser.post('/auth/login', { email: a.adminEmail, password: PASSWORD });
    await addAccount(browser, b.adminEmail);
    const aRefresh = browser.cookies.get('gsk_refresh');
    const bRefresh = browser.cookies.get('gsk_refresh_1');

    browser.forFirm(b.slug);
    expect((await browser.post('/auth/refresh')).status).toBe(204);
    expect(browser.cookies.get('gsk_refresh_1')).not.toBe(bRefresh);
    expect(browser.cookies.get('gsk_refresh')).toBe(aRefresh);

    expect((await browser.post('/auth/logout')).status).toBe(204);
    expect(browser.cookies.has('gsk_access_1')).toBe(false);
    expect(await whoOn(browser, a.slug)).toBe(a.adminEmail);
    expect(await whoOn(browser, b.slug)).toBe(a.adminEmail); // only A is left; B's firm refuses it
    browser.forFirm(b.slug);
    expect((await browser.get('/clients')).body.error.code).toBe('NO_FIRM_ACCESS');
  });

  it('a stolen refresh token reused in one account ends only that account', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const browser = new Client(app);
    await browser.post('/auth/login', { email: a.adminEmail, password: PASSWORD });
    await addAccount(browser, b.adminEmail);
    const stolen = browser.cookies.get('gsk_refresh_1')!;
    browser.forFirm(b.slug);
    expect((await browser.post('/auth/refresh')).status).toBe(204);

    const thief = new Client(app).forFirm(b.slug);
    thief.cookies.set('gsk_refresh_1', stolen);
    expect((await thief.post('/auth/refresh')).status).toBe(401);
    // B's firm now asks B to sign in again (never quietly acts as A); A is untouched.
    expect(await whoOn(browser, b.slug)).toBe(401);
    expect(await whoOn(browser, a.slug)).toBe(a.adminEmail);
  });

  it('a plain login replaces the main account; the same person reuses their slot; five at most', async () => {
    const firms = await Promise.all([1, 2, 3, 4, 5, 6, 7].map(() => h.newFirm()));
    const browser = new Client(app);
    await browser.post('/auth/login', { email: firms[0]!.adminEmail, password: PASSWORD });
    await addAccount(browser, firms[1]!.adminEmail);

    // Same person again, in add mode: their own slot, not a new one.
    expect(await addAccount(browser, firms[1]!.adminEmail)).toMatchObject({ account: 1 });
    // A plain login (shared computer): replaces account 0 and ends its session; account 1 stays.
    const old = browser.cookies.get('gsk_refresh');
    browser.forFirm(undefined);
    await browser.post('/auth/login', { email: firms[2]!.adminEmail, password: PASSWORD });
    const emails = (await browser.get('/auth/accounts')).body.accounts.map(
      (x: { email: string }) => x.email,
    );
    expect(emails).toEqual([firms[2]!.adminEmail, firms[1]!.adminEmail]);
    const replaced = new Client(app);
    replaced.cookies.set('gsk_refresh', old!);
    expect((await replaced.post('/auth/refresh')).status).toBe(401);

    for (const f of firms.slice(3, 6)) await addAccount(browser, f.adminEmail);
    expect((await browser.get('/auth/accounts')).body.accounts).toHaveLength(5);
    const before = new Date();
    browser.headers['x-gsk-add-account'] = '1';
    const sixth = await browser.post('/auth/login', {
      email: firms[6]!.adminEmail,
      password: PASSWORD,
    });
    delete browser.headers['x-gsk-add-account'];
    expect(sixth.status).toBe(409);
    expect(sixth.body.error.code).toBe('TOO_MANY_ACCOUNTS');
    // The refused login left no session behind.
    const sixthUser = await unscoped.user.findUniqueOrThrow({
      where: { email: firms[6]!.adminEmail },
    });
    expect(
      await unscoped.refreshToken.count({
        where: {
          userId: sixthUser.id,
          revokedAt: null,
          createdAt: { gte: before },
        },
      }),
    ).toBe(0);

    expect((await browser.post('/auth/logout-all')).status).toBe(204);
    expect((await browser.get('/auth/accounts')).body.accounts).toEqual([]);
    expect([...browser.cookies.keys()].filter((k) => k.startsWith('gsk_access'))).toEqual([]);
  });

  it('when two accounts belong to the same firm, x-gsk-as picks which one the firm uses', async () => {
    const a = await h.newFirm();
    const other = await h.join(a.admin, a.slug, 'LAWYER', 'Second Account');
    const browser = new Client(app);
    await browser.post('/auth/login', { email: a.adminEmail, password: PASSWORD });
    expect(await addAccount(browser, other.email)).toMatchObject({ account: 1 });

    // Both belong to firm A: without a choice, the lower-numbered account is used.
    expect(await whoOn(browser, a.slug)).toBe(a.adminEmail);
    const accounts = (await browser.get('/auth/accounts')).body.accounts as {
      userId: string;
      email: string;
    }[];
    const second = accounts.find((x) => x.email === other.email)!;

    browser.headers['x-gsk-as'] = second.userId;
    expect(await whoOn(browser, a.slug)).toBe(other.email);

    // A choice that isn't a signed-in member of this firm is ignored.
    browser.headers['x-gsk-as'] = 'not-a-user';
    expect(await whoOn(browser, a.slug)).toBe(a.adminEmail);
    delete browser.headers['x-gsk-as'];
  });

  it('signing in with another account names it, so the firm opens as the one just signed in', async () => {
    const a = await h.newFirm();
    const other = await h.join(a.admin, a.slug, 'LAWYER', 'Second Account');
    const browser = new Client(app);
    const first = await browser.post('/auth/login', { email: a.adminEmail, password: PASSWORD });
    expect(first.body.userId).toBeUndefined(); // one account: nothing to choose between
    const added = await addAccount(browser, other.email);
    const second = (await browser.get('/auth/accounts')).body.accounts.find(
      (x: { email: string }) => x.email === other.email,
    );
    expect(added).toMatchObject({ next: 'firm', account: 1, userId: second.userId });
    // The web app opens the firm with ?as=<that id>, which it sends as x-gsk-as.
    browser.headers['x-gsk-as'] = added.userId!;
    expect(await whoOn(browser, a.slug)).toBe(other.email);
    delete browser.headers['x-gsk-as'];
  });
});
