import { readFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `cal-${run}`;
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
const call = (page, method, path, body) =>
  page.evaluate(async ([url, s, m, b]) => {
    const r = await fetch(url, { method: m, credentials: 'include', headers: { 'x-firm-slug': s, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null };
  }, [`${API}${path}`, slug, method, body]);

// Lagos dates
const lagos = (d = new Date()) => new Date(d.getTime() + 3600_000).toISOString().slice(0, 10);
const add = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const today = lagos();
const wd = (k) => { const d = new Date(`${k}T00:00:00Z`).getUTCDay(); return d === 0 ? 7 : d; };
const monday = add(today, 1 - wd(today));
const nextMonday = add(monday, 7);

const browser = await launch();
const skip2 = async (p) => p.waitForURL(/two-step\/setup/, { timeout: 8000 }).then(() => p.getByRole('button', { name: 'Skip for now' }).click(), () => {});

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const admin = await ctx.newPage();
  await admin.goto(`${WEB}/signup`);
  await admin.getByRole('button', { name: /My firm/ }).click();
  await admin.getByLabel('Firm name').fill(`Calendar ${run}`);
  await admin.getByLabel('Web address').fill(slug);
  await admin.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await admin.getByLabel('Firm phone').fill('0803 123 4567');
  await admin.getByLabel('Full name').fill('Amaka Admin');
  await admin.getByLabel('Your email').fill(`admin-${run}@example.com`);
  await admin.getByLabel('Password', { exact: true }).fill(password);
  let at = logSize();
  await admin.getByRole('button', { name: 'Create firm' }).click();
  await admin.waitForURL(/\/verify/);
  await admin.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await admin.getByRole('button', { name: 'Confirm' }).click();
  await skip2(admin);
  await admin.getByRole('heading', { name: /, Amaka$/ }).waitFor();

  // A lawyer joins
  await admin.goto(firmUrl('/settings/members'));
  await admin.getByRole('tab', { name: 'Invite someone' }).click();
  await admin.getByLabel('Email').fill(`bola-${run}@example.com`);
  await admin.getByLabel('Role', { exact: true }).selectOption('LAWYER');
  at = logSize();
  await admin.getByRole('button', { name: 'Send invite' }).click();
  const link = await fromLog(at, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
  const lctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const lawyer = await lctx.newPage();
  await lawyer.goto(link);
  await lawyer.getByLabel('Full name').fill('Bola Lawyer');
  await lawyer.getByLabel('Password', { exact: true }).fill(password);
  await lawyer.getByRole('button', { name: 'Join the firm' }).click();
  await skip2(lawyer);
  await lawyer.getByRole('heading', { name: /, Bola$/ }).waitFor();

  // Data: two courts, two cases (one Bola's), hearings across dates
  await admin.goto(firmUrl('/hearings'));
  const courts = (await call(admin, 'GET', '/courts')).body.courts;
  const [c1, c2] = [courts[0], courts[1]];
  const dir = (await call(admin, 'GET', '/members/directory')).body.members;
  const bola = dir.find((m) => m.fullName === 'Bola Lawyer');
  const client = (await call(admin, 'POST', '/clients', { type: 'INDIVIDUAL', name: 'Chidi Okafor' })).body;
  const caseA = (await call(admin, 'POST', '/cases', { title: 'Okafor v Lagos State', caseType: 'CIVIL', clientId: client.id, courtId: c1.id, assigneeIds: [bola.membershipId] })).body;
  const caseB = (await call(admin, 'POST', '/cases', { title: 'State v Adebayo', caseType: 'CRIMINAL', clientId: client.id, courtId: c2.id })).body;
  const H = async (caseId, date, time) => (await call(admin, 'POST', `/cases/${caseId}/hearings`, { purpose: 'MENTION', date, ...(time ? { time } : {}) })).body;
  await H(caseA.id, today, '09:30');
  await H(caseB.id, today, '11:00');
  await H(caseA.id, add(nextMonday, 1), '10:00');
  await H(caseB.id, add(today, 40));
  await H(caseA.id, add(today, -1)); // outcome missing
  ok('test data created', !!caseA.id && !!caseB.id);

  // ── List filters (Admin) ──
  await admin.goto(firmUrl('/hearings'));
  const settle = async (p) => { await p.waitForTimeout(150); await p.waitForFunction(() => !document.querySelector('[aria-busy="true"]'), null, { timeout: 10000 }); };
  const titles = async (p) => { await settle(p); return (await p.locator('main li').allTextContents()).join(' | '); };
  await admin.getByRole('heading', { name: 'Today' }).waitFor();
  ok('list shows upcoming hearings across dates', (await titles(admin)).includes('State v Adebayo'));
  await admin.getByLabel('Dates', { exact: true }).selectOption('next-week');
  await admin.getByText('Dates: Next week').waitFor();
  let t = await titles(admin);
  ok('"Next week" shows only next week', t.includes('Okafor v Lagos State') && !t.includes('State v Adebayo'), t.slice(0, 120));
  await admin.getByRole('button', { name: 'Remove filter Dates: Next week' }).click();
  await admin.getByLabel('Whose hearings').selectOption({ label: 'Bola Lawyer' });
  await admin.getByText('Assigned: Bola Lawyer').waitFor();
  await admin.waitForTimeout(400);
  t = await titles(admin);
  ok('"Whose hearings": a colleague\'s only', t.includes('Okafor v Lagos State') && !t.includes('State v Adebayo'));
  await admin.getByLabel('Whose hearings').selectOption({ label: 'My hearings' });
  ok('"My hearings" for an unassigned Admin: none', await seen(admin.getByText('No hearings match these filters')));
  await admin.getByRole('button', { name: 'Clear all' }).click();
  await admin.getByRole('button', { name: /^Filters/ }).click();
  const sheet = admin.getByRole('dialog', { name: 'Filter hearings' });
  await sheet.getByLabel('Court').selectOption(c2.id);
  await sheet.getByLabel('From').fill(add(today, 30));
  await sheet.getByLabel('To').fill(add(today, 20));
  ok('end date before start is flagged', await seen(sheet.getByText('The end date is before the start date')));
  await sheet.getByLabel('To').fill(add(today, 50));
  await sheet.getByRole('button', { name: 'Show hearings' }).click();
  await admin.getByText(`Court: ${c2.name}`).waitFor();
  await admin.waitForTimeout(400);
  t = await titles(admin);
  ok('court + chosen dates combine', t.includes('State v Adebayo') && !t.includes('Okafor'), t.slice(0, 120));
  ok('chips name both filters', await seen(admin.getByRole('button', { name: /^Remove filter Dates: / })));
  await admin.screenshot({ path: SHOTS + 'day11-list-filters.png', fullPage: true });
  await admin.getByRole('button', { name: 'Clear all' }).click();
  await admin.getByRole('tab', { name: 'Outcome missing' }).click();
  await admin.getByLabel('Dates', { exact: true }).selectOption('yesterday');
  ok('Outcome missing + Yesterday finds the missed hearing', await seen(admin.locator('main li').filter({ hasText: 'Okafor v Lagos State' })));

  // ── Calendar (Admin) ──
  await admin.goto(firmUrl('/hearings'));
  await admin.getByRole('button', { name: 'Calendar', exact: true }).click();
  const grid = admin.getByRole('table');
  await grid.waitFor();
  const todayCell = grid.getByRole('button', { name: /, today: 2 hearings$/ });
  // Since ab66d74 a day opens in a dialog; the hearing chips in the cell are links.
  ok('calendar: today shows 2 hearings', await seen(todayCell));
  const chips = grid.locator('td').filter({ has: admin.getByRole('button', { name: /, today: 2 hearings$/ }) }).getByRole('link');
  ok('wide screens show hearings inside the day', await seen(chips.filter({ hasText: /9:30 am Okafor v Lagos State/ })), (await chips.evaluateAll((ls) => ls.map((l) => l.getAttribute('aria-label') + ' / ' + l.textContent))).join(' | '));
  await todayCell.focus();
  await admin.keyboard.press('Enter');
  const dayDialog = admin.getByRole('dialog');
  ok('calendar: the day opens with today\'s hearings and times', await seen(dayDialog.getByText('Okafor v Lagos State').first()) && await seen(dayDialog.getByText(/9:30\s*am/).first()), (await dayDialog.count()) + ' · ' + (await dayDialog.first().innerText().catch(() => 'none')).replace(/\s+/g, ' ').slice(0, 300));
  await admin.keyboard.press('Escape');
  await dayDialog.waitFor({ state: 'detached' }).catch(() => {});
  await admin.screenshot({ path: SHOTS + 'day11-calendar.png', fullPage: true });
  const yday = add(today, -1);
  if (yday.slice(0, 7) === today.slice(0, 7)) {
    const ycell = grid.getByRole('button', { name: /: 1 hearing$/ }).first();
    ok('a missed hearing says "No outcome" in words', await seen(grid.getByText('No outcome ·').first()));
    void ycell;
  }
  await admin.getByRole('button', { name: /^Next month/ }).click();
  await admin.waitForURL(/month=/);
  const nm = add(today, 40).slice(0, 7);
  if (nm !== today.slice(0, 7)) {
    // Hearing at today+40 lands in next month or the one after
  }
  ok('next month moves the calendar', await seen(admin.getByRole('heading', { level: 2 }).filter({ hasText: /\d{4}/ })));
  await admin.getByRole('button', { name: 'Today', exact: true }).click();
  ok('Today returns to this month', await admin.waitForURL((u) => !u.search.includes('month='), { timeout: 5000 }).then(() => true, () => false));
  await admin.getByRole('button', { name: /^Filters/ }).click();
  await admin.getByRole('dialog', { name: 'Filter hearings' }).getByLabel('Court').selectOption(c1.id);
  await admin.getByRole('dialog', { name: 'Filter hearings' }).getByRole('button', { name: 'Show hearings' }).click();
  ok('court filter applies to the calendar', await seen(grid.getByRole('button', { name: /, today: 1 hearing$/ })));
  await admin.reload();
  ok('calendar and filters survive a reload (in the address)', await seen(admin.getByRole('table').getByRole('button', { name: /, today: 1 hearing$/ })));

  // ── Lawyer: own cases only, no "Whose" picker ──
  await lawyer.goto(firmUrl('/hearings?mode=calendar'));
  await lawyer.getByRole('table').waitFor();
  ok('lawyer: calendar shows only assigned cases', await seen(lawyer.getByRole('table').getByRole('button', { name: /, today: 1 hearing$/ })));
  ok('lawyer: no "Whose hearings" picker', (await lawyer.getByLabel('Whose hearings').count()) === 0);

  // ── Phone ──
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
  const p = await phone.newPage();
  await p.goto(firmUrl('/hearings'));
  await p.getByRole('heading', { name: 'Today' }).waitFor();
  ok('phone: list with filters fits', await noSideways(p));
  await p.screenshot({ path: SHOTS + 'day11-phone-list.png', fullPage: true });
  await p.getByRole('button', { name: 'Calendar', exact: true }).click();
  await p.getByRole('table').waitFor();
  ok('phone: calendar fits (no sideways scroll)', await noSideways(p));
  const cellBox = await p.getByRole('table').getByRole('button').first().boundingBox();
  ok('phone: day cells are big enough to tap', cellBox.width >= 44 && cellBox.height >= 44, `${Math.round(cellBox.width)}×${Math.round(cellBox.height)}`);
  await p.getByRole('table').getByRole('button', { name: /, today: 2 hearings$/ }).tap();
  ok('phone: tapping a day lists its hearings', await seen(p.getByRole('list', { name: /^Hearings on / })));
  await p.screenshot({ path: SHOTS + 'day11-phone-calendar.png', fullPage: true });
} catch (e) {
  for (const pg of browser.contexts().flatMap((c) => c.pages())) await pg.screenshot({ path: SHOTS + `day11-crash-${browser.contexts().indexOf(pg.context())}.png`, fullPage: true }).catch(() => {});
  results.push(`CRASH ${e.message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length} pass, ${results.filter((r) => !r.startsWith('PASS')).length} fail`);
}
