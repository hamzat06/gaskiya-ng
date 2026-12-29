import { readFileSync } from 'node:fs';
import { WEB, HOST, WEB_RE, LOG, SHOTS, sql, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `chambers-${run}`;
const adminEmail = `admin-${run}@example.com`;
const lawyerEmail = `lawyer-${run}@example.com`;
const staffEmail = `staff-${run}@example.com`;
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

async function signupFirm(page) {
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(`Chambers ${run}`);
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


async function join(link, name) {
  const ctx = await browser.newContext();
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
const assigned = (page) => page.getByRole('region', { name: 'Assigned' });
const nav = (page, name) => page.locator('aside').getByRole('link', { name, exact: true });
const seen = (loc, timeout = 6000) => loc.waitFor({ timeout }).then(() => true, () => false);

async function addCase(page, { title, suit, client, court, judge, parties = [], assign = [] }) {
  await page.goto(firmUrl('/cases/new'));
  await page.getByRole('heading', { name: 'Add case' }).waitFor();
  await page.getByLabel('Title').fill(title);
  if (suit) await page.getByLabel('Suit number').fill(suit);
  await page.getByLabel('Client', { exact: true }).fill(client);
  await page.getByRole('button', { name: new RegExp(`^${client}`) }).first().click();
  if (court) {
    await page.getByLabel('State').selectOption(court[0]);
    await page.getByLabel('Court', { exact: true }).selectOption({ label: court[1] });
    await page.getByLabel('Division').selectOption({ label: court[2] });
  }
  if (judge) {
    await page.getByRole('button', { name: 'Judge not on the list? Add them' }).click();
    await page.getByLabel('Judge’s name').fill(judge);
    await page.getByRole('button', { name: 'Add judge' }).click();
    await page.locator('#judgeId').filter({ hasText: judge }).waitFor();
  }
  for (const [i, [name, role]] of parties.entries()) {
    await page.getByRole('button', { name: 'Add party' }).click();
    await page.locator(`#party-${i}-name`).fill(name);
    await page.locator(`#party-${i}-role`).selectOption(role);
  }
  for (const who of assign) { await page.getByLabel('Add people').fill(who); await page.getByRole('button', { name: `Add ${who}` }).click(); }
  await page.getByRole('button', { name: 'Add case' }).click();
}

const browser = await launch({
});
try {
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await signupFirm(admin);
  ok('nav shows Cases, Clients and Trash to an Admin',
    (await nav(admin, 'Cases').isVisible()) && (await nav(admin, 'Clients').isVisible()) && (await nav(admin, 'Trash').isVisible()));
  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer');
  const staff = await join(await invite(admin, staffEmail, 'STAFF'), 'Sade Staff');
  ok('Lawyer has no Trash link', (await lawyer.locator('aside').getByRole('link', { name: 'Trash', exact: true }).count()) === 0);

  // Clients
  await admin.goto(firmUrl('/clients'));
  ok('empty client list explains what to do', await seen(admin.getByText('No clients yet', { exact: true })));
  await admin.getByRole('link', { name: 'Add client' }).first().click();
  await admin.getByLabel('Client type').selectOption('CORPORATE');
  await admin.getByLabel('Company or organisation name').fill('Adeyemi Holdings Ltd');
  await admin.getByLabel('Phone').fill('0803 555 1212');
  await admin.getByLabel('Email').fill('legal@adeyemi.ng');
  await admin.getByLabel('Address').fill('12 Awolowo Road, Ikoyi');
  await admin.getByLabel('Notes').fill('Prefers WhatsApp');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Adeyemi Holdings Ltd' }).waitFor();
  ok('client saved with phone in +234 form', await seen(admin.getByText('+2348035551212')));
  await admin.getByRole('link', { name: 'Edit', exact: true }).click();
  await admin.getByLabel('Notes').fill('Prefers WhatsApp. Contact: Mrs Adeyemi');
  await admin.getByRole('button', { name: 'Save changes' }).click();
  ok('client edited', await seen(admin.getByText('Contact: Mrs Adeyemi')));
  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Chidi Okafor');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Chidi Okafor' }).waitFor();
  await admin.goto(firmUrl('/clients'));
  await admin.getByLabel('Search by name or phone').fill('0803 555');
  ok('search by phone finds the client', await seen(admin.locator('li', { hasText: 'Adeyemi Holdings Ltd' })) &&
    await admin.locator('li', { hasText: 'Chidi Okafor' }).waitFor({ state: 'detached', timeout: 4000 }).then(() => true, () => false));
  await admin.getByLabel('Search by name or phone').fill('okafor');
  ok('search by name finds the client', await seen(admin.locator('li', { hasText: 'Chidi Okafor' })));

  // Cases
  await addCase(admin, {
    title: 'Adeyemi Holdings v. Okafor', suit: 'LD/1234/2025', client: 'Adeyemi Holdings Ltd',
    court: ['Lagos', 'High Court', 'Ikeja'], judge: 'Hon. Justice A. Ogunbanjo',
    parties: [['Adeyemi Holdings Ltd', 'CLAIMANT'], ['Emeka Okafor', 'DEFENDANT']], assign: ['Bayo Lawyer'],
  });
  await admin.getByRole('heading', { name: 'Adeyemi Holdings v. Okafor' }).waitFor();
  ok('case page shows court, judge, parties and assignee',
    await seen(admin.getByText('High Court, Ikeja (Lagos)')) && await seen(admin.getByText('Hon. Justice A. Ogunbanjo')) &&
    await seen(admin.getByText('Emeka Okafor')) && await seen(assigned(admin).getByText('Amaka Admin')) && await seen(assigned(admin).getByText('Bayo Lawyer')));
  const caseA = admin.url().split('/').pop();
  await admin.screenshot({ path: SHOTS + 'd4-1-case.png', fullPage: true });

  await addCase(admin, { title: 'Duplicate v. Duplicate', suit: 'ld 1234 2025', client: 'Chidi Okafor' });
  ok('same suit number in another form is refused on the field',
    await seen(admin.getByText('Another case in this firm already has this suit number.')));
  await admin.getByLabel('Suit number').fill('ID/88/2026');
  await admin.getByRole('button', { name: 'Add case' }).click();
  await admin.getByRole('heading', { name: 'Duplicate v. Duplicate' }).waitFor();
  const caseB = admin.url().split('/').pop();
  await admin.getByRole('link', { name: 'Edit', exact: true }).click();
  await admin.getByLabel('Status').selectOption('CLOSED');
  await admin.getByRole('button', { name: 'Save changes' }).click();
  ok('edit status: shown as a word', await seen(admin.locator('main').getByText('Closed', { exact: true })));

  // Hearing to sort by (hearings arrive 31 Dec; insert one directly)
  const fid = sql(`select id from firms where slug='${slug}'`);
  sql(`insert into hearings (id, firm_id, case_id, date, starts_at, purpose, created_by_name, updated_at) values (gen_random_uuid(), '${fid}', '${caseB}', now()::date + 5, now() + interval '5 days', 'MENTION', 'x', now())`);
  await admin.goto(firmUrl('/cases'));
  await admin.locator('tbody tr', { hasText: 'Duplicate v. Duplicate' }).waitFor();
  const order = await admin.locator('table[aria-label="Cases"] tbody tr a').allTextContents();
  await admin.getByRole('table', { name: 'Cases' }).screenshot({ path: SHOTS + 'd4-6-table.png' });
  ok('list sorted by next hearing first', order[0]?.includes('Duplicate v. Duplicate'), order.join(' | '));
  await admin.getByRole('button', { name: /^Filters/ }).click();
  const sheet = admin.getByRole('dialog');
  await sheet.getByLabel('Status').selectOption('ACTIVE');
  ok('status filter', await admin.locator('tbody tr', { hasText: 'Duplicate v. Duplicate' }).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));
  ok('filters live in the address', admin.url().includes('status=ACTIVE'));
  await sheet.getByRole('button', { name: 'Clear filters' }).click();
  await sheet.getByLabel('Assigned lawyer').selectOption({ label: 'Bayo Lawyer' });
  ok('assigned-lawyer filter', await admin.locator('tbody tr', { hasText: 'Duplicate v. Duplicate' }).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false)
    && await seen(admin.locator('tbody tr', { hasText: 'Adeyemi Holdings v. Okafor' })));
  await sheet.getByRole('button', { name: 'Clear filters' }).click();
  await sheet.getByLabel('Client', { exact: true }).fill('Chidi');
  await sheet.getByRole('button', { name: /^Chidi Okafor/ }).click();
  ok('client filter', await admin.locator('tbody tr', { hasText: 'Adeyemi Holdings v. Okafor' }).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));
  await sheet.getByRole('button', { name: 'Clear filters' }).click();
  await sheet.getByLabel('Court').selectOption({ label: 'High Court of Lagos State, Ikeja' }).catch(async () => {
    const opts = await admin.locator('#f-court option').allTextContents();
    await sheet.getByLabel('Court').selectOption({ label: opts.find((o) => o.includes('Ikeja') && o.includes('High')) });
  });
  ok('court filter', await admin.locator('tbody tr', { hasText: 'Duplicate v. Duplicate' }).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));
  await sheet.getByRole('button', { name: 'Show cases' }).click();
  ok('filters show as chips under the search box', await seen(admin.getByRole('button', { name: /^Remove filter Court:/ })));
  await admin.screenshot({ path: SHOTS + 'd4-5-filtered.png', fullPage: true });

  // Case access
  await lawyer.goto(firmUrl('/cases'));
  ok('Lawyer sees the case they are assigned to', await seen(lawyer.locator('tbody tr', { hasText: 'Adeyemi Holdings v. Okafor' })));
  ok('…and not the other one', !(await lawyer.locator('tbody tr', { hasText: 'Duplicate v. Duplicate' }).isVisible()));
  await lawyer.goto(firmUrl(`/cases/${caseB}`));
  ok('Lawyer opening an unassigned case by link gets "isn\'t available"', await seen(lawyer.getByText("This case isn't available.")));
  await lawyer.goto(firmUrl('/clients'));
  ok('Lawyer sees all clients', await seen(lawyer.locator('li', { hasText: 'Chidi Okafor' })));
  await staff.goto(firmUrl('/cases'));
  ok('Staff sees no cases', await seen(staff.getByText('No cases yet', { exact: true })));
  await addCase(staff, { title: 'Staff Matter v. Someone', client: 'Chidi Okafor' });
  await staff.getByRole('heading', { name: 'Staff Matter v. Someone' }).waitFor();
  ok('Staff who creates a case is assigned and can open it', await seen(staff.locator('section', { hasText: 'Assigned' }).getByText('Sade Staff')));
  ok('Staff has no Change (assignees) button', !(await staff.getByRole('button', { name: 'Change' }).isVisible()));

  // Lawyer assigns a colleague
  await lawyer.goto(firmUrl(`/cases/${caseA}`));
  await lawyer.getByRole('button', { name: 'Change' }).click();
  await lawyer.getByLabel('Add people').fill('Sade'); await lawyer.getByRole('button', { name: 'Add Sade Staff' }).click();
  await lawyer.getByRole('button', { name: 'Save' }).click();
  ok('Lawyer assigns Staff to a case', await seen(assigned(lawyer).getByText('Sade Staff')));
  await staff.goto(firmUrl('/cases'));
  ok('…and Staff now sees it', await seen(staff.locator('tbody tr', { hasText: 'Adeyemi Holdings v. Okafor' })));

  // Trash
  await admin.goto(firmUrl(`/clients/${sql(`select id from clients where name='Chidi Okafor' and firm_id='${fid}'`)}`));
  await admin.getByRole('button', { name: 'Move to trash' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  ok('client with cases can\'t be trashed (message says why)', await seen(admin.getByText(/This client has 2 cases/)));
  await admin.goto(firmUrl(`/cases/${caseB}`));
  await admin.getByRole('button', { name: 'Move to trash' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  await admin.waitForURL(/\/cases$/);
  ok('trashed case leaves the list', await admin.locator('tbody tr', { hasText: 'Duplicate v. Duplicate' }).waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));
  await admin.goto(firmUrl('/trash'));
  ok('trash lists it with who and when it will be deleted', await seen(admin.getByText(/Moved .* by Amaka Admin · Deleted for good on/)));
  await admin.screenshot({ path: SHOTS + 'd4-2-trash.png', fullPage: true });
  await admin.getByRole('button', { name: 'Restore' }).click();
  ok('restore empties the trash', await seen(admin.getByText('Trash is empty', { exact: true })));
  await lawyer.goto(firmUrl('/trash'));
  ok('Lawyer opening Trash is refused', await seen(lawyer.getByText('Only Admins can see the trash.')));

  // Phone
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await adminCtx.storageState() });
  const phone = await phoneCtx.newPage();
  await phone.goto(firmUrl('/cases'));
  await phone.locator('li', { hasText: 'Adeyemi Holdings v. Okafor' }).waitFor();
  const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth || window.innerWidth > document.documentElement.clientWidth);
  ok('cases list fits a phone screen (no sideways scroll)', !overflow);
  await phone.screenshot({ path: SHOTS + 'd4-3-cases-phone.png', fullPage: true });
  await phone.goto(firmUrl('/cases/new'));
  await phone.getByRole('heading', { name: 'Add case' }).waitFor();
  await phone.getByLabel('State').selectOption('Lagos');
  await phone.getByLabel('Court', { exact: true }).selectOption({ label: 'High Court' });
  ok('case form fits a phone screen', !(await phone.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth || window.innerWidth > document.documentElement.clientWidth)));
  await phone.screenshot({ path: SHOTS + 'd4-4-case-form-phone.png', fullPage: true });
} catch (e) {
  ok('script error', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  console.log(results.join('\n'));
}
