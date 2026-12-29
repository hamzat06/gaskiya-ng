import { readFileSync } from 'node:fs';
import { WEB, LOG, SHOTS, firmUrl, launch } from './lib/stack.mjs';
const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `bill-${run}`;
const logSize = () => readFileSync(LOG, 'utf8').length;
async function fromLog(after, re) {
  for (let i = 0; i < 40; i++) {
    const m = [...readFileSync(LOG, 'utf8').slice(after).matchAll(re)].pop();
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`nothing matching ${re} in log`);
}
const results = [];
const ok = (name, pass, extra = '') => results.push(`${pass ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
try {
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(`Billing ${run}`);
  await page.getByLabel('Web address').fill(slug);
  await page.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await page.getByLabel('Firm phone').fill('0803 123 4567');
  await page.getByLabel('Full name').fill('Amaka Admin');
  await page.getByLabel('Your email').fill(`admin-${run}@example.com`);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const at = logSize();
  await page.getByRole('button', { name: 'Create firm' }).click();
  await page.waitForURL(/\/verify/);
  await page.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await page.getByRole('button', { name: 'Confirm' }).click();
  // Since 27 Dec the two-step setup screen follows verification; it can be skipped.
  await page.waitForURL(/two-step\/setup/, { timeout: 8000 });
  ok('two-step setup is offered after verifying', true);
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByRole('heading', { name: /, Amaka$/ }).waitFor();
  await page.goto(firmUrl(slug, '/settings/billing'));
  await page.getByRole('heading', { name: 'Plans' }).waitFor();
  await page.getByRole('button', { name: /^Choose Firm/ }).click();
  // "Pay now" is part of the price quote the dialog fetches (/billing/quote); a skeleton shows
  // until it arrives. Wait for it rather than looking once (that failed 3 of 5 full runs, 30 Dec).
  ok('the plan dialog offers to pay now', await page.getByRole('dialog').getByText('Pay now').waitFor({ timeout: 10000 }).then(() => true, () => false));
  await page.screenshot({ path: SHOTS + 'd8a-dialog.png' });
  // Paystack test mode: we only check the hand-off to Paystack's checkout, never its page.
  const handoff = page.waitForRequest((r) => /checkout\.paystack\.com/.test(r.url()), { timeout: 30000 });
  await page.getByRole('button', { name: /on Paystack/ }).click();
  const req = await handoff;
  ok('paying hands off to Paystack checkout', new URL(req.url()).host === 'checkout.paystack.com', new URL(req.url()).host);
} catch (e) {
  results.push(`CRASH ${e.message.split('\n')[0]}`);
  process.exitCode = 1;
  await page.screenshot({ path: SHOTS + 'd8a-crash.png' }).catch(() => {});
}
await browser.close();
console.log(results.join('\n'));
const passed = results.filter((r) => r.startsWith('PASS')).length;
console.log(`\n${passed}/${results.length} passed`);
