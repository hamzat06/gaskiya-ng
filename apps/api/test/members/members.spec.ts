import { createHash } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LOGIN_ERROR_MESSAGE } from '@gaskiya/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { SeatsService } from '../../src/memberships/seats.service.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { redisPrefix } from '../../src/config/env.js';

let app: INestApplication;
let email: EmailService;
let n = 0;
const uniq = (label: string) => `${label}${Date.now() % 1_000_000}${++n}`;
const PASSWORD = 'correct horse battery';
const settle = () => new Promise((r) => setTimeout(r, 60));
const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

function latest(to: string, template: string) {
  return [...email.outbox].reverse().find((m) => m.to === to && m.template === template);
}
function codeFor(to: string) {
  const code = latest(to, 'auth.verify-email')?.text.match(/\b(\d{6})\b/)?.[1];
  if (!code) throw new Error(`no code for ${to}`);
  return code;
}
function tokenFor(to: string) {
  const token = latest(to, 'invites.invite')?.text.match(/\/invite#([A-Za-z0-9_-]{43})/)?.[1];
  if (!token) throw new Error(`no invite for ${to}`);
  return token;
}

/** A verified Admin of a new firm, ready to call the firm's API. */
async function newFirm(type: 'FIRM' | 'SOLO' = 'FIRM') {
  const s = uniq(type === 'FIRM' ? 'firm' : 'solo');
  const body =
    type === 'FIRM'
      ? {
          type,
          firmName: `Firm ${s}`,
          slug: s,
          firmEmail: `info@${s}.ng`,
          firmPhone: '0803 123 4567',
          fullName: 'Ada Admin',
          email: `${s}@example.ng`,
          password: PASSWORD,
        }
      : {
          type,
          fullName: 'Ada Solo',
          email: `${s}@example.ng`,
          password: PASSWORD,
          firmName: 'Ada Solo',
          slug: s,
          firmEmail: `${s}@example.ng`,
        };
  const admin = new Client(app);
  await admin.post('/auth/signup', body);
  await settle();
  await admin.post('/auth/verify-email', { code: codeFor(body.email) });
  admin.forFirm(s);
  const firm = await unscoped.firm.findUniqueOrThrow({ where: { slug: s } });
  return { admin, slug: s, firm, adminEmail: body.email };
}

/** Invites `to` and has them accept as a new person. Returns their client on the firm. */
async function join(
  admin: Client,
  slug: string,
  role: 'LAWYER' | 'STAFF' | 'ADMIN',
  name = 'Bola Lawyer',
) {
  const to = `${uniq('person')}@example.ng`;
  expect((await admin.post('/invites', { email: to, role })).status).toBe(201);
  await settle();
  const person = new Client(app);
  const res = await person.post('/invites/accept-new', {
    token: tokenFor(to),
    fullName: name,
    password: PASSWORD,
  });
  expect(res.status).toBe(200);
  person.forFirm(slug);
  const membership = await unscoped.membership.findFirstOrThrow({
    where: { user: { email: to }, firm: { slug } },
  });
  return { person, email: to, membershipId: membership.id };
}

/** A case in `firmId` assigned to the given memberships, optionally closed / with a hearing. */
async function makeCase(
  firmId: string,
  assignees: string[],
  opts: { closed?: boolean; hearingInDays?: number } = {},
) {
  const tag = uniq('case');
  const client = await unscoped.client.create({
    data: { firmId, type: 'INDIVIDUAL', name: `Client ${tag}`, nameNorm: tag },
  });
  const kase = await unscoped.case.create({
    data: {
      firmId,
      clientId: client.id,
      title: `${tag} v State`,
      caseType: 'CIVIL',
      status: opts.closed ? 'CLOSED' : 'ACTIVE',
    },
  });
  for (const m of assignees)
    await unscoped.caseAssignment.create({ data: { firmId, caseId: kase.id, membershipId: m } });
  if (opts.hearingInDays !== undefined) {
    const at = new Date(Date.now() + opts.hearingInDays * 864e5);
    await unscoped.hearing.create({
      data: {
        firmId,
        caseId: kase.id,
        date: at,
        startsAt: at,
        purpose: 'MENTION',
        createdByName: 'Ada Admin',
      },
    });
  }
  return kase;
}

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  email = app.get(EmailService);
  await resetDatabase();
  const redis = app.get(RedisService).client;
  const keys = await redis.keys(`${redisPrefix()}:*`);
  if (keys.length) await redis.del(...keys.map((k) => k.slice(redisPrefix().length + 1)));
});

afterAll(async () => {
  await app?.close();
});

describe('Invites', () => {
  it('an Admin invites by email and role: a 7-day link, stored hashed, no password emailed', async () => {
    const { admin, firm } = await newFirm();
    const to = `${uniq('new')}@example.ng`;
    const res = await admin.post('/invites', { email: to.toUpperCase(), role: 'LAWYER' });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ email: to, role: 'LAWYER', expired: false });
    await settle();

    const msg = latest(to, 'invites.invite')!;
    const token = tokenFor(to);
    expect(msg.text).not.toContain(PASSWORD);
    expect(msg.text.toLowerCase()).not.toMatch(/password\s*:/);

    const row = await unscoped.invite.findFirstOrThrow({ where: { firmId: firm.id, email: to } });
    expect(row.tokenHash).toBe(sha256(token));
    expect(JSON.stringify(row)).not.toContain(token);
    const days = (row.expiresAt.getTime() - row.createdAt.getTime()) / 864e5;
    expect(days).toBeCloseTo(7, 2);
  });

  it("the Admin's answer is the same whether or not the email has an account", async () => {
    const { admin } = await newFirm();
    const other = await newFirm();
    const a = await admin.post('/invites', {
      email: `${uniq('nobody')}@example.ng`,
      role: 'STAFF',
    });
    const b = await admin.post('/invites', { email: other.adminEmail, role: 'STAFF' });
    expect(a.status).toBe(b.status);
    expect(Object.keys(a.body).sort()).toEqual(Object.keys(b.body).sort());
  });

  it('new email: set name and password; accepting verifies the email and creates account and membership', async () => {
    const { admin, slug, firm } = await newFirm();
    const to = `${uniq('new')}@example.ng`;
    await admin.post('/invites', { email: to, role: 'LAWYER' });
    await settle();
    const token = tokenFor(to);

    const person = new Client(app);
    const look = await person.post('/invites/lookup', { token });
    expect(look.body).toMatchObject({
      status: 'PENDING',
      role: 'LAWYER',
      email: to,
      accountExists: false,
      firmName: firm.name,
    });

    const res = await person.post('/invites/accept-new', {
      token,
      fullName: 'Bola Ade',
      password: PASSWORD,
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ next: 'firm', firm: { slug } });
    const user = await unscoped.user.findUniqueOrThrow({ where: { email: to } });
    expect(user.emailVerifiedAt).not.toBeNull();
    const current = await person.forFirm(slug).get('/firms/current');
    expect(current.status).toBe(200);
    expect(current.body.membership.role).toBe('LAWYER');

    // Single use.
    const again = await new Client(app).post('/invites/accept-new', {
      token,
      fullName: 'Someone Else',
      password: PASSWORD,
    });
    expect(again.status).toBe(410);
    expect((await person.post('/invites/lookup', { token })).body.status).toBe('ACCEPTED');
  });

  it('existing account: must log in; the invite must match their email; then the membership is added', async () => {
    const a = await newFirm();
    const b = await newFirm();
    await a.admin.post('/invites', { email: b.adminEmail, role: 'STAFF' });
    await settle();
    const token = tokenFor(b.adminEmail);

    const anon = new Client(app);
    expect((await anon.post('/invites/lookup', { token })).body.accountExists).toBe(true);
    const sneaky = await anon.post('/invites/accept-new', {
      token,
      fullName: 'Taker',
      password: PASSWORD,
    });
    expect(sneaky.status).toBe(409);
    expect(sneaky.body.error.code).toBe('ACCOUNT_EXISTS');
    expect((await anon.post('/invites/accept', { token })).status).toBe(401);

    // Logged in as somebody else.
    const c = await newFirm();
    const wrong = await c.admin.forFirm(undefined).post('/invites/accept', { token });
    expect(wrong.status).toBe(403);
    expect(wrong.body.error.code).toBe('INVITE_WRONG_ACCOUNT');

    const ok = await b.admin.forFirm(undefined).post('/invites/accept', { token });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ next: 'firm', firm: { slug: a.slug } });
    const me = await b.admin.get('/me');
    expect(me.body.firms.map((f: { slug: string }) => f.slug).sort()).toEqual(
      [a.slug, b.slug].sort(),
    );
    expect((await b.admin.forFirm(a.slug).get('/firms/current')).body.membership.role).toBe(
      'STAFF',
    );
  });

  it('accepting verifies an existing account that had not confirmed its email', async () => {
    const { admin } = await newFirm();
    const s = uniq('unverified');
    const person = new Client(app);
    await person.post('/auth/signup', {
      type: 'SOLO',
      fullName: 'Uche U',
      email: `${s}@example.ng`,
      password: PASSWORD,
      firmName: 'Uche U',
      slug: s,
      firmEmail: `${s}@example.ng`,
    });
    await person.post('/auth/login', { email: `${s}@example.ng`, password: PASSWORD });
    await admin.post('/invites', { email: `${s}@example.ng`, role: 'LAWYER' });
    await settle();
    const res = await person.post('/invites/accept', { token: tokenFor(`${s}@example.ng`) });
    expect(res.status).toBe(200);
    expect(
      (await unscoped.user.findUniqueOrThrow({ where: { email: `${s}@example.ng` } }))
        .emailVerifiedAt,
    ).not.toBeNull();
  });

  it('expired links stop working; resending gives a new link and kills the old one', async () => {
    const { admin, firm } = await newFirm();
    const to = `${uniq('late')}@example.ng`;
    const created = await admin.post('/invites', { email: to, role: 'LAWYER' });
    await settle();
    const oldToken = tokenFor(to);
    await unscoped.invite.update({
      where: { id: created.body.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const anon = new Client(app);
    expect((await anon.post('/invites/lookup', { token: oldToken })).body.status).toBe('EXPIRED');
    const late = await anon.post('/invites/accept-new', {
      token: oldToken,
      fullName: 'Late Person',
      password: PASSWORD,
    });
    expect(late.status).toBe(410);
    expect(late.body.error.message).toMatch(/expired/);

    const resent = await admin.post(`/invites/${created.body.id}/resend`);
    expect(resent.status).toBe(200);
    expect(resent.body.expired).toBe(false);
    await settle();
    const newToken = tokenFor(to);
    expect(newToken).not.toBe(oldToken);
    expect((await anon.post('/invites/lookup', { token: oldToken })).status).toBe(410);
    expect(
      (
        await anon.post('/invites/accept-new', {
          token: newToken,
          fullName: 'Late Person',
          password: PASSWORD,
        })
      ).status,
    ).toBe(200);
    expect(await unscoped.membership.count({ where: { firmId: firm.id } })).toBe(2);
  });

  it('a firm can send at most 30 invite emails an hour (spam guard)', async () => {
    const { admin, firm } = await newFirm();
    const redis = app.get(RedisService).client;
    await redis.set(`hourly:invites:${firm.id}`, '30', 'EX', 3600);
    const res = await admin.post('/invites', { email: `${uniq('cap')}@example.ng`, role: 'STAFF' });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('INVITE_LIMIT');
    expect(res.body.error.message).toContain('30 invites in the last hour');
    await redis.del(`hourly:invites:${firm.id}`);
    expect(
      (await admin.post('/invites', { email: `${uniq('cap')}@example.ng`, role: 'STAFF' })).status,
    ).toBe(201);
  });

  it('resend is paced: once a minute per invite', async () => {
    const { admin } = await newFirm();
    const created = await admin.post('/invites', {
      email: `${uniq('pace')}@example.ng`,
      role: 'LAWYER',
    });
    expect((await admin.post(`/invites/${created.body.id}/resend`)).status).toBe(200);
    expect((await admin.post(`/invites/${created.body.id}/resend`)).status).toBe(429);
  });

  it('cancelled invites stop working and leave the list', async () => {
    const { admin } = await newFirm();
    const to = `${uniq('cancel')}@example.ng`;
    const created = await admin.post('/invites', { email: to, role: 'LAWYER' });
    await settle();
    const token = tokenFor(to);
    expect((await admin.delete(`/invites/${created.body.id}`)).status).toBe(204);
    const anon = new Client(app);
    expect((await anon.post('/invites/lookup', { token })).body.status).toBe('CANCELLED');
    expect(
      (await anon.post('/invites/accept-new', { token, fullName: 'No One', password: PASSWORD }))
        .status,
    ).toBe(410);
    expect((await admin.get('/invites')).body.invites).toHaveLength(0);
  });

  it('refuses a second pending invite and inviting a current or former member', async () => {
    const { admin, slug } = await newFirm();
    const to = `${uniq('dup')}@example.ng`;
    await admin.post('/invites', { email: to, role: 'LAWYER' });
    const dup = await admin.post('/invites', { email: to, role: 'STAFF' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_INVITED');

    const member = await join(admin, slug, 'LAWYER');
    expect(
      (await admin.post('/invites', { email: member.email, role: 'STAFF' })).body.error.code,
    ).toBe('ALREADY_MEMBER');
    await admin.post(`/members/${member.membershipId}/remove`, { reassignments: [] });
    const former = await admin.post('/invites', { email: member.email, role: 'STAFF' });
    expect(former.body.error.code).toBe('ALREADY_MEMBER');
    expect(former.body.error.message).toMatch(/Reactivate/);
  });
});

describe('Seats', () => {
  it('"My firm" trial has 5 seats; pending invites count; cancelling or expiry frees one', async () => {
    const { admin } = await newFirm();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await admin.post('/invites', {
        email: `${uniq('seat')}@example.ng`,
        role: 'STAFF',
      });
      expect(r.status).toBe(201);
      ids.push(r.body.id);
    }
    const full = await admin.post('/invites', {
      email: `${uniq('seat')}@example.ng`,
      role: 'STAFF',
    });
    expect(full.status).toBe(403);
    expect(full.body.error.code).toBe('SEAT_LIMIT');
    expect((await admin.get('/members')).body.seats).toEqual({ used: 5, limit: 5 });

    await admin.delete(`/invites/${ids[0]}`);
    expect(
      (await admin.post('/invites', { email: `${uniq('seat')}@example.ng`, role: 'STAFF' })).status,
    ).toBe(201);

    await unscoped.invite.update({
      where: { id: ids[1]! },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect(
      (await admin.post('/invites', { email: `${uniq('seat')}@example.ng`, role: 'STAFF' })).status,
    ).toBe(201);
    // Renewing the expired invite would need a seat again.
    expect((await admin.post(`/invites/${ids[1]}/resend`)).body.error.code).toBe('SEAT_LIMIT');
  });

  it('"Just me" trial has 1 seat, so no invites', async () => {
    const { admin } = await newFirm('SOLO');
    expect(
      (await admin.post('/invites', { email: `${uniq('x')}@example.ng`, role: 'LAWYER' })).body
        .error.code,
    ).toBe('SEAT_LIMIT');
  });

  it('several Admins racing for the last seat: exactly one gets it', async () => {
    const { admin, slug } = await newFirm();
    const second = await join(admin, slug, 'ADMIN', 'Second Admin');
    for (let i = 0; i < 2; i++)
      await admin.post('/invites', { email: `${uniq('fill')}@example.ng`, role: 'STAFF' });
    // 2 members + 2 pending = 4 of 5 seats. Five invites at once, from both Admins. The seat
    // count is slowed down so that, without the firm lock, every request would see a free seat.
    const seats = app.get(SeatsService);
    const real = seats.seats.bind(seats);
    const spy = vi.spyOn(seats, 'seats').mockImplementation(async (tx) => {
      const r = await real(tx);
      await new Promise((ok) => setTimeout(ok, 150));
      return r;
    });
    const results = await Promise.all(
      [admin, second.person, admin, second.person, admin].map((c) =>
        c.post('/invites', { email: `${uniq('race')}@example.ng`, role: 'STAFF' }),
      ),
    );
    spy.mockRestore();
    expect(results.map((r) => r.status).sort()).toEqual([201, 403, 403, 403, 403]);
    expect((await admin.get('/members')).body.seats).toEqual({ used: 5, limit: 5 });
  });
});

describe('Roles and firm isolation', () => {
  it('Lawyers and Staff cannot manage members or invites', async () => {
    const { admin, slug } = await newFirm();
    const lawyer = await join(admin, slug, 'LAWYER');
    const staff = await join(admin, slug, 'STAFF', 'Sade Staff');
    const invite = (
      await admin.post('/invites', { email: `${uniq('x')}@example.ng`, role: 'STAFF' })
    ).body;
    for (const { person } of [lawyer, staff]) {
      expect((await person.get('/members')).status).toBe(403);
      expect((await person.get('/invites')).status).toBe(403);
      expect(
        (await person.post('/invites', { email: `${uniq('x')}@example.ng`, role: 'ADMIN' })).status,
      ).toBe(403);
      expect((await person.post(`/invites/${invite.id}/resend`)).status).toBe(403);
      expect((await person.delete(`/invites/${invite.id}`)).status).toBe(403);
      expect(
        (await person.patch(`/members/${staff.membershipId}/role`, { role: 'ADMIN' })).status,
      ).toBe(403);
      expect((await person.get(`/members/${lawyer.membershipId}/removal`)).status).toBe(403);
      expect(
        (await person.post(`/members/${lawyer.membershipId}/remove`, { reassignments: [] })).status,
      ).toBe(403);
      expect((await person.post(`/members/${lawyer.membershipId}/reactivate`)).status).toBe(403);
    }
  });

  it("firm B's Admin can't see or touch firm A's members or invites", async () => {
    const a = await newFirm();
    const b = await newFirm();
    const lawyer = await join(a.admin, a.slug, 'LAWYER');
    const invite = (
      await a.admin.post('/invites', { email: `${uniq('x')}@example.ng`, role: 'STAFF' })
    ).body;

    // On B's own subdomain, A's ids don't exist.
    expect((await b.admin.delete(`/invites/${invite.id}`)).status).toBe(404);
    expect((await b.admin.post(`/invites/${invite.id}/resend`)).status).toBe(404);
    expect((await b.admin.get(`/members/${lawyer.membershipId}/removal`)).status).toBe(404);
    expect(
      (await b.admin.post(`/members/${lawyer.membershipId}/remove`, { reassignments: [] })).status,
    ).toBe(404);
    expect(
      (await b.admin.patch(`/members/${lawyer.membershipId}/role`, { role: 'ADMIN' })).status,
    ).toBe(404);
    const bMembers = (await b.admin.get('/members')).body.members;
    expect(bMembers).toHaveLength(1);
    expect((await b.admin.get('/invites')).body.invites).toHaveLength(0);

    // On A's subdomain, B has no access at all.
    const cross = await b.admin.forFirm(a.slug).get('/members');
    expect(cross.status).toBe(403);
    expect(cross.body.error.code).toBe('NO_FIRM_ACCESS');

    expect(await unscoped.invite.count({ where: { id: invite.id, cancelledAt: null } })).toBe(1);
    expect(
      (await unscoped.membership.findUniqueOrThrow({ where: { id: lawyer.membershipId } })).status,
    ).toBe('ACTIVE');
  });
});

describe('Members: roles, removal and reactivation', () => {
  it('role changes apply on the next request; the last Admin cannot step down', async () => {
    const { admin, slug } = await newFirm();
    const me = (await admin.get('/members')).body.members[0];
    const last = await admin.patch(`/members/${me.membershipId}/role`, { role: 'LAWYER' });
    expect(last.status).toBe(409);
    expect(last.body.error.code).toBe('LAST_ADMIN');

    const lawyer = await join(admin, slug, 'LAWYER');
    expect((await lawyer.person.get('/members')).status).toBe(403);
    expect(
      (await admin.patch(`/members/${lawyer.membershipId}/role`, { role: 'ADMIN' })).status,
    ).toBe(204);
    expect((await lawyer.person.get('/members')).status).toBe(200);
    // Now two Admins: the first may step down.
    expect((await admin.patch(`/members/${me.membershipId}/role`, { role: 'LAWYER' })).status).toBe(
      204,
    );
    expect((await admin.get('/members')).status).toBe(403);
  });

  it('removal needs every open case (and its upcoming hearings) handed over first', async () => {
    const { admin, slug, firm } = await newFirm();
    const adminId = (await admin.get('/members')).body.members[0].membershipId;
    const leaving = await join(admin, slug, 'LAWYER', 'Leaving Lawyer');
    const other = await join(admin, slug, 'LAWYER', 'Other Lawyer');

    const open = await makeCase(firm.id, [leaving.membershipId], { hearingInDays: 3 });
    const shared = await makeCase(firm.id, [leaving.membershipId, other.membershipId]);
    const closedPast = await makeCase(firm.id, [leaving.membershipId], {
      closed: true,
      hearingInDays: -10,
    });
    const closedFuture = await makeCase(firm.id, [leaving.membershipId], {
      closed: true,
      hearingInDays: 5,
    });

    const preview = await admin.get(`/members/${leaving.membershipId}/removal`);
    expect(preview.status).toBe(200);
    const ids = preview.body.cases.map((c: { id: string }) => c.id).sort();
    expect(ids).toEqual([open.id, shared.id, closedFuture.id].sort());
    expect(
      preview.body.cases.find((c: { id: string }) => c.id === open.id).upcomingHearings,
    ).toHaveLength(1);
    expect(
      preview.body.cases.find((c: { id: string }) => c.id === shared.id).otherAssignees[0].fullName,
    ).toBe('Other Lawyer');
    expect(
      preview.body.candidates.map((c: { membershipId: string }) => c.membershipId).sort(),
    ).toEqual([adminId, other.membershipId].sort());

    const none = await admin.post(`/members/${leaving.membershipId}/remove`, { reassignments: [] });
    expect(none.status).toBe(409);
    expect(none.body.error.code).toBe('REASSIGN_REQUIRED');
    const partial = await admin.post(`/members/${leaving.membershipId}/remove`, {
      reassignments: [{ caseId: open.id, toMembershipId: other.membershipId }],
    });
    expect(partial.body.error.code).toBe('REASSIGN_REQUIRED');
    const toSelf = await admin.post(`/members/${leaving.membershipId}/remove`, {
      reassignments: [open, shared, closedFuture].map((c) => ({
        caseId: c.id,
        toMembershipId: leaving.membershipId,
      })),
    });
    expect(toSelf.status).toBe(400);
    // Still active after the refusals.
    expect((await leaving.person.get('/firms/current')).status).toBe(200);

    const ok = await admin.post(`/members/${leaving.membershipId}/remove`, {
      reassignments: [
        { caseId: open.id, toMembershipId: other.membershipId },
        { caseId: shared.id, toMembershipId: other.membershipId },
        { caseId: closedFuture.id, toMembershipId: adminId },
      ],
    });
    expect(ok.status).toBe(204);

    const assigned = async (caseId: string) =>
      (await unscoped.caseAssignment.findMany({ where: { caseId } }))
        .map((a) => a.membershipId)
        .sort();
    expect(await assigned(open.id)).toEqual([other.membershipId]);
    expect(await assigned(shared.id)).toEqual([other.membershipId]);
    expect(await assigned(closedFuture.id)).toEqual([adminId]);
    expect(await assigned(closedPast.id)).toEqual([leaving.membershipId]); // history stays

    const m = await unscoped.membership.findUniqueOrThrow({ where: { id: leaving.membershipId } });
    expect(m.status).toBe('DEACTIVATED');
    expect(m.deactivatedAt).not.toBeNull();
    const adminUser = await unscoped.membership.findUniqueOrThrow({ where: { id: adminId } });
    expect(m.deactivatedById).toBe(adminUser.userId);
    // Nothing deleted.
    expect(await unscoped.user.count({ where: { email: leaving.email } })).toBe(1);
  });

  it('a removed member loses that firm only, and shows as "(former member)"', async () => {
    const a = await newFirm();
    const b = await newFirm();
    const person = await join(a.admin, a.slug, 'LAWYER', 'Kemi Two-Firms');
    await b.admin.post('/invites', { email: person.email, role: 'LAWYER' });
    await settle();
    await person.person
      .forFirm(undefined)
      .post('/invites/accept', { token: tokenFor(person.email) });

    expect(
      (await a.admin.post(`/members/${person.membershipId}/remove`, { reassignments: [] })).status,
    ).toBe(204);
    const lost = await person.person.forFirm(a.slug).get('/firms/current');
    expect(lost.status).toBe(403);
    expect(lost.body.error.code).toBe('NO_FIRM_ACCESS');
    expect((await person.person.forFirm(b.slug).get('/firms/current')).status).toBe(200);

    // They are told, by email, without any of the firm's data in it.
    await settle();
    const told = latest(person.email, 'members.removed');
    expect(told?.subject).toContain('You no longer have access to');
    expect(told?.text).toContain('Your Gaskiya account is still there');
    expect(told?.text).toContain('/login');

    const listed = (await a.admin.get('/members')).body.members.find(
      (m: { membershipId: string }) => m.membershipId === person.membershipId,
    );
    expect(listed).toMatchObject({
      status: 'DEACTIVATED',
      displayName: 'Kemi Two-Firms (former member)',
      deactivatedByName: 'Ada Admin',
    });
  });

  it('their notes, documents and hearings show them as "(former member)", then "(account closed)"', async () => {
    const { admin, slug, firm } = await newFirm();
    const p = await join(admin, slug, 'LAWYER', 'Femi Leaving');
    const kase = await makeCase(firm.id, [p.membershipId]);
    expect(
      (await p.person.post(`/cases/${kase.id}/notes`, { body: 'Filed the motion.' })).status,
    ).toBeLessThan(300);
    expect(
      (
        await p.person.upload(
          `/cases/${kase.id}/documents`,
          { docType: 'OTHER' },
          { name: 'memo.txt', data: Buffer.from('A short memo.') },
        )
      ).status,
    ).toBeLessThan(300);
    const past = new Date(Date.now() - 2 * 864e5).toISOString().slice(0, 10);
    const h = await p.person.post(`/cases/${kase.id}/hearings`, { date: past, purpose: 'MENTION' });
    expect(h.status).toBe(201);
    expect(
      (await p.person.post(`/hearings/${h.body.id}/outcome`, { outcome: 'Matter heard.' })).status,
    ).toBeLessThan(300);

    const names = async () => {
      const [n, d, hs] = await Promise.all([
        admin.get(`/cases/${kase.id}/notes`),
        admin.get(`/cases/${kase.id}/documents`),
        admin.get(`/cases/${kase.id}/hearings`),
      ]);
      const note = n.body.notes.find((x: { isSystem: boolean }) => !x.isSystem);
      return {
        note: note.authorName,
        doc: d.body.documents[0].uploadedByName,
        created: hs.body.hearings[0].createdByName,
        recorded: hs.body.hearings[0].recordedByName,
      };
    };
    expect(await names()).toEqual({
      note: 'Femi Leaving',
      doc: 'Femi Leaving',
      created: 'Femi Leaving',
      recorded: 'Femi Leaving',
    });

    await admin.post(`/members/${p.membershipId}/remove`, {
      reassignments: [
        {
          caseId: kase.id,
          toMembershipId: (
            await unscoped.membership.findFirstOrThrow({
              where: { firmId: firm.id, role: 'ADMIN' },
            })
          ).id,
        },
      ],
    });
    const former = 'Femi Leaving (former member)';
    expect(await names()).toEqual({ note: former, doc: former, created: former, recorded: former });

    await unscoped.user.update({ where: { email: p.email }, data: { status: 'CLOSED' } });
    const closed = 'Femi Leaving (account closed)';
    expect(await names()).toEqual({ note: closed, doc: closed, created: closed, recorded: closed });
  });

  it("deactivated members don't use a seat, and can be reactivated if there is room", async () => {
    const { admin, slug, firm } = await newFirm();
    const person = await join(admin, slug, 'LAWYER');
    expect((await admin.get('/members')).body.seats.used).toBe(2);
    await admin.post(`/members/${person.membershipId}/remove`, { reassignments: [] });
    expect((await admin.get('/members')).body.seats.used).toBe(1);

    for (let i = 0; i < 4; i++)
      await admin.post('/invites', { email: `${uniq('fill')}@example.ng`, role: 'STAFF' });
    const full = await admin.post(`/members/${person.membershipId}/reactivate`);
    expect(full.body.error.code).toBe('SEAT_LIMIT');

    const one = (await admin.get('/invites')).body.invites[0];
    await admin.delete(`/invites/${one.id}`);
    expect((await admin.post(`/members/${person.membershipId}/reactivate`)).status).toBe(204);
    // Removing signed them out of the firm: back in, they sign in to it again.
    const again = await person.person.get('/firms/current');
    expect(again.body.error.code).toBe('FIRM_SIGN_IN_REQUIRED');
    const signIn = await person.person.post('/auth/firm-sign-in', {
      firmId: firm.id,
      password: PASSWORD,
    });
    expect(signIn.status).toBe(200);
    expect((await person.person.get('/firms/current')).status).toBe(200);
    await settle();
    const back = latest(person.email, 'members.reactivated');
    expect(back?.subject).toContain('You have access to');
    expect(back?.text).toContain(`http://${slug}.`);
    // Reactivating someone already active sends nothing more.
    const before = email.outbox.length;
    expect((await admin.post(`/members/${person.membershipId}/reactivate`)).status).toBe(204);
    await settle();
    expect(email.outbox.length).toBe(before);
    const m = await unscoped.membership.findUniqueOrThrow({ where: { id: person.membershipId } });
    expect(m).toMatchObject({ status: 'ACTIVE', deactivatedAt: null, deactivatedById: null });
  });

  it('an Admin cannot remove themselves here (they use Leave)', async () => {
    const { admin } = await newFirm();
    const me = (await admin.get('/members')).body.members[0];
    expect(
      (await admin.post(`/members/${me.membershipId}/remove`, { reassignments: [] })).status,
    ).toBe(409);
  });
});

describe('Leaving a firm', () => {
  it('the last Admin cannot leave; a Lawyer can, and Admins hear about cases left with nobody', async () => {
    const { admin, slug, firm, adminEmail } = await newFirm();
    const solo = await admin.post('/members/leave');
    expect(solo.body.error.code).toBe('LAST_ADMIN');
    expect(solo.body.error.message).toMatch(/close your account/);

    const lawyer = await join(admin, slug, 'LAWYER', 'Tunde Leaves');
    const alone = await makeCase(firm.id, [lawyer.membershipId], { hearingInDays: 2 });
    await makeCase(firm.id, [
      lawyer.membershipId,
      (await admin.get('/members')).body.members[0].membershipId,
    ]);
    expect((await admin.post('/members/leave')).body.error.code).toBe('LAST_ADMIN');

    const left = await lawyer.person.post('/members/leave');
    expect(left.status).toBe(200);
    expect(left.body).toMatchObject({ next: 'no-firm', firm: null });
    expect((await lawyer.person.get('/firms/current')).status).toBe(403);
    expect(await unscoped.caseAssignment.count({ where: { caseId: alone.id } })).toBe(0);
    await settle();
    const notice = latest(adminEmail, 'members.cases-unassigned');
    expect(notice?.text).toContain(alone.title);
    expect(notice?.text.match(/^- /gm)).toHaveLength(1);
  });
});

describe('Closing an account', () => {
  it('needs the password, and is refused while they are the last Admin of a firm with others', async () => {
    const { admin, slug } = await newFirm();
    await join(admin, slug, 'LAWYER');
    expect((await admin.post('/me/close', { password: 'wrong password!!' })).status).toBe(400);
    const res = await admin.post('/me/close', { password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_ADMIN');
  });

  it('erases email, password and phone; keeps the name as "(account closed)"; the email can sign up again', async () => {
    const { admin, slug } = await newFirm();
    const person = await join(admin, slug, 'LAWYER', 'Ngozi Closes');
    const refresh = person.person.cookies.get('gsk_refresh')!;

    const closed = await person.person.post('/me/close', { password: PASSWORD });
    expect(closed.status).toBe(204);
    expect(person.person.cookies.size).toBe(0);

    const user = await unscoped.user.findFirstOrThrow({ where: { fullName: 'Ngozi Closes' } });
    expect(user).toMatchObject({ email: null, passwordHash: null, phone: null, status: 'CLOSED' });
    expect(user.closedAt).not.toBeNull();

    const stale = new Client(app);
    stale.cookies.set('gsk_refresh', refresh);
    expect((await stale.post('/auth/refresh')).status).toBe(401);
    const login = await new Client(app).post('/auth/login', {
      email: person.email,
      password: PASSWORD,
    });
    expect(login.body.error.message).toBe(LOGIN_ERROR_MESSAGE);

    const listed = (await admin.get('/members')).body.members.find(
      (m: { membershipId: string }) => m.membershipId === person.membershipId,
    );
    expect(listed).toMatchObject({
      displayName: 'Ngozi Closes (account closed)',
      email: null,
      accountClosed: true,
      status: 'DEACTIVATED',
    });
    expect((await admin.post(`/members/${person.membershipId}/reactivate`)).status).toBe(409);

    const s = uniq('again');
    const again = await new Client(app).post('/auth/signup', {
      type: 'SOLO',
      fullName: 'Ngozi New',
      email: person.email,
      password: PASSWORD,
      firmName: 'Ngozi New',
      slug: s,
      firmEmail: `${s}@example.ng`,
    });
    expect(again.status).toBe(200);
    expect(await unscoped.user.count({ where: { email: person.email } })).toBe(1);
  });

  it('a one-person firm: its only member may close the account; the firm stays', async () => {
    const { admin, firm } = await newFirm('SOLO');
    expect((await admin.post('/me/close', { password: PASSWORD })).status).toBe(204);
    expect(await unscoped.firm.count({ where: { id: firm.id } })).toBe(1);
    expect(await unscoped.membership.count({ where: { firmId: firm.id, status: 'ACTIVE' } })).toBe(
      0,
    );
  });
});
