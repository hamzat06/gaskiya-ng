import type { INestApplication } from '@nestjs/common';
import { expect } from 'vitest';
import { assertDevOrTest } from '../../src/config/dev-only.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { Client } from './client.js';
import { unscoped } from './db.js';

export const PASSWORD = 'correct horse battery';
let n = 0;
export const uniq = (label: string) => `${label}${Date.now() % 1_000_000}${++n}`;
const settle = () => new Promise((r) => setTimeout(r, 60));

/** Sign-up and invite helpers over the real HTTP API, for feature specs. */
export function firmHelpers(app: INestApplication) {
  assertDevOrTest('test firms and accounts');
  const email = app.get(EmailService);
  const latest = (to: string, template: string) =>
    [...email.outbox].reverse().find((m) => m.to === to && m.template === template);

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
    expect((await admin.post('/auth/signup', body)).status).toBe(200);
    await settle();
    const code = latest(body.email, 'auth.verify-email')?.text.match(/\b(\d{6})\b/)?.[1];
    expect((await admin.post('/auth/verify-email', { code })).status).toBe(200);
    admin.forFirm(s);
    const firm = await unscoped.firm.findUniqueOrThrow({ where: { slug: s } });
    const membership = await unscoped.membership.findFirstOrThrow({
      where: { firmId: firm.id, user: { email: body.email } },
    });
    return { admin, slug: s, firm, adminEmail: body.email, adminMembershipId: membership.id };
  }

  /** Invites a new person with `role`; returns their client on the firm and membership id. */
  async function join(
    admin: Client,
    slug: string,
    role: 'LAWYER' | 'STAFF' | 'ADMIN',
    name = 'Bola Lawyer',
  ) {
    const to = `${uniq('person')}@example.ng`;
    expect((await admin.post('/invites', { email: to, role })).status).toBe(201);
    await settle();
    const token = latest(to, 'invites.invite')?.text.match(/\/invite#([A-Za-z0-9_-]{43})/)?.[1];
    const person = new Client(app);
    const res = await person.post('/invites/accept-new', {
      token,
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

  return { newFirm, join };
}
