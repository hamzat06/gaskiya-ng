import { readFileSync } from 'node:fs';
import { WEB, HOST, LOG, SHOTS, launch } from './lib/stack.mjs';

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

const A = { key: 'a', first: 'Amaka', name: 'Amaka Admin' };
const B = { key: 'b', first: 'Bola', name: 'Bola Bello' };
const C = { key: 'c', first: 'Chidi', name: 'Chidi Cole' };
for (const p of [A, B, C]) { p.email = `${p.key}-${run}@example.com`; p.slug = `acc${p.key}-${run}`; p.firm = `Chambers ${p.key.toUpperCase()} ${run}`; }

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
  for (const [tag, vp] of [['desk', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const page = await (await browser.newContext({ viewport: vp, deviceScaleFactor: 2 })).newPage();
    await page.goto(`${WEB}/`);
    await page.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: 'Help' }).click();
    ok(`${tag}: footer Help link opens /help`, await seen(page.getByRole('heading', { name: 'Help', level: 1 })));
    await page.screenshot({ path: `${SHOTS}help-index-${tag}.png` });
    await page.getByRole('link', { name: /Several firms and accounts/ }).click();
    ok(`${tag}: article opens`, await seen(page.getByRole('heading', { name: 'Several firms and accounts', level: 1 })));
    ok(`${tag}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
    await page.screenshot({ path: `${SHOTS}help-article-${tag}.png`, fullPage: true });
  }
  const page = await (await browser.newContext()).newPage();
  await signup(page, A);
  await page.getByRole('button', { name: 'Help' }).first().click();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), page.getByRole('menuitem', { name: 'Help articles' }).click()]);
  await tab.waitForLoadState();
  ok('Help menu: "Help articles" opens /help in a new tab', /\/help$/.test(tab.url()), tab.url());
} finally { await browser.close(); console.log(results.join('\n')); }
