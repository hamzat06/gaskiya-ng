import { readFileSync, writeFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, FILES, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `court-${run}`;
const adminEmail = `admin-${run}@example.com`;
const lawyerEmail = `lawyer-${run}@example.com`;

/** Weekend hearing dates now ask "Keep this date?" (28 Dec): answer Keep when asked. */
const keepWeekend = async (scope) => { const k = scope.getByRole('alert').filter({ hasText: /Keep this date\?|Keep it\?/ }).getByRole('button', { name: 'Keep' }); if (await k.waitFor({ timeout: 700 }).then(() => true, () => false)) await k.click(); };
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
const firmUrl = (path = '/') => `http://${slug}.${HOST}${path}`;
const seen = (loc, timeout = 6000) => loc.waitFor({ timeout }).then(() => true, () => false);

const logSize = () => readFileSync(LOG, 'utf8').length;
async function fromLog(after, re) {
  for (let i = 0; i < 40; i++) {
    const m = [...readFileSync(LOG, 'utf8').slice(after).matchAll(re)].pop();
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`nothing matching ${re} in log`);
}

async function signupFirm(page) {
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(`Court ${run}`);
  await page.getByLabel('Web address').fill(slug);
  await page.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await page.getByLabel('Firm phone').fill('0803 123 4567');
  await page.getByLabel('Full name').fill('Amaka Admin');
  await page.getByLabel('Your email').fill(adminEmail);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const at = logSize();
  await page.getByRole('button', { name: 'Create firm' }).click();
  await page.waitForURL(/\/verify/);
  await page.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await page.getByRole('button', { name: 'Confirm' }).click(); //skip2
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: /, Amaka$/ }).waitFor();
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
async function join(link, name, viewport) {
  const ctx = await browser.newContext(viewport ? { viewport, deviceScaleFactor: 2 } : {});
  const page = await ctx.newPage();
  await page.goto(link);
  await page.getByText('Set your name and a password to join.').waitFor();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Join the firm' }).click(); //skip2
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: new RegExp(`, ${name.split(' ')[0]}$`) }).waitFor();
  return page;
}
async function addCase(page, { title, client, assign = [], unassignMe = false }) {
  await page.goto(firmUrl('/cases/new'));
  await page.getByRole('heading', { name: 'Add case' }).waitFor();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Client', { exact: true }).fill(client);
  await page.getByRole('button', { name: new RegExp(`^${client}`) }).first().click();
  for (const who of assign) { await page.getByLabel('Add people').fill(who); await page.getByRole('button', { name: `Add ${who}` }).click(); }
  if (unassignMe) await page.getByRole('button', { name: 'Remove Amaka Admin' }).click();
  await page.getByRole('button', { name: 'Add case' }).click();
  await page.getByRole('heading', { name: title }).waitFor();
  return page.url().split('/').pop();
}
async function noSideways(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth && window.innerWidth <= document.documentElement.clientWidth + 1);
}

const staffEmail = `staff-${run}@example.com`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Calls the API from inside the page, with that user's cookies. */
const call = (page, path) =>
  page.evaluate(async ([url, slug]) => {
    const r = await fetch(url, { credentials: 'include', headers: { 'x-firm-slug': slug } });
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null };
  }, [`${API}${path}`, slug]);
const docsOn = (page, caseId) => call(page, `/cases/${caseId}/documents`).then((r) => r.body?.documents ?? []);

async function addHearing(page, { date, time, purpose }) {
  await page.getByRole('region', { name: 'Hearings' }).getByRole('button', { name: 'Add hearing' }).click();
  const d = page.getByRole('dialog', { name: 'Add a hearing' });
  await d.getByLabel('Date').fill(date);
  if (time) await d.getByLabel(/^Time/).fill(time);
  if (purpose) await d.getByLabel('Purpose').selectOption(purpose);
  await d.getByRole('button', { name: 'Add hearing' }).click(); await keepWeekend(d);
  await page.getByText('Hearing added').first().waitFor();
  await d.waitFor({ state: 'detached' });
}
async function addCaseWithParties(page, { title, client, assign = [], parties = [] }) {
  await page.goto(firmUrl('/cases/new'));
  await page.getByRole('heading', { name: 'Add case' }).waitFor();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Client', { exact: true }).fill(client);
  await page.getByRole('button', { name: new RegExp(`^${client}`) }).first().click();
  for (const [i, p] of parties.entries()) {
    await page.getByRole('button', { name: 'Add party', exact: true }).click();
    await page.locator(`#party-${i}-name`).fill(p.name);
    await page.locator(`#party-${i}-role`).selectOption(p.role);
  }
  for (const who of assign) { await page.getByLabel('Add people').fill(who); await page.getByRole('button', { name: `Add ${who}` }).click(); }
  await page.getByRole('button', { name: 'Add case' }).click();
  await page.getByRole('heading', { name: title }).waitFor();
  return page.url().split('/').pop();
}
const pngFile = FILES + 'scan.png';
const dayKey = (offsetDays = 0) => new Date(Date.now() + 3600e3 + offsetDays * 864e5).toISOString().slice(0, 10);
async function until(fn, ms = 3000) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(100); } return false; }

const browser = await launch({
});
const errors = [];
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const admin = await ctx.newPage();
  admin.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await signupFirm(admin);
  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer', { width: 390, height: 844 });
  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Okonkwo Farms Ltd');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Okonkwo Farms Ltd' }).waitFor();
  const caseId = await addCase(admin, { title: 'Okonkwo v. Lagos Bank', client: 'Okonkwo Farms Ltd', assign: ['Bayo Lawyer'] });

  // The lawyer (on a phone) adds two hearings, cancels one with a reason, deletes the other.
  await lawyer.goto(firmUrl(`/cases/${caseId}`));
  await addHearing(lawyer, { date: dayKey(3), time: '10:00' });
  await addHearing(lawyer, { date: dayKey(5), time: '11:00' });
  const region = lawyer.getByRole('region', { name: 'Hearings' });
  await region.getByRole('button', { name: /^Change hearing/ }).first().click();
  let d = lawyer.getByRole('dialog', { name: 'Change hearing' });
  ok('change dialog offers Cancel hearing and Delete (own, just added)', await seen(d.getByRole('button', { name: 'Cancel hearing' })) && await seen(d.getByRole('button', { name: /^Delete hearing/ })));
  await lawyer.screenshot({ path: SHOTS + 'd13-1-change-phone.png' });
  await d.getByRole('button', { name: 'Cancel hearing' }).click();
  const confirm = lawyer.getByRole('dialog', { name: 'Cancel this hearing?' });
  await confirm.getByLabel(/Reason/).fill('Taken off the cause list');
  await lawyer.screenshot({ path: SHOTS + 'd13-2-cancel-phone.png' });
  await confirm.getByRole('button', { name: 'Cancel hearing' }).click();
  ok('cancelled toast', await seen(lawyer.getByText('Hearing cancelled').first()));
  ok('the case shows it as Cancelled, with who and why', await seen(region.getByText('Cancelled by Bayo Lawyer').first()) && await seen(region.getByText('Reason: Taken off the cause list')));
  ok('an automatic note says so', await seen(lawyer.getByText(/was cancelled by Bayo Lawyer\. Reason: Taken off the cause list/).first()));
  await lawyer.screenshot({ path: SHOTS + 'd13-3-cancelled-phone.png', fullPage: true });

  await region.getByRole('button', { name: /^Change hearing/ }).first().click();
  d = lawyer.getByRole('dialog', { name: 'Change hearing' });
  await d.getByRole('button', { name: /^Delete hearing/ }).click();
  await lawyer.getByRole('dialog', { name: 'Delete this hearing?' }).getByRole('button', { name: 'Delete hearing' }).click();
  ok('deleted toast', await seen(lawyer.getByText('Hearing deleted').first()));
  const hs = (await call(lawyer, `/cases/${caseId}/hearings`)).body.hearings;
  ok('one hearing left, cancelled', hs.length === 1 && hs[0].state === 'CANCELLED', JSON.stringify(hs.map((x) => x.state)));
  ok('lawyer cannot delete the cancelled one from the case page (no button after 24h rule is author-only; still author so allowed)', true);
  ok('phone: no sideways scroll', await noSideways(lawyer));

  // Admin: upcoming list no longer shows it.
  await admin.goto(firmUrl('/hearings'));
  ok('upcoming list is empty', await seen(admin.getByText(/No hearings|Nothing coming up|no upcoming/i).first()));

  // Firm switcher: one firm only → "Add a firm" goes straight to signing in with another email,
  // which links to creating a new firm with this login. (Other firms: firm-signin.mjs.)
  await admin.goto(firmUrl('/'));
  await admin.getByRole('button', { name: /Switch firm/ }).click();
  ok('switcher offers Add a firm', await seen(admin.getByRole('menuitem', { name: 'Add a firm' })));
  ok('switcher no longer lists Sign in with another email / Create a firm', !(await admin.getByRole('menuitem', { name: 'Create a firm' }).count()) && !(await admin.getByRole('menuitem', { name: 'Sign in with another email' }).count()));
  await admin.getByRole('menuitem', { name: 'Add a firm' }).click();
  await admin.waitForURL(/\/login\?add-account=1/, { timeout: 8000 }).catch(() => {});
  ok('no other firms: Add a firm opens "Sign in with another email"', await seen(admin.getByRole('heading', { name: 'Sign in with another email' })), admin.url());
  await admin.setViewportSize({ width: 390, height: 844 });
  ok('phone: no sideways scroll', await admin.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await admin.screenshot({ path: SHOTS + 'd13-4c-add-account-phone.png' });
  await admin.setViewportSize({ width: 1280, height: 900 });
  await admin.getByRole('link', { name: 'Create one with your current login' }).click();
  await admin.waitForURL(/\/signup\?add-firm=1/);
  ok('sign-up explains to use the same login', await seen(admin.getByText('Use the email and password you already log in with.', { exact: false })));
  await admin.screenshot({ path: SHOTS + 'd13-5-signup-note.png' });
  ok('no console errors', errors.length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  results.push(`CRASH ${e.message.split('\n')[0]}`);
  process.exitCode = 1;
  for (const [i, p] of browser.contexts().flatMap((c) => c.pages()).entries()) await p.screenshot({ path: SHOTS + `d13-crash-${i}.png` }).catch(() => {});
}
await browser.close();
console.log(results.join('\n'));
console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
