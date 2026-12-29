import { readFileSync } from 'node:fs';
import { WEB, INSPECTOR, HOST, WEB_RE, LOG, SHOTS, launch, queueJob } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `court-${run}`;
const adminEmail = `admin-${run}@example.com`;
const lawyerEmail = `lawyer-${run}@example.com`;
const staffEmail = `staff-${run}@example.com`;

/** Weekend hearing dates now ask "Keep this date?" (28 Dec): answer Keep when asked. */
const keepWeekend = async (scope) => { const k = scope.getByRole('alert').filter({ hasText: 'Keep this date?' }).getByRole('button', { name: 'Keep' }); if (await k.waitFor({ timeout: 700 }).then(() => true, () => false)) await k.click(); };
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
const firmUrl = (path = '/') => `http://${slug}.${HOST}${path}`;
const seen = (loc, timeout = 6000) => loc.waitFor({ timeout }).then(() => true, () => false);

const lagos = (ms = Date.now()) => new Date(ms + 3600e3);
const dayKey = (offsetDays = 0) => lagos(Date.now() + offsetDays * 864e5).toISOString().slice(0, 10);
const hm = (ms) => lagos(ms).toISOString().slice(11, 16);

const logSize = () => readFileSync(LOG, 'utf8').length;
async function fromLog(after, re) {
  for (let i = 0; i < 40; i++) {
    const m = [...readFileSync(LOG, 'utf8').slice(after).matchAll(re)].pop();
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`nothing matching ${re} in log`);
}

/** Adds a one-off job to the e2e stack's reminders queue, as the scheduler would. */
const trigger = (name) => queueJob('reminders', name);
async function mailTo(to, template, timeout = 20000) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const { messages } = await (await fetch(`${INSPECTOR}/api/mail`)).json();
    const found = messages.filter((m) => m.to === to && m.template === template);
    if (found.length) return found;
    await new Promise((r) => setTimeout(r, 500));
  }
  return [];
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
async function noSideways(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth && window.innerWidth <= document.documentElement.clientWidth + 1);
}

const browser = await launch({
});
const errors = [];
try {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const admin = await adminCtx.newPage();
  admin.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await signupFirm(admin);
  ok('Hearings is in the sidebar', await admin.locator('aside').getByRole('link', { name: 'Hearings', exact: true }).isVisible());
  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer', { width: 390, height: 844 });
  await join(await invite(admin, staffEmail, 'STAFF'), 'Sade Staff');

  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Musa Bello');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Musa Bello' }).waitFor();
  const caseB = await addCase(admin, { title: 'Private matter v. Others', client: 'Musa Bello' });
  await addHearing(admin, { date: dayKey(0), time: '12:00', purpose: 'RULING' });
  const caseA = await addCase(admin, { title: 'Bello v. Lagos State', client: 'Musa Bello', assign: ['Bayo Lawyer', 'Sade Staff'] });
  ok('a new case has no hearings yet', await seen(admin.getByText('No hearings yet')));
  await addHearing(admin, { date: dayKey(0), time: '10:00' });
  await addHearing(admin, { date: dayKey(-1), purpose: 'HEARING' });
  const hearings = admin.getByRole('region', { name: 'Hearings' });
  ok('case page pins the hearing that needs an outcome', await seen(hearings.getByText('Needs an outcome')));
  ok('…and lists the rest in a timeline', await seen(hearings.getByRole('list', { name: 'All hearings' })));

  // Dashboard
  await admin.goto(firmUrl('/'));
  const today = admin.getByRole('region', { name: 'Today in court' });
  ok('dashboard: today in court lists both of today’s hearings',
    await seen(today.getByText('Bello v. Lagos State')) && await seen(today.getByText('Private matter v. Others')));
  ok('dashboard: outcome missing lists yesterday’s hearing', await seen(admin.getByRole('region', { name: 'Outcome missing' }).getByText('Bello v. Lagos State')));
  ok('dashboard: counts', (await admin.getByRole('link', { name: /^Today\s*2/ }).count()) === 1, await admin.locator('main a').first().textContent());
  await admin.screenshot({ path: SHOTS + 'd5-1-dashboard.png', fullPage: true });

  // Record an adjourned outcome from the dashboard
  await today.getByRole('button', { name: 'Record outcome: Bello v. Lagos State' }).click();
  const od = admin.getByRole('dialog', { name: 'Record the outcome' });
  await od.getByRole('button', { name: 'Adjourned', exact: true }).click();
  await od.getByLabel('What happened').fill('Defence sought time to file a reply');
  await od.getByLabel('Reason for the adjournment').fill('Defence counsel ill');
  await od.getByLabel('Next date').fill(dayKey(14));
  await od.getByLabel(/^Time/).fill('11:00');
  await od.getByLabel('Next hearing is for').selectOption('HEARING');
  await admin.screenshot({ path: SHOTS + 'd5-2-outcome-dialog.png' });
  await od.getByRole('button', { name: 'Save outcome' }).click(); await keepWeekend(od);
  ok('outcome saved; the next hearing is added', await seen(admin.getByText(/Next hearing added/)));

  await admin.goto(firmUrl(`/cases/${caseA}`));
  ok('case page: missing outcome still flagged for yesterday', await seen(hearings.getByText('Needs an outcome')));
  ok('case page: adjourned outcome with reason in the timeline', await seen(hearings.getByText(/Adjourned to .* Reason: Defence counsel ill/)));
  const notes = admin.getByRole('region', { name: 'Notes' });
  ok('an automatic note was added', await seen(notes.getByText('Hearing outcome')) && await seen(notes.getByText(/Adjourned to/)));

  // Correct it (the recorder, within 24 hours)
  await hearings.getByRole('button', { name: /^Correct outcome/ }).click();
  const cd = admin.getByRole('dialog', { name: 'Correct the outcome' });
  await cd.getByLabel('Reason for the adjournment').fill('Defence counsel bereaved');
  await cd.getByRole('button', { name: 'Save correction' }).click();
  ok('outcome corrected; note follows', await seen(admin.getByText('Outcome corrected').first()) && await seen(notes.getByText(/bereaved/)));
  // Record yesterday's outcome from the pinned card
  await hearings.getByRole('button', { name: 'Record outcome', exact: true }).click();
  const yd = admin.getByRole('dialog', { name: 'Record the outcome' });
  await yd.getByRole('button', { name: 'Ruling delivered' }).click();
  await yd.getByRole('button', { name: 'Save outcome' }).click(); await keepWeekend(yd);
  ok('yesterday’s outcome recorded; the next hearing is pinned', await seen(hearings.getByText('Next hearing', { exact: true })));
  await admin.screenshot({ path: SHOTS + 'd5-3-case.png', fullPage: true });

  // Lawyer on a phone
  await lawyer.goto(firmUrl(`/cases/${caseA}`));
  const ln = lawyer.getByRole('region', { name: 'Notes' });
  await ln.getByLabel('New note').fill('Called the registry about the bundle');
  await ln.getByRole('button', { name: 'Add note' }).click();
  ok('lawyer adds a note', await seen(ln.getByText('Called the registry about the bundle')));
  await ln.getByRole('button', { name: /^Edit your note/ }).click();
  await ln.getByLabel('Edit note').fill('Called the registry twice about the bundle');
  await ln.getByRole('button', { name: 'Save' }).click();
  ok('lawyer edits own note; marked Edited', await seen(ln.getByText('Called the registry twice about the bundle')) && await seen(ln.locator('li', { hasText: 'Called the registry twice' }).getByText(/· Edited/)));
  ok('no edit on the automatic note', (await ln.getByRole('button', { name: /^Edit/ }).count()) === 1);
  ok('phone: case page has no sideways scroll', await noSideways(lawyer));
  await lawyer.screenshot({ path: SHOTS + 'd5-4-case-phone.png', fullPage: true });

  // Case access. Wait for what the API sends this Lawyer's page and for the list to show it, and
  // only then check what is absent, in the page and in the response itself: an absence checked
  // before the list loads proves nothing (30 Dec 2026: 20 runs alone + 5 full runs, never a leak).
  const listed = lawyer.waitForResponse((r) => /\/hearings\?/.test(r.url()) && r.request().method() === 'GET', { timeout: 20000 });
  await lawyer.goto(firmUrl('/hearings'));
  const sent = await (await listed).json();
  const titles = sent.hearings.map((x) => x.case.title);
  await lawyer.getByRole('heading', { name: 'Hearings', exact: true }).waitFor();
  const belloShown = await seen(lawyer.getByText('Bello v. Lagos State').first(), 15000);
  ok('lawyer’s hearings: their case only', belloShown && !(await lawyer.getByText('Private matter v. Others').count()));
  ok('lawyer’s hearings: the API sends no other case', titles.length > 0 && titles.every((t) => t === 'Bello v. Lagos State'), titles.join(', '));
  ok('phone: hearings page has no sideways scroll', await noSideways(lawyer));
  await lawyer.screenshot({ path: SHOTS + 'd5-5-hearings-phone.png', fullPage: true });
  await lawyer.goto(firmUrl(`/cases/${caseB}`));
  ok('lawyer can’t open the unassigned case', await seen(lawyer.getByText("This case isn't available")));
  await lawyer.goto(firmUrl('/'));
  await lawyer.getByRole('region', { name: 'Today in court' }).waitFor();
  ok('phone: dashboard has no sideways scroll', await noSideways(lawyer));
  await lawyer.screenshot({ path: SHOTS + 'd5-6-dashboard-phone.png', fullPage: true });

  await admin.goto(firmUrl('/hearings'));
  await admin.getByRole('tab', { name: /Past/ }).click();
  ok('past tab', await seen(admin.getByText('Ruling delivered')));
  await admin.getByLabel('Whose hearings').selectOption({ label: 'My hearings' });
  ok('admin “My hearings” filter in the address', await admin.waitForURL(/who=me/, { timeout: 5000 }).then(() => true, () => false) && (await admin.getByLabel('Whose hearings').inputValue()) === 'me');
  await admin.screenshot({ path: SHOTS + 'd5-7-hearings.png', fullPage: true });

  // Reminder and digest, through the real job queue
  await admin.goto(firmUrl(`/cases/${caseA}`));
  const soon = Date.now() + 23 * 3600e3;
  await addHearing(admin, { date: lagos(soon).toISOString().slice(0, 10), time: hm(soon), purpose: 'MENTION' });
  await trigger('hearing-reminders');
  const reminder = await mailTo(lawyerEmail, 'hearings.reminder');
  ok('a test reminder arrives for the assigned lawyer', reminder.length === 1, reminder[0]?.subject);
  ok('…and for assigned staff', (await mailTo(staffEmail, 'hearings.reminder')).length === 1);
  await trigger('hearing-reminders');
  await new Promise((r) => setTimeout(r, 3000));
  ok('running the job again sends nothing twice', (await mailTo(lawyerEmail, 'hearings.reminder')).length === 1);
  await trigger('daily-digest');
  const adminDigest = await mailTo(adminEmail, 'hearings.daily-digest');
  const lawyerDigest = await mailTo(lawyerEmail, 'hearings.daily-digest');
  ok('digest: Admin gets the firm’s day', adminDigest[0]?.text.includes('Private matter v. Others') && adminDigest[0]?.text.includes('Bello v. Lagos State'), adminDigest[0]?.subject);
  ok('digest: Lawyer gets only their cases', lawyerDigest[0]?.text.includes('Bello v. Lagos State') && !lawyerDigest[0]?.text.includes('Private matter'), lawyerDigest[0]?.subject);
  ok('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  console.log(`\nfirm: ${slug}  admin: ${adminEmail}`);
} catch (e) {
  results.push(`FAIL  crashed: ${e.message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  console.log(results.join('\n'));
  await browser.close();
}
