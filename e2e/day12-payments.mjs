import { readFileSync, writeFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, FILES, sql, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `court-${run}`;
const adminEmail = `admin-${run}@example.com`;
const lawyerEmail = `lawyer-${run}@example.com`;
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
  await d.getByRole('button', { name: 'Add hearing' }).click();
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
  await admin.goto(firmUrl('/settings/billing'));
  const pay = admin.getByRole('region', { name: 'Payments' });
  ok('a new firm: "No payments yet."', await seen(pay.getByText('No payments yet.'), 15000));
  const firmId = sql(`select id from firms where slug='${slug}'`);
  sql(`insert into subscription_payments (id, firm_id, key, kind, plan, interval, amount_kobo, reference, card_brand, card_last4, paid_by_name, paid_at) values
    (gen_random_uuid(), '${firmId}', 'gsk_co_test1', 'NEW_PLAN', 'FIRM', 'MONTHLY', 4500000, 'gsk_co_test1', 'visa', '4081', 'Amaka Admin', now() - interval '40 days'),
    (gen_random_uuid(), '${firmId}', 'renewal:x', 'RENEWAL', 'FIRM', 'MONTHLY', 4500000, null, 'visa', '4081', null, now() - interval '10 days')`);
  await admin.reload();
  const items = pay.getByRole('list', { name: 'Payments' }).getByRole('listitem');
  await items.first().waitFor();
  ok('two payments, newest first', (await items.count()) === 2 && (await items.first().innerText()).includes('Renewal'));
  const first = await items.nth(1).innerText();
  ok('amount, card, who and reference shown', first.includes('₦45,000') && first.includes('Visa ending 4081') && first.includes('by Amaka Admin') && first.includes('Ref gsk_co_test1'), first.replace(/\n/g, ' | '));
  await pay.scrollIntoViewIfNeeded();
  await admin.screenshot({ path: SHOTS + 'd12-8-payments.png' });
  await admin.setViewportSize({ width: 390, height: 844 });
  await pay.scrollIntoViewIfNeeded();
  ok('phone: no sideways scroll', await noSideways(admin));
  await admin.screenshot({ path: SHOTS + 'd12-9-payments-phone.png' });
  ok('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  results.push(`CRASH ${e.stack?.split('\n').slice(0, 3).join(' ')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
}
