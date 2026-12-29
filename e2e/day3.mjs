import { readFileSync } from 'node:fs';
import { WEB, HOST, DOMAIN, DOMAIN_RE, WEB_RE, LOG, SHOTS, sql, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `chambers-${run}`;
const adminEmail = `admin-${run}@example.com`;
const lawyerEmail = `lawyer-${run}@example.com`;
const soloEmail = `solo-${run}@example.com`;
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

const browser = await launch({
});
try {
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await signupFirm(admin);
  await admin.goto(firmUrl('/settings'));
  ok('admin sees a Members tab in Settings', await admin.getByRole('link', { name: 'Members' }).first().waitFor({ timeout: 8000 }).then(() => true, () => false));

  // 1. Invite a new person
  const link = await invite(admin, lawyerEmail, 'LAWYER');
  ok('invite sent; pending list shows it with role and expiry',
    await admin.getByRole('tab', { name: /Pending invites/ }).click().then(() => true) &&
    await admin.getByRole('tabpanel').getByText(lawyerEmail).waitFor({ timeout: 5000 }).then(() => true, () => false) &&
    await admin.getByText(/Lawyer · invited by Amaka Admin · expires/).waitFor({ timeout: 5000 }).then(() => true, () => false));
  const inviteMail = readFileSync(LOG, 'utf8').split('invited you to').pop().slice(0, 600);
  ok('invite email has no password in it', !inviteMail.includes(password));
  await admin.screenshot({ path: SHOTS + 'd3-1-members.png', fullPage: true });

  const lawyerCtx = await browser.newContext();
  const lawyer = await lawyerCtx.newPage();
  await lawyer.goto(link);
  await lawyer.getByText('Set your name and a password to join.').waitFor();
  ok('invite link: token removed from the address bar', !lawyer.url().includes('#'), lawyer.url());
  await lawyer.screenshot({ path: SHOTS + 'd3-2-invite-new.png', fullPage: true });
  await lawyer.getByLabel('Full name').fill('Bayo Lawyer');
  await lawyer.getByLabel('Password', { exact: true }).fill(password);
  await lawyer.getByRole('button', { name: 'Join the firm' }).click(); //skip2
  await lawyer.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => lawyer.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await lawyer.waitForURL(new RegExp(`//${slug}\\.${DOMAIN_RE}`));
  await lawyer.getByRole('heading', { name: /, Bayo$/ }).waitFor();
  ok('new person joins straight into the firm (no code needed)', true);
  await lawyer.goto(firmUrl('/settings'));
  await lawyer.getByRole('link', { name: 'Sessions' }).first().waitFor();
  ok('lawyer has no Members tab', (await lawyer.getByRole('link', { name: 'Members' }).count()) === 0);
  await lawyer.goto(firmUrl('/settings/members'));
  ok('lawyer opening the members page is refused', await lawyer.getByText('Only Admins can manage members.').isVisible({ timeout: 5000 }).catch(() => false) || await lawyer.getByText('Only Admins can manage members.').waitFor({ timeout: 5000 }).then(() => true));

  // 2. Used link can't be used again
  const reuseCtx = await browser.newContext();
  const reuse = await reuseCtx.newPage();
  await reuse.goto(link);
  ok('a used link says so', await reuse.getByText('This invite has already been used.').waitFor({ timeout: 8000 }).then(() => true, () => false));

  // 3. Existing account accepts while logged in
  const soloCtx = await browser.newContext();
  const solo = await soloCtx.newPage();
  await solo.goto(`${WEB}/signup`);
  await solo.getByRole('button', { name: /Just me/ }).click();
  await solo.getByLabel('Full name').fill('Chika Solo');
  await solo.getByLabel('Email').first().fill(soloEmail);
  await solo.getByLabel('Password', { exact: true }).fill(password);
  await solo.getByLabel('Web address').fill(`chika-${run}`);
  let at = logSize();
  await solo.getByRole('button', { name: 'Create account' }).click();
  await solo.waitForURL(/\/verify/);
  await solo.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await solo.getByRole('button', { name: 'Confirm' }).click(); //skip2
  await solo.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => solo.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await solo.getByRole('heading', { name: /, Chika$/ }).waitFor();
  const soloLink = await invite(admin, soloEmail, 'STAFF');
  await solo.goto(soloLink);
  await solo.getByRole('button', { name: 'Join the firm' }).click(); //skip2
  await solo.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => solo.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await solo.waitForURL(new RegExp(`//${slug}\\.${DOMAIN_RE}`));
  await solo.getByRole('heading', { name: /, Chika$/ }).waitFor();
  await solo.getByRole('button', { name: /Switch/ }).waitFor();
  ok('existing account joins with one click; now has two firms in the switcher', true);

  // 4. Remove the lawyer: their open case must be handed over
  const lawyerMid = sql(`select m.id from memberships m join users u on u.id=m.user_id join firms f on f.id=m.firm_id where u.email='${lawyerEmail}' and f.slug='${slug}'`);
  const firmId = sql(`select id from firms where slug='${slug}'`);
  const clientId = sql(`insert into clients (id, firm_id, type, name, name_norm, updated_at) values (gen_random_uuid(), '${firmId}', 'INDIVIDUAL', 'Okafor Holdings', 'OKAFORHOLDINGS', now()) returning id`).split('\n')[0];
  const caseId = sql(`insert into cases (id, firm_id, client_id, title, suit_number, case_type, updated_at) values (gen_random_uuid(), '${firmId}', '${clientId}', 'Okafor v Lagos State', 'LD/77/2026', 'CIVIL', now()) returning id`).split('\n')[0];
  sql(`insert into case_assignments (firm_id, case_id, membership_id) values ('${firmId}', '${caseId}', '${lawyerMid}')`);
  sql(`insert into hearings (id, firm_id, case_id, date, starts_at, purpose, created_by_name, updated_at) values (gen_random_uuid(), '${firmId}', '${caseId}', '2027-01-14', '2027-01-14 08:00+00', 'MENTION', 'Amaka Admin', now())`);

  await admin.goto(firmUrl('/settings/members'));
  const row = admin.locator('li', { hasText: 'Bayo Lawyer' });
  await row.getByRole('button', { name: 'Remove' }).click();
  await admin.getByText('Bayo is on 1 open case.').waitFor();
  ok('removal step lists the case and its next hearing', await admin.getByText(/LD\/77\/2026 · next hearing Thu 14 Jan 2027/).isVisible());
  ok('remove button disabled until every case has someone', await admin.getByRole('button', { name: 'Remove Bayo' }).isDisabled());
  await admin.getByLabel('Give all to').selectOption({ label: 'Amaka Admin (Admin)' });
  await admin.setViewportSize({ width: 390, height: 844 });
  await admin.screenshot({ path: SHOTS + 'd3-3-remove-phone.png', fullPage: true });
  await admin.setViewportSize({ width: 1280, height: 720 });
  await admin.getByRole('button', { name: 'Remove Bayo' }).click();
  const formerRow = admin.locator('li', { hasText: 'Former member since' });
  await formerRow.waitFor();
  const rowText = await formerRow.innerText();
  ok('removed member shows as "(former member)" with who removed them', /Bayo Lawyer\s+Former member/.test(rowText) && /Former member since .*, by Amaka Admin/.test(rowText), JSON.stringify(rowText));
  const moved = sql(`select membership_id from case_assignments where case_id='${caseId}'`);
  const adminMid = sql(`select m.id from memberships m join users u on u.id=m.user_id where u.email='${adminEmail}'`);
  ok('case handed over to the chosen person', moved === adminMid);

  await lawyer.goto(firmUrl('/'));
  ok('removed lawyer sees "You don\'t have access to this firm"', await lawyer.getByRole('heading', { name: "You don't have access to this firm" }).waitFor({ timeout: 8000 }).then(() => true, () => false));

  // 5. Reactivate
  await admin.locator('li', { hasText: 'Bayo Lawyer' }).getByRole('button', { name: 'Reactivate' }).click();
  await admin.locator('li', { hasText: 'Bayo Lawyer' }).getByText('Active', { exact: true }).waitFor();
  await lawyer.goto(firmUrl('/'));
  // Removing signed them out of the firm: back in, they sign in to it again (password).
  ok('reactivated lawyer is asked to sign in to the firm', await lawyer.getByRole('heading', { name: /^Sign in to / }).waitFor({ timeout: 8000 }).then(() => true, () => false));
  await lawyer.getByLabel('Password', { exact: true }).fill(password);
  await lawyer.getByRole('button', { name: /^Sign in to / }).click();
  ok('reactivated lawyer is back in', await lawyer.getByRole('heading', { name: /, Bayo$/ }).waitFor({ timeout: 8000 }).then(() => true, () => false));

  // 6. Last Admin can't step down
  await admin.locator('li', { hasText: 'Amaka Admin' }).getByLabel(/Role for Amaka/).selectOption('LAWYER');
  ok('last Admin cannot change their own role', await admin.getByText(/A firm needs at least one Admin/).waitFor({ timeout: 5000 }).then(() => true, () => false));

  // 7. Lawyer closes their account
  await lawyer.goto(firmUrl('/settings/account'));
  await lawyer.getByRole('button', { name: 'Close account…' }).click();
  await lawyer.getByLabel('Enter your password to confirm').fill(password);
  await lawyer.screenshot({ path: SHOTS + 'd3-4-account.png', fullPage: true });
  await lawyer.getByRole('button', { name: 'Close my account' }).click();
  await lawyer.waitForURL(`${WEB}/`);
  ok('closing the account logs out and goes to the home page', true);
  await admin.goto(firmUrl('/settings/members'));
  ok('admin sees "(account closed)" and no reactivate button',
    await admin.locator('li', { hasText: 'Bayo Lawyer' }).getByText('Account closed', { exact: true }).waitFor({ timeout: 5000 }).then(() => true, () => false) &&
    !(await admin.locator('li', { hasText: 'Bayo Lawyer' }).getByRole('button', { name: 'Reactivate' }).isVisible()));
  ok('closed account: email erased in the database', sql(`select count(*) from users where email='${lawyerEmail}'`) === '0');

  // 8. Staff member leaves the firm (has another firm to go to)
  await solo.goto(firmUrl('/settings/account'));
  await solo.getByRole('button', { name: 'Leave this firm' }).click();
  await solo.getByRole('dialog').getByRole('button', { name: /^Leave / }).click();
  await solo.waitForURL(/solo-|chika/i, { timeout: 10000 }).catch(() => {});
  ok('leaving goes to their remaining firm', !solo.url().includes(slug) && solo.url().includes(`.${DOMAIN}`), solo.url());
} catch (e) {
  ok('flow crashed', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  console.log(results.join('\n'));
}
