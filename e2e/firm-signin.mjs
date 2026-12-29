import { readFileSync } from 'node:fs';
import { WEB, API, HOST, LOG, SHOTS, sql, launch } from './lib/stack.mjs';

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
for (const p of [A, B]) { p.email = `fs${p.key}-${run}@example.com`; p.slug = `fs${p.key}-${run}`; p.firm = `Signin ${p.key.toUpperCase()} ${run}`; }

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
const switcher = (page) => page.getByRole('button', { name: /Switch firm$/ });

const browser = await launch();
try {
  const ctxB = await browser.newContext();
  await signup(await ctxB.newPage(), B);
  await ctxB.close();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const page = await ctx.newPage();
  await signup(page, A);

  // A also belongs to firm B (as a Lawyer), but this browser only signed in to A.
  const userA = sql(`select id from users where email='${A.email}'`);
  const firmB = sql(`select id from firms where slug='${B.slug}'`);
  sql(`insert into memberships (id, user_id, firm_id, role, updated_at) values (gen_random_uuid(), '${userA}', '${firmB}', 'LAWYER', now())`);
  await page.reload();
  await greets(page, A);

  // 1. The switcher lists only signed-in firms; B waits under "Add a firm".
  await switcher(page).click();
  ok('switcher does not list a firm this browser isn\'t signed in to', !(await seen(page.getByRole('menuitem', { name: new RegExp(B.firm) }), 1500)));
  await page.getByRole('menuitem', { name: 'Add a firm' }).click();
  const dlg = page.getByRole('dialog', { name: 'Add a firm' });
  ok('Add a firm lists your other firms', await seen(dlg.getByText(B.firm)));
  ok('…with a Sign in button for each', await seen(dlg.getByRole('button', { name: `Sign in to ${B.firm}` })));
  ok('…and Sign in with another email', await seen(dlg.getByRole('button', { name: 'Sign in with another email' })));
  ok('no Create a firm or Join a firm in the pop-up', !(await seen(dlg.getByText(/Create a (new )?firm|Join a firm/), 800)));
  await page.screenshot({ path: `${SHOTS}/fs-1-add-firm.png` });
  await dlg.getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  const signDlg = page.getByRole('dialog', { name: `Sign in to ${B.firm}` });
  ok('Sign in asks for the password in the pop-up', await seen(signDlg.getByLabel('Password', { exact: true })));
  ok('…naming the email', await seen(signDlg.getByText(A.email)));
  await signDlg.getByLabel('Password', { exact: true }).fill('wrong password here');
  await signDlg.getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  ok('a wrong password is refused', await seen(signDlg.getByText('That password is not right.')));
  await page.screenshot({ path: `${SHOTS}/fs-2-wrong-password.png` });
  await signDlg.getByLabel('Password', { exact: true }).fill(password);
  await signDlg.getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  await page.waitForURL((u) => u.hostname.startsWith(`${B.slug}.`), { timeout: 8000 }).catch(() => {});
  ok('the right password opens the firm', await greets(page, A) && page.url().startsWith(urlOf(B.slug)), page.url());
  ok('audit: firm.signed_in in firm B, with IP', sql(`select count(*) from audit_logs where firm_id='${firmB}' and user_id='${userA}' and action='firm.signed_in' and ip is not null`) === '1');
  ok('audit: failed firm sign-in in firm B', sql(`select count(*) from audit_logs where firm_id='${firmB}' and user_id='${userA}' and action='firm.sign_in_failed'`) === '1');
  await switcher(page).click();
  ok('the switcher now lists both firms', await seen(page.getByRole('menuitem', { name: new RegExp(A.firm) })));
  await page.keyboard.press('Escape');

  // 2. Log out of this firm: back to A, and B asks again.
  await page.getByRole('button', { name: 'Your account' }).click();
  await page.getByRole('menuitem', { name: 'Log out of this firm' }).click();
  await page.waitForURL((u) => u.hostname.startsWith(`${A.slug}.`), { timeout: 8000 }).catch(() => {});
  ok('Log out of this firm lands in the other signed-in firm', page.url().startsWith(urlOf(A.slug)), page.url());

  // 3. A link into B (say, from a reminder): the sign-in screen, then that same page.
  await page.goto(urlOf(B.slug, '/settings/sessions'));
  ok('a firm link this browser isn\'t signed in to shows "Sign in to …"', await seen(page.getByRole('heading', { name: `Sign in to ${B.firm}` })));
  await page.screenshot({ path: `${SHOTS}/fs-3-sign-in-screen.png` });
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  ok('…and after signing in, lands on the page the link pointed to', await seen(page.getByText("Where you're signed in")) && page.url() === urlOf(B.slug, '/settings/sessions'), page.url());
  ok('Sessions lists the firms this session is signed in to', await seen(page.getByText(new RegExp(`Firms: .*${B.firm}`)).first()));

  // 4. No session at all: link → login → (several firms) → straight to that page.
  const fresh = await browser.newContext();
  const p2 = await fresh.newPage();
  await p2.goto(urlOf(B.slug, '/hearings'));
  await p2.waitForURL(/\/login\?next=/);
  await p2.getByLabel('Email').fill(A.email);
  await p2.getByLabel('Password', { exact: true }).fill(password);
  await p2.getByRole('button', { name: 'Log in' }).click();
  await p2.waitForURL((u) => u.hostname.startsWith(`${B.slug}.`), { timeout: 10000 }).catch(() => {});
  ok('login from a firm link lands on that page in that firm', p2.url() === urlOf(B.slug, '/hearings'), p2.url());
  await switcher(p2).click();
  ok('…signed in to that firm only', !(await seen(p2.getByRole('menuitem', { name: new RegExp(A.firm) }), 1500)));
  await p2.keyboard.press('Escape');
  await fresh.close();

  // 5. An outside address in next= is ignored.
  const fresh2 = await browser.newContext();
  const p3 = await fresh2.newPage();
  await p3.goto(`${WEB}/login?next=${encodeURIComponent(`http://${B.slug}.evil.localhost:${new URL(WEB).port}/x`)}`);
  await p3.getByLabel('Email').fill(A.email);
  await p3.getByLabel('Password', { exact: true }).fill(password);
  await p3.getByRole('button', { name: 'Log in' }).click();
  ok('an outside next= is ignored (Choose a firm shows)', await seen(p3.getByRole('heading', { name: 'Choose a firm' })), p3.url());
  await p3.getByRole('button', { name: new RegExp(A.firm) }).click();
  ok('…picking a firm opens it', await greets(p3, A) && p3.url().startsWith(urlOf(A.slug)), p3.url());

  // 6. A firm that requires two-step: Sign in asks to set it up first.
  sql(`update firms set require_two_step=true where id='${firmB}'`);
  await p3.reload();
  await greets(p3, A);
  await switcher(p3).click();
  await p3.getByRole('menuitem', { name: 'Add a firm' }).click();
  await p3.getByRole('dialog', { name: 'Add a firm' }).getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  ok('a firm requiring two-step asks to set it up before the password', await seen(p3.getByText(`${B.firm} requires two-step login. Set it up`)));
  await p3.screenshot({ path: `${SHOTS}/fs-4-two-step-required.png` });
  // Even if the page loaded before the Admin turned it on: the API refuses and the form switches.
  sql(`update firms set require_two_step=false where id='${firmB}'`);
  await p3.reload();
  await greets(p3, A);
  sql(`update firms set require_two_step=true where id='${firmB}'`);
  await switcher(p3).click();
  await p3.getByRole('menuitem', { name: 'Add a firm' }).click();
  await p3.getByRole('dialog', { name: 'Add a firm' }).getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  await p3.getByLabel('Password', { exact: true }).fill(password);
  await p3.getByRole('dialog').getByRole('button', { name: `Sign in to ${B.firm}` }).click();
  ok('…also when the page loaded before it was required (the API refuses)', await seen(p3.getByText(`${B.firm} requires two-step login. Set it up`)));
  sql(`update firms set require_two_step=false where id='${firmB}'`);
  await fresh2.close();

  // 7. Phone: the pop-up as a sheet.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(urlOf(A.slug));
  await page.getByRole('button', { name: /menu/i }).first().click();
  await switcher(page).click();
  ok('phone: the switcher lists both signed-in firms', await seen(page.getByRole('menuitem', { name: new RegExp(B.firm) })));
  await page.screenshot({ path: `${SHOTS}/fs-5-phone-switcher.png` });

  // 8. Nobody else's firms: Add a firm goes straight to signing in with another email.
  const solo = await browser.newContext();
  const p4 = await solo.newPage();
  const C = { key: 'c', first: 'Chidi', name: 'Chidi Cole', email: `fsc-${run}@example.com`, slug: `fsc-${run}`, firm: `Signin C ${run}` };
  await signup(p4, C);
  await switcher(p4).click();
  await p4.getByRole('menuitem', { name: 'Add a firm' }).click();
  await p4.waitForURL(/\/login\?add-account=1/, { timeout: 6000 }).catch(() => {});
  ok('with no other firms, Add a firm goes straight to "Sign in with another email"', await seen(p4.getByRole('heading', { name: 'Sign in with another email' })));
  ok('…which offers creating a new firm with the current login', await seen(p4.getByRole('link', { name: 'Create one with your current login' })));
  await p4.screenshot({ path: `${SHOTS}/fs-6-add-account.png` });
  await solo.close();
} catch (e) {
  results.push(`CRASH ${e.message.split('\n')[0]}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
}
