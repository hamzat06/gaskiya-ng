// The dashboard, tightened (30 Dec 2026), on the demo firm: "Next 7 days" (not "Later this
// week"), no "Recently updated cases"; each list at most 5 rows, then "See all (N)" with the
// API's count; tiles say "In the firm" for Admins and "Yours" for Lawyers; on phones the order is
// tiles, Today in court, Outcome missing, Next 7 days, Needs a date, Quick actions; on wider pages
// Needs a date sits under Quick actions; case rows with no date show the cases icon and Needs a
// date the calendar; the Subscription card shows only to Admins and only when action is needed.
import { API, WEB, firmUrl, launch, sql } from './lib/stack.mjs';

const SLUG = 'demo-chambers';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`); };
const seen = (loc, timeout = 6000) => loc.waitFor({ timeout }).then(() => true, () => false);

async function signIn(browser, email, width) {
  const page = await (await browser.newContext({ viewport: { width, height: 900 } })).newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
  await page.getByRole('button', { name: /Log in/ }).click();
  await page.waitForURL(/demo-chambers/, { timeout: 15000 });
  return page;
}
/** The dashboard with every list loaded. */
async function open(page) {
  await page.goto(firmUrl(SLUG, '/'));
  await page.getByRole('region', { name: 'Today in court' }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"], main .animate-pulse'));
}
/** The API's counts for this person, from inside the page (their cookies). */
const counts = (page) => page.evaluate(async ([api, slug]) => {
  const get = (p) => fetch(api + p, { credentials: 'include', headers: { 'x-firm-slug': slug } }).then((r) => r.json());
  return { ...(await get('/hearings/counts')), ...(await get('/cases/counts')) };
}, [API, SLUG]);
const region = (page, name) => page.getByRole('region', { name, exact: true });
const rows = (page, name) => region(page, name).getByRole('listitem');
/** "See all (N)" in a region: N, or null when there is no link. */
async function seeAll(page, name) {
  const link = region(page, name).getByRole('link', { name: /^See all/ });
  if (!(await link.count())) return null;
  return Number((await link.textContent()).match(/\((\d+)\)/)?.[1]);
}
const top = async (loc) => (await loc.boundingBox())?.y ?? NaN;

const browser = await launch();
try {
  for (const [who, email] of [['Admin', 'demo.admin@example.ng'], ['Lawyer', 'demo.lawyer@example.ng']]) {
    const page = await signIn(browser, email, 1280);
    await open(page);
    const c = await counts(page);
    ok(`${who}: "Next 7 days" list, no "Later this week"`, await seen(region(page, 'Next 7 days')) && !(await page.getByText('Later this week').count()));
    ok(`${who}: no "Recently updated cases"`, !(await page.getByText('Recently updated cases').count()));
    const hint = who === 'Admin' ? 'In the firm' : 'Yours';
    ok(`${who}: tiles say "${hint}"`, (await page.getByRole('link', { name: new RegExp(`^Today.*${hint}`) }).count()) === 1 && (await page.getByRole('link', { name: new RegExp(`^Next 7 days.*${hint}`) }).count()) === 1);
    const tile = async (label) => Number((await page.getByRole('link', { name: new RegExp(`^${label}`) }).first().textContent()).slice(label.length).match(/\d+/)?.[0]);
    ok(`${who}: tiles show the API's counts`, (await tile('Today')) === c.today && (await tile('Next 7 days')) === c.next7Days, JSON.stringify(c));

    const lists = [
      ['Today in court', c.today],
      ['Outcome missing', c.missing],
      ['Next 7 days', c.next7Days - c.today],
      ['Needs a date', c.needsDate],
    ];
    for (const [name, total] of lists) {
      if (!total) { ok(`${who}: ${name}: nothing to list`, !(await rows(page, name).count())); continue; }
      const shown = await rows(page, name).count();
      const n = await seeAll(page, name);
      ok(`${who}: ${name}: ${Math.min(total, 5)} of ${total} shown, ${total > 5 ? `"See all (${total})"` : 'no See all'}`, shown === Math.min(total, 5) && (total > 5 ? n === total : n === null), `shown ${shown}, See all ${n}`);
    }
    // Wider pages: Needs a date in the side column, under Quick actions.
    const quick = page.getByText('Quick actions', { exact: true });
    const needs = region(page, 'Needs a date');
    const today = region(page, 'Today in court');
    const nb = await needs.boundingBox(), tb = await today.boundingBox();
    ok(`${who}: Needs a date in the side column`, nb.x >= tb.x + tb.width, `x ${Math.round(nb.x)} vs ${Math.round(tb.x + tb.width)}`);
    if (await quick.count()) ok(`${who}: … under Quick actions`, nb.y > (await top(quick)));
    ok(`${who}: Needs a date rows show the calendar icon`, (await needs.locator('li svg.lucide-calendar-days').count()) === (await rows(page, 'Needs a date').count()));
    ok(`${who}: no Subscription card (nothing needs doing)`, !(await page.getByRole('region', { name: 'Subscription' }).count()));

    // Phone order.
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    const order = ['Today in court', 'Outcome missing', 'Next 7 days', 'Needs a date'];
    const ys = [];
    for (const name of order) if (await region(page, name).count()) ys.push([name, await top(region(page, name))]);
    if (await quick.count()) ys.push(['Quick actions', await top(quick)]);
    const tilesEnd = await page.getByRole('link', { name: /^Today/ }).first().boundingBox();
    const inOrder = ys.every(([, y], i) => i === 0 ? y > tilesEnd.y + tilesEnd.height : y > ys[i - 1][1]);
    ok(`${who} phone: tiles, ${ys.map(([n]) => n).join(', ')}`, inOrder, ys.map(([n, y]) => `${n} ${Math.round(y)}`).join(' · '));

    // Case rows with no date show the cases icon (Cases page, phone rows).
    if (who === 'Admin') {
      await page.goto(firmUrl(SLUG, '/cases?sort=needs-date'));
      const caseRows = page.locator('ul[aria-label="Cases"] > li');
      await caseRows.first().waitFor();
      ok('case rows with no date show the cases icon', (await caseRows.first().locator('svg.lucide-briefcase').count()) === 1 && !(await caseRows.first().locator('svg.lucide-calendar-days').count()));
    }
    await page.context().close();
  }

  // The Subscription card: the trial ends in 3 days. Admins see it with its button; Lawyers don't.
  const was = sql(`select to_char(trial_ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') from firms where slug = '${SLUG}'`);
  sql(`update firms set trial_ends_at = now() + interval '3 days' where slug = '${SLUG}'`);
  try {
    const admin = await signIn(browser, 'demo.admin@example.ng', 1280);
    await open(admin);
    const card = admin.getByRole('region', { name: 'Subscription' });
    ok('trial ending within 7 days: Admin sees the Subscription card', await seen(card) && await seen(card.getByText(/^Trial ends /)));
    ok('… with "Choose a plan"', await seen(card.getByRole('link', { name: 'Choose a plan' })));
    const sb = await card.boundingBox(), qb = await admin.getByText('Quick actions', { exact: true }).boundingBox();
    ok('… at the top of the side column', sb.y < qb.y);
    await admin.context().close();
    const lawyer = await signIn(browser, 'demo.lawyer@example.ng', 1280);
    await open(lawyer);
    ok('Lawyers never see the Subscription card', !(await lawyer.getByRole('region', { name: 'Subscription' }).count()));
    await lawyer.context().close();
  } finally {
    sql(`update firms set trial_ends_at = '${was}' where slug = '${SLUG}'`);
  }
} catch (e) {
  ok('script ran to the end', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
}
