import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';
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

const invite = async (admin: Client, email: string) => {
  const res = await admin.post('/invites', { email, role: 'LAWYER' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
};

describe('invites for you (firm switcher)', () => {
  it('lists only pending invites to my own email, and joins one by id', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const id = await invite(a.admin, b.adminEmail);

    const mine = await b.admin.get('/invites/mine');
    expect(mine.status).toBe(200);
    expect(mine.body.invites).toEqual([
      expect.objectContaining({ id, firmName: a.firm.name, role: 'LAWYER' }),
    ]);
    // Never someone else's.
    expect((await a.admin.get('/invites/mine')).body.invites).toEqual([]);
    expect((await a.admin.post(`/invites/${id}/join`)).status).toBe(410);

    const joined = await b.admin.post(`/invites/${id}/join`);
    expect(joined.status, JSON.stringify(joined.body)).toBe(200);
    expect(joined.body).toMatchObject({ next: 'firm', firm: { slug: a.slug } });
    const m = await unscoped.membership.findFirstOrThrow({
      where: { firmId: a.firm.id, user: { email: b.adminEmail } },
    });
    expect(m).toMatchObject({ role: 'LAWYER', status: 'ACTIVE' });

    // Used up: gone from the list, and can't be used twice.
    expect((await b.admin.get('/invites/mine')).body.invites).toEqual([]);
    expect((await b.admin.post(`/invites/${id}/join`)).status).toBe(410);
    // The join is recorded.
    expect(
      await unscoped.auditLog.count({ where: { firmId: a.firm.id, action: 'invite.accepted' } }),
    ).toBe(1);
  });

  it('hides cancelled invites, firms I am already in, and unknown ids', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const cancelled = await invite(a.admin, b.adminEmail);
    expect((await a.admin.delete(`/invites/${cancelled}`)).status).toBeLessThan(300);
    expect((await b.admin.get('/invites/mine')).body.invites).toEqual([]);
    expect((await b.admin.post(`/invites/${cancelled}/join`)).status).toBe(410);

    // A pending invite to someone who joined the firm some other way isn't offered again.
    const other = await invite(a.admin, b.adminEmail);
    const bUser = await unscoped.user.findUniqueOrThrow({ where: { email: b.adminEmail } });
    await unscoped.membership.create({
      data: { userId: bUser.id, firmId: a.firm.id, role: 'STAFF' },
    });
    expect((await b.admin.get('/invites/mine')).body.invites).toEqual([]);
    await unscoped.membership.deleteMany({ where: { userId: bUser.id, firmId: a.firm.id } });
    expect(
      (await b.admin.get('/invites/mine')).body.invites.map((i: { id: string }) => i.id),
    ).toEqual([other]);

    // Unknown ids.
    expect((await b.admin.post('/invites/01890000-0000-7000-8000-000000000000/join')).status).toBe(
      410,
    );
    expect((await b.admin.post('/invites/not-a-uuid/join')).status).toBe(404);
  });
});
