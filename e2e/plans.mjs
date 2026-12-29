import './lib/reset-first.mjs';
import { readFileSync } from 'node:fs';
import { WEB, HOST, LOG, SHOTS, apiScript, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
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
const urlOf = (slug, path = '/') => `http://${slug}.${HOST}${path}`;

const A = { key: 'p', first: 'Amaka', name: 'Amaka Admin' };
for (const p of [A]) { p.email = `${p.key}-${run}@example.com`; p.slug = `acc${p.key}-${run}`; p.firm = `Chambers ${p.key.toUpperCase()} ${run}`; }

async function signup(page, p) {
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(p.firm);
  await page.getByLabel('Web address').fill(p.slug);
  await page.getByLabel('Firm email').fill(`office-${p.key}-${run}@example.com`);
  await page.getByLabel('Firm phone').fill('0803 123 4567');
  await page.getByLabel('Full name').fill(p.name);
  await page.getByLabel('Your email').fill(p.email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const at = logSize();
  await page.getByRole('button', { name: 'Create firm' }).click();
  await page.waitForURL(/\/verify/);
  await page.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: new RegExp(`, ${p.first}$`) }).waitFor();
}
const greets = (page, p) => seen(page.getByRole('heading', { name: new RegExp(`, ${p.first}$`) }));


const browser = await launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await ctx.newPage();
  await signup(page, A);
  await page.goto(urlOf(A.slug, '/settings/billing'));
  const card = (n) => page.getByRole('group', { name: `${n} plan` });
  await card('Solo').waitFor();
  for (const n of ['Solo', 'Chambers', 'Firm', 'Pro']) ok(`${n} card shows`, await seen(card(n)));
  ok('no Enterprise card in the grid', !(await card('Enterprise').count()));
  ok('Recommended badge on Chambers', await seen(card('Chambers').getByText('Recommended')));
  ok('no Recommended badge on Firm', !(await card('Firm').getByText('Recommended').count()));
  ok('Chambers ₦25,000 a month', await seen(card('Chambers').getByText('₦25,000')));
  ok('Chambers: 3 people, 10 GB', await seen(card('Chambers').getByText('3 people')) && await seen(card('Chambers').getByText('10 GB of documents')));
  ok('Firm: client update links', await seen(card('Firm').getByText('Client update links (no login)')));
  ok('Pro: analytics dashboard', await seen(card('Pro').getByText('Analytics dashboard')));
  ok('no Coming soon on any card', !(await page.getByRole('group', { name: / plan$/ }).getByText('Coming soon').count()));
  ok('no founding label before marking', !(await page.getByText('Founding firm').count()));
  // The settings column is ~900 px wide, too narrow for four cards: two rows of two.
  const bs = await Promise.all(['Solo', 'Chambers', 'Firm', 'Pro'].map(async (n) => await card(n).boundingBox()));
  ok('desktop: two rows of two cards', Math.round(bs[0].y) === Math.round(bs[1].y) && Math.round(bs[2].y) === Math.round(bs[3].y) && bs[2].y > bs[0].y + bs[0].height - 1, bs.map((b) => Math.round(b.y)).join(','));
  await page.screenshot({ path: `${SHOTS}/plans-desktop.png`, fullPage: true });

  const out = apiScript('founding:mark', A.slug);
  ok('CLI marks the firm', /founding firm/.test(out), out.trim().split('\n').pop());
  await page.reload();
  await card('Chambers').waitFor();
  ok('Founding firm label', await seen(card('Chambers').getByText('Founding firm')));
  ok('Chambers founding price ₦12,500', await seen(card('Chambers').getByText('₦12,500')));
  ok('full price struck through', await card('Chambers').locator('s', { hasText: '₦25,000' }).count() === 1);
  await page.getByText('Annual').first().click();
  ok('annual founding ₦125,000 with ₦250,000 struck', await seen(card('Chambers').getByText('₦125,000')) && await card('Chambers').locator('s', { hasText: '₦250,000' }).count() === 1);
  await page.screenshot({ path: `${SHOTS}/plans-founding-desktop.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await card('Solo').waitFor();
  const w = await Promise.all(['Solo', 'Chambers'].map(async (n) => (await card(n).boundingBox())));
  ok('phone: cards stack in one column', w[1].y > w[0].y + w[0].height - 1 && Math.abs(w[0].x - w[1].x) < 2);
  ok('phone: no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: `${SHOTS}/plans-founding-phone.png`, fullPage: true });

  apiScript('founding:unmark', A.slug);

  const pub = await (await browser.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  await pub.goto(`${WEB}/pricing`);
  for (const n of ['Solo', 'Chambers', 'Firm', 'Pro']) ok(`pricing page: ${n}`, await seen(pub.getByRole('heading', { name: n, exact: true })));
  ok('pricing page: Recommended badge', await seen(pub.getByText('Recommended').first()));
  ok('pricing page: client update links', await seen(pub.getByText('Client update links (no login)')));
  await pub.screenshot({ path: `${SHOTS}/pricing-desktop.png`, fullPage: true });
  await pub.setViewportSize({ width: 390, height: 844 });
  ok('pricing phone: no sideways scroll', await pub.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await pub.screenshot({ path: `${SHOTS}/pricing-phone.png`, fullPage: true });
} finally {
  await browser.close();
  console.log(results.join('\n'));
}
