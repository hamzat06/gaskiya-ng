import './lib/reset-first.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { opsLogin } from './lib/ops-login.mjs';
import { WEB, OPS, HOST, LOG, OUTPUT, apiExec, apiScript, db as e2eDb, launch, screensDir } from './lib/stack.mjs';

const SHOTS = screensDir('founding-step-down');
const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
const seen = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true, () => false);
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

const db = await e2eDb(); // the browser-check database only (lib/stack.mjs)

const A = { key: 'f', first: 'Funmi', name: 'Funmi Founding' };
A.email = `f-${run}@example.com`; A.slug = `found-${run}`; A.firm = `Founding Chambers ${run}`;

async function signup(page, p) {
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(p.firm);
  await page.getByLabel('Web address').fill(p.slug);
  await page.getByLabel('Firm email').fill(`office-${run}@example.com`);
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

const fmt = (d) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).format(d).replace(/,/g, '');

const browser = await launch();
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await signup(page, A);
  const out = apiScript('founding:mark', A.slug);
  ok('marked as a founding firm (e2e database)', /founding/i.test(out));

  // 1. Marked, not paid yet: the 12 months haven't started.
  await page.goto(urlOf(A.slug, '/settings/billing'));
  const card = (n) => page.getByRole('group', { name: `${n} plan` });
  await card('Chambers').waitFor();
  ok('before paying: "for your first 12 months"', await seen(card('Chambers').getByText('50% off for your first 12 months, then ₦18,750 a month (25% off) for as long as you stay subscribed.')));
  ok('before paying: full price struck through', await card('Chambers').locator('s', { hasText: '₦25,000' }).count() === 1);
  await card('Chambers').scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/desktop-1-before-first-payment.png` });

  // 2. Pays for Chambers monthly during the trial: the 12 months start when the trial ends.
  // The dialog is checked here; the payment itself is written as completeCheckout writes it (the
  // local stack uses Paystack's test checkout, which a script can't pass; the API tests pay with
  // the fake driver).
  await card('Chambers').getByRole('button', { name: /Choose Chambers, monthly/ }).click();
  const dialog = page.getByRole('dialog');
  ok('dialog: founding line', await seen(dialog.getByText(/50% off until .+, then ₦18,750 a month \(25% off\) for as long as you stay subscribed\./)));
  ok('dialog: pay ₦12,500', await seen(dialog.getByRole('button', { name: /Pay ₦12,500 on Paystack/ })));
  await dialog.getByRole('button', { name: 'Not now' }).click();
  const f0 = (await db.query('select id, trial_ends_at from firms where slug = $1', [A.slug])).rows[0];
  const start = f0.trial_ends_at;
  const addMonths = (d, n) => { const x = new Date(d); x.setUTCMonth(x.getUTCMonth() + n); return x; };
  await db.query(`insert into subscriptions (id, firm_id, plan, interval, status, current_period_start, current_period_end, authorization_code, card_brand, card_last4, card_expires, billing_email, updated_at)
    values (gen_random_uuid(), $1, 'CHAMBERS', 'MONTHLY', 'ACTIVE', $2, $3, 'AUTH_e2e_${run}', 'Visa', '4081', '12/30', $4, now())`, [f0.id, start, addMonths(start, 1), A.email]);
  await db.query(`update firms set plan = 'CHAMBERS', subscription_status = 'ACTIVE', founding_discount_started_at = $2, founding_step_down_at = $3 where id = $1`, [f0.id, start, addMonths(start, 12)]);
  await page.reload();
  await card('Chambers').waitFor();
  const firm = (await db.query('select id, founding_discount_started_at, founding_step_down_at, trial_ends_at from firms where slug = $1', [A.slug])).rows[0];
  const stepDown = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' }).format(firm.founding_step_down_at);
  const line = `50% off until ${stepDown}, then ₦18,750 a month (25% off) for as long as you stay subscribed.`;
  ok('Your plan: founding line with the step-down date', await seen(page.getByText(line).first()), stepDown);
  ok('Chambers card: same line', await seen(card('Chambers').getByText(line)));
  await page.screenshot({ path: `${SHOTS}/desktop-2-paying-at-50.png` });

  // 3. Switching to annual later is at 25%, said before confirming.
  await page.locator('label', { hasText: 'Annual' }).first().click();
  ok('annual card at 25%', await seen(card('Chambers').getByText('25% off for as long as you stay subscribed.')));
  await card('Chambers').getByRole('button', { name: /Chambers, annual/ }).click();
  const notice = 'Switching to annual now is charged at your 25% founding price (₦187,500 a year). Annual at 50% is only available at your first payment.';
  ok('annual switch: the 25% notice', await seen(dialog.getByText(notice)));
  ok('annual switch: nothing to pay now', await seen(dialog.getByText('Nothing')));
  await page.screenshot({ path: `${SHOTS}/desktop-3-annual-switch-notice.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/phone-2-annual-switch-notice.png` });
  ok('phone: dialog has no sideways scroll', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await dialog.getByRole('button', { name: 'Not now' }).click();
  await page.locator('label', { hasText: 'Monthly' }).first().click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: `${SHOTS}/phone-1-paying-at-50.png` });
  await page.setViewportSize({ width: 1280, height: 900 });

  // 4. Twelve months later (dates moved in the e2e database): 25% off while subscribed.
  const DAY = 86_400_000;
  const now = Date.now();
  await db.query('update firms set founding_discount_started_at = $2, founding_step_down_at = $3 where id = $1', [firm.id, new Date(now - 370 * DAY), new Date(now - 5 * DAY)]);
  await db.query('update subscriptions set current_period_start = $2, current_period_end = $3 where firm_id = $1', [firm.id, new Date(now - 5 * DAY), new Date(now + 25 * DAY)]);
  await page.reload();
  await card('Chambers').waitFor();
  ok('at 25%: "25% off for as long as you stay subscribed."', await seen(page.getByText('25% off for as long as you stay subscribed.').first()));
  ok('at 25%: plan price ₦18,750 a month', await seen(page.getByText('Chambers plan · ₦18,750 a month')));
  await page.screenshot({ path: `${SHOTS}/desktop-4-at-25-while-subscribed.png` });

  // 5. Operator console: dashboard split and the firm's founding dates.
  const ops = await opsLogin(browser, { viewport: { width: 1280, height: 900 } });
  const counts = (await db.query(`select count(*)::int n from firms where is_founding_member`)).rows[0].n;
  ok('dashboard: founding firms split by tier', await seen(ops.getByText(new RegExp(`Founding firms: ${counts} of 10 used \\(\\d+ at 50%, \\d+ at 25%\\)`))));
  await ops.screenshot({ path: `${SHOTS}/ops-1-dashboard.png` });
  await ops.goto(`${OPS}/firms/${firm.id}`);
  ok('firm page: discount 25%', await seen(ops.getByText('25% off (for as long as they stay subscribed)')));
  ok('firm page: discount started', await seen(ops.getByText(fmt(new Date(now - 370 * DAY)))));
  ok('firm page: step-down date', await seen(ops.getByText(fmt(new Date(now - 5 * DAY)))));
  await ops.getByText('Founding discount').scrollIntoViewIfNeeded();
  await ops.screenshot({ path: `${SHOTS}/ops-2-firm-founding-dates.png` });

  // 6. The step-down email, as the template renders it.
  const html = apiExec('npx', ['tsx', '-e', `import { foundingStepDownTemplate } from './src/notifications/email.templates.ts'; process.stdout.write(foundingStepDownTemplate({ firmName: '${A.firm}', change: '₦12,500 to ₦18,750 a month', on: '${stepDown}', link: '${urlOf(A.slug, '/settings/billing')}' }).html)`]);
  const file = `${OUTPUT}/step-down-email.html`;
  writeFileSync(file, html);
  const mail = await (await browser.newContext({ viewport: { width: 700, height: 700 } })).newPage();
  await mail.goto(`file://${file}`);
  ok('email: the agreed sentence', await seen(mail.getByText(`Your founding price changes from ₦12,500 to ₦18,750 a month on ${stepDown}. You keep 25% off for as long as you stay subscribed.`)));
  await mail.screenshot({ path: `${SHOTS}/email-step-down-notice.png`, fullPage: true });
} finally {
  await browser.close();
  await db.end();
  console.log(results.join('\n'));
}
