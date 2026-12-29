import { readFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, launch } from './lib/stack.mjs';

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
const P = { first: 'Pat', name: 'Pat Partner', email: `p-${run}@example.com` };
async function sendInvite(admin, email, role = 'LAWYER', slug = A.slug) {
  const at = logSize();
  await admin.goto(urlOf(slug, '/settings/members'));
  await admin.getByRole('tab', { name: 'Invite someone' }).click();
  await admin.getByLabel('Email').fill(email);
  await admin.getByLabel('Role', { exact: true }).selectOption(role);
  await admin.getByRole('button', { name: 'Send invite' }).click();
  return fromLog(at, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
}
try {
  const admin = await (await browser.newContext()).newPage();
  await signup(admin, A);
  const adminB = await (await browser.newContext()).newPage();
  await signup(adminB, B);
  for (const [tag, vp] of [['desk', { width: 1280, height: 860 }], ['phone', { width: 390, height: 844 }]]) {
    P.email = `p-${tag}-${run}@example.com`;
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    // Pat joins firm A, then leaves it: an account with no firm.
    await page.goto(await sendInvite(admin, P.email));
    await page.getByLabel('Full name').fill(P.name);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Join the firm' }).click();
    await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
    await greets(page, P);
    const left = await page.evaluate(async ([u, slug]) => (await fetch(u, { method: 'POST', credentials: 'include', headers: { 'x-firm-slug': slug } })).status, [`${API}/members/leave`, A.slug]);
    await page.goto(`${WEB}/login`);
    await page.goto(urlOf(A.slug));
    await page.waitForURL(/no-firm|login/, { timeout: 8000 }).catch(() => {});
    if (!/no-firm/.test(page.url())) await page.goto(`${WEB}/no-firm`);
    ok(`${tag}: left the only firm (${left}) → "You're not in a firm yet"`, await seen(page.getByRole('heading', { name: "You're not in a firm yet" })));
    ok(`${tag}: no invites: says how to get one`, await seen(page.getByText('Ask an Admin of the firm to invite you.', { exact: false })));
    ok(`${tag}: shows Create a firm, Sign in with another email, Log out`,
      await seen(page.getByRole('button', { name: 'Create a firm' })) && await seen(page.getByRole('button', { name: 'Sign in with another email' })) && await seen(page.getByRole('button', { name: 'Log out' })));
    await sendInvite(adminB, P.email, 'STAFF', B.slug);
    await page.reload();
    ok(`${tag}: the new invite is listed`, await seen(page.getByRole('button', { name: `Join ${B.firm} as Staff` })));
    await page.screenshot({ path: `${SHOTS}nofirm-${tag}.png` });
    if (tag === 'desk') {
      await page.getByRole('button', { name: 'Create a firm' }).click();
      await page.waitForURL(/\/signup\?.*add-firm=1/);
      ok('Create a firm opens sign-up in add-firm mode', await seen(page.getByText('Use the email and password you already log in with')));
      await page.goBack();
    }
    await page.getByRole('button', { name: `Join ${B.firm} as Staff` }).click();
    await page.waitForURL((u) => u.hostname.startsWith(`${B.slug}.`), { timeout: 10000 }).catch(() => {});
    ok(`${tag}: Join takes them into that firm`, await greets(page, P), page.url());
    await ctx.close();
  }
} finally { await browser.close(); console.log(results.join('\n')); console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length}`); }
