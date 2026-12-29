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
  // Weekend and public-holiday dates ask first (1 Jan is three days from 29 Dec).
  const keep = d.getByRole('alert').filter({ hasText: /Keep this date\?|Keep it\?/ }).getByRole('button', { name: 'Keep' });
  if (await keep.waitFor({ timeout: 700 }).then(() => true, () => false)) await keep.click();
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
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  admin.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await signupFirm(admin);

  // Onboarding checklist (Admins).
  const checklist = admin.getByRole('region', { name: 'Get your firm set up' });
  ok('a new firm sees the setup checklist', await seen(checklist));
  ok('it starts at 0 of 5', await seen(checklist.getByText('0 of 5 done')));
  await admin.screenshot({ path: SHOTS + 'd7-1-checklist.png', fullPage: true });

  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer', { width: 390, height: 844 });
  await sleep(1500);
  const staff = await join(await invite(admin, staffEmail, 'STAFF'), 'Sade Staff');
  ok('the Lawyer doesn’t get the checklist', !(await seen(lawyer.getByRole('region', { name: 'Get your firm set up' }), 2000)));

  // One-click conflict check on a new client.
  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Adeyemi Holdings Ltd');
  await admin.getByRole('button', { name: /Check “Adeyemi Holdings Ltd” for conflicts/ }).click();
  const dlg = admin.getByRole('dialog', { name: 'Conflict check' });
  ok('a brand-new name has no conflicts', await seen(dlg.getByText('No matches for “Adeyemi Holdings Ltd”')));
  await dlg.getByRole('button', { name: 'Done' }).click();
  ok('the form keeps what was typed', (await admin.getByLabel('Full name').inputValue()) === 'Adeyemi Holdings Ltd');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Adeyemi Holdings Ltd' }).waitFor();

  // A party with the same name: the party row's check finds the client.
  await admin.goto(firmUrl('/cases/new'));
  await admin.getByRole('button', { name: 'Add party', exact: true }).click();
  await admin.locator('#party-0-name').fill('ADEYEMI HOLDINGS LTD.');
  await admin.getByRole('button', { name: /Check “ADEYEMI HOLDINGS LTD\.” for conflicts/ }).click();
  const dlg2 = admin.getByRole('dialog', { name: 'Conflict check' });
  const hit = dlg2.getByRole('list', { name: 'Conflict check matches' }).getByRole('listitem').first();
  ok('a party row’s check finds the client as an exact match', await seen(hit.getByText('Exact match')) && (await hit.textContent()).includes('Adeyemi Holdings Ltd'));
  await admin.screenshot({ path: SHOTS + 'd7-2-conflict-dialog.png' });
  await dlg2.getByRole('button', { name: 'Done' }).click();

  const caseA = await addCaseWithParties(admin, {
    title: 'Adeyemi Holdings v. Okafor', client: 'Adeyemi Holdings Ltd', assign: ['Bayo Lawyer'],
    parties: [{ name: 'Chidi Okafor', role: 'DEFENDANT' }],
  });
  const caseB = await addCaseWithParties(admin, {
    title: 'Private Matter v. Bank', client: 'Adeyemi Holdings Ltd',
    parties: [{ name: 'Folashade Bankole', role: 'RESPONDENT' }],
  });
  const docs = admin.getByRole('region', { name: 'Documents' });
  writeFileSync(FILES + 'brief.txt', 'Settlement terms: the bank offered a marmalade clause on the guarantee.');
  await docs.getByLabel('Choose files to upload').setInputFiles(FILES + 'brief.txt');
  await docs.getByLabel('Document type for brief.txt').selectOption('CORRESPONDENCE');
  await docs.getByRole('button', { name: /^Upload/ }).click();
  await admin.getByText('Document uploaded').first().waitFor();
  await sleep(1500); // text extraction runs in the background

  // Top-bar search: ⌘K, type, arrows, Enter.
  await admin.goto(firmUrl('/'));
  await admin.getByRole('heading', { name: /, Amaka$/ }).waitFor();
  await admin.keyboard.press('Control+k');
  const search = admin.getByRole('combobox', { name: 'Search cases, clients and documents' });
  ok('Ctrl+K opens search with the cursor in it', await seen(search) && await search.evaluate((el) => el === document.activeElement));
  await search.fill('marmalade');
  const results = admin.getByRole('listbox', { name: 'Search results' });
  const docOpt = results.getByRole('group', { name: 'Documents' }).getByRole('option').first();
  ok('words inside a document find it', await seen(docOpt.getByText('brief.txt')));
  ok('the matched word is highlighted', await seen(docOpt.locator('mark', { hasText: 'marmalade' })));
  await admin.screenshot({ path: SHOTS + 'd7-3-search.png' });
  await search.fill('okafor');
  const caseOpt = results.getByRole('group', { name: 'Cases' }).getByRole('option').first();
  await caseOpt.waitFor();
  ok('a case is found by its title or party', (await caseOpt.textContent()).includes('Adeyemi Holdings v. Okafor'));
  ok('the first result is active', (await caseOpt.getAttribute('aria-selected')) === 'true');
  await search.press('Enter');
  await admin.waitForURL(new RegExp(`/cases/${caseA}$`));
  ok('Enter opens the case', true);
  await admin.keyboard.press('/');
  await search.fill('adeyemi');
  await results.getByRole('group', { name: 'Clients' }).getByRole('option').first().waitFor();
  const opts = await results.getByRole('option').allTextContents();
  const clientIndex = opts.findIndex((t) => t.startsWith('Adeyemi Holdings Ltd'));
  for (let i = 0; i < clientIndex; i++) await search.press('ArrowDown');
  await search.press('Enter');
  ok('arrows then Enter open the client', await admin.waitForURL(/\/clients\/[0-9a-f-]{36}$/).then(() => true, () => false));

  // The Lawyer (phone) can't find case B's document, and sees the hidden conflict without the case.
  await lawyer.goto(firmUrl('/'));
  await lawyer.getByRole('button', { name: 'Search' }).click();
  const lsearch = lawyer.getByRole('combobox', { name: 'Search cases, clients and documents' });
  await lsearch.fill('marmalade');
  ok('an unassigned Lawyer finds nothing inside case B’s document', await seen(lawyer.getByText(/Nothing found for “marmalade”/)));
  ok('search fills the phone screen', await lawyer.getByRole('dialog').evaluate((el) => el.getBoundingClientRect().height >= window.innerHeight - 2));
  await lawyer.screenshot({ path: SHOTS + 'd7-4-search-phone.png' });
  await lawyer.keyboard.press('Escape');
  await lawyer.goto(firmUrl('/conflicts'));
  await lawyer.getByLabel('Person or company name').fill('Folashade Bankole');
  await lawyer.getByRole('button', { name: 'Check' }).click();
  await lawyer.waitForURL(/name=Folashade/);
  const lmatch = lawyer.getByRole('list', { name: 'Conflict check matches' }).getByRole('listitem').first();
  ok('the Lawyer sees the match on a case they’re not on', await seen(lmatch.getByText(/case you’re not assigned to/)));
  ok('…but not the case title', !(await lmatch.textContent()).includes('Private Matter'));
  ok('no sideways scroll on the conflict check (phone)', await noSideways(lawyer));
  await lawyer.screenshot({ path: SHOTS + 'd7-5-conflicts-phone.png', fullPage: true });

  // Conflict check page (Admin).
  await admin.goto(firmUrl('/conflicts?name=' + encodeURIComponent('Adeyemi Holdings Ltd')));
  const amatches = admin.getByRole('list', { name: 'Conflict check matches' });
  await amatches.waitFor();
  ok('the Conflict check is in the sidebar', await admin.locator('aside').getByRole('link', { name: 'Conflict check' }).isVisible());
  ok('closeness is shown in words', await seen(amatches.getByText('Exact match').first()));
  await admin.screenshot({ path: SHOTS + 'd7-6-conflicts.png', fullPage: true });
  await admin.getByLabel('Person or company name').fill('Chidi Okafor');
  await admin.getByRole('button', { name: 'Check' }).click();
  ok('the Admin sees the case for a party match', await seen(admin.getByRole('list', { name: 'Conflict check matches' }).getByRole('link', { name: 'Adeyemi Holdings v. Okafor' })));

  // Settings → Notifications.
  await admin.goto(firmUrl('/settings/notifications'));
  const emailBox = admin.getByRole('checkbox', { name: 'Email', exact: true });
  ok('email is on', await seen(emailBox) && await emailBox.isChecked());
  ok('SMS and WhatsApp say Coming soon', (await admin.getByText('Coming soon').count()) === 2);
  await admin.getByRole('button', { name: 'Save' }).click();
  ok('saving shows the date', await seen(admin.getByText(/Saved on/)));
  await admin.screenshot({ path: SHOTS + 'd7-7-notifications.png', fullPage: true });

  // Settings → Firm: brand colour, logo.
  await admin.getByRole('link', { name: 'Firm', exact: true }).click();
  await admin.getByRole('heading', { name: 'Firm details' }).waitFor();
  ok('the web address is shown and fixed', await admin.getByLabel('Web address').isDisabled());
  ok('the card is called Firm colour', await seen(admin.getByText('Firm colour', { exact: true })));
  ok('no free colour wheel', (await admin.getByLabel('Pick any colour').count()) === 0);
  await admin.getByLabel('Hex code').fill('#F5E6A8');
  ok('a too-light colour is refused on screen', await seen(admin.getByText(/too light to show on white paper/)));
  await admin.screenshot({ path: SHOTS + 'd7-7b-too-light.png' });
  await admin.getByTitle('Navy', { exact: true }).click();
  ok('picking a swatch clears the warning', !(await seen(admin.getByText(/too light to show/), 1000)));
  ok('choosing a swatch fills the hex code', await until(async () => (await admin.getByLabel('Hex code').inputValue()) === '#1E3A8A'));
  ok('the swatch reads as chosen', await admin.getByRole('radio', { name: 'Navy' }).isChecked());
  await admin.getByLabel('Firm name').fill(`Court ${run} & Co`);
  await admin.getByRole('button', { name: 'Save changes' }).click();
  await admin.getByText('Firm details saved').first().waitFor();
  const tileBg = await admin.locator('aside [aria-hidden]').filter({ hasText: /^C$/ }).first().evaluate((el) => getComputedStyle(el).backgroundColor).catch(() => '');
  ok('the sidebar tile uses the brand colour', tileBg === 'rgb(30, 58, 138)', tileBg);
  ok('the sidebar shows the new name', await seen(admin.locator('aside').getByText(`Court ${run} & Co`)));
  await admin.getByLabel('Choose a logo image').setInputFiles(pngFile);
  await admin.getByText('Logo updated').first().waitFor();
  const logo = admin.locator('aside img[src*="/logos/"]');
  ok('the sidebar shows the logo', await seen(logo));
  ok('the logo loads', await logo.evaluate((img) => img.complete && img.naturalWidth > 0));
  await admin.screenshot({ path: SHOTS + 'd7-8-firm.png', fullPage: true });
  await admin.getByRole('button', { name: 'Remove' }).click();
  await admin.getByText('Logo removed').first().waitFor();
  ok('removing the logo brings back the tile', !(await seen(logo, 1500)));
  await staff.goto(firmUrl('/settings/account'));
  await staff.getByRole('link', { name: 'Notifications' }).waitFor();
  ok('the Firm tab is hidden from Staff', (await staff.getByRole('link', { name: 'Firm', exact: true }).count()) === 0);
  await staff.goto(firmUrl('/settings/firm'));
  ok('Staff opening Firm settings are sent to their account', await staff.waitForURL(/\/settings\/account$/).then(() => true, () => false));

  // Your account.
  await admin.goto(firmUrl('/settings/account'));
  await admin.getByLabel('Full name').fill('Amaka Adeyemi-Admin');
  await admin.getByLabel('Phone').fill('0803 222 3344');
  await admin.getByRole('button', { name: 'Save profile' }).click();
  await admin.getByText('Profile saved').first().waitFor();
  ok('the new name shows in the top bar', await seen(admin.locator('header').getByText('Amaka', { exact: false })));
  await admin.getByLabel('Current password').fill('not my password at all');
  await admin.getByLabel('New password').fill('a brand new harbour 77');
  await admin.getByRole('button', { name: 'Change password' }).click();
  ok('a wrong current password shows on its field', await seen(admin.getByText('That password is not right.')));
  await admin.getByLabel('Current password').fill(password);
  await admin.getByRole('button', { name: 'Change password' }).click();
  ok('the password changes and says other devices were logged out', await seen(admin.getByText(/Password changed\. Your other devices were logged out/).first()));
  ok('this session stays signed in', (await call(admin, '/me')).status === 200);

  // Checklist finishes: client, case, invite and notifications are done; add a hearing.
  await admin.goto(firmUrl(`/cases/${caseA}`));
  await addHearing(admin, { date: dayKey(3), time: '10:00' });
  await admin.goto(firmUrl('/'));
  await admin.getByRole('heading', { name: /, Amaka$/ }).waitFor();
  ok('a finished checklist disappears', !(await seen(admin.getByRole('region', { name: 'Get your firm set up' }), 3000)));

  // Phones.
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, storageState: await adminCtx.storageState() });
  const phone = await phoneCtx.newPage();
  for (const path of ['/settings/firm', '/settings/notifications', '/settings/account', '/conflicts?name=Okafor', '/cases/new']) {
    await phone.goto(firmUrl(path));
    await phone.waitForLoadState('networkidle');
    ok(`no sideways scroll on ${path} (phone)`, await noSideways(phone));
  }
  await phone.goto(firmUrl('/settings/firm'));
  await phone.getByRole('heading', { name: 'Firm details' }).waitFor();
  await phone.screenshot({ path: SHOTS + 'd7-9-firm-phone.png', fullPage: true });
  ok('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: SHOTS + `d7-crash-${i}.png`, fullPage: true }).catch(() => {});
  results.push(`CRASH ${e.stack?.split('\n').slice(0, 3).join(' ')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
}
