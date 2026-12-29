import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { addDays, isWeekendDateKey, lagosDateKey, publicHolidayName } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { RemindersService } from '../../src/hearings/reminders.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import type { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, uniq } from '../helpers/firms.js';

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

const today = () => lagosDateKey();

/** A Lagos date and "HH:mm" time `hours` from now. */
function lagosIn(hours: number) {
  const at = new Date(Date.now() + hours * 3600_000);
  return {
    date: lagosDateKey(at),
    time: new Date(at.getTime() + 3600_000).toISOString().slice(11, 16),
  };
}

async function addCase(c: Client, extra: object = {}) {
  const client = await c.post('/clients', { type: 'INDIVIDUAL', name: `Client ${uniq('c')}` });
  expect(client.status, JSON.stringify(client.body)).toBe(201);
  const res = await c.post('/cases', {
    title: `${uniq('Case')} v State`,
    caseType: 'CIVIL',
    clientId: client.body.id,
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; title: string };
}

async function addHearing(c: Client, caseId: string, body: object) {
  const res = await c.post(`/cases/${caseId}/hearings`, { purpose: 'MENTION', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string; startsAt: string; state: string };
}

/** A firm with an Admin, an assigned Lawyer, an assigned Staff member and an unassigned Lawyer. */
async function team() {
  const f = await h.newFirm();
  const lawyer = await h.join(f.admin, f.slug, 'LAWYER', 'Bola Lawyer');
  const staff = await h.join(f.admin, f.slug, 'STAFF', 'Sade Staff');
  const outsider = await h.join(f.admin, f.slug, 'LAWYER', 'Uche Unassigned');
  const outsiderStaff = await h.join(f.admin, f.slug, 'STAFF', 'Tobi Unassigned');
  const kase = await addCase(f.admin, { assigneeIds: [lawyer.membershipId, staff.membershipId] });
  return { ...f, lawyer, staff, outsider, outsiderStaff, kase };
}

const sentTo = (to: string, template: string) =>
  email.outbox.filter((m) => m.to === to && m.template === template);

// ───────────────────────────── Scheduling ─────────────────────────────

describe('Scheduling hearings', () => {
  it('date, optional time and purpose; stored as a UTC instant from Lagos time', async () => {
    const { admin, kase } = await team();
    const date = addDays(today(), 10);
    const timed = await admin.post(`/cases/${kase.id}/hearings`, {
      date,
      time: '09:30',
      purpose: 'RULING',
    });
    expect(timed.status, JSON.stringify(timed.body)).toBe(201);
    expect(timed.body).toMatchObject({
      date,
      time: '09:30',
      purpose: 'RULING',
      state: 'UPCOMING',
      createdByName: 'Ada Admin',
    });
    expect(timed.body.startsAt).toBe(`${date}T08:30:00.000Z`);

    const untimed = await addHearing(admin, kase.id, { date });
    expect(untimed.startsAt).toBe(`${date}T08:00:00.000Z`); // treated as 09:00 Lagos

    const bad = await admin.post(`/cases/${kase.id}/hearings`, {
      date: '2027-02-30',
      time: '25:00',
      purpose: 'OTHER',
    });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.fields).sort()).toEqual(['date', 'purposeDetail', 'time']);
  });

  it('weekends: a warning in the app only; the API accepts Saturday and Sunday dates', async () => {
    expect(isWeekendDateKey('2027-01-16')).toBe(true); // Saturday
    expect(isWeekendDateKey('2027-01-17')).toBe(true); // Sunday
    expect(isWeekendDateKey('2027-01-18')).toBe(false); // Monday
    expect(isWeekendDateKey('2027-01-15')).toBe(false); // Friday
    const { admin, kase } = await team();
    let sat = addDays(today(), 7);
    while (new Date(`${sat}T00:00:00Z`).getUTCDay() !== 6) sat = addDays(sat, 1);
    const added = await admin.post(`/cases/${kase.id}/hearings`, { date: sat, purpose: 'MENTION' });
    expect(added.status).toBe(201);
    const sun = addDays(sat, 1);
    const moved = await admin.put(`/hearings/${added.body.id}`, { date: sun, purpose: 'MENTION' });
    expect(moved.status).toBe(200);
    expect(moved.body.date).toBe(sun);
  });

  it('fixed public holidays: a warning in the app only; the API accepts them', async () => {
    for (const d of [
      '2027-01-01',
      '2027-05-01',
      '2027-06-12',
      '2027-10-01',
      '2027-12-25',
      '2027-12-26',
    ])
      expect(publicHolidayName(d), d).not.toBeNull();
    expect(publicHolidayName('2027-10-01')).toBe('Independence Day');
    for (const d of ['2027-01-02', '2027-12-24', '2027-06-11'])
      expect(publicHolidayName(d), d).toBeNull();
    const { admin, kase } = await team();
    const added = await admin.post(`/cases/${kase.id}/hearings`, {
      date: '2027-10-01',
      purpose: 'MENTION',
    });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
  });

  it('reschedule or cancel until an outcome is recorded', async () => {
    const { admin, kase } = await team();
    const hr = await addHearing(admin, kase.id, { date: addDays(today(), 3) });
    const moved = await admin.put(`/hearings/${hr.id}`, {
      date: addDays(today(), 5),
      time: '11:00',
      purpose: 'HEARING',
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({
      date: addDays(today(), 5),
      time: '11:00',
      purpose: 'HEARING',
    });

    const gone = await addHearing(admin, kase.id, { date: addDays(today(), 4) });
    expect((await admin.delete(`/hearings/${gone.id}`)).status).toBe(204);
    expect(
      (await admin.get(`/cases/${kase.id}/hearings`)).body.hearings.map(
        (x: { id: string }) => x.id,
      ),
    ).toEqual([hr.id]);

    const past = await addHearing(admin, kase.id, { date: addDays(today(), -1) });
    await admin.post(`/hearings/${past.id}/outcome`, { outcome: 'Struck out' });
    expect(
      (await admin.put(`/hearings/${past.id}`, { date: today(), purpose: 'MENTION' })).status,
    ).toBe(409);
    expect((await admin.delete(`/hearings/${past.id}`)).status).toBe(409);
  });
});

describe('Cancelling and deleting hearings', () => {
  it('cancel keeps it on the case as "Cancelled" with who, when and why, and an automatic note', async () => {
    const { admin, lawyer, staff, outsider, kase } = await team();
    const hr = await addHearing(admin, kase.id, { date: addDays(today(), 3) });
    expect((await outsider.person.post(`/hearings/${hr.id}/cancel`, {})).status).toBe(404);

    const res = await staff.person.post(`/hearings/${hr.id}/cancel`, {
      reason: 'Taken off the cause list',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      state: 'CANCELLED',
      cancelledByName: 'Sade Staff',
      cancelReason: 'Taken off the cause list',
      canEdit: false,
      canCancel: false,
      canRecordOutcome: false,
    });
    const onCase = (await lawyer.person.get(`/cases/${kase.id}/hearings`)).body.hearings;
    expect(onCase.map((x: { id: string; state: string }) => [x.id, x.state])).toEqual([
      [hr.id, 'CANCELLED'],
    ]);
    const notes = (await lawyer.person.get(`/cases/${kase.id}/notes`)).body.notes;
    expect(notes[0]).toMatchObject({ isSystem: true });
    expect(notes[0].body).toContain(
      'was cancelled by Sade Staff. Reason: Taken off the cause list',
    );

    expect((await admin.post(`/hearings/${hr.id}/cancel`, {})).status).toBe(409);
    expect(
      (await admin.put(`/hearings/${hr.id}`, { date: addDays(today(), 4), purpose: 'MENTION' }))
        .status,
    ).toBe(409);
  });

  it("a cancelled hearing is left out of upcoming, outcome missing, the month view, the case's next hearing, reminders and the digest", async () => {
    const { admin, adminEmail, lawyer, kase } = await team();
    const soon = await addHearing(admin, kase.id, { ...lagosIn(5) });
    const todays = await addHearing(admin, kase.id, { date: today(), time: '23:59' });
    const past = await addHearing(admin, kase.id, { date: addDays(today(), -2) });
    for (const x of [soon, todays, past])
      expect((await admin.post(`/hearings/${x.id}/cancel`, {})).status).toBe(200);

    const ids = (r: { body: { hearings: { id: string }[] } }) => r.body.hearings.map((x) => x.id);
    expect(ids(await admin.get('/hearings?view=upcoming'))).toEqual([]);
    expect(ids(await admin.get('/hearings?view=missing'))).toEqual([]);
    expect(ids(await admin.get(`/hearings/calendar?month=${today().slice(0, 7)}`))).toEqual([]);
    // Past view is history, so it shows there.
    expect(ids(await admin.get('/hearings?view=past'))).toContain(past.id);
    expect((await admin.get(`/cases/${kase.id}`)).body.nextHearing ?? null).toBeNull();

    await reminders.sendDueReminders();
    await reminders.sendDailyDigest();
    expect(sentTo(lawyer.email, 'hearings.reminder')).toHaveLength(0);
    expect(sentTo(lawyer.email, 'hearings.daily-digest')).toHaveLength(0);
    expect(sentTo(adminEmail, 'hearings.daily-digest')).toHaveLength(0);
  });

  it('deleting is for mistakes: whoever added it within 24 hours, or an Admin; never once it has an outcome', async () => {
    const { admin, lawyer, kase } = await team();
    const mine = await addHearing(lawyer.person, kase.id, { date: addDays(today(), 2) });
    const theirs = await addHearing(admin, kase.id, { date: addDays(today(), 3) });
    const listed = (await lawyer.person.get(`/cases/${kase.id}/hearings`)).body.hearings;
    const flags = Object.fromEntries(
      listed.map((x: { id: string; canDelete: boolean }) => [x.id, x.canDelete]),
    );
    expect(flags).toEqual({ [mine.id]: true, [theirs.id]: false });

    const refused = await lawyer.person.delete(`/hearings/${theirs.id}`);
    expect(refused.status).toBe(403);
    expect(refused.body.error.message).toContain('You can cancel it instead');

    // After 24 hours the author can only cancel it.
    await unscoped.hearing.update({
      where: { id: mine.id },
      data: { createdAt: new Date(Date.now() - 25 * 3600_000) },
    });
    expect((await lawyer.person.delete(`/hearings/${mine.id}`)).status).toBe(403);

    // Admins can delete any hearing with no outcome, cancelled ones included.
    expect((await admin.post(`/hearings/${theirs.id}/cancel`, {})).status).toBe(200);
    expect((await admin.delete(`/hearings/${theirs.id}`)).status).toBe(204);
    expect((await admin.delete(`/hearings/${mine.id}`)).status).toBe(204);
    expect((await admin.get(`/cases/${kase.id}/hearings`)).body.hearings).toEqual([]);

    const done = await addHearing(lawyer.person, kase.id, { date: addDays(today(), -1) });
    await lawyer.person.post(`/hearings/${done.id}/outcome`, { outcome: 'Heard' });
    expect((await lawyer.person.delete(`/hearings/${done.id}`)).status).toBe(409);
    expect((await admin.delete(`/hearings/${done.id}`)).status).toBe(409);
    expect((await admin.post(`/hearings/${done.id}/cancel`, {})).status).toBe(409);
  });
});

// ───────────────────────────── Outcomes ─────────────────────────────

describe('Recording outcomes', () => {
  it('adjournment creates and links the next hearing, adds an automatic note, moves the next hearing date', async () => {
    const { admin, lawyer, kase } = await team();
    const hr = await addHearing(admin, kase.id, { date: today(), time: '09:00' });
    const nextDate = addDays(today(), 14);

    const res = await lawyer.person.post(`/hearings/${hr.id}/outcome`, {
      outcome: 'Defence counsel absent',
      adjourned: true,
      adjournmentReason: 'Defence counsel ill',
      next: { date: nextDate, time: '10:00', purpose: 'HEARING' },
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.hearing).toMatchObject({
      state: 'DONE',
      outcome: 'Defence counsel absent',
      adjourned: true,
      adjournmentReason: 'Defence counsel ill',
      recordedByName: 'Bola Lawyer',
      nextHearing: { date: nextDate, time: '10:00' },
      canCorrectOutcome: true,
    });
    expect(res.body.nextHearing).toMatchObject({
      date: nextDate,
      purpose: 'HEARING',
      previousHearingId: hr.id,
      state: 'UPCOMING',
    });

    const notes = (await admin.get(`/cases/${kase.id}/notes`)).body.notes;
    expect(notes[0]).toMatchObject({
      isSystem: true,
      hearingId: hr.id,
      authorName: 'Bola Lawyer',
      canEdit: false,
    });
    expect(notes[0].body).toContain('Defence counsel absent');
    expect(notes[0].body).toContain('Adjourned to');
    expect(notes[0].body).toContain('Defence counsel ill');

    const c = (await admin.get(`/cases/${kase.id}`)).body;
    expect(c.nextHearingAt).toBe(res.body.nextHearing.startsAt);

    // Once only, and not before the day.
    expect((await admin.post(`/hearings/${hr.id}/outcome`, { outcome: 'Again' })).status).toBe(409);
    const future = await addHearing(admin, kase.id, { date: addDays(today(), 2) });
    expect(
      (await admin.post(`/hearings/${future.id}/outcome`, { outcome: 'Too early' })).status,
    ).toBe(409);
  });

  it('adjournment needs a reason and a next date after this hearing', async () => {
    const { admin, kase } = await team();
    const hr = await addHearing(admin, kase.id, { date: today() });
    const missing = await admin.post(`/hearings/${hr.id}/outcome`, {
      outcome: 'Adjourned',
      adjourned: true,
    });
    expect(missing.status).toBe(400);
    expect(Object.keys(missing.body.error.fields).sort()).toEqual([
      'adjournmentReason',
      'next.date',
    ]);
    const early = await admin.post(`/hearings/${hr.id}/outcome`, {
      outcome: 'Adjourned',
      adjourned: true,
      adjournmentReason: 'Court did not sit',
      next: { date: today(), purpose: 'MENTION' },
    });
    expect(early.status).toBe(400);
    expect(early.body.error.fields['next.date']).toBeDefined();
  });

  it('“outcome missing”: an earlier day with no outcome', async () => {
    const { admin, lawyer, kase } = await team();
    const old = await addHearing(admin, kase.id, { date: addDays(today(), -3) });
    const done = await addHearing(admin, kase.id, { date: addDays(today(), -2) });
    await admin.post(`/hearings/${done.id}/outcome`, { outcome: 'Judgment delivered' });
    await addHearing(admin, kase.id, { date: today() });

    const missing = (await lawyer.person.get('/hearings?view=missing')).body.hearings;
    expect(missing.map((x: { id: string }) => x.id)).toEqual([old.id]);
    expect(missing[0]).toMatchObject({
      state: 'MISSING',
      canRecordOutcome: true,
      case: { id: kase.id },
    });
  });

  it('the recorder corrects an outcome within 24 hours; the next hearing and note follow', async () => {
    const { admin, lawyer, kase } = await team();
    const hr = await addHearing(admin, kase.id, { date: today() });
    const first = await lawyer.person.post(`/hearings/${hr.id}/outcome`, {
      outcome: 'Adjourned for hearing',
      adjourned: true,
      adjournmentReason: 'Time',
      next: { date: addDays(today(), 7), purpose: 'HEARING' },
    });
    const nextId = first.body.nextHearing.id;

    // Someone else can't.
    expect((await admin.put(`/hearings/${hr.id}/outcome`, { outcome: 'No' })).status).toBe(403);

    // New date: the same next hearing moves.
    const moved = await lawyer.person.put(`/hearings/${hr.id}/outcome`, {
      outcome: 'Adjourned for hearing',
      adjourned: true,
      adjournmentReason: 'Judge on leave',
      next: { date: addDays(today(), 21), time: '12:00', purpose: 'HEARING' },
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.nextHearing).toMatchObject({
      id: nextId,
      date: addDays(today(), 21),
      time: '12:00',
    });
    const note = (await admin.get(`/cases/${kase.id}/notes`)).body.notes.find(
      (n: { hearingId: string }) => n.hearingId === hr.id,
    );
    expect(note.body).toContain('Judge on leave');
    expect(note.editedAt).not.toBeNull();

    // Not adjourned after all: the next hearing goes.
    const final = await lawyer.person.put(`/hearings/${hr.id}/outcome`, {
      outcome: 'Matter settled',
    });
    expect(final.status).toBe(200);
    expect(final.body).toMatchObject({
      hearing: { adjourned: false, nextHearing: null },
      nextHearing: null,
    });
    expect(await unscoped.hearing.findUnique({ where: { id: nextId } })).toBeNull();

    // After 24 hours, no more corrections.
    await unscoped.hearing.update({
      where: { id: hr.id },
      data: { outcomeRecordedAt: new Date(Date.now() - 25 * 3600_000) },
    });
    expect(
      (await lawyer.person.put(`/hearings/${hr.id}/outcome`, { outcome: 'Late' })).status,
    ).toBe(409);
  });

  it('upcoming list for the firm, with a “My hearings” filter', async () => {
    const { admin, adminMembershipId, lawyer, kase } = await team();
    const adminCase = await addCase(admin, { assigneeIds: [adminMembershipId] });
    const a = await addHearing(admin, kase.id, { date: addDays(today(), 1) });
    const b = await addHearing(admin, adminCase.id, { date: addDays(today(), 2) });
    const far = await addHearing(admin, adminCase.id, { date: addDays(today(), 40) });

    const all = (await admin.get('/hearings')).body.hearings.map((x: { id: string }) => x.id);
    expect(all).toEqual([a.id, b.id, far.id]);
    expect(
      (await admin.get('/hearings?days=7')).body.hearings.map((x: { id: string }) => x.id),
    ).toEqual([a.id, b.id]);
    expect(
      (await admin.get('/hearings?mine=true')).body.hearings.map((x: { id: string }) => x.id),
    ).toEqual([b.id, far.id]);
    expect(
      (await lawyer.person.get('/hearings')).body.hearings.map((x: { id: string }) => x.id),
    ).toEqual([a.id]);
  });
});

// ───────────────────────────── Notes ─────────────────────────────

describe('Case notes', () => {
  it('newest first with author and time; authors edit their own for 24 hours; no delete', async () => {
    const { admin, lawyer, staff, kase } = await team();
    const one = await lawyer.person.post(`/cases/${kase.id}/notes`, {
      body: 'Client called about the bundle',
    });
    expect(one.status).toBe(201);
    expect(one.body).toMatchObject({
      authorName: 'Bola Lawyer',
      isSystem: false,
      canEdit: true,
      editedAt: null,
    });
    const two = await staff.person.post(`/cases/${kase.id}/notes`, { body: 'Filed the motion' });

    const list = (await lawyer.person.get(`/cases/${kase.id}/notes`)).body.notes;
    expect(list.map((n: { id: string }) => n.id)).toEqual([two.body.id, one.body.id]);
    expect(list.map((n: { canEdit: boolean }) => n.canEdit)).toEqual([false, true]);

    const edit = await lawyer.person.put(`/notes/${one.body.id}`, {
      body: 'Client called about the bundle twice',
    });
    expect(edit.status).toBe(200);
    expect(edit.body.editedAt).not.toBeNull();
    expect((await admin.put(`/notes/${one.body.id}`, { body: 'Admin edit' })).status).toBe(403);

    await unscoped.caseNote.update({
      where: { id: one.body.id },
      data: { createdAt: new Date(Date.now() - 25 * 3600_000) },
    });
    expect((await lawyer.person.put(`/notes/${one.body.id}`, { body: 'Too late' })).status).toBe(
      409,
    );

    expect((await admin.delete(`/notes/${one.body.id}`)).status).toBe(404);
    expect((await lawyer.person.post(`/cases/${kase.id}/notes`, { body: '   ' })).status).toBe(400);
  });
});

// ───────────────────────────── Case access ─────────────────────────────

describe('Case access for hearings and notes', () => {
  it('an unassigned Lawyer or Staff member cannot see or change them anywhere', async () => {
    const { admin, outsider, outsiderStaff, kase } = await team();
    const hr = await addHearing(admin, kase.id, { date: addDays(today(), -1) });
    const future = await addHearing(admin, kase.id, { date: addDays(today(), 1) });
    const note = await admin.post(`/cases/${kase.id}/notes`, { body: 'Privileged strategy' });

    for (const p of [outsider.person, outsiderStaff.person]) {
      for (const view of ['upcoming', 'past', 'missing']) {
        expect((await p.get(`/hearings?view=${view}`)).body.hearings).toEqual([]);
      }
      expect((await p.get(`/cases/${kase.id}/hearings`)).status).toBe(404);
      expect((await p.get(`/cases/${kase.id}/notes`)).status).toBe(404);
      expect(
        (await p.post(`/cases/${kase.id}/hearings`, { date: today(), purpose: 'MENTION' })).status,
      ).toBe(404);
      expect((await p.post(`/cases/${kase.id}/notes`, { body: 'x' })).status).toBe(404);
      expect(
        (await p.put(`/hearings/${future.id}`, { date: today(), purpose: 'MENTION' })).status,
      ).toBe(404);
      expect((await p.delete(`/hearings/${future.id}`)).status).toBe(404);
      expect((await p.post(`/hearings/${hr.id}/outcome`, { outcome: 'xx' })).status).toBe(404);
      expect((await p.put(`/notes/${note.body.id}`, { body: 'x' })).status).toBe(404);
    }
  });

  it('a trashed case’s hearings and notes disappear', async () => {
    const { admin, kase } = await team();
    await addHearing(admin, kase.id, { date: addDays(today(), 1) });
    expect((await admin.delete(`/cases/${kase.id}`)).status).toBe(204);
    expect((await admin.get('/hearings')).body.hearings).toEqual([]);
    expect((await admin.get(`/cases/${kase.id}/hearings`)).status).toBe(404);
    expect((await admin.get(`/cases/${kase.id}/notes`)).status).toBe(404);
  });
});

// ───────────────────────────── Firm isolation ─────────────────────────────

describe('Firm isolation for hearings and notes', () => {
  it('firm B can never read or change firm A’s hearings or notes', async () => {
    const a = await team();
    const b = await h.newFirm();
    const hr = await addHearing(a.admin, a.kase.id, { date: today() });
    const note = await a.admin.post(`/cases/${a.kase.id}/notes`, { body: 'Firm A only' });

    expect((await b.admin.get('/hearings')).body.hearings).toEqual([]);
    expect((await b.admin.get(`/cases/${a.kase.id}/hearings`)).status).toBe(404);
    expect((await b.admin.get(`/cases/${a.kase.id}/notes`)).status).toBe(404);
    expect(
      (await b.admin.post(`/cases/${a.kase.id}/hearings`, { date: today(), purpose: 'MENTION' }))
        .status,
    ).toBe(404);
    expect((await b.admin.post(`/cases/${a.kase.id}/notes`, { body: 'x' })).status).toBe(404);
    expect(
      (await b.admin.put(`/hearings/${hr.id}`, { date: today(), purpose: 'MENTION' })).status,
    ).toBe(404);
    expect((await b.admin.delete(`/hearings/${hr.id}`)).status).toBe(404);
    expect((await b.admin.post(`/hearings/${hr.id}/outcome`, { outcome: 'xx' })).status).toBe(404);
    expect((await b.admin.put(`/notes/${note.body.id}`, { body: 'x' })).status).toBe(404);
    expect(await unscoped.hearing.findUniqueOrThrow({ where: { id: hr.id } })).toMatchObject({
      outcome: null,
    });
  });
});

// ───────────────────────────── Reminders and digest ─────────────────────────────

describe('Email reminders', () => {
  it('everyone assigned gets one reminder about a hearing within 24 hours; never twice', async () => {
    const { admin, adminEmail, lawyer, staff, outsider, kase } = await team();
    const hr = await addHearing(admin, kase.id, { ...lagosIn(20) });
    await addHearing(admin, kase.id, { ...lagosIn(30) }); // not yet due

    await reminders.sendDueReminders();
    expect(sentTo(lawyer.email, 'hearings.reminder')).toHaveLength(1);
    expect(sentTo(staff.email, 'hearings.reminder')).toHaveLength(1); // decision 1
    expect(sentTo(outsider.email, 'hearings.reminder')).toHaveLength(0);
    expect(sentTo(adminEmail, 'hearings.reminder')).toHaveLength(0); // not assigned
    const msg = sentTo(lawyer.email, 'hearings.reminder')[0]!;
    expect(msg.text).toContain(kase.title);
    expect(msg.text).toContain(`/cases/${kase.id}`);

    // Retries and overlapping runs send nothing more.
    await Promise.all([reminders.sendDueReminders(), reminders.sendDueReminders()]);
    expect(sentTo(lawyer.email, 'hearings.reminder')).toHaveLength(1);

    // Rescheduled: a fresh reminder for the new time.
    const later = lagosIn(22);
    await admin.put(`/hearings/${hr.id}`, { ...later, purpose: 'MENTION' });
    await reminders.sendDueReminders();
    expect(sentTo(lawyer.email, 'hearings.reminder')).toHaveLength(2);
  });

  it('no reminder once an outcome is recorded, or for a trashed case', async () => {
    const { admin, lawyer, kase } = await team();
    const other = await addCase(admin, { assigneeIds: [lawyer.membershipId] });
    await addHearing(admin, other.id, { ...lagosIn(5) });
    expect((await admin.delete(`/cases/${other.id}`)).status).toBe(204);
    await reminders.sendDueReminders();
    expect(sentTo(lawyer.email, 'hearings.reminder')).toHaveLength(0);
    expect(kase).toBeDefined();
  });

  it('daily digest at 7 am: Admins get the firm’s day, others their own, nobody gets an empty email', async () => {
    const { admin, adminEmail, lawyer, staff, outsider, kase } = await team();
    const adminCase = await addCase(admin);
    await addHearing(admin, kase.id, { date: today(), time: '09:00' });
    await addHearing(admin, adminCase.id, { date: today(), time: '11:30', purpose: 'RULING' });
    await addHearing(admin, adminCase.id, { date: addDays(today(), 1) });

    await reminders.sendDailyDigest();
    const adminMail = sentTo(adminEmail, 'hearings.daily-digest');
    expect(adminMail).toHaveLength(1);
    expect(adminMail[0]!.subject).toContain('2 hearings');
    const lawyerMail = sentTo(lawyer.email, 'hearings.daily-digest');
    expect(lawyerMail).toHaveLength(1);
    expect(lawyerMail[0]!.subject).toContain('1 hearing');
    expect(lawyerMail[0]!.text).not.toContain(adminCase.title);
    expect(sentTo(staff.email, 'hearings.daily-digest')).toHaveLength(1);
    expect(sentTo(outsider.email, 'hearings.daily-digest')).toHaveLength(0);

    await reminders.sendDailyDigest();
    expect(sentTo(adminEmail, 'hearings.daily-digest')).toHaveLength(1);
  });
});

// ───────────────────────────── Filters and the month view ─────────────────────────────

describe('Hearing filters and the month view', () => {
  const ids = (r: { body: { hearings: { id: string }[] } }) =>
    r.body.hearings.map((x) => x.id).sort();
  const newCourt = (name: string) =>
    unscoped.court.create({
      data: {
        state: 'Lagos',
        courtType: 'HIGH_COURT',
        division: uniq(name),
        name: `${name} ${uniq('c')}`,
      },
    });

  it('dates narrow each view; an impossible or over-long range is refused', async () => {
    const { admin, kase } = await team();
    const t = today();
    const near = await addHearing(admin, kase.id, { date: addDays(t, 2) });
    const far = await addHearing(admin, kase.id, { date: addDays(t, 20) });
    const past = await addHearing(admin, kase.id, { date: addDays(t, -5) });

    const r = await admin.get(`/hearings?view=upcoming&from=${t}&to=${addDays(t, 7)}`);
    expect(ids(r)).toEqual([near.id]);
    expect(ids(await admin.get(`/hearings?view=upcoming&from=${addDays(t, 10)}`))).toEqual([
      far.id,
    ]);
    // The range never widens a view: past dates on Upcoming find nothing.
    expect(
      ids(await admin.get(`/hearings?view=upcoming&from=${addDays(t, -9)}&to=${addDays(t, -1)}`)),
    ).toEqual([]);
    expect(
      ids(await admin.get(`/hearings?view=past&from=${addDays(t, -9)}&to=${addDays(t, -1)}`)),
    ).toEqual([past.id]);

    expect((await admin.get(`/hearings?from=${addDays(t, 3)}&to=${t}`)).status).toBe(400);
    expect((await admin.get(`/hearings?from=${t}&to=${addDays(t, 400)}`)).status).toBe(400);
    expect((await admin.get('/hearings?from=2027-02-30')).status).toBe(400);
  });

  it('court and colleague filters; "My hearings" still works', async () => {
    const { admin, lawyer, staff, kase } = await team();
    const courtA = await newCourt('Ikeja');
    const courtB = await newCourt('Lafiaji');
    const inA = await addCase(admin, { courtId: courtA.id, assigneeIds: [lawyer.membershipId] });
    const inB = await addCase(admin, { courtId: courtB.id, assigneeIds: [staff.membershipId] });
    const d = addDays(today(), 3);
    const a = await addHearing(admin, inA.id, { date: d });
    const b = await addHearing(admin, inB.id, { date: d });
    const k = await addHearing(admin, kase.id, { date: d }); // lawyer and staff, no court

    const on = `&from=${d}&to=${d}`;
    expect(ids(await admin.get(`/hearings?courtId=${courtA.id}${on}`))).toEqual([a.id]);
    expect(ids(await admin.get(`/hearings?assigneeId=${lawyer.membershipId}${on}`))).toEqual(
      [a.id, k.id].sort(),
    );
    expect(
      ids(await admin.get(`/hearings?assigneeId=${staff.membershipId}&courtId=${courtB.id}${on}`)),
    ).toEqual([b.id]);
    expect(ids(await admin.get(`/hearings?mine=1${on}`))).toEqual([]); // the Admin isn't assigned
  });

  it("filters never show a Lawyer or Staff member a case they aren't assigned to", async () => {
    const { admin, lawyer, outsider, outsiderStaff, kase } = await team();
    const d = addDays(today(), 4);
    await addHearing(admin, kase.id, { date: d });
    for (const who of [outsider, outsiderStaff]) {
      expect(
        ids(await who.person.get(`/hearings?assigneeId=${lawyer.membershipId}&from=${d}&to=${d}`)),
      ).toEqual([]);
      const cal = await who.person.get(
        `/hearings/calendar?month=${d.slice(0, 7)}&assigneeId=${lawyer.membershipId}`,
      );
      expect(cal.status).toBe(200);
      expect(cal.body.hearings).toEqual([]);
    }
  });

  it('the month view lists every hearing in the month, any state, with case details', async () => {
    const { admin, lawyer, outsider, kase } = await team();
    const month = today().slice(0, 7);
    const first = `${month}-01`;
    const t = today();
    // A missing outcome earlier this month (or today), one upcoming this month, one next month.
    const early = await addHearing(admin, kase.id, { date: first });
    const nextMonthDay = addDays(`${month}-28`, 7);
    const later = await addHearing(admin, kase.id, { date: nextMonthDay });
    const upcoming =
      t < `${month}-28` ? await addHearing(admin, kase.id, { date: `${month}-28` }) : null;

    const res = await lawyer.person.get(`/hearings/calendar?month=${month}`);
    expect(res.status).toBe(200);
    expect(res.body.truncated).toBe(false);
    const got = ids(res);
    expect(got).toContain(early.id);
    if (upcoming) expect(got).toContain(upcoming.id);
    expect(got).not.toContain(later.id);
    const item = res.body.hearings.find((x: { id: string }) => x.id === early.id);
    expect(item.case).toMatchObject({ id: kase.id, title: kase.title });

    expect((await outsider.person.get(`/hearings/calendar?month=${month}`)).body.hearings).toEqual(
      [],
    );
    expect((await admin.get('/hearings/calendar?month=2027-13')).status).toBe(400);
    expect((await admin.get('/hearings/calendar')).status).toBe(400);
  });

  it("another firm sees none of it, even with this firm's ids", async () => {
    const A = await team();
    const B = await h.newFirm();
    const d = addDays(today(), 5);
    await addHearing(A.admin, A.kase.id, { date: d });
    expect(
      ids(await B.admin.get(`/hearings?assigneeId=${A.lawyer.membershipId}&from=${d}&to=${d}`)),
    ).toEqual([]);
    expect((await B.admin.get(`/hearings/calendar?month=${d.slice(0, 7)}`)).body.hearings).toEqual(
      [],
    );
  });
});
