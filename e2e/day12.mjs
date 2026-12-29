import { readFileSync, writeFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, FILES, launch } from './lib/stack.mjs';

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
const SCAN = process.env.SCAN === '1';
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const errors = [];
try {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  admin.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await signupFirm(admin);
  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer', { width: 390, height: 844 });
  const staff = await join(await invite(admin, staffEmail, 'STAFF'), 'Sade Staff');
  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Okonkwo Farms Ltd');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Okonkwo Farms Ltd' }).waitFor();
  const caseId = await addCase(admin, { title: 'Okonkwo v. Lagos Bank', client: 'Okonkwo Farms Ltd', assign: ['Bayo Lawyer', 'Sade Staff'] });

  // Several files at once: at most 3 in flight.
  const names = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt'];
  for (const n of names) writeFileSync(FILES + n, `Exhibit ${n}: ${'statement of account '.repeat(4000)}`);
  let inFlight = 0, peak = 0;
  admin.on('request', (r) => { if (r.method() === 'POST' && r.url().endsWith('/documents')) peak = Math.max(peak, ++inFlight); });
  const done = (r) => { if (r.request().method() === 'POST' && r.url().endsWith('/documents')) inFlight--; };
  admin.on('response', done);
  const docs = admin.getByRole('region', { name: 'Documents' });
  await docs.getByLabel('Choose files to upload').setInputFiles(names.map((n) => FILES + n));
  for (const n of names) await docs.getByLabel(`Document type for ${n}`).selectOption('EVIDENCE');
  await docs.getByRole('button', { name: 'Upload 5' }).click();
  ok('five files upload together', await seen(admin.getByText('5 documents uploaded').first(), 15000));
  ok('no more than 3 at a time, and more than 1', peak > 1 && peak <= 3, `peak ${peak}`);
  const list = docs.getByRole('list', { name: 'Case documents' });
  ok('all five are listed', (await list.getByRole('listitem').count()) === 5);

  // Rename and change type (Admin).
  await list.getByRole('button', { name: 'Edit a.txt' }).click();
  const dlg = admin.getByRole('dialog', { name: 'Edit document' });
  ok('the dialog shows the name without its extension', (await dlg.getByLabel('Name').inputValue()) === 'a' && await seen(dlg.getByText('The file type stays .txt.')));
  await dlg.getByLabel('Name').fill('Bank statement / 2026');
  await dlg.getByRole('button', { name: 'Save' }).click();
  ok('a slash in the name is refused, in words', await seen(dlg.getByText('Leave out / \\ : * ? " < > |')));
  await dlg.getByLabel('Name').fill('Bank statement 2026');
  await dlg.getByLabel('Document type').selectOption('CORRESPONDENCE');
  await admin.screenshot({ path: SHOTS + 'd12-1-edit.png' });
  await dlg.getByRole('button', { name: 'Save' }).click();
  await admin.getByText('Document updated').first().waitFor();
  const row = list.getByRole('listitem').filter({ hasText: 'Bank statement 2026.txt' });
  ok('the new name keeps its extension', await seen(row));
  ok('the new type shows', await seen(row.getByText('Correspondence')));

  // Lawyer uploads one: can edit their own, not the Admin's.
  await lawyer.goto(firmUrl(`/cases/${caseId}`));
  const ldocs = lawyer.getByRole('region', { name: 'Documents' });
  writeFileSync(FILES + 'note.txt', 'Court notes from mention.');
  await ldocs.getByLabel('Choose files to upload').setInputFiles(FILES + 'note.txt');
  await ldocs.getByLabel('Document type for note.txt').selectOption('OTHER');
  await ldocs.getByRole('button', { name: /^Upload/ }).click();
  await lawyer.getByText('Document uploaded').first().waitFor();
  const llist = ldocs.getByRole('list', { name: 'Case documents' });
  ok('lawyer can edit their own upload', await seen(llist.getByRole('button', { name: 'Edit note.txt' })));
  ok('lawyer cannot edit the Admin’s', (await llist.getByRole('button', { name: 'Edit b.txt' }).count()) === 0);
  const someoneElse = (await docsOn(lawyer, caseId)).find((d) => d.fileName === 'b.txt');
  const forced = await lawyer.evaluate(async ([url, slug]) => (await fetch(url, { method: 'PATCH', credentials: 'include', headers: { 'x-firm-slug': slug, 'content-type': 'application/json' }, body: JSON.stringify({ fileName: 'mine' }) })).status, [`${API}/documents/${someoneElse.id}`, slug]);
  ok('…and the API refuses it too (403)', forced === 403);
  await llist.getByRole('button', { name: 'Edit note.txt' }).click();
  const ldlg = lawyer.getByRole('dialog', { name: 'Edit document' });
  await ldlg.getByLabel('Name').fill('Mention notes 3 Jan');
  await ldlg.getByRole('button', { name: 'Save' }).click();
  ok('lawyer renames on a phone', await seen(llist.getByText('Mention notes 3 Jan.txt')));
  ok('phone: no sideways scroll', await noSideways(lawyer));
  await lawyer.screenshot({ path: SHOTS + 'd12-2-phone.png', fullPage: true });

  const scount = await staff.goto(firmUrl(`/cases/${caseId}`)).then(() => staff.getByRole('region', { name: 'Documents' }).getByRole('list', { name: 'Case documents' }).getByRole('button', { name: /^Edit / }).count());
  ok('staff who uploaded nothing see no edit buttons', scount === 0);

  if (SCAN) {
    writeFileSync(FILES + "invoice.txt", EICAR);
    writeFileSync(FILES + 'clean.txt', 'Clean letter to the registrar.');
    await admin.reload();
    await docs.getByLabel('Choose files to upload').setInputFiles([FILES + 'invoice.txt', FILES + 'clean.txt']);
    await docs.getByLabel('Document type for invoice.txt').selectOption('CORRESPONDENCE');
    await docs.getByLabel('Document type for clean.txt').selectOption('CORRESPONDENCE');
    await docs.getByRole('button', { name: 'Upload 2' }).click();
    await admin.getByText('2 documents uploaded').first().waitFor();
    const inf = list.getByRole('listitem').filter({ hasText: 'invoice.txt' });
    const cln = list.getByRole('listitem').filter({ hasText: 'clean.txt' });
    ok('new uploads say "Checking for viruses…"', await seen(inf.getByText('Checking for viruses…'), 3000) || await seen(inf.getByText('Blocked: virus found'), 100));
    ok('the infected file becomes "Blocked: virus found" by itself', await seen(inf.getByText('Blocked: virus found'), 30000));
    ok('a blocked file has no open, download or edit', (await inf.getByRole('button').count()) <= 1 && (await inf.getByRole('button', { name: /Download|Open|Edit/ }).count()) === 0);
    ok('the clean file opens after its check', await seen(cln.getByRole('button', { name: 'Download clean.txt' }), 30000));
    await admin.screenshot({ path: SHOTS + 'd12-3-blocked.png' });
  }
  ok('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: SHOTS + `d12-crash-${i}.png`, fullPage: true }).catch(() => {});
  results.push(`CRASH ${e.stack?.split('\n').slice(0, 3).join(' ')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
}
