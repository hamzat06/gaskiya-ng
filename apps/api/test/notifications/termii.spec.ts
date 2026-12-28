import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { lagosDateKey } from '@gaskiya/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import type { Env } from '../../src/config/env.js';
import { RemindersService } from '../../src/hearings/reminders.service.js';
import {
  clientUpdateMessage,
  hearingReminderMessage,
} from '../../src/notifications/phone-messages.js';
import { SmsService } from '../../src/notifications/sms.service.js';
import { WhatsAppService } from '../../src/notifications/whatsapp.service.js';
import type { Client } from '../helpers/client.js';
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
let sms: SmsService;
let whatsapp: WhatsAppService;
let reminders: RemindersService;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  sms = app.get(SmsService);
  whatsapp = app.get(WhatsAppService);
  reminders = app.get(RemindersService);
  await resetDatabase();
});

afterAll(async () => {
  await app?.close();
});

afterEach(() => {
  for (const k of Object.keys(over)) delete over[k];
  vi.restoreAllMocks();
});

const BASE = 'https://acme.api.termii.example';
/** Termii fully set up for both channels. */
function termiiOn(extra: Partial<Env> = {}) {
  Object.assign(over, {
    SMS_DRIVER: 'termii',
    WHATSAPP_DRIVER: 'termii',
    TERMII_BASE_URL: BASE,
    TERMII_API_KEY: 'test-termii-key',
    TERMII_SENDER_ID: 'Gaskiya',
    TERMII_WHATSAPP_DEVICE_ID: 'device-1',
    ...extra,
  });
}

/** Fakes Termii's API; returns the calls made. */
function fakeTermii(reply: () => Response | Promise<Response> = () => ok()) {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith(BASE)) return real(input, init);
    calls.push({ url, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    return reply();
  });
  return calls;
}
const ok = (id = '3017544054459083819856413') =>
  Response.json({ code: 'ok', message_id: id, message_id_str: id, message: 'Successfully Sent' });

const message = hearingReminderMessage({
  caseTitle: 'Okafor v Lagos State',
  when: 'tomorrow at 9:00am, Tue 14 Jan 2027',
  purpose: 'Mention',
  link: 'https://x.gaskiya.ng/cases/1',
});
const uniqKey = () => `test:${Math.random().toString(36).slice(2)}`;
const logRow = (dedupeKey: string) =>
  unscoped.notificationLog.findUniqueOrThrow({ where: { dedupeKey } });

describe('Switched off (the default)', () => {
  it('the log driver writes the message to NotificationLog and sends nothing', async () => {
    const calls = fakeTermii();
    const key = uniqKey();
    expect(await sms.send({ to: '+2348031234567', message, dedupeKey: key })).toBe(true);
    expect(calls).toHaveLength(0);
    expect(await logRow(key)).toMatchObject({
      channel: 'SMS',
      status: 'LOGGED',
      driver: 'log',
      template: 'hearing.reminder',
      recipient: '+2348031234567',
    });
    expect(sms.outbox.at(-1)?.text).toContain('Okafor v Lagos State');
  });

  it('driver termii without the keys: SMS and WhatsApp are skipped without errors, and not offered', async () => {
    termiiOn({ TERMII_API_KEY: undefined, TERMII_SENDER_ID: undefined });
    const calls = fakeTermii();
    const a = uniqKey();
    const b = uniqKey();
    await sms.send({ to: '+2348031234567', message, dedupeKey: a });
    await whatsapp.send({ to: '+2348031234567', message, dedupeKey: b });
    expect(calls).toHaveLength(0);
    expect(await logRow(a)).toMatchObject({ status: 'SKIPPED', driver: 'termii' });
    expect(await logRow(b)).toMatchObject({ status: 'SKIPPED', channel: 'WHATSAPP' });

    const { admin } = await h.newFirm();
    expect((await admin.get('/notifications/channels')).body.channels).toEqual(['EMAIL']);
  });
});

describe('Switched on with settings only', () => {
  it('adding the keys and the termii driver offers SMS and WhatsApp, no code change', async () => {
    const { admin } = await h.newFirm();
    // WhatsApp also needs its approved hearing-reminder template (SPEC: until then it stays off).
    termiiOn();
    expect((await admin.get('/notifications/channels')).body.channels).toEqual(['EMAIL', 'SMS']);
    termiiOn({ TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER: 'tmpl-42' });
    expect((await admin.get('/notifications/channels')).body.channels).toEqual([
      'EMAIL',
      'SMS',
      'WHATSAPP',
    ]);
    termiiOn({ WHATSAPP_DRIVER: 'log', TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER: 'tmpl-42' });
    expect((await admin.get('/notifications/channels')).body.channels).toEqual(['EMAIL', 'SMS']);
  });

  it('SMS goes to Termii as documented: dnd route, sender ID, number without +', async () => {
    termiiOn();
    const calls = fakeTermii();
    const key = uniqKey();
    await sms.send({ to: '+2348031234567', message, dedupeKey: key });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(`${BASE}/api/sms/send`);
    expect(calls[0]!.body).toEqual({
      to: '2348031234567',
      from: 'Gaskiya',
      sms: message.text,
      type: 'plain',
      channel: 'dnd',
      api_key: 'test-termii-key',
    });
    const row = await logRow(key);
    expect(row).toMatchObject({ status: 'SENT', providerRef: '3017544054459083819856413' });
    expect(JSON.stringify(row)).not.toContain('Okafor'); // the log never holds the text
  });

  it('WhatsApp uses the approved template; a message whose template isn’t set is skipped', async () => {
    // On (the hearing-reminder template is approved), but the client-update one isn't yet.
    termiiOn({ TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER: 'tmpl-42' });
    const calls = fakeTermii();
    const skipped = uniqKey();
    await whatsapp.send({
      to: '+2348031234567',
      message: clientUpdateMessage({
        firmName: 'Okafor Chambers',
        caseTitle: 'Okafor v Lagos State',
        court: null,
        when: 'Tue 14 Jan 2027',
        purpose: 'mention',
      }),
      dedupeKey: skipped,
    });
    expect(calls).toHaveLength(0);
    expect(await logRow(skipped)).toMatchObject({
      status: 'SKIPPED',
      error: 'TERMII_WHATSAPP_TEMPLATE_CLIENT_UPDATE not set',
    });

    termiiOn({ TERMII_WHATSAPP_TEMPLATE_HEARING_REMINDER: 'tmpl-42' });
    const key = uniqKey();
    await whatsapp.send({ to: '+2348031234567', message, dedupeKey: key });
    expect(calls[0]!.url).toBe(`${BASE}/api/send/template`);
    expect(calls[0]!.body).toMatchObject({
      phone_number: '2348031234567',
      device_id: 'device-1',
      template_id: 'tmpl-42',
      data: message.whatsapp.data,
    });
    expect(await logRow(key)).toMatchObject({ status: 'SENT', channel: 'WHATSAPP' });
  });

  it('the same dedupe key sends once, even when two runs overlap', async () => {
    termiiOn();
    const calls = fakeTermii();
    const key = uniqKey();
    const sent = await Promise.all([
      sms.send({ to: '+2348031234567', message, dedupeKey: key }),
      sms.send({ to: '+2348031234567', message, dedupeKey: key }),
    ]);
    expect(sent.sort()).toEqual([false, true]);
    expect(calls).toHaveLength(1);
  });

  it('a refused send can be retried; a timed-out one is never repeated (it may have arrived)', async () => {
    termiiOn();
    let reply: () => Response | Promise<Response> = () =>
      Response.json({ message: 'Insufficient balance' }, { status: 400 });
    const calls = fakeTermii(() => reply());
    const refused = uniqKey();
    await sms.send({ to: '+2348031234567', message, dedupeKey: refused });
    expect(await logRow(refused)).toMatchObject({
      status: 'FAILED',
      error: 'Termii 400: Insufficient balance',
    });
    reply = () => ok();
    await sms.send({ to: '+2348031234567', message, dedupeKey: refused });
    expect(await logRow(refused)).toMatchObject({ status: 'SENT' });
    expect(calls).toHaveLength(2);

    reply = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));
    const lost = uniqKey();
    await sms.send({ to: '+2348031234567', message, dedupeKey: lost });
    expect((await logRow(lost)).error).toMatch(/^Unknown outcome/);
    reply = () => ok();
    expect(await sms.send({ to: '+2348031234567', message, dedupeKey: lost })).toBe(false);
    expect(calls).toHaveLength(3);
  });

  it('on staging only numbers in SMS_ALLOWED_NUMBERS are sent to; others are blocked and logged', async () => {
    termiiOn({ NODE_ENV: 'staging', SMS_ALLOWED_NUMBERS: '+2348031234567, +2348099999999' });
    const calls = fakeTermii();
    const blocked = uniqKey();
    await sms.send({ to: '+2348030000000', message, dedupeKey: blocked });
    expect(await logRow(blocked)).toMatchObject({
      status: 'SKIPPED',
      error: 'Blocked on staging: not in SMS_ALLOWED_NUMBERS',
    });
    await sms.send({ to: '+2348099999999', message, dedupeKey: uniqKey() });
    expect(calls.map((c) => c.body.to)).toEqual(['2348099999999']);
  });

  it('a number that is not E.164 is skipped, not sent', async () => {
    termiiOn();
    const calls = fakeTermii();
    const key = uniqKey();
    await sms.send({ to: '08031234567', message, dedupeKey: key });
    expect(calls).toHaveLength(0);
    expect(await logRow(key)).toMatchObject({ status: 'SKIPPED' });
  });
});

describe('Hearing reminders by SMS', () => {
  async function setUp() {
    const f = await h.newFirm();
    // Fresh numbers each time, so other tests' reminders don't count here.
    const n = String(1000 + Math.floor(Math.random() * 8999));
    const m = String(1000 + Math.floor(Math.random() * 8999));
    const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
    const quiet = await h.join(f.admin, f.slug, 'LAWYER', 'Kemi Emailonly');
    for (const [who, phone] of [
      [lawyer.person, `0803 555 ${n}`],
      [quiet.person, `0803 556 ${m}`],
    ] as [Client, string][]) {
      const me = (await who.get('/me')).body as { user: { fullName: string } };
      expect((await who.put('/me', { fullName: me.user.fullName, phone })).status).toBe(204);
    }
    // Only Bola chose SMS (the Phase 2 settings screen will write this).
    await unscoped.notificationPreference.create({
      data: { membershipId: lawyer.membershipId, firmId: f.firm.id, channels: ['EMAIL', 'SMS'] },
    });
    const client = await f.admin.post('/clients', { type: 'INDIVIDUAL', name: 'Client Okafor' });
    const kase = await f.admin.post('/cases', {
      title: 'Okafor v Lagos State',
      caseType: 'CIVIL',
      clientId: client.body.id,
      assigneeIds: [lawyer.membershipId, quiet.membershipId],
    });
    const at = new Date(Date.now() + 20 * 3600_000);
    // With a time, so it is inside the next 24 hours whatever the hour the test runs
    // (a hearing with no time counts from the morning, which can fall outside it).
    const res = await f.admin.post(`/cases/${kase.body.id}/hearings`, {
      purpose: 'MENTION',
      date: lagosDateKey(at),
      time: `${String((at.getUTCHours() + 1) % 24).padStart(2, '0')}:00`,
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return {
      ...f,
      lawyerPhone: `+234803555${n}`,
      quietPhone: `+234803556${m}`,
      hearingId: res.body.id as string,
    };
  }
  const smsFor = (firmId: string, recipient: string) =>
    unscoped.notificationLog.findMany({ where: { firmId, channel: 'SMS', recipient } });

  it('while Termii is off, nobody gets an SMS and nothing errors', async () => {
    const { firm, lawyerPhone } = await setUp();
    await reminders.sendDueReminders();
    expect(await smsFor(firm.id, lawyerPhone)).toHaveLength(0);
  });

  it('once on: only people who chose SMS and gave a number get one, once', async () => {
    termiiOn();
    const calls = fakeTermii();
    const { firm, lawyerPhone, quietPhone } = await setUp();
    await reminders.sendDueReminders();
    await Promise.all([reminders.sendDueReminders(), reminders.sendDueReminders()]);
    expect(await smsFor(firm.id, lawyerPhone)).toMatchObject([{ status: 'SENT' }]);
    expect(await smsFor(firm.id, quietPhone)).toHaveLength(0);
    const mine = calls.filter((c) => c.body.to === lawyerPhone.slice(1));
    expect(mine).toHaveLength(1);
    expect(String(mine[0]!.body.sms)).toMatch(/^Gaskiya: Okafor v Lagos State hearing /);
  });
});
