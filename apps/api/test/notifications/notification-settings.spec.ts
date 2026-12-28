import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, lagosDateKey, lagosInstant } from '@gaskiya/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { RemindersService } from '../../src/hearings/reminders.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers } from '../helpers/firms.js';

/** Lets a test change env values as if the server restarted with them. */
const over = vi.hoisted(() => ({}) as Partial<Record<string, unknown>>);
vi.mock('../../src/config/env.js', async (load) => {
  const real = await load<typeof import('../../src/config/env.js')>();
  return { ...real, env: () => ({ ...real.env(), ...over }) };
});

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let reminders: RemindersService;
let email: EmailService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  reminders = app.get(RemindersService);
  email = app.get(EmailService);
  await resetDatabase();
});
afterAll(async () => {
  await app?.close();
});
afterEach(() => {
  for (const k of Object.keys(over)) delete over[k];
  vi.restoreAllMocks();
});

/** SMS on with the log driver's behaviour kept: driver termii + keys, but fetch is never reached. */
function smsOn() {
  Object.assign(over, {
    SMS_DRIVER: 'termii',
    TERMII_BASE_URL: 'https://termii.example',
    TERMII_API_KEY: 'k',
    TERMII_SENDER_ID: 'Gaskiya',
  });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
    Response.json({ code: 'ok', message_id: 'm1' }),
  );
}

describe('Settings → Notifications', () => {
  it('defaults: email, the day before and the morning of; firm switches only for Admins', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    const a = (await f.admin.get('/notifications/settings')).body;
    expect(a).toMatchObject({
      available: ['EMAIL'],
      channels: ['EMAIL'],
      timing: ['DAY_BEFORE', 'MORNING_OF'],
      firm: { clientUpdates: false, staffCanSend: false },
    });
    expect((await lawyer.person.get('/notifications/settings')).body.firm).toBeNull();
  });

  it('SMS and WhatsApp are refused while off; saving ticks the onboarding step', async () => {
    const f = await h.newFirm();
    const off = await f.admin.put('/notifications/settings', {
      channels: ['EMAIL', 'SMS'],
      timing: ['DAY_BEFORE'],
    });
    expect(off.status).toBe(400);
    expect(off.body.error.fields.channels[0]).toBe('SMS isn’t available yet.');
    expect(
      (
        await f.admin.put('/notifications/settings', {
          channels: ['WHATSAPP'],
          timing: ['DAY_BEFORE'],
        })
      ).status,
    ).toBe(400);
    expect(
      (await f.admin.put('/notifications/settings', { channels: [], timing: ['DAY_BEFORE'] }))
        .status,
    ).toBe(400);
    expect(
      (await f.admin.put('/notifications/settings', { channels: ['EMAIL'], timing: [] })).status,
    ).toBe(400);

    const ok = await f.admin.put('/notifications/settings', {
      channels: ['EMAIL'],
      timing: ['MORNING_OF'],
    });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ channels: ['EMAIL'], timing: ['MORNING_OF'] });
    expect(ok.body.reviewedAt).toBeTruthy();
  });

  it('once SMS is on it can be chosen, but only with a phone number on the account', async () => {
    smsOn();
    const f = await h.newFirm();
    expect((await f.admin.get('/notifications/settings')).body.available).toEqual(['EMAIL', 'SMS']);
    const noPhone = await f.admin.put('/notifications/settings', {
      channels: ['SMS'],
      timing: ['DAY_BEFORE'],
    });
    expect(noPhone.status).toBe(400);
    expect(noPhone.body.error.fields.channels[0]).toMatch(/phone number/);
    await f.admin.put('/me', { fullName: 'Ada Admin', phone: '0803 777 0001' });
    expect(
      (await f.admin.put('/notifications/settings', { channels: ['SMS'], timing: ['DAY_BEFORE'] }))
        .status,
    ).toBe(200);
  });

  it('WhatsApp counts as on only once its hearing-reminder template is approved', async () => {
    const f = await h.newFirm();
    Object.assign(over, {
      SMS_DRIVER: 'termii',
      WHATSAPP_DRIVER: 'termii',
      TERMII_BASE_URL: 'https://termii.example',
      TERMII_API_KEY: 'k',
      TERMII_SENDER_ID: 'Gaskiya',
      TERMII_WHATSAPP_DEVICE_ID: 'd',
    });
    expect((await f.admin.get('/notifications/channels')).body.channels).toEqual(['EMAIL', 'SMS']);
    over.TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER = 't-1';
    expect((await f.admin.get('/notifications/channels')).body.channels).toEqual([
      'EMAIL',
      'SMS',
      'WHATSAPP',
    ]);
  });

  it('only Admins change the firm switches; Staff can send only with client updates on; audited', async () => {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    expect(
      (await lawyer.person.put('/notifications/firm', { clientUpdates: true, staffCanSend: true }))
        .status,
    ).toBe(403);
    const staffOnly = await f.admin.put('/notifications/firm', {
      clientUpdates: false,
      staffCanSend: true,
    });
    expect(staffOnly.body.firm).toEqual({ clientUpdates: false, staffCanSend: false });
    const on = await f.admin.put('/notifications/firm', {
      clientUpdates: true,
      staffCanSend: true,
    });
    expect(on.body.firm).toEqual({ clientUpdates: true, staffCanSend: true });
    await f.admin.put('/notifications/firm', { clientUpdates: true, staffCanSend: false });
    const actions = (
      await unscoped.auditLog.findMany({
        where: { firmId: f.firm.id, action: { startsWith: 'firm.' } },
        orderBy: { createdAt: 'asc' },
      })
    ).map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'firm.client_updates_on',
        'firm.staff_client_updates_on',
        'firm.staff_client_updates_off',
      ]),
    );
  });
});

describe('Reminders follow each person’s timing and channels', () => {
  /** A firm with a Lawyer on a case with a hearing tomorrow (Lagos) at 10:00. */
  async function setUp() {
    const f = await h.newFirm();
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER');
    const client = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Chief Okoro' });
    const kase = await f.admin.post('/cases', {
      title: 'Okoro v Lagos State',
      caseType: 'CIVIL',
      clientId: client.body.id,
      assigneeIds: [lawyer.membershipId],
    });
    const day = addDays(lagosDateKey(), 2);
    const res = await f.admin.post(`/cases/${kase.body.id}/hearings`, {
      purpose: 'MENTION',
      date: day,
      time: '10:00',
    });
    expect(res.status).toBe(201);
    return {
      ...f,
      lawyer,
      dayBefore: lagosInstant(addDays(day, -1), '12:00'),
      morning: lagosInstant(day, '07:00'),
    };
  }
  const mails = (to: string, template: string) =>
    email.outbox.filter((m) => m.to === to && m.template === template);

  it('by default: the reminder the day before and the 7:00 am digest', async () => {
    const s = await setUp();
    await reminders.sendDueReminders(s.dayBefore);
    await reminders.sendDailyDigest(s.morning);
    expect(mails(s.lawyer.email, 'hearings.reminder')).toHaveLength(1);
    expect(mails(s.lawyer.email, 'hearings.daily-digest')).toHaveLength(1);
  });

  it('"the day before" only: no digest. "The morning of" only: no reminder', async () => {
    const a = await setUp();
    await a.lawyer.person.put('/notifications/settings', {
      channels: ['EMAIL'],
      timing: ['DAY_BEFORE'],
    });
    await reminders.sendDueReminders(a.dayBefore);
    await reminders.sendDailyDigest(a.morning);
    expect(mails(a.lawyer.email, 'hearings.reminder')).toHaveLength(1);
    expect(mails(a.lawyer.email, 'hearings.daily-digest')).toHaveLength(0);

    const b = await setUp();
    await b.lawyer.person.put('/notifications/settings', {
      channels: ['EMAIL'],
      timing: ['MORNING_OF'],
    });
    await reminders.sendDueReminders(b.dayBefore);
    await reminders.sendDailyDigest(b.morning);
    expect(mails(b.lawyer.email, 'hearings.reminder')).toHaveLength(0);
    expect(mails(b.lawyer.email, 'hearings.daily-digest')).toHaveLength(1);
  });

  it('SMS chosen: a text the day before and the morning of, once each, and no email', async () => {
    smsOn();
    const s = await setUp();
    await s.lawyer.person.put('/me', { fullName: 'Bola Lawyer', phone: '0803 777 0102' });
    expect(
      (
        await s.lawyer.person.put('/notifications/settings', {
          channels: ['SMS'],
          timing: ['DAY_BEFORE', 'MORNING_OF'],
        })
      ).status,
    ).toBe(200);
    await reminders.sendDueReminders(s.dayBefore);
    await reminders.sendDueReminders(s.dayBefore);
    await reminders.sendDailyDigest(s.morning);
    await reminders.sendDailyDigest(s.morning);
    const texts = await unscoped.notificationLog.findMany({
      where: { firmId: s.firm.id, channel: 'SMS', recipient: '+2348037770102' },
    });
    expect(texts.map((t) => t.template)).toEqual(['hearing.reminder', 'hearing.reminder']);
    expect(mails(s.lawyer.email, 'hearings.reminder')).toHaveLength(0);
    expect(mails(s.lawyer.email, 'hearings.daily-digest')).toHaveLength(0);
  });

  it('SMS chosen and then switched off again: email goes instead, nothing errors', async () => {
    smsOn();
    const s = await setUp();
    await s.lawyer.person.put('/me', { fullName: 'Bola Lawyer', phone: '0803 777 0103' });
    await s.lawyer.person.put('/notifications/settings', {
      channels: ['SMS'],
      timing: ['DAY_BEFORE'],
    });
    for (const k of Object.keys(over)) delete over[k];
    await reminders.sendDueReminders(s.dayBefore);
    expect(mails(s.lawyer.email, 'hearings.reminder')).toHaveLength(1);
  });
});
