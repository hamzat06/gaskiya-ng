import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import sharp from 'sharp';
import { FirmSettingsService } from '../../src/firms/firm-settings.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { StorageService } from '../../src/storage/storage.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let email: EmailService;

const png = {
  name: 'logo.png',
  data: readFileSync(resolve(import.meta.dirname, '../fixtures/scan.png')),
};
const svg = {
  name: 'logo.svg',
  data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
};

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

const settle = () => new Promise((r) => setTimeout(r, 80));
const steps = (body: { steps: { key: string; done: boolean }[] }) =>
  Object.fromEntries(body.steps.map((s) => [s.key, s.done]));

describe('Onboarding checklist', () => {
  it('steps tick from real data; finishing them all completes onboarding', async () => {
    const { admin, slug } = await h.newFirm();
    let r = (await admin.get('/onboarding')).body;
    expect(r).toEqual({
      completed: false,
      steps: [
        { key: 'CLIENT', done: false },
        { key: 'CASE', done: false },
        { key: 'HEARING', done: false },
        { key: 'INVITE', done: false },
        { key: 'NOTIFICATIONS', done: false },
      ],
    });
    const client = await admin.post('/clients', { type: 'INDIVIDUAL', name: 'First Client' });
    const kase = await admin.post('/cases', {
      title: 'First v. Case',
      caseType: 'CIVIL',
      clientId: client.body.id,
    });
    await admin.post(`/cases/${kase.body.id}/hearings`, { date: '2027-03-01', purpose: 'MENTION' });
    await h.join(admin, slug, 'LAWYER');
    r = (await admin.get('/onboarding')).body;
    expect(steps(r)).toEqual({
      CLIENT: true,
      CASE: true,
      HEARING: true,
      INVITE: true,
      NOTIFICATIONS: false,
    });
    expect(r.completed).toBe(false);

    expect((await admin.post('/notifications/reviewed')).status).toBe(204);
    r = (await admin.get('/onboarding')).body;
    expect(r.completed).toBe(true);
    expect((await admin.get('/firms/current')).body.onboardingCompleted).toBe(true);
  });

  it('a solo firm has no invite step; dismissing sets onboarding_completed', async () => {
    const { admin, firm } = await h.newFirm('SOLO');
    const r = (await admin.get('/onboarding')).body;
    expect(r.steps.map((s: { key: string }) => s.key)).toEqual([
      'CLIENT',
      'CASE',
      'HEARING',
      'NOTIFICATIONS',
    ]);
    expect((await admin.post('/onboarding/dismiss')).status).toBe(204);
    expect(
      (await unscoped.firm.findUniqueOrThrow({ where: { id: firm.id } })).onboardingCompleted,
    ).toBe(true);
  });

  it('is for Admins only', async () => {
    const { admin, slug } = await h.newFirm();
    const lawyer = await h.join(admin, slug, 'LAWYER');
    expect((await lawyer.person.get('/onboarding')).status).toBe(403);
    expect((await lawyer.person.post('/onboarding/dismiss')).status).toBe(403);
  });
});

describe('Notification channels', () => {
  it('only email is available until Termii is switched on; anyone can confirm their settings', async () => {
    const { admin, slug } = await h.newFirm();
    const staff = await h.join(admin, slug, 'STAFF');
    expect((await staff.person.get('/notifications/channels')).body).toEqual({
      channels: ['EMAIL'],
      reviewedAt: null,
    });
    expect((await staff.person.post('/notifications/reviewed')).status).toBe(204);
    expect((await staff.person.get('/notifications/channels')).body.reviewedAt).toEqual(
      expect.any(String),
    );
    // Per person: the Admin hasn't confirmed theirs.
    expect((await admin.get('/notifications/channels')).body.reviewedAt).toBeNull();
  });
});

describe('Firm settings', () => {
  it('an Admin edits the profile and brand colour; the web address never changes', async () => {
    const { admin, slug } = await h.newFirm();
    const res = await admin.put('/firm', {
      name: 'Renamed & Partners',
      email: 'hello@renamed.ng',
      phone: '0809 000 1111',
      nbaNumber: 'NBA/123',
      address: '12 Broad Street',
      city: 'Lagos',
      state: 'Lagos',
      brandColour: '#0e9f6e',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Renamed & Partners',
      slug,
      phone: '+2348090001111',
      brandColour: '#0E9F6E',
    });
    expect((await admin.get('/firms/current')).body).toMatchObject({
      name: 'Renamed & Partners',
      slug,
      brandColour: '#0E9F6E',
    });
    const bad = await admin.put('/firm', { name: 'X Firm', email: 'a@b.ng', brandColour: 'green' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.fields.brandColour).toBeDefined();
    // Too light to show on white (gold, pale yellow): refused by the API, not only the screen.
    for (const light of ['#C8A05A', '#FFF59D']) {
      const res = await admin.put('/firm', { name: 'X Firm', email: 'a@b.ng', brandColour: light });
      expect(res.status).toBe(400);
      expect(res.body.error.fields.brandColour[0]).toMatch(/too light/);
    }
  });

  it('Lawyers and Staff can’t read or change firm settings or the logo', async () => {
    const { admin, slug } = await h.newFirm();
    for (const role of ['LAWYER', 'STAFF'] as const) {
      const p = (await h.join(admin, slug, role)).person;
      expect((await p.get('/firm')).status).toBe(403);
      expect((await p.put('/firm', { name: 'Hijack', email: 'x@y.ng' })).status).toBe(403);
      expect((await p.upload('/firm/logo', {}, png)).status).toBe(403);
      expect((await p.delete('/firm/logo')).status).toBe(403);
    }
  });

  it('logo: PNG accepted and served publicly with a new path each time; SVG and big files refused', async () => {
    const { admin, firm } = await h.newFirm();
    const up = await admin.upload('/firm/logo', {}, png);
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    const first = up.body.logoUrl as string;
    expect(first).toMatch(new RegExp(`^/logos/${firm.id}/[0-9a-f]{12}\\.png$`));
    const served = await request(app.getHttpServer()).get(first);
    expect(served.status).toBe(200);
    expect(served.headers['content-type']).toBe('image/png');
    expect(served.headers['cache-control']).toContain('immutable');
    expect(served.headers['x-content-type-options']).toBe('nosniff');

    const again = await admin.upload('/firm/logo', {}, png);
    expect(again.body.logoUrl).not.toBe(first);
    expect((await request(app.getHttpServer()).get(first)).status).toBe(404); // the old one is gone

    expect((await admin.upload('/firm/logo', {}, svg)).status).toBe(400);
    expect(
      (await admin.upload('/firm/logo', {}, { name: 'renamed.png', data: svg.data })).status,
    ).toBe(400);
    const big = await admin.upload(
      '/firm/logo',
      {},
      { name: 'big.png', data: Buffer.concat([png.data, Buffer.alloc(1024 * 1024)]) },
    );
    expect(big.status).toBe(413);
    expect(big.body.error.message).toContain('1 MB');

    const removed = await admin.delete('/firm/logo');
    expect(removed.body.logoUrl).toBeNull();
    expect((await request(app.getHttpServer()).get(again.body.logoUrl)).status).toBe(404);
  });

  it('logo: JPG and WebP are stored as PNG (so invoice PDFs can draw them); large ones shrink', async () => {
    const { admin } = await h.newFirm();
    const big = sharp({
      create: { width: 2000, height: 1000, channels: 4, background: '#0E9F6E80' },
    });
    for (const [name, data] of [
      ['logo.webp', await big.clone().webp().toBuffer()],
      ['logo.jpg', await big.clone().jpeg().toBuffer()],
    ] as const) {
      const up = await admin.upload('/firm/logo', {}, { name, data });
      expect(up.status, name).toBe(201);
      expect(up.body.logoUrl).toMatch(/\.png$/);
      const served = await request(app.getHttpServer())
        .get(up.body.logoUrl)
        .buffer(true)
        .parse((res, cb) => {
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => cb(null, Buffer.concat(chunks)));
        });
      expect(served.headers['content-type']).toBe('image/png');
      const meta = await sharp(served.body as Buffer).metadata();
      expect([meta.format, meta.width, meta.height], name).toEqual(['png', 800, 400]);
    }
    // Looks like an image by its first bytes but isn't one: refused, nothing stored.
    const broken = png.data.subarray(0, Math.floor(png.data.length / 2));
    expect((await admin.upload('/firm/logo', {}, { name: 'x.png', data: broken })).status).toBe(
      400,
    );
  });

  it('logos stored before the change are converted once; a logo changed meanwhile is left alone', async () => {
    const storage = app.get(StorageService);
    const settings = app.get(FirmSettingsService);
    const a = await h.newFirm();
    const b = await h.newFirm();
    const webp = await sharp(png.data).webp().toBuffer();
    // An old-style WebP logo, as stored before 28 Dec 2026.
    await storage.put(`${a.firm.id}/branding/aaaaaaaaaaaa.webp`, webp, 'image/webp');
    await unscoped.firm.update({
      where: { id: a.firm.id },
      data: { logoUrl: `/logos/${a.firm.id}/aaaaaaaaaaaa.webp` },
    });
    // A logo whose file has gone missing: skipped with a warning, not a crash.
    await unscoped.firm.update({
      where: { id: b.firm.id },
      data: { logoUrl: `/logos/${b.firm.id}/bbbbbbbbbbbb.jpg` },
    });

    expect(await settings.convertOldLogos()).toBe(1);
    const fa = await unscoped.firm.findUniqueOrThrow({ where: { id: a.firm.id } });
    expect(fa.logoUrl).toMatch(new RegExp(`^/logos/${a.firm.id}/[0-9a-f]{12}\\.png$`));
    expect((await request(app.getHttpServer()).get(fa.logoUrl!)).headers['content-type']).toBe(
      'image/png',
    );
    await expect(storage.get(`${a.firm.id}/branding/aaaaaaaaaaaa.webp`)).rejects.toThrow();
    const fb = await unscoped.firm.findUniqueOrThrow({ where: { id: b.firm.id } });
    expect(fb.logoUrl).toBe(`/logos/${b.firm.id}/bbbbbbbbbbbb.jpg`);
    // Running again changes nothing.
    expect(await settings.convertOldLogos()).toBe(0);
    await unscoped.firm.update({ where: { id: b.firm.id }, data: { logoUrl: null } });
  });

  it('a logo path for another firm, or a made-up one, is not served', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const up = await a.admin.upload('/firm/logo', {}, png);
    const forged = (up.body.logoUrl as string).replace(a.firm.id, b.firm.id);
    expect((await request(app.getHttpServer()).get(forged)).status).toBe(404);
    expect((await request(app.getHttpServer()).get(`/logos/${a.firm.id}/../../etc`)).status).toBe(
      404,
    );
  });
});

describe('Your account', () => {
  it('edit name and phone (stored as +234…)', async () => {
    const { admin } = await h.newFirm();
    expect(
      (await admin.put('/me', { fullName: 'Ada Okafor', phone: '0803 123 4567' })).status,
    ).toBe(204);
    expect((await admin.get('/me')).body.user).toMatchObject({
      fullName: 'Ada Okafor',
      phone: '+2348031234567',
    });
    expect((await admin.put('/me', { fullName: 'A', phone: 'abc' })).status).toBe(400);
  });

  it('5 wrong passwords pause password checks for 15 minutes (close account, change email or password)', async () => {
    const { admin } = await h.newFirm();
    for (let i = 0; i < 5; i++) {
      const r = await admin.post('/me/close', { password: 'not my password' });
      expect(r.status).toBe(400);
    }
    const locked = await admin.post('/me/email', {
      password: PASSWORD,
      newEmail: 'new-address@example.ng',
    });
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('RATE_LIMITED');
    expect((await admin.get('/me')).status).toBe(200);
  });

  it('changing the password needs the current one, signs out other sessions, keeps this one, and sends a notice', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const other = new Client(app);
    expect(
      (await other.post('/auth/login', { email: adminEmail, password: PASSWORD })).status,
    ).toBe(200);
    expect((await other.get('/me')).status).toBe(200);

    const wrong = await admin.post('/me/password', {
      currentPassword: 'not it at all',
      newPassword: 'a fresh long password 9',
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.fields.currentPassword).toEqual(['That password is not right.']);
    const same = await admin.post('/me/password', {
      currentPassword: PASSWORD,
      newPassword: PASSWORD,
    });
    expect(same.status).toBe(400);

    expect(
      (
        await admin.post('/me/password', {
          currentPassword: PASSWORD,
          newPassword: 'a fresh long password 9',
        })
      ).status,
    ).toBe(204);
    expect((await admin.get('/me')).status).toBe(200);
    expect((await admin.post('/auth/refresh')).status).toBe(204); // this session lives on
    expect((await other.post('/auth/refresh')).status).toBe(401); // the other was signed out
    await settle();
    const notice = [...email.outbox]
      .reverse()
      .find((m) => m.to === adminEmail && m.template === 'auth.password-changed');
    expect(notice?.text).toContain('other devices were logged out');
    expect(notice?.text).not.toContain('a fresh long password 9');

    expect(
      (await new Client(app).post('/auth/login', { email: adminEmail, password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (
        await new Client(app).post('/auth/login', {
          email: adminEmail,
          password: 'a fresh long password 9',
        })
      ).status,
    ).toBe(200);
  });

  it('changing the sign-in email: password, then a code sent to the new address; the old one is told', async () => {
    const { admin, adminEmail } = await h.newFirm();
    const other = new Client(app);
    await other.post('/auth/login', { email: adminEmail, password: PASSWORD });
    const sent = (to: string, template: string) =>
      [...email.outbox].reverse().find((m) => m.to === to && m.template === template);
    const newEmail = `moved-${Date.now()}@example.ng`;

    const wrong = await admin.post('/me/email', { newEmail, password: 'not it at all' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.fields.password).toEqual(['That password is not right.']);
    expect(
      (await admin.post('/me/email', { newEmail: adminEmail, password: PASSWORD })).status,
    ).toBe(400);

    // An address that already has an account: same answer, no code, a notice to that address.
    const taken = (await h.newFirm()).adminEmail;
    expect((await admin.post('/me/email', { newEmail: taken, password: PASSWORD })).status).toBe(
      204,
    );
    await settle();
    expect(sent(taken, 'auth.change-email')).toBeUndefined();
    expect(sent(taken, 'auth.change-email-in-use')).toBeDefined();

    expect(
      (await admin.post('/me/email', { newEmail: newEmail.toUpperCase(), password: PASSWORD }))
        .status,
    ).toBe(204);
    await settle();
    const code = sent(newEmail, 'auth.change-email')!.subject.match(/^(\d{6})/)![1]!;
    expect(sent(adminEmail, 'auth.change-email')).toBeUndefined(); // the code goes to the NEW address only
    const bad = await admin.post('/me/email/confirm', {
      code: code === '000000' ? '111111' : '000000',
    });
    expect(bad.body.error.code).toBe('CODE_INVALID');
    const ok = await admin.post('/me/email/confirm', { code });
    expect(ok.status).toBe(201);
    expect(ok.body).toEqual({ email: newEmail });
    expect((await admin.post('/me/email/confirm', { code })).status).toBe(400); // single use

    expect((await admin.get('/me')).body.user.email).toBe(newEmail);
    expect((await admin.post('/auth/refresh')).status).toBe(204);
    expect((await other.post('/auth/refresh')).status).toBe(401);
    await settle();
    expect(sent(adminEmail, 'auth.email-changed')?.text).toContain(newEmail);

    expect(
      (await new Client(app).post('/auth/login', { email: adminEmail, password: PASSWORD })).status,
    ).toBe(401);
    expect(
      (await new Client(app).post('/auth/login', { email: newEmail, password: PASSWORD })).status,
    ).toBe(200);
  });

  it('a code sent for one address cannot confirm another', async () => {
    const { admin } = await h.newFirm();
    const first = `first-${Date.now()}@example.ng`;
    const second = `second-${Date.now()}@example.ng`;
    await admin.post('/me/email', { newEmail: first, password: PASSWORD });
    await settle();
    const firstCode = [...email.outbox]
      .reverse()
      .find((m) => m.to === first)!
      .subject.slice(0, 6);
    await admin.post('/me/email', { newEmail: second, password: PASSWORD }); // retires the first
    expect((await admin.post('/me/email/confirm', { code: firstCode })).status).toBe(400);
    expect((await admin.get('/me')).body.user.email).not.toBe(first);
  });
});
