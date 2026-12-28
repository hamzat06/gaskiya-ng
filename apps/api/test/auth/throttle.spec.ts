import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { ANONYMOUS_LIMIT, SIGNED_IN_LIMIT } from '../../src/common/http/throttle.js';
import { configureApp } from '../../src/configure-app.js';
import { Client } from '../helpers/client.js';
import { resetDatabase } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

/** Makes `n` requests in parallel batches; returns the status codes. */
async function burst(c: Client, path: string, n: number): Promise<number[]> {
  const out: number[] = [];
  for (let i = 0; i < n; i += 25) {
    const batch = await Promise.all(Array.from({ length: Math.min(25, n - i) }, () => c.get(path)));
    out.push(...batch.map((r) => r.status));
  }
  return out;
}

/** Puts a client on another client's internet address, like two people in one office. */
const sameOffice = (c: Client, ip: string) => Object.defineProperty(c, 'ip', { value: ip });

describe('Request limits', () => {
  it('people signed in from one office address are counted separately', async () => {
    const { admin, slug } = await h.newFirm();
    const lawyer = await h.join(admin, slug, 'LAWYER');
    sameOffice(lawyer.person, admin.ip);
    const a = await burst(admin, '/firms/current', ANONYMOUS_LIMIT + 20);
    const b = await burst(lawyer.person, '/firms/current', ANONYMOUS_LIMIT + 20);
    expect(a.every((s) => s === 200)).toBe(true);
    expect(b.every((s) => s === 200)).toBe(true);
  });

  it('one signed-in person still has a limit', async () => {
    const { admin } = await h.newFirm();
    const statuses = await burst(admin, '/firms/current', SIGNED_IN_LIMIT + 10);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  });

  it('auth routes count per address even with a session, so extra accounts give no extra guesses', async () => {
    const { admin, slug } = await h.newFirm();
    const lawyer = await h.join(admin, slug, 'LAWYER');
    sameOffice(lawyer.person, admin.ip);
    const guess = (c: Client) =>
      c.post('/auth/login', { email: `target-${Date.now()}@example.ng`, password: 'a guess here' });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await guess(admin)).status);
    for (let i = 0; i < 6; i++) statuses.push((await guess(lawyer.person)).status);
    expect(statuses.filter((s) => s === 429).length).toBe(2);
  });

  it('requests without a session are counted per address', async () => {
    const anon = new Client(app);
    const statuses = await burst(anon, '/health', ANONYMOUS_LIMIT + 10);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  });

  it('a forged access cookie counts as no session', async () => {
    const forged = new Client(app);
    forged.cookies.set('gsk_access', 'not.a.real.token');
    const statuses = await burst(forged, '/health', ANONYMOUS_LIMIT + 10);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
  });
});
