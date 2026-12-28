import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { PasswordsService } from '../../src/auth/passwords.service.js';
import { isKnownTestPassword, KNOWN_TEST_PASSWORDS } from '../../src/auth/test-passwords.js';
import { assertDevOrTest } from '../../src/config/dev-only.js';
import { assertNoTestPasswordAccounts } from '../../src/config/test-password-check.js';
import { configureApp } from '../../src/configure-app.js';
import { EmailService } from '../../src/notifications/email.service.js';
import { Client } from '../helpers/client.js';
import { resetDatabase, unscoped } from '../helpers/db.js';
import { firmHelpers, PASSWORD, uniq } from '../helpers/firms.js';

let app: INestApplication;
let h: ReturnType<typeof firmHelpers>;
let passwords: PasswordsService;
let email: EmailService;
const REAL = 'a real person chose this one';
const settle = () => new Promise((r) => setTimeout(r, 80));

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  h = firmHelpers(app);
  passwords = app.get(PasswordsService);
  email = app.get(EmailService);
  await resetDatabase();
});
afterAll(async () => {
  await app?.close();
});
afterEach(() => {
  passwords.refuseTestPasswords = false;
});

const signupBody = (password: string) => {
  const s = uniq('tp');
  return {
    type: 'SOLO' as const,
    fullName: 'Tola Test',
    email: `${s}@example.ng`,
    password,
    firmName: 'Tola Test',
    slug: s,
    firmEmail: `${s}@example.ng`,
  };
};

describe('Known test passwords (production safety)', () => {
  it('the helpers’ passwords are on the list', () => {
    expect(isKnownTestPassword(PASSWORD)).toBe(true);
    expect(KNOWN_TEST_PASSWORDS).toContain('blue harbour lantern 42');
    expect(isKnownTestPassword(REAL)).toBe(false);
  });

  it('outside production a test password is allowed and the account is flagged', async () => {
    const test = signupBody(PASSWORD);
    expect((await new Client(app).post('/auth/signup', test)).status).toBe(200);
    const real = signupBody(REAL);
    expect((await new Client(app).post('/auth/signup', real)).status).toBe(200);
    const flag = async (e: string) =>
      (await unscoped.user.findUniqueOrThrow({ where: { email: e } })).usesTestPassword;
    expect(await flag(test.email)).toBe(true);
    expect(await flag(real.email)).toBe(false);
  });

  it('in production every place a password is chosen refuses the test passwords', async () => {
    const { admin } = await h.newFirm();
    passwords.refuseTestPasswords = true;

    const body = signupBody(PASSWORD);
    const signup = await new Client(app).post('/auth/signup', body);
    expect(signup.status).toBe(400);
    expect(signup.body.error.fields.password[0]).toBe('Choose a different password.');
    expect(await unscoped.user.findUnique({ where: { email: body.email } })).toBeNull();

    const change = await admin.post('/me/password', {
      currentPassword: PASSWORD,
      newPassword: KNOWN_TEST_PASSWORDS[0],
    });
    expect(change.status).toBe(400);
    expect(change.body.error.fields.newPassword[0]).toBe('Choose a different password.');

    // Refused before the code is looked at, the same for every address.
    const reset = await new Client(app).post('/auth/password/reset', {
      email: 'nobody@example.ng',
      code: '123456',
      password: PASSWORD,
    });
    expect(reset.status).toBe(400);
    expect(reset.body.error.fields.password).toBeDefined();

    const to = `${uniq('inv')}@example.ng`;
    expect((await admin.post('/invites', { email: to, role: 'LAWYER' })).status).toBe(201);
    await settle();
    const token = [...email.outbox]
      .reverse()
      .find((m) => m.to === to && m.template === 'invites.invite')
      ?.text.match(/\/invite#([A-Za-z0-9_-]{43})/)?.[1];
    const person = new Client(app);
    const accept = await person.post('/invites/accept-new', {
      token,
      fullName: 'Kemi New',
      password: PASSWORD,
    });
    expect(accept.status).toBe(400);
    // The invite isn't used up: a different password still works.
    const ok = await person.post('/invites/accept-new', {
      token,
      fullName: 'Kemi New',
      password: REAL,
    });
    expect(ok.status).toBe(200);
    expect((await unscoped.user.findUniqueOrThrow({ where: { email: to } })).usesTestPassword).toBe(
      false,
    );
  });

  it('production refuses to start while an account is flagged, naming the override', async () => {
    await unscoped.user.updateMany({ data: { usesTestPassword: false } });
    await unscoped.operatorUser.updateMany({ data: { usesTestPassword: false } });
    await expect(
      assertNoTestPasswordAccounts(unscoped, { nodeEnv: 'production', allow: false }),
    ).resolves.toBeUndefined();

    const body = signupBody(PASSWORD);
    expect((await new Client(app).post('/auth/signup', body)).status).toBe(200);
    await expect(
      assertNoTestPasswordAccounts(unscoped, { nodeEnv: 'production', allow: false }),
    ).rejects.toThrow(/1 user account\(s\).*ALLOW_TEST_PASSWORD_ACCOUNTS=true/);
    // Emergency override: starts, loudly.
    await expect(
      assertNoTestPasswordAccounts(unscoped, { nodeEnv: 'production', allow: true }),
    ).resolves.toBeUndefined();
    // Only production checks.
    for (const nodeEnv of ['development', 'test', 'staging']) {
      await expect(
        assertNoTestPasswordAccounts(unscoped, { nodeEnv, allow: false }),
      ).resolves.toBeUndefined();
    }
  });

  it('test and demo data can only be created in development or test', () => {
    expect(() => assertDevOrTest('demo data', 'development')).not.toThrow();
    expect(() => assertDevOrTest('demo data', 'test')).not.toThrow();
    for (const nodeEnv of ['production', 'staging']) {
      expect(() => assertDevOrTest('demo data', nodeEnv)).toThrow(/Refusing to create demo data/);
    }
  });
});
