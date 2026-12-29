import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `tsl-${run}`;
const adminEmail = `admin-${run}@example.com`;
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
const firmUrl = (path = '/') => `http://${slug}.${HOST}${path}`;
const logSize = () => readFileSync(LOG, 'utf8').length;
async function fromLog(after, re) {
  for (let i = 0; i < 40; i++) {
    const m = [...readFileSync(LOG, 'utf8').slice(after).matchAll(re)].pop();
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`nothing matching ${re} in log`);
}
const seen = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true, () => false);
const noSideways = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

// ── TOTP, as an authenticator app computes it ──
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32(s) { let bits = 0, v = 0; const out = []; for (const c of s.replace(/\s/g, '')) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); }
function totp(secret, step) { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(step)); const h = createHmac('sha1', b32(secret)).update(b).digest(); const o = h[h.length - 1] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0'); }
const used = new Map();
/** A code the server hasn't seen yet for this key (waits for the next 30 s step if needed). */
async function freshCode(secret) {
  for (;;) {
    const now = Math.floor(Date.now() / 30000);
    const last = used.get(secret) ?? -1;
    const step = Math.max(now, last + 1);
    if (step <= now + 1) { used.set(secret, step); return totp(secret, step); }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

const browser = await launch();

async function setUp(page) {
  const key = (await page.getByTestId('two-step-key').textContent()).replace(/\s/g, '');
  await page.getByLabel('Code from the app').fill(await freshCode(key));
  await page.getByRole('button', { name: 'Turn on two-step login' }).click();
  await page.getByRole('list', { name: 'Backup codes' }).waitFor();
  const codes = await page.getByRole('list', { name: 'Backup codes' }).getByRole('listitem').allTextContents();
  return { key, codes };
}
async function logout(page) { await page.request.post(`${API}/auth/logout`); }
async function login(page, email) {
  await page.goto(`${WEB}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}
async function invite(page, email, role) {
  await page.goto(firmUrl('/settings/members'));
  await page.getByRole('tab', { name: 'Invite someone' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Role', { exact: true }).selectOption(role);
  const at = logSize();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await page.getByText(`Invite sent to ${email}`).first().waitFor();
  return fromLog(at, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const admin = await ctx.newPage();

  // ── Sign up: offered right after the email code, can be set up there ──
  await admin.goto(`${WEB}/signup`);
  await admin.getByRole('button', { name: /My firm/ }).click();
  await admin.getByLabel('Firm name').fill(`Two-step ${run}`);
  await admin.getByLabel('Web address').fill(slug);
  await admin.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await admin.getByLabel('Firm phone').fill('0803 123 4567');
  await admin.getByLabel('Full name').fill('Amaka Admin');
  await admin.getByLabel('Your email').fill(adminEmail);
  await admin.getByLabel('Password', { exact: true }).fill(password);
  let at = logSize();
  await admin.getByRole('button', { name: 'Create firm' }).click();
  await admin.waitForURL(/\/verify/);
  await admin.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await admin.getByRole('button', { name: 'Confirm' }).click();
  await admin.waitForURL(/\/two-step\/setup/);
  ok('after the email code: "Protect your account" with Skip', await seen(admin.getByRole('heading', { name: 'Protect your account' })) && await seen(admin.getByRole('button', { name: 'Skip for now' })));
  await admin.getByTestId('two-step-key').filter({ hasText: /[A-Z2-7]{4}/ }).waitFor();
  ok('QR code and typed-out key shown', await seen(admin.getByRole('img', { name: /QR code/ })));
  await admin.screenshot({ path: SHOTS + 'day10-setup.png', fullPage: true });
  const wrongAt = admin.getByLabel('Code from the app');
  await wrongAt.fill('000000');
  await admin.getByRole('button', { name: 'Turn on two-step login' }).click();
  ok('wrong first code is refused', await seen(admin.getByText("That code didn't work.")));
  const { key, codes } = await setUp(admin);
  ok('10 backup codes shown once', codes.length === 10 && codes.every((c) => /^[a-z0-9]{5}-[a-z0-9]{5}$/.test(c)), codes[0]);
  ok('Done waits for "I\'ve saved my backup codes"', await admin.getByRole('button', { name: 'Done' }).isDisabled());
  await admin.screenshot({ path: SHOTS + 'day10-codes.png', fullPage: true });
  await admin.getByLabel(/saved my backup codes/).check();
  await admin.getByRole('button', { name: 'Done' }).click();
  await admin.getByRole('heading', { name: /, Amaka$/ }).waitFor();
  ok('Done goes on to the dashboard', true);

  await admin.goto(firmUrl('/settings/account'));
  const card = admin.locator('section, div').filter({ has: admin.getByRole('heading', { name: 'Two-step login' }) }).last();
  ok('Settings shows two-step On, 10 of 10 codes', await seen(admin.getByText('10 of 10 backup codes left.')));

  // ── Login asks for the code; wrong then right ──
  await logout(admin);
  await login(admin, adminEmail);
  await admin.waitForURL(/\/two-step(\?|$)/);
  ok('login with the password goes to the code screen', await seen(admin.getByRole('heading', { name: 'Two-step login' })));
  await admin.screenshot({ path: SHOTS + 'day10-login-code.png' });
  await admin.getByLabel('Code from the app').fill('000000');
  await admin.getByRole('button', { name: 'Log in' }).click();
  ok('wrong code: "That code didn\'t work"', await seen(admin.getByText("That code didn't work.")));
  await admin.getByLabel('Code from the app').fill(await freshCode(key));
  await admin.getByRole('button', { name: 'Log in' }).click();
  ok('right code: into the firm', await seen(admin.getByRole('heading', { name: /, Amaka$/ })));

  // ── Backup code + trust this device ──
  await logout(admin);
  await login(admin, adminEmail);
  await admin.waitForURL(/\/two-step(\?|$)/);
  await admin.getByRole('button', { name: 'Lost your phone? Use a backup code' }).click();
  at = logSize();
  await admin.getByLabel('Backup code').fill(codes[0].toUpperCase());
  await admin.getByLabel(/ask again on this device/).check();
  await admin.getByRole('button', { name: 'Log in' }).click();
  ok('a backup code logs in', await seen(admin.getByRole('heading', { name: /, Amaka$/ })));
  ok('owner is emailed that a backup code was used', /backup code was used/i.test(readFileSync(LOG, 'utf8').slice(at)));
  await logout(admin);
  await login(admin, adminEmail);
  ok('trusted device: no code asked next time', await seen(admin.getByRole('heading', { name: /, Amaka$/ })));
  await admin.goto(firmUrl('/settings/account'));
  ok('9 backup codes left', await seen(admin.getByText('9 of 10 backup codes left.')));

  // ── Trusted devices list: forget this device ──
  await admin.goto(firmUrl('/settings/sessions'));
  const trustedList = admin.getByRole('list', { name: 'Trusted devices' });
  ok('sessions page lists this browser as trusted', await seen(trustedList.getByText('This device', { exact: true })));
  await admin.screenshot({ path: SHOTS + 'd10-trusted.png', fullPage: true });
  await trustedList.getByRole('button', { name: /^Forget .*\(this device\)$/ }).click();
  ok('forgetting it says so', await seen(admin.getByText('Device forgotten').first()));
  ok('the list is then empty', await seen(admin.getByText('No trusted devices. Every login asks for a code.')));
  await logout(admin);
  await login(admin, adminEmail);
  ok('after forgetting, login asks for the code again', await admin.waitForURL(/\/two-step(\?|$)/, { timeout: 8000 }).then(() => true, () => false));
  await admin.getByLabel('Backup code').isVisible().catch(() => false);
  await admin.getByRole('button', { name: 'Lost your phone? Use a backup code' }).click();
  await admin.getByLabel('Backup code').fill(codes[1]);
  await admin.getByRole('button', { name: 'Log in' }).click();
  await admin.getByRole('heading', { name: /, Amaka$/ }).waitFor();

  // ── A new member joining by invite is offered it and can skip ──
  const link = await invite(admin, `bola-${run}@example.com`, 'LAWYER');
  const lctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const lawyer = await lctx.newPage();
  await lawyer.goto(link);
  await lawyer.getByText('Set your name and a password to join.').waitFor();
  await lawyer.getByLabel('Full name').fill('Bola Lawyer');
  await lawyer.getByLabel('Password', { exact: true }).fill(password);
  await lawyer.getByRole('button', { name: 'Join the firm' }).click();
  await lawyer.waitForURL(/\/two-step\/setup/);
  ok('invite: offered after joining', await seen(lawyer.getByRole('button', { name: 'Skip for now' })));
  await lawyer.getByRole('button', { name: 'Skip for now' }).click();
  ok('Skip goes straight to the dashboard', await seen(lawyer.getByRole('heading', { name: /, Bola$/ })));

  // ── Admin requires it for the firm ──
  await admin.goto(firmUrl('/settings/firm'));
  await admin.getByRole('button', { name: 'Require two-step login' }).click();
  ok('Admin requires it', await seen(admin.getByRole('button', { name: 'Make it optional' })));
  await lawyer.reload();
  ok('member without it sees the firm requires it, and nothing else', await seen(lawyer.getByRole('heading', { name: 'Set up two-step login' })) && await seen(lawyer.getByText(`Two-step ${run} requires two-step login. Set it up to continue.`)));
  await lawyer.screenshot({ path: SHOTS + 'day10-required.png', fullPage: true });
  await lawyer.getByTestId('two-step-key').filter({ hasText: /[A-Z2-7]{4}/ }).waitFor();
  await setUp(lawyer);
  await lawyer.getByLabel(/saved my backup codes/).check();
  await lawyer.getByRole('button', { name: 'Done' }).click();
  ok('after setting it up the member is in', await seen(lawyer.getByRole('heading', { name: /, Bola$/ })));
  await lawyer.goto(firmUrl('/settings/account'));
  ok("member can't turn it off while the firm requires it", await seen(lawyer.getByText(/requires it, so it can.t be turned off/)) && (await lawyer.getByRole('button', { name: 'Turn off' }).count()) === 0);

  // ── Admin resets a member who lost their phone ──
  await admin.goto(firmUrl('/settings/members'));
  const row = admin.getByRole('listitem').filter({ hasText: 'Bola Lawyer' });
  ok('Members shows two-step on for the lawyer', await seen(row.getByText('Two-step login: on')));
  at = logSize();
  await row.getByRole('button', { name: 'Reset two-step' }).click();
  await admin.getByRole('alertdialog').or(admin.getByRole('dialog')).getByRole('button', { name: 'Reset two-step login' }).click();
  ok('after reset the row shows off', await seen(row.getByText('Two-step login: off')));
  ok('the member is emailed about the reset', /two-step login was reset/i.test(readFileSync(LOG, 'utf8').slice(at)));
  await lawyer.goto(firmUrl('/'));
  ok('firm still requires it, so the member sets it up again', await seen(lawyer.getByRole('heading', { name: 'Set up two-step login' })));

  // ── Optional again, and the Admin turns theirs off ──
  await admin.goto(firmUrl('/settings/firm'));
  await admin.getByRole('button', { name: 'Make it optional' }).click();
  ok('Admin makes it optional', await seen(admin.getByRole('button', { name: 'Require two-step login' })));
  await admin.goto(firmUrl('/settings/account'));
  await admin.getByRole('button', { name: 'Turn off' }).click();
  const dlg = admin.getByRole('dialog');
  await dlg.getByLabel('Password', { exact: true }).fill(password);
  await dlg.getByLabel('Code from your app').fill(await freshCode(key));
  await dlg.getByRole('button', { name: 'Turn off two-step login' }).click();
  ok('turned off in settings', await seen(admin.getByRole('button', { name: 'Turn on two-step login' })));
  await logout(admin);
  await login(admin, adminEmail);
  ok('then login needs only the password', await seen(admin.getByRole('heading', { name: /, Amaka$/ })));

  // ── Phone ──
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const p = await phone.newPage();
  const link2 = await invite(admin, `chi-${run}@example.com`, 'STAFF');
  await p.goto(link2);
  await p.getByLabel('Full name').fill('Chi Staff');
  await p.getByLabel('Password', { exact: true }).fill(password);
  await p.getByRole('button', { name: 'Join the firm' }).click();
  await p.waitForURL(/\/two-step\/setup/);
  await p.getByTestId('two-step-key').filter({ hasText: /[A-Z2-7]{4}/ }).waitFor();
  ok('phone: setup fits (no sideways scroll)', await noSideways(p));
  await p.screenshot({ path: SHOTS + 'day10-phone-setup.png', fullPage: true });
  const chi = await setUp(p);
  ok('phone: backup codes fit', await noSideways(p));
  await p.getByLabel(/saved my backup codes/).check();
  await p.getByRole('button', { name: 'Done' }).click();
  await p.getByRole('heading', { name: /, Chi$/ }).waitFor();
  await logout(p);
  await login(p, `chi-${run}@example.com`);
  await p.waitForURL(/\/two-step(\?|$)/);
  ok('phone: code screen fits', await noSideways(p));
  await p.screenshot({ path: SHOTS + 'day10-phone-code.png' });
  await p.getByLabel('Code from the app').fill(await freshCode(chi.key));
  await p.getByRole('button', { name: 'Log in' }).click();
  ok('phone: logs in with the code', await seen(p.getByRole('heading', { name: /, Chi$/ })));
  await p.goto(firmUrl('/settings/account'));
  ok('phone: settings card fits', await noSideways(p) && await seen(p.getByText('10 of 10 backup codes left.')));
  void card;
} catch (e) {
  results.push(`CRASH ${e.stack?.split("\n").slice(0, 4).join(" ")}`); for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: SHOTS + `d10-crash-${i}.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length} pass, ${results.filter((r) => !r.startsWith('PASS')).length} fail`);
}
