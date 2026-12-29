import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { CONTACT_EMAIL } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';
import { redisPrefix } from '../../src/config/env.js';

/** "Talk to us" about Enterprise: saved, emailed to hello@, nothing sent to the enquirer. */
let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let outbox: EmailService['outbox'];
const settle = () => new Promise((r) => setTimeout(r, 80));

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  outbox = app.get(EmailService).outbox;
  await resetDatabase();
  const redis = app.get(RedisService).client;
  const keys = await redis.keys(`${redisPrefix()}:*`);
  if (keys.length) await redis.del(...keys.map((k) => k.slice(redisPrefix().length + 1)));
});

afterAll(async () => {
  await app?.close();
});

const enquiry = (over: Record<string, unknown> = {}) => ({
  name: 'Funke Bello',
  firmName: uniq('Bello & Partners '),
  email: `${uniq('funke')}@bello.ng`,
  phone: '0803 123 4567',
  firmSize: '51-100',
  message: 'We have 60 lawyers across Lagos and Abuja.',
  ...over,
});

describe('Enterprise enquiry', () => {
  it('anyone can send one: saved, emailed to hello@ with the enquirer as reply-to', async () => {
    const body = enquiry();
    const res = await new Client(app).post('/enquiries/enterprise', body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ received: true });

    const row = await unscoped.enterpriseEnquiry.findFirstOrThrow({
      where: { firmName: body.firmName },
    });
    expect(row).toMatchObject({
      name: 'Funke Bello',
      email: body.email,
      phone: '+2348031234567',
      firmSize: '51-100',
      firmId: null,
      userId: null,
    });
    await settle();
    const mail = outbox.find(
      (m) => m.template === 'enterprise-enquiry' && m.text.includes(body.email),
    );
    expect(mail?.to).toBe(CONTACT_EMAIL);
    expect(mail?.subject).toBe(`Enterprise enquiry: ${body.firmName}`);
    expect(mail?.text).toContain('51 to 100 people');
    expect(outbox.some((m) => m.to === body.email)).toBe(false);
  });

  it('checks the fields', async () => {
    const res = await new Client(app).post('/enquiries/enterprise', {
      ...enquiry(),
      email: 'not-an-email',
      firmSize: '10',
      name: '',
    });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/email/);
  });

  it('a filled-in hidden field (a bot) gets the same answer, and nothing is saved or sent', async () => {
    const body = enquiry({ website: 'http://spam.example' });
    const before = outbox.length;
    const res = await new Client(app).post('/enquiries/enterprise', body);
    expect(res.status).toBe(200);
    expect(await unscoped.enterpriseEnquiry.count({ where: { firmName: body.firmName } })).toBe(0);
    await settle();
    expect(outbox.length).toBe(before);
  });

  it('an Admin can send one from Billing: the firm is recorded; Lawyers cannot', async () => {
    const f = await h.newFirm();
    const body = enquiry();
    const res = await f.admin.post('/billing/enterprise-enquiry', body);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const row = await unscoped.enterpriseEnquiry.findFirstOrThrow({
      where: { firmName: body.firmName },
    });
    expect(row.firmId).toBe(f.firm.id);
    expect(row.userId).toBeTruthy();
    await settle();
    const mail = outbox.find(
      (m) => m.template === 'enterprise-enquiry' && m.text.includes(body.email),
    );
    expect(mail?.text).toContain(`(${f.slug})`);

    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    expect((await lawyer.person.post('/billing/enterprise-enquiry', enquiry())).status).toBe(403);
  });

  it('5 an hour from one address', async () => {
    const c = new Client(app);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++)
      statuses.push((await c.post('/enquiries/enterprise', enquiry())).status);
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });
});
