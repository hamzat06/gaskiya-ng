import { createECDH, randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, isWeekendDateKey, lagosDateKey } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Push needs the three VAPID keys; these are made fresh for this file (never real ones), and set
// before anything reads the environment.
const vapid = await vi.hoisted(async () => {
  const { generateVAPIDKeys } = await import('web-push');
  const keys = generateVAPIDKeys();
  process.env.WEB_PUSH_PUBLIC_KEY = keys.publicKey;
  process.env.WEB_PUSH_PRIVATE_KEY = keys.privateKey;
  process.env.WEB_PUSH_SUBJECT = 'mailto:test@example.test';
  return keys;
});
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { PushRemindersService } from '../../src/hearings/push-reminders.service.js';
import { hearingsPush } from '../../src/notifications/push-messages.js';
import { PushService } from '../../src/notifications/push.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD, uniq } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let push: PushService;
let reminders: PushRemindersService;

/** A stand-in push service: answers each request with the next status in `answers` (default 201). */
let pushServer: Server;
let pushBase = '';
const received: { path: string; headers: Record<string, unknown>; bytes: number }[] = [];
const answers = new Map<string, number>();

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  push = app.get(PushService);
  reminders = app.get(PushRemindersService);
  await resetDatabase();
  pushServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({ path: req.url!, headers: req.headers, bytes: Buffer.concat(chunks).length });
      res.writeHead(answers.get(req.url!) ?? 201).end();
    });
  });
  await new Promise<void>((r) => pushServer.listen(0, '127.0.0.1', r));
  pushBase = `http://127.0.0.1:${(pushServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  pushServer?.close();
});

/** What a browser's PushSubscription.toJSON() gives, with real keys so encryption works. */
function browserSubscription(endpoint = `https://fcm.googleapis.com/fcm/send/${uniq('dev')}`) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint,
    keys: {
      p256dh: ecdh.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
}

async function turnOn(c: Client, endpoint?: string) {
  const sub = browserSubscription(endpoint);
  const res = await c.post('/notifications/push/subscribe', sub);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return { sub, status: res.body as { devices: { id: string; thisDevice: boolean }[] } };
}

/** A weekday at least 3 days ahead, so "tomorrow" and "today" are easy to fake. */
function hearingDay() {
  let d = addDays(lagosDateKey(), 3);
  while (isWeekendDateKey(d)) d = addDays(d, 1);
  return d;
}
const eveningBefore = (d: string) => new Date(`${addDays(d, -1)}T17:00:00Z`); // 18:00 Lagos
const morningOf = (d: string) => new Date(`${d}T06:00:00Z`); // 07:00 Lagos

async function caseWithHearings(c: Client, assigneeIds: string[], date: string, times: string[]) {
  const client = await c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  const kase = await c.post('/cases', {
    title: `Okoro ${uniq('v')} Union Bank`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    assigneeIds,
  });
  expect(kase.status, JSON.stringify(kase.body)).toBe(201);
  for (const time of times) {
    const hr = await c.post(`/cases/${kase.body.id}/hearings`, { purpose: 'MENTION', date, time });
    expect(hr.status, JSON.stringify(hr.body)).toBe(201);
  }
  return kase.body as { id: string; title: string };
}

const sentTo = (userId: string, template?: string) =>
  push.outbox.filter((m) => m.userId === userId && (!template || m.template === template));
const userOf = (membershipId: string) =>
  unscoped.membership.findUniqueOrThrow({ where: { id: membershipId } }).then((m) => m.userId);

describe('Push text', () => {
  const one = [
    { caseId: 'c1', caseTitle: 'Okoro v. Union Bank', time: '09:30', court: 'FHC Lagos' },
  ];
  const two = [...one, { caseId: 'c2', caseTitle: 'Ade v. State', time: '08:00', court: null }];
  const base = { date: '2027-01-14', isAdmin: false };

  it('is generic by default: no case names on the lock screen', () => {
    expect(hearingsPush({ ...base, day: 'tomorrow', hearings: two, showCaseNames: false })).toEqual(
      {
        title: 'Gaskiya',
        body: 'You have 2 hearings tomorrow',
        url: '/hearings?range=custom&from=2027-01-14&to=2027-01-14',
        tag: 'hearings-tomorrow-2027-01-14',
      },
    );
    expect(
      hearingsPush({ ...base, day: 'today', hearings: one, showCaseNames: false }),
    ).toMatchObject({
      title: 'Gaskiya',
      body: 'Hearing at 9:30 am today',
      url: '/cases/c1',
    });
    expect(hearingsPush({ ...base, day: 'today', hearings: two, showCaseNames: false }).body).toBe(
      'You have 2 hearings today, first at 8:00 am',
    );
    // Admins see the whole firm on Hearings: their link narrows it to their own.
    expect(
      hearingsPush({ ...base, isAdmin: true, day: 'tomorrow', hearings: two, showCaseNames: false })
        .url,
    ).toContain('&who=me');
  });

  it('with "Show case names": the case and court, earliest first', () => {
    expect(
      hearingsPush({ ...base, day: 'today', hearings: one, showCaseNames: true }),
    ).toMatchObject({
      title: 'Hearing at 9:30 am today',
      body: 'Okoro v. Union Bank · FHC Lagos',
    });
    expect(
      hearingsPush({ ...base, day: 'tomorrow', hearings: two, showCaseNames: true }),
    ).toMatchObject({
      title: '2 hearings tomorrow',
      body: '8:00 am · Ade v. State\n9:30 am · Okoro v. Union Bank · FHC Lagos',
    });
  });
});

describe('Turning push on for a device', () => {
  it('any role turns it on, lists their own devices, and can remove them; case names are off by default', async () => {
    const f = await h.newFirm();
    const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');
    const first = await f.admin.get('/notifications/push');
    expect(first.body).toMatchObject({ available: true, devices: [], showCaseNames: false });
    expect(first.body.publicKey).toBe(vapid.publicKey);

    const { status } = await turnOn(staff.person);
    expect(status.devices).toHaveLength(1);
    expect(status.devices[0]).toMatchObject({ thisDevice: true });
    expect(JSON.stringify(status)).not.toContain('fcm.googleapis.com'); // the address stays on the server
    // Someone else's devices aren't listed and can't be removed.
    expect((await f.admin.get('/notifications/push')).body.devices).toEqual([]);
    expect(
      (await f.admin.delete(`/notifications/push/devices/${status.devices[0]!.id}`)).status,
    ).toBe(404);

    const named = await staff.person.put('/notifications/push/preferences', {
      showCaseNames: true,
    });
    expect(named.body.showCaseNames).toBe(true);
    const removed = await staff.person.delete(
      `/notifications/push/devices/${status.devices[0]!.id}`,
    );
    expect(removed.body.devices).toEqual([]);
  });

  it('only the browsers’ push services are accepted', async () => {
    const f = await h.newFirm();
    for (const endpoint of [
      'https://evil.example/collect',
      'http://fcm.googleapis.com/fcm/send/x', // not https
      'https://fcm.googleapis.com.evil.example/x',
      'https://169.254.169.254/latest/meta-data',
    ]) {
      const res = await f.admin.post(
        '/notifications/push/subscribe',
        browserSubscription(endpoint),
      );
      expect(res.status, endpoint).toBe(400);
    }
    for (const endpoint of [
      'https://fcm.googleapis.com/fcm/send/abc',
      'https://updates.push.services.mozilla.com/wpush/v2/abc',
      'https://web.push.apple.com/QGx',
      'https://wns2-par02p.notify.windows.com/w/?token=abc',
    ])
      expect(
        (await f.admin.post('/notifications/push/subscribe', browserSubscription(endpoint))).status,
      ).toBe(200);
  });
});

describe('Hearing reminders by push', () => {
  it('18:00 the day before and 07:00 the morning of: own cases only, Admins included, per timing choice', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const other = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Other');
    const d = hearingDay();
    const kase = await caseWithHearings(f.admin, [lawyer.membershipId, f.adminMembershipId], d, [
      '09:30',
      '11:00',
    ]);
    await caseWithHearings(f.admin, [other.membershipId], d, ['10:00']);
    for (const c of [f.admin, lawyer.person, other.person]) await turnOn(c);
    // Uche wants only the morning-of reminder.
    expect(
      (
        await other.person.put('/notifications/settings', {
          channels: ['EMAIL'],
          timing: ['MORNING_OF'],
        })
      ).status,
    ).toBe(200);
    const [adminId, lawyerId, otherId] = await Promise.all([
      userOf(f.adminMembershipId),
      userOf(lawyer.membershipId),
      userOf(other.membershipId),
    ]);

    await reminders.evening(eveningBefore(d));
    const evening = sentTo(lawyerId, 'push.hearings-tomorrow');
    expect(evening.map((m) => m.payload)).toEqual([
      {
        title: 'Gaskiya',
        body: 'You have 2 hearings tomorrow',
        url: `/hearings?range=custom&from=${d}&to=${d}`,
        tag: `hearings-tomorrow-${d}`,
      },
    ]);
    // The Admin is on the case too; their link narrows Hearings to their own.
    expect(sentTo(adminId, 'push.hearings-tomorrow')[0]?.payload.url).toContain('&who=me');
    expect(sentTo(otherId, 'push.hearings-tomorrow')).toEqual([]); // chose the morning only
    // Running again (a retry, a second worker) sends nothing more.
    await reminders.evening(eveningBefore(d));
    expect(sentTo(lawyerId, 'push.hearings-tomorrow')).toHaveLength(1);

    await reminders.morning(morningOf(d));
    expect(sentTo(otherId, 'push.hearings-today').map((m) => m.payload)).toEqual([
      expect.objectContaining({ body: 'Hearing at 10:00 am today' }),
    ]);
    expect(sentTo(lawyerId, 'push.hearings-today')[0]?.payload.body).toBe(
      'You have 2 hearings today, first at 9:30 am',
    );
    // Uche's push is about Uche's case only; nothing about Bola's case.
    expect(JSON.stringify(sentTo(otherId))).not.toContain(kase.id);

    // "Show case names" changes only that person's text.
    await lawyer.person.put('/notifications/push/preferences', { showCaseNames: true });
    const later = addDays(d, 7);
    await caseWithHearings(f.admin, [lawyer.membershipId], later, ['09:30']);
    await reminders.morning(morningOf(later));
    const named = sentTo(lawyerId, 'push.hearings-today').at(-1)!.payload;
    expect(named.title).toBe('Hearing at 9:30 am today');
    expect(named.body).toMatch(/^Okoro .* Union Bank$/);
    expect(named.url).toMatch(/^\/cases\//);

    const log = await unscoped.notificationLog.findMany({
      where: { firmId: f.firm.id, channel: 'PUSH' },
    });
    expect(log.length).toBeGreaterThan(0);
    for (const row of log) {
      expect(row.recipient).toMatch(/^device /); // never the push address
      expect(row.status).toBe('LOGGED');
    }
  });
});

describe('Only devices signed in to the firm get its push', () => {
  async function setUp() {
    const f = await h.newFirm();
    const d = hearingDay();
    await caseWithHearings(f.admin, [f.adminMembershipId], d, ['09:30']);
    const adminId = await userOf(f.adminMembershipId);
    return { ...f, d, adminId };
  }
  const evening = async (s: { d: string; adminId: string }) => {
    const before = sentTo(s.adminId).length;
    await unscoped.notificationLog.deleteMany({ where: { channel: 'PUSH' } }); // allow a re-run
    await reminders.evening(eveningBefore(s.d));
    return sentTo(s.adminId).length - before;
  };

  it('"Log out of this firm", "Log out of everything" and session end each stop that device', async () => {
    const s = await setUp();
    // A second browser for the same person, signed in to the firm.
    const phone = new Client(app);
    expect(
      (await phone.post('/auth/login', { email: s.adminEmail, password: PASSWORD })).status,
    ).toBe(200);
    phone.forFirm(s.slug);
    await turnOn(s.admin);
    await turnOn(phone);
    expect(await evening(s)).toBe(2);

    // The phone logs out of the firm: only the laptop still gets it.
    expect((await phone.post('/auth/firm-sign-out', { firmId: s.firm.id })).status).toBe(200);
    expect(await evening(s)).toBe(1);

    // A sign-in row that disappears without the revoke (belt and braces): no push, and revoked.
    await unscoped.sessionFirm.deleteMany({ where: { firmId: s.firm.id } });
    expect(await evening(s)).toBe(0);
    expect(
      await unscoped.pushSubscription.count({ where: { firmId: s.firm.id, revokedAt: null } }),
    ).toBe(0);

    // Logging in again and turning push on again works; "Log out of everything" stops it.
    const laptop = new Client(app);
    await laptop.post('/auth/login', { email: s.adminEmail, password: PASSWORD });
    laptop.forFirm(s.slug);
    await turnOn(laptop);
    expect(await evening(s)).toBe(1);
    expect((await laptop.post('/auth/logout-all')).status).toBe(204);
    expect(await evening(s)).toBe(0);
  });

  it('removal from the firm stops it; a session that ran out is swept', async () => {
    const s = await setUp();
    const lawyer = await h.join(s.admin, s.slug, 'LAWYER', 'Bola Lawyer');
    const lawyerId = await userOf(lawyer.membershipId);
    const theirs = await caseWithHearings(s.admin, [lawyer.membershipId], s.d, ['10:00']);
    await turnOn(lawyer.person);
    await turnOn(s.admin);
    await reminders.evening(eveningBefore(s.d));
    expect(sentTo(lawyerId, 'push.hearings-tomorrow')).toHaveLength(1);

    expect(
      (
        await s.admin.post(`/members/${lawyer.membershipId}/remove`, {
          reassignments: [{ caseId: theirs.id, toMembershipId: s.adminMembershipId }],
        })
      ).status,
    ).toBe(204);
    expect(
      await unscoped.pushSubscription.count({ where: { userId: lawyerId, revokedAt: null } }),
    ).toBe(0);

    // The Admin's refresh tokens expire without a log out: the evening sweep revokes the device.
    await unscoped.refreshToken.updateMany({
      where: { userId: s.adminId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await reminders.sweep();
    expect(
      await unscoped.pushSubscription.count({ where: { userId: s.adminId, revokedAt: null } }),
    ).toBe(0);
  });
});

describe('Sending through a push service', () => {
  it('encrypted, signed sends; a device the service says is gone (404/410) is deleted; busy is retried', async () => {
    // The test pretends PUSH_DRIVER=webpush for this test only.
    const proto = PushService.prototype as unknown as { driver: 'log' | 'webpush' };
    const driver = vi.spyOn(proto, 'driver', 'get').mockReturnValue('webpush');
    try {
      const f = await h.newFirm();
      const d = hearingDay();
      await caseWithHearings(f.admin, [f.adminMembershipId], d, ['09:30']);
      const ok = (await turnOn(f.admin, `${pushBase}/ok-${uniq('a')}`)).sub;
      const other = new Client(app);
      await other.post('/auth/login', { email: f.adminEmail, password: PASSWORD });
      other.forFirm(f.slug);
      const gone = (await turnOn(other, `${pushBase}/gone-${uniq('b')}`)).sub;
      answers.set(new URL(gone.endpoint).pathname, 410);

      await reminders.evening(eveningBefore(d));
      const hit = received.find((r) => r.path === new URL(ok.endpoint).pathname)!;
      expect(hit.headers['content-encoding']).toBe('aes128gcm');
      expect(String(hit.headers.authorization)).toMatch(/^vapid t=.+, k=/);
      expect(hit.headers.ttl).toBe(String(12 * 3600));
      expect(hit.headers.urgency).toBe('high');
      expect(hit.bytes).toBeGreaterThan(100); // encrypted: the text isn't readable on the way
      const stored = await unscoped.pushSubscription.findMany({ where: { firmId: f.firm.id } });
      expect(stored.map((s) => s.endpoint)).toEqual([ok.endpoint]); // the gone one was deleted
      expect(stored[0]!.lastUsedAt).not.toBeNull();

      // Busy (429/5xx): the job throws so BullMQ retries; what was sent isn't sent twice.
      answers.set(new URL(ok.endpoint).pathname, 503);
      const later = addDays(d, 7);
      await caseWithHearings(f.admin, [f.adminMembershipId], later, ['09:30']);
      await expect(reminders.morning(morningOf(later))).rejects.toThrow(/to retry/);
      answers.set(new URL(ok.endpoint).pathname, 201);
      const before = received.length;
      await reminders.morning(morningOf(later));
      await reminders.morning(morningOf(later));
      expect(received.length - before).toBe(1);
    } finally {
      driver.mockRestore();
    }
  });
});

describe('Firm isolation', () => {
  it('firm B can never see, remove, take over or push to firm A’s devices', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const { sub, status } = await turnOn(a.admin);
    const id = status.devices[0]!.id;
    expect((await b.admin.get('/notifications/push')).body.devices).toEqual([]);
    expect((await b.admin.delete(`/notifications/push/devices/${id}`)).status).toBe(404);
    // The same push address can't be claimed from another firm's address.
    expect((await b.admin.post('/notifications/push/subscribe', sub)).status).toBe(409);
    const row = await unscoped.pushSubscription.findUniqueOrThrow({ where: { id } });
    expect(row.firmId).toBe(a.firm.id);

    // Firm B's hearings never go to firm A's device, even for the same person's job run.
    const d = hearingDay();
    await caseWithHearings(b.admin, [b.adminMembershipId], d, ['09:30']);
    const aUser = await userOf(a.adminMembershipId);
    await reminders.evening(eveningBefore(d));
    expect(sentTo(aUser).filter((m) => m.firmId === b.firm.id)).toEqual([]);
    expect(push.outbox.every((m) => m.subscriptionId !== id || m.firmId === a.firm.id)).toBe(true);
  });

  it('"Send a test" goes to your own devices for this firm only', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    expect((await f.admin.post('/notifications/push/test')).body).toEqual({ sent: 0 });
    await turnOn(f.admin);
    await turnOn(lawyer.person);
    expect((await f.admin.post('/notifications/push/test')).body).toEqual({ sent: 1 });
    const adminId = await userOf(f.adminMembershipId);
    expect(sentTo(adminId, 'push.test').at(-1)?.payload).toMatchObject({
      body: 'Push notifications are on for this device.',
      url: '/settings/notifications',
    });
  });
});
