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
const none = async (loc) => (await loc.count()) === 0;
try {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  admin.on('console', (m) => m.type() === 'error' && !/Failed to load resource|402/.test(m.text()) && errors.push(m.text()));
  await signupFirm(admin);
  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer', { width: 390, height: 844 });
  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Okonkwo Farms Ltd');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Okonkwo Farms Ltd' }).waitFor();
  const clientId = admin.url().split('/').pop();
  const caseId = await addCase(admin, { title: 'Okonkwo v. Lagos Bank', client: 'Okonkwo Farms Ltd', assign: ['Bayo Lawyer'] });
  const docs = admin.getByRole('region', { name: 'Documents' });
  writeFileSync(FILES + 'ro.txt', 'Letter.');
  await docs.getByLabel('Choose files to upload').setInputFiles(FILES + 'ro.txt');
  await docs.getByLabel('Document type for ro.txt').selectOption('OTHER');
  await docs.getByRole('button', { name: /^Upload/ }).click();
  await admin.getByText('Document uploaded').first().waitFor();
  // The client hasn't agreed to updates yet, so the client link card offers to edit the client.
  ok('before: the client link card offers "Edit the client"', await seen(admin.getByRole('link', { name: 'Edit the client' })));
  ok('before: Add hearing, upload and note box show', await seen(admin.getByRole('button', { name: 'Add hearing' })) && await seen(admin.getByLabel('New note')) && await seen(docs.getByRole('button', { name: 'Edit ro.txt' })));

  sql(`UPDATE firms SET trial_ends_at = now() - interval '1 minute' WHERE slug = '${slug}'`);

  await admin.goto(firmUrl(`/cases/${caseId}`));
  await admin.getByRole('heading', { name: 'Okonkwo v. Lagos Bank' }).waitFor();
  ok('banner says read-only', await seen(admin.getByText("Your firm's subscription has ended, so Gaskiya is read-only.")));
  await admin.getByRole('region', { name: 'Documents' }).getByText('ro.txt').waitFor();
  ok('case: no Edit or Move to trash', await none(admin.getByRole('link', { name: 'Edit', exact: true })) && await none(admin.getByRole('button', { name: 'Move to trash' })));
  ok('case: no Add hearing', await none(admin.getByRole('button', { name: 'Add hearing' })));
  ok('case: no note box', await none(admin.getByLabel('New note')));
  ok('case: no upload area', await none(docs.getByLabel('Choose files to upload')));
  ok('case: documents still open and download', await seen(docs.getByRole('button', { name: 'Download ro.txt' })));
  ok('case: no document edit or trash', await none(docs.getByRole('button', { name: 'Edit ro.txt' })) && await none(docs.getByRole('button', { name: /Move ro.txt to trash/ })));
  ok('case: assigned people not editable', await none(admin.getByRole('button', { name: /Change|Edit assigned/ })));
  ok('case: client link card has no "Edit the client"', await seen(admin.getByText('Record on the client that they agreed to receive updates first.')) && await none(admin.getByRole('link', { name: 'Edit the client' })));
  await admin.screenshot({ path: SHOTS + 'd12-4-readonly-case.png', fullPage: true });

  // An add or edit address opened directly: a notice in place of the form.
  for (const [path, heading, field] of [
    [`/clients/${clientId}/edit`, 'Edit client', 'Full name'],
    ['/clients/new', 'Add client', 'Full name'],
    [`/cases/${caseId}/edit`, 'Edit case', 'Title'],
    ['/cases/new', 'Add case', 'Title'],
    ['/invoices/new', 'New invoice', 'Client'],
  ]) {
    await admin.goto(firmUrl(path));
    await admin.getByRole('heading', { name: heading }).first().waitFor();
    ok(`${path}: read-only notice, no form`, await seen(admin.getByText(/is read-only because its subscription has ended/)) && await none(admin.getByLabel(field, { exact: true })));
  }
  await admin.screenshot({ path: SHOTS + 'd12-4b-readonly-edit-client.png' });

  await admin.goto(firmUrl('/cases'));
  await admin.getByRole('heading', { name: 'Cases' }).waitFor();
  ok('cases: no Add case', await none(admin.getByRole('link', { name: 'Add case' })));
  await admin.goto(firmUrl('/clients'));
  await admin.getByRole('heading', { name: 'Clients' }).waitFor();
  ok('clients: no Add client', await none(admin.getByRole('link', { name: 'Add client' })));
  await admin.getByRole('link', { name: /Okonkwo Farms Ltd/ }).first().click();
  await admin.getByRole('heading', { name: 'Okonkwo Farms Ltd' }).waitFor();
  ok('client: no Edit or Add case', await none(admin.getByRole('link', { name: 'Edit', exact: true })) && await none(admin.getByRole('link', { name: 'Add case' })));
  await admin.goto(firmUrl('/'));
  await admin.getByRole('heading', { name: /, Amaka$/ }).waitFor();
  ok('dashboard: no setup checklist or quick actions', await none(admin.getByRole('region', { name: 'Get your firm set up' })) && await none(admin.getByText('Quick actions')));
  await admin.goto(firmUrl('/settings/members'));
  await admin.getByText(/seats used/).first().waitFor();
  ok('members: no Invite tab', await none(admin.getByRole('tab', { name: /Invite/ })));
  await admin.goto(firmUrl('/settings/firm'));
  await admin.getByLabel('Firm name').waitFor();
  ok('firm settings: fields disabled', await admin.getByLabel('Firm name').isDisabled());
  await admin.goto(firmUrl('/settings/billing'));
  ok('billing: can still choose a plan', await seen(admin.getByRole('button', { name: /Choose|plan/i }).first()));
  await admin.goto(firmUrl('/settings/account'));
  ok('own account: still editable', await seen(admin.getByLabel('Full name')) && !(await admin.getByLabel('Full name').isDisabled()));

  await lawyer.goto(firmUrl(`/cases/${caseId}`));
  await lawyer.getByRole('heading', { name: 'Okonkwo v. Lagos Bank' }).waitFor();
  ok('lawyer (phone): banner asks an Admin', await seen(lawyer.getByText('Ask an Admin to choose a plan.')));
  ok('lawyer: no Add hearing or note box', await none(lawyer.getByRole('button', { name: 'Add hearing' })) && await none(lawyer.getByLabel('New note')));
  await lawyer.screenshot({ path: SHOTS + 'd12-5-readonly-phone.png', fullPage: true });
  ok('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: SHOTS + `d12r-crash-${i}.png`, fullPage: true }).catch(() => {});
  results.push(`CRASH ${e.stack?.split('\n').slice(0, 3).join(' ')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
}
