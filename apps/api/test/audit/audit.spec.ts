import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/configure-app.js';
import { RedisService } from '../../src/redis/redis.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD, uniq } from '../helpers/firms.js';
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

const settle = () => new Promise((r) => setTimeout(r, 80));
const entries = (where: object) =>
  unscoped.auditLog.findMany({ where, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
/** Polls until `count` is above 0 (background writes), for up to 5 seconds. */
async function until(count: () => Promise<number>) {
  for (let i = 0; i < 100; i++) {
    if ((await count()) > 0) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the background write never arrived');
}

describe('audit log recording', () => {
  it('records firm work with who, where and what changed, never the client text', async () => {
    const a = await h.newFirm();
    const b = await h.newFirm();
    const user = await unscoped.user.findUniqueOrThrow({ where: { email: a.adminEmail } });

    expect((await entries({ firmId: a.firm.id, action: 'firm.created' })).length).toBe(1);

    const secretName = `Chief ${uniq('Secret')}`;
    const client = await a.admin.post('/clients', { type: 'INDIVIDUAL', name: secretName });
    expect(client.status).toBe(201);
    await a.admin.put(`/clients/${client.body.id}`, {
      type: 'INDIVIDUAL',
      name: `${secretName} Jnr`,
    });
    const kase = await a.admin.post('/cases', {
      title: 'Very private v State',
      caseType: 'CIVIL',
      clientId: client.body.id,
    });
    expect(kase.status).toBe(201);
    await a.admin.put(`/cases/${kase.body.id}`, {
      title: 'Very private v State',
      caseType: 'CIVIL',
      clientId: client.body.id,
      status: 'CLOSED',
    });
    const note = await a.admin.post(`/cases/${kase.body.id}/notes`, {
      body: 'The client admitted everything.',
    });
    await a.admin.put(`/notes/${note.body.id}`, { body: 'Edited.' });
    const date = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    const hearing = await a.admin.post(`/cases/${kase.body.id}/hearings`, {
      date,
      purpose: 'MENTION',
    });
    expect(hearing.status).toBe(201);
    expect((await a.admin.post(`/hearings/${hearing.body.id}/cancel`, {})).status).toBe(200);
    expect((await a.admin.delete(`/cases/${kase.body.id}`)).status).toBe(204);
    expect((await a.admin.post(`/trash/cases/${kase.body.id}/restore`)).status).toBe(204);

    const rows = await entries({ firmId: a.firm.id });
    const actions = rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'client.created',
        'client.updated',
        'case.created',
        'case.updated',
        'note.created',
        'note.edited',
        'hearing.created',
        'hearing.cancelled',
        'case.trashed',
        'case.restored',
      ]),
    );
    const updated = rows.find((r) => r.action === 'case.updated')!;
    expect(updated.changes).toMatchObject({
      fields: ['status'],
      status: { from: 'ACTIVE', to: 'CLOSED' },
    });
    expect(rows.find((r) => r.action === 'client.updated')!.changes).toEqual({ fields: ['name'] });
    for (const r of rows.filter((r) => r.action !== 'firm.created')) {
      expect(r.userId).toBe(user.id);
      expect(r.userName).toBe('Ada Admin');
      expect(r.ip).toBe(a.admin.ip);
    }
    const all = JSON.stringify(rows);
    expect(all).not.toContain('Secret');
    expect(all).not.toContain('admitted');
    expect(all).not.toContain('Very private');

    // Firm B's log has none of it (only its own creation and its Admin signing in).
    expect(
      (await entries({ firmId: b.firm.id })).filter(
        (r) => !['firm.created', 'firm.signed_in'].includes(r.action),
      ),
    ).toEqual([]);
  });

  it('records members and invites, including the person accepting', async () => {
    const a = await h.newFirm();
    const lawyer = await h.join(a.admin, a.slug, 'LAWYER', 'Bola Lawyer');
    expect(
      (await a.admin.patch(`/members/${lawyer.membershipId}/role`, { role: 'STAFF' })).status,
    ).toBe(204);

    const rows = await entries({ firmId: a.firm.id });
    expect(rows.find((r) => r.action === 'invite.created')!.changes).toEqual({ role: 'LAWYER' });
    const accepted = rows.find((r) => r.action === 'invite.accepted')!;
    expect(accepted.userName).toBe('Bola Lawyer');
    expect(accepted.changes).toMatchObject({ membershipId: lawyer.membershipId, newAccount: true });
    expect(rows.find((r) => r.action === 'member.role_changed')!.changes).toEqual({
      role: { from: 'LAWYER', to: 'STAFF' },
    });
    // No invite email address or token is written.
    expect(JSON.stringify(rows)).not.toContain(lawyer.email);
  });

  it('records sign-ins, failures for real accounts only, password changes and sign-out', async () => {
    const a = await h.newFirm();
    const user = await unscoped.user.findUniqueOrThrow({ where: { email: a.adminEmail } });

    const c = new Client(app);
    expect(
      (await c.post('/auth/login', { email: a.adminEmail, password: 'wrong one!!' })).status,
    ).toBe(401);
    // That failure is written in the background (so the response's timing never says whether an
    // account exists): wait for it before counting, or a busy full run counts it afterwards.
    await until(() =>
      unscoped.auditLog.count({ where: { action: 'account.sign_in_failed', userId: user.id } }),
    );
    const before = await unscoped.auditLog.count({ where: { action: 'account.sign_in_failed' } });
    expect(
      (await c.post('/auth/login', { email: `${uniq('nobody')}@example.ng`, password: PASSWORD }))
        .status,
    ).toBe(401);
    expect((await c.post('/auth/login', { email: a.adminEmail, password: PASSWORD })).status).toBe(
      200,
    );
    expect(
      (
        await c.post('/me/password', {
          currentPassword: PASSWORD,
          newPassword: 'a fresh long password 9',
        })
      ).status,
    ).toBe(204);
    expect((await c.post('/auth/logout')).status).toBe(204);
    await settle();

    // The unknown address added nothing.
    expect(await unscoped.auditLog.count({ where: { action: 'account.sign_in_failed' } })).toBe(
      before,
    );
    const rows = await entries({ userId: user.id, firmId: null });
    expect(rows.map((r) => r.action)).toEqual([
      'account.sign_in_failed',
      'account.signed_in',
      'account.password_changed',
      'account.signed_out',
    ]);
    expect(rows.every((r) => r.ip === c.ip)).toBe(true);
    expect(JSON.stringify(rows)).not.toMatch(/password 9|wrong one|correct horse/);
  });

  it('cannot be changed or deleted once written', async () => {
    const row = await unscoped.auditLog.findFirstOrThrow({ where: { action: 'client.created' } });
    await expect(
      unscoped.auditLog.update({ where: { id: row.id }, data: { action: 'x' } }),
    ).rejects.toThrow(/insert-only/);
    await expect(unscoped.auditLog.delete({ where: { id: row.id } })).rejects.toThrow(
      /insert-only/,
    );
  });
});
