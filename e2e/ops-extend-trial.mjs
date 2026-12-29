// "Extend trial" in the console (30 Dec 2026): a new firm's trial is extended from its console page
// to a chosen last day. More than 60 days from today is refused with the reason shown in the
// dialog; a valid day moves the trial to the end of that day (Lagos), records the operator audit
// entry with its reason, emails the firm's Admin (the log driver writes it to the stack log) and
// shows on the firm's billing page as that day.
import './lib/reset-first.mjs';
import { readFileSync } from 'node:fs';
import { opsLogin } from './lib/ops-login.mjs';
import { WEB, OPS, LOG, db as e2eDb, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; if (!cond) process.exitCode = 1; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`); };
const seen = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true, () => false);
const logSize = () => readFileSync(LOG, 'utf8').length;
async function fromLog(after, re) {
  for (let i = 0; i < 40; i++) {
    const m = [...readFileSync(LOG, 'utf8').slice(after).matchAll(re)].pop();
    if (m) return m[1] ?? m[0];
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
}
/** Today's date in Lagos as YYYY-MM-DD, plus n days. */
const lagosKey = (n = 0) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const P = { first: 'Tolu', name: 'Tolu Trial', email: `t-${run}@example.com`, slug: `trial-${run}`, firm: `Trial Chambers ${run}` };
const db = await e2eDb(); // the browser-check database only (lib/stack.mjs)
const browser = await launch();
try {
  // A new firm, on its 14-day trial.
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(P.firm);
  await page.getByLabel('Web address').fill(P.slug);
  await page.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await page.getByLabel('Firm phone').fill('0803 123 4567');
  await page.getByLabel('Full name').fill(P.name);
  await page.getByLabel('Your email').fill(P.email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  let at = logSize();
  await page.getByRole('button', { name: 'Create firm' }).click();
  await page.waitForURL(/\/verify/);
  await page.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: new RegExp(`, ${P.first}$`) }).waitFor();
  const firm = (await db.query('select id, trial_ends_at, subscription_status from firms where slug = $1', [P.slug])).rows[0];
  ok('new firm is on its trial', firm?.subscription_status === 'TRIAL');

  const ops = await opsLogin(browser, { viewport: { width: 1280, height: 900 } });
  await ops.goto(`${OPS}/firms/${firm.id}`);
  const open = ops.getByRole('button', { name: 'Extend the trial' });
  ok('firm page: "Extend the trial" is on', await seen(open) && await open.isEnabled());
  await open.click();
  const dialog = ops.getByRole('dialog');
  const day = dialog.getByLabel('New last day of the trial');
  ok('dialog: a date field limited to tomorrow … 60 days from today', (await day.getAttribute('min')) === lagosKey(1) && (await day.getAttribute('max')) === lagosKey(60), `${await day.getAttribute('min')} … ${await day.getAttribute('max')}`);
  const confirm = dialog.getByRole('button', { name: 'Extend' });
  await dialog.getByLabel('Reason').fill('Payments not open yet; keep testing');

  // 61 days: refused by the API, whatever the field allows.
  await day.fill(lagosKey(61));
  await confirm.click();
  ok('61 days from today: refused, reason shown', await seen(dialog.getByText(/at most 60 days from today/)));
  ok('… trial unchanged', (await db.query('select trial_ends_at from firms where id = $1', [firm.id])).rows[0].trial_ends_at.getTime() === firm.trial_ends_at.getTime());

  // 30 days: done.
  const endsOn = lagosKey(30);
  await day.fill(endsOn);
  at = logSize();
  await confirm.click();
  ok('30 days from today: the dialog closes', await dialog.waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));
  const after = (await db.query('select trial_ends_at, subscription_status from firms where id = $1', [firm.id])).rows[0];
  const expected = new Date(new Date(`${lagosKey(31)}T00:00:00+01:00`).getTime() - 1);
  ok('trial now ends at the end of the chosen day (Lagos)', after.trial_ends_at.getTime() === expected.getTime() && after.subscription_status === 'TRIAL', after.trial_ends_at.toISOString());
  const audit = (await db.query(`select reason, detail from operator_audit_logs where firm_id = $1 and action like '%trial%' order by created_at desc limit 1`, [firm.id])).rows[0];
  ok('operator audit: the reason and the chosen day', audit?.reason === 'Payments not open yet; keep testing' && audit?.detail?.endsOn === endsOn, JSON.stringify(audit));
  const subject = await fromLog(at, new RegExp(`To: ${P.email.replace(/[.]/g, '\\.')}\\n(?:api \\| )?Subject: (.*free trial now runs to.*)`, 'g'));
  ok("the firm's Admin is emailed", !!subject, subject ?? 'no email');

  // The firm's billing page shows the new end.
  await page.goto(`http://${P.slug}.${new URL(WEB).host}/settings/billing`);
  const shown = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${endsOn}T12:00:00Z`)).replace(/,/g, '');
  ok(`billing page shows the trial running to ${shown}`, await seen(page.getByText(new RegExp(shown.replace(/ /g, '\\s+')))));
} catch (e) {
  ok('script ran to the end', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  await db.end();
  console.log(`\n${pass} passed, ${fail} failed`);
}
