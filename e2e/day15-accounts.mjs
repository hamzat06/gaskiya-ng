import { readFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, launch } from './lib/stack.mjs';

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
  // Three people, each with their own firm, signed up in their own browsers.
  const ctxA = await browser.newContext();
  const pageA = await ctxA.newPage();
  await signup(pageA, A);
  const ctxB = await browser.newContext();
  await signup(await ctxB.newPage(), B);
  await ctxB.close();
  const ctxC = await browser.newContext();
  const pageC = await ctxC.newPage();
  await signup(pageC, C);

  // 1. A adds B as another account from the account menu.
  await pageA.getByRole('button', { name: 'Your account' }).click();
  await pageA.getByRole('menuitem', { name: 'Sign in with another email' }).click();
  await pageA.waitForURL(/\/login\?add-account=1/);
  ok('account menu "Sign in with another email" opens "Sign in with another email"', await seen(pageA.getByRole('heading', { name: 'Sign in with another email' })));
  await pageA.getByLabel('Email').fill(B.email);
  await pageA.getByLabel('Password', { exact: true }).fill(password);
  await pageA.getByRole('button', { name: 'Sign in', exact: true }).click();
  ok('added account lands in its own firm', await greets(pageA, B) && pageA.url().startsWith(urlOf(B.slug)), pageA.url());

  // 2. Both firms open side by side, each as its own account.
  const tabA = await ctxA.newPage();
  await tabA.goto(urlOf(A.slug));
  ok('first account still signed in to its firm (new tab)', await greets(tabA, A));
  await pageA.reload();
  ok('second account still in its firm after reload', await greets(pageA, B));
  const names = await ctxA.cookies().then((cs) => cs.filter((c) => c.name.startsWith('gsk_')).map((c) => c.name).sort());
  ok('one cookie pair per account', names.join(',') === 'gsk_access,gsk_access_1,gsk_refresh,gsk_refresh_1', names.join(','));
  const accts = await tabA.evaluate(async (u) => (await fetch(u, { credentials: 'include' })).json(), `${API}/auth/accounts`);
  ok('/auth/accounts lists both', accts.accounts?.length === 2 && accts.accounts.map((a) => a.email).sort().join() === [A.email, B.email].sort().join());

  // 3. The firm switcher shows the other account's firms under its email.
  await tabA.getByRole('button', { name: /Switch firm/ }).first().click();
  ok('switcher groups the other account by email', await seen(tabA.getByRole('menu').getByText(B.email)));
  await tabA.getByRole('menuitem', { name: new RegExp(B.firm) }).click();
  await tabA.waitForURL((u) => u.hostname.startsWith(`${B.slug}.`));
  ok("switcher opens the other account's firm", await greets(tabA, B));
  await tabA.goto(urlOf(A.slug));
  await greets(tabA, A);

  // 4. Account menu shows the multi-account choices.
  await tabA.getByRole('button', { name: 'Your account' }).click();
  ok('"Log out of this account" and "Log out of all accounts" shown',
    await seen(tabA.getByRole('menuitem', { name: 'Log out of this account' })) && await seen(tabA.getByRole('menuitem', { name: 'Log out of all accounts' })));
  await tabA.keyboard.press('Escape');

  // 5. An invite for an account that isn't the one signed in: add it instead of logging out.
  const at = logSize();
  await tabA.goto(urlOf(A.slug, '/settings/members'));
  await tabA.getByRole('tab', { name: 'Invite someone' }).click();
  await tabA.getByLabel('Email').fill(B.email);
  await tabA.getByLabel('Role', { exact: true }).selectOption('LAWYER');
  await tabA.getByRole('button', { name: 'Send invite' }).click();
  const link = await fromLog(at, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
  await pageC.goto(link);
  ok('invite page offers to log in as the invited account too', await seen(pageC.getByRole('button', { name: `Log in as ${B.email} too` })));
  ok('…and still offers to log out instead', await seen(pageC.getByRole('button', { name: `Log out of ${C.email}` })));
  await pageC.getByRole('button', { name: `Log in as ${B.email} too` }).click();
  await pageC.getByLabel('Password', { exact: true }).fill(password);
  await pageC.getByRole('button', { name: 'Log in and join' }).click();
  await pageC.waitForURL((u) => u.hostname.startsWith(`${A.slug}.`), { timeout: 10000 }).catch(() => {});
  ok('invited account joins and lands in the firm', await greets(pageC, B), pageC.url());
  const tabC = await ctxC.newPage();
  await tabC.goto(urlOf(C.slug));
  ok('the account already signed in stays signed in', await greets(tabC, C));
  // 5a. Invites for you: join from the switcher, no email link needed.
  const before = logSize();
  await tabA.goto(urlOf(A.slug, '/settings/members'));
  await tabA.getByRole('tab', { name: 'Invite someone' }).click();
  await tabA.getByLabel('Email').fill(C.email);
  await tabA.getByLabel('Role', { exact: true }).selectOption('STAFF');
  await tabA.getByRole('button', { name: 'Send invite' }).click();
  await fromLog(before, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
  await tabC.reload();
  await greets(tabC, C);
  await tabC.getByRole('button', { name: /Switch firm/ }).first().click();
  ok('switcher shows "Invites for you"', await seen(tabC.getByText('Invites for you')));
  ok('…with the firm, role and who sent it', await seen(tabC.getByRole('menuitem', { name: `Join ${A.firm} as Staff` })) && await seen(tabC.getByText(`Staff · from ${A.name}`)));
  await tabC.getByRole('menuitem', { name: `Join ${A.firm} as Staff` }).click();
  await tabC.waitForURL((u) => u.hostname.startsWith(`${A.slug}.`), { timeout: 10000 }).catch(() => {});
  ok('Join lands in the firm as that account', await greets(tabC, C), tabC.url());
  await tabC.getByRole('button', { name: /Switch firm/ }).first().click();
  ok('the invite is gone from the switcher after joining', !(await seen(tabC.getByText('Invites for you'), 1500)));
  await ctxC.close();

  // 5b. Both accounts now belong to firm A, but this browser signed B in to its own firm only.
  // "Add a firm" lists firm A under B's email; signing in there makes A usable as B.
  await tabA.goto(urlOf(A.slug));
  await greets(tabA, A);
  await tabA.getByRole('button', { name: 'Your account' }).click();
  ok('before B signs in to firm A here, no "Use this firm as"', !(await seen(tabA.getByText('Use this firm as'), 1200)));
  await tabA.keyboard.press('Escape');
  await tabA.getByRole('button', { name: /Switch firm/ }).first().click();
  await tabA.getByRole('menuitem', { name: 'Add a firm' }).click();
  const addDlg = tabA.getByRole('dialog', { name: 'Add a firm' });
  ok('Add a firm lists firm A under the other account\'s email', await seen(addDlg.getByRole('button', { name: `Sign in to ${A.firm} as ${B.email}` })));
  await addDlg.getByRole('button', { name: `Sign in to ${A.firm} as ${B.email}` }).click();
  const sDlg = tabA.getByRole('dialog', { name: `Sign in to ${A.firm}` });
  ok('…signing in as that email', await seen(sDlg.getByText(B.email)));
  await sDlg.getByLabel('Password', { exact: true }).fill(password);
  await sDlg.getByRole('button', { name: `Sign in to ${A.firm}` }).click();
  ok('…opens firm A as the other account', await greets(tabA, B), tabA.url());
  await tabA.evaluate(() => localStorage.removeItem('gaskiya:as'));
  // Choose which one firm A uses.
  await tabA.goto(urlOf(A.slug));
  ok('two accounts in one firm: the first is used by default', await greets(tabA, A));
  await tabA.getByRole('button', { name: 'Your account' }).click();
  ok('account menu offers "Use this firm as"', await seen(tabA.getByText('Use this firm as')));
  ok('…with the account in use ticked',
    (await tabA.getByRole('menuitemradio', { name: A.email }).getAttribute('aria-checked')) === 'true');
  await tabA.getByRole('menuitemradio', { name: B.email }).click();
  ok('choosing the other account reloads the firm as that account', await greets(tabA, B));
  await tabA.reload();
  ok('the choice is remembered for this firm', await greets(tabA, B));
  const asB = await tabA.evaluate(async (u) => (await fetch(u, { credentials: 'include', headers: { 'x-firm-slug': location.hostname.split('.')[0], 'x-gsk-as': localStorage.getItem('gaskiya:as') } })).json(), `${API}/firms/current`);
  ok('…and the API acts as that account there (role Lawyer)', asB.membership?.role === 'LAWYER', asB.membership?.role);
  await tabA.getByRole('button', { name: /Switch firm/ }).first().click();
  await tabA.getByRole('menu').getByText(A.email).waitFor();
  await tabA.getByRole('menuitem', { name: new RegExp(A.firm) }).last().click();
  await tabA.waitForURL((u) => !u.search.includes('as='), { timeout: 8000 }).catch(() => {});
  ok('switcher: the same firm under the other email opens it as that account', await greets(tabA, A), tabA.url());
  ok('…and tidies ?as out of the address', !tabA.url().includes('as='), tabA.url());

  // 5c. The switcher ends with one "Add a firm" item (the page with the three choices).
  await tabA.getByRole('button', { name: /Switch firm/ }).first().click();
  ok('switcher offers "Add a firm"', await seen(tabA.getByRole('menuitem', { name: 'Add a firm' })));
  ok('…and no "Invites for you" when there are none', !(await seen(tabA.getByText('Invites for you'), 1000)));
  await tabA.keyboard.press('Escape');

  // 6. Log out of one account: the other stays.
  await pageA.goto(urlOf(B.slug));
  await greets(pageA, B);
  await pageA.getByRole('button', { name: 'Your account' }).click();
  await pageA.getByRole('menuitem', { name: 'Log out of this account' }).click();
  await pageA.waitForURL((u) => u.hostname.startsWith(`${A.slug}.`), { timeout: 10000 }).catch(() => {});
  ok('log out of one account lands in the other account\'s firm', await greets(pageA, A), pageA.url());
  await tabA.goto(urlOf(B.slug));
  ok('the logged-out account\'s firm is no longer open',
    !(await greets(tabA, B, 3000)) && (tabA.url().includes('/login') || await seen(tabA.getByText(/don.t have access/i), 3000)), tabA.url());
  const left = await ctxA.cookies().then((cs) => cs.filter((c) => c.name.startsWith('gsk_')).map((c) => c.name).sort());
  ok('only the remaining account\'s cookies are left', left.join(',') === 'gsk_access,gsk_refresh', left.join(','));

  // 7. Only the second account signed in: firm pages still open (proxy sees gsk_refresh_1).
  await pageA.goto(`${WEB}/login?add-account=1`);
  await pageA.getByLabel('Email').fill(B.email);
  await pageA.getByLabel('Password', { exact: true }).fill(password);
  await pageA.getByRole('button', { name: 'Sign in', exact: true }).click();
  // B now belongs to two firms: "Choose a firm" signs in the one picked.
  ok('B (two firms) logs in to "Choose a firm"', await seen(pageA.getByRole('heading', { name: 'Choose a firm' })));
  await pageA.getByRole('button', { name: new RegExp(B.firm) }).click();
  await greets(pageA, B);
  await pageA.goto(urlOf(A.slug));
  await pageA.getByRole('button', { name: 'Your account' }).click();
  await pageA.getByRole('menuitem', { name: 'Log out of this account' }).click();
  await pageA.waitForURL((u) => u.hostname.startsWith(`${B.slug}.`), { timeout: 10000 }).catch(() => {});
  ok('with only the second account left, its firm opens', await greets(pageA, B), pageA.url());

  // 8. Log out of all accounts.
  await pageA.goto(`${WEB}/login?add-account=1`);
  await pageA.getByLabel('Email').fill(A.email);
  await pageA.getByLabel('Password', { exact: true }).fill(password);
  await pageA.getByRole('button', { name: 'Sign in', exact: true }).click();
  await greets(pageA, A);
  await pageA.getByRole('button', { name: 'Your account' }).click();
  await pageA.getByRole('menuitem', { name: 'Log out of all accounts' }).click();
  await pageA.waitForURL(/\/login/);
  const none = await ctxA.cookies().then((cs) => cs.filter((c) => c.name.startsWith('gsk_')).length);
  ok('log out of all accounts clears every account', none === 0, String(none));
  await pageA.goto(urlOf(B.slug));
  ok('firm pages then go to login', /\/login/.test(pageA.url()), pageA.url());
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length}`);
}
