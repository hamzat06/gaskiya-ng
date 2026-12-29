import { mkdirSync, readFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, launch, screensDir } from './lib/stack.mjs';

const DOCS = screensDir('invoicing');
mkdirSync(DOCS, { recursive: true });
const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
const seen = (loc, timeout = 6000) => loc.waitFor({ timeout }).then(() => true, () => false);
const logSize = () => readFileSync(LOG, 'utf8').length;
async function fromLog(after, re) {
  for (let i = 0; i < 60; i++) {
    const m = [...readFileSync(LOG, 'utf8').slice(after).matchAll(re)].pop();
    if (m) return m[1];
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`nothing matching ${re} in log`);
}
const slug = `inv-${run}`;
const firmUrl = (p = '/') => `http://${slug}.${HOST}${p}`;
const adminEmail = `inv-${run}@example.com`;
const clientEmail = `accounts-${run}@example.com`;
const lagosToday = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
const plusDays = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const today = lagosToday();
const year = today.slice(0, 4);

const call = (page, method, path, body) => page.evaluate(async ([api, slug, method, path, body]) => {
  const r = await fetch(api + path, { method, credentials: 'include', headers: { 'x-firm-slug': slug, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) };
}, [API, slug, method, path, body]);

const browser = await launch();

async function invite(page, email, role) {
  const at = logSize();
  const r = await call(page, 'POST', '/invites', { email, role });
  if (r.status !== 201) throw new Error(`invite ${r.status}`);
  return fromLog(at, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
}
async function join(link, name, opts = {}) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  await page.goto(link);
  await page.getByText('Set your name and a password to join.').waitFor();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Join the firm' }).click();
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: new RegExp(`, ${name.split(' ')[0]}$`) }).waitFor();
  return page;
}
const nav = (page) => page.getByRole('navigation', { name: 'Main' });
const rowsAre = async (page, n) => {
  const rows = page.getByRole('list', { name: 'Invoices' }).getByRole('listitem');
  for (let i = 0; i < 40; i++) {
    if ((await rows.count()) === n && !(await page.getByRole('list', { name: 'Invoices' }).getAttribute('aria-busy').then((b) => b === 'true', () => false))) return true;
    await new Promise((r) => setTimeout(r, 150));
  }
  return false;
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const admin = await ctx.newPage();

  // ── Sign up and seed a client, a client with no email, and a case ──
  await admin.goto(`${WEB}/signup`);
  await admin.getByRole('button', { name: /My firm/ }).click();
  await admin.getByLabel('Firm name').fill('Okafor & Co. Legal Practitioners');
  await admin.getByLabel('Web address').fill(slug);
  await admin.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await admin.getByLabel('Firm phone').fill('0803 123 4567');
  await admin.getByLabel('Full name').fill('Ngozi Okafor');
  await admin.getByLabel('Your email').fill(adminEmail);
  await admin.getByLabel('Password', { exact: true }).fill(password);
  let at = logSize();
  await admin.getByRole('button', { name: 'Create firm' }).click();
  await admin.waitForURL(/\/verify/);
  await admin.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await admin.getByRole('button', { name: 'Confirm' }).click();
  await admin.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => admin.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await admin.getByRole('heading', { name: /, Ngozi$/ }).waitFor();

  const staffLink = await invite(admin, `staff-${run}@example.com`, 'STAFF');
  const staff = await join(staffLink, 'Sade Bello', { viewport: { width: 1280, height: 900 } });
  const members = (await call(admin, 'GET', '/members')).body.members;
  const staffId = members.find((m) => m.fullName === 'Sade Bello').membershipId;
  const client = await call(admin, 'POST', '/clients', { type: 'CORPORATE', name: 'Adeyemi Holdings Ltd', email: clientEmail, address: '4 Awolowo Road, Ikoyi, Lagos' });
  await call(admin, 'POST', '/clients', { type: 'INDIVIDUAL', name: 'Chief Emeka Obi' });
  const kase = await call(admin, 'POST', '/cases', { title: 'Adeyemi v. Union Bank', caseType: 'COMMERCIAL', clientId: client.body.id, assigneeIds: [staffId] });
  ok('seeded firm, client and case', kase.status === 201);

  // ── Invoices in the sidebar; empty list ──
  await admin.goto(firmUrl('/'));
  ok('Invoices is in the sidebar', await seen(nav(admin).getByRole('link', { name: 'Invoices' })));
  await nav(admin).getByRole('link', { name: 'Invoices' }).click();
  ok('empty list explains drafts', await seen(admin.getByText('No invoices yet')));
  ok('staff without the setting: no Invoices link', !(await nav(staff).getByRole('link', { name: 'Invoices' }).isVisible()));

  // ── Settings → Invoices ──
  await admin.goto(firmUrl('/settings/invoices'));
  ok('Settings has an Invoices tab', await seen(admin.getByRole('link', { name: 'Invoices', exact: true }).last()));
  ok('no online-payment settings in 4a', !(await admin.getByText(/Paystack|subaccount/i).isVisible()));
  await admin.getByLabel('Bank').fill('Guaranty Trust Bank');
  await admin.getByLabel('Account name').fill('Okafor & Co');
  await admin.getByLabel('Account number').fill('01234');
  await admin.getByLabel('TIN / VAT number').fill('12345678-0001');
  await admin.getByLabel('Invoice number prefix').fill('o');
  await admin.getByRole('button', { name: 'Save' }).click();
  ok('bad account number and prefix are refused', await seen(admin.getByText('Enter the 10-digit account number')) && await seen(admin.getByText('Use 2 to 6 letters or digits, like INV or OKF')));
  await admin.getByLabel('Account number').fill('0123456789');
  await admin.getByLabel('Invoice number prefix').fill('okf');
  ok('example number follows the prefix', await seen(admin.getByText(`The next sent invoice will be OKF-${year}-0001`)));
  await admin.getByLabel('Footer').fill('Okafor & Co. Legal Practitioners. NBA Lagos Branch.');
  await admin.getByRole('button', { name: 'Save' }).click();
  ok('settings saved', await seen(admin.getByText('Invoice settings saved')));
  await admin.screenshot({ path: `${DOCS}/desktop-settings.png`, fullPage: true });

  // ── New invoice: client, case, two items, VAT; live totals ──
  await admin.goto(firmUrl('/invoices/new'));
  await admin.getByLabel('Client', { exact: true }).fill('Adeyemi');
  await admin.getByRole('button', { name: /Adeyemi Holdings Ltd/ }).click();
  await admin.getByLabel('Case').selectOption({ label: 'Adeyemi v. Union Bank' });
  ok('due date defaults to 14 days', (await admin.getByLabel('Due date').inputValue()) === plusDays(today, 14));
  await admin.locator('#item-0-desc').fill('Professional fees: preparation and filing of statement of claim');
  await admin.getByLabel('Unit price (₦)').first().fill('250,000');
  await admin.getByRole('button', { name: 'Add item' }).click();
  await admin.locator('#item-1-desc').fill('Court filing fees');
  await admin.locator('#item-1-qty').fill('2');
  await admin.locator('#item-1-price').fill('7500.50');
  await admin.getByLabel('Add VAT (7.5%)').check();
  ok('live totals: subtotal, VAT and total', await seen(admin.getByText('₦265,001.00')) && await seen(admin.getByText('₦19,875.08')) && await seen(admin.getByText('₦284,876.08')));
  await admin.getByLabel('Note').fill('Thank you for your instructions.');
  await admin.screenshot({ path: `${DOCS}/desktop-new-invoice.png`, fullPage: true });
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await admin.getByRole('heading', { name: 'Draft invoice' }).waitFor();
  ok('saved as a draft with no number', await seen(admin.getByText('This is a draft: it has no number')));
  const invoiceUrl = admin.url();

  // Edit the draft
  await admin.getByRole('link', { name: 'Edit' }).click();
  await admin.getByRole('heading', { name: 'Edit draft invoice' }).waitFor();
  await admin.locator('#item-1-qty').fill('3');
  await admin.getByRole('button', { name: 'Save draft' }).click();
  await admin.getByRole('heading', { name: 'Draft invoice' }).waitFor();
  ok('edit changes the total', await seen(admin.getByText('₦292,939.11').first()), '3 × 7,500.50');

  // ── Send by email ──
  await admin.getByRole('button', { name: 'Send…' }).click();
  ok('send asks how, showing the client email', await seen(admin.getByText(`To ${clientEmail}.`)));
  await admin.screenshot({ path: `${DOCS}/desktop-send.png` });
  at = logSize();
  await admin.getByRole('button', { name: 'Send by email' }).click();
  const number = `OKF-${year}-0001`;
  ok('sent: gets the first number', await seen(admin.getByRole('heading', { name: number })));
  ok('status Sent, as a word', await seen(admin.getByText('Sent', { exact: true }).first()));
  ok('email to the client with the invoice', await fromLog(at, new RegExp(`Subject: (Invoice ${number} from Okafor & Co\\. Legal Practitioners)`, 'g')).then(() => true, () => false));
  ok('no Edit once sent', !(await admin.getByRole('link', { name: 'Edit' }).isVisible()));

  // PDF
  const [download] = await Promise.all([admin.waitForEvent('download'), admin.getByRole('button', { name: 'PDF' }).click()]);
  ok('PDF downloads with the number', download.suggestedFilename() === `${number}.pdf`, download.suggestedFilename());

  // ── Payments: withholding tax needs a receipt; part-paid; paid; reverse ──
  await admin.getByRole('button', { name: 'Record payment' }).click();
  await admin.getByLabel('How was it paid?').selectOption('WITHHOLDING_TAX');
  await admin.getByLabel('Amount (₦)').fill('27,250.10');
  await admin.getByRole('button', { name: 'Record payment' }).last().click();
  ok('withholding tax needs the receipt number', await seen(admin.getByText('Enter the withholding tax receipt number')));
  await admin.getByLabel('Withholding tax receipt number').fill('FIRS/WHT/2027/00412');
  await admin.screenshot({ path: `${DOCS}/desktop-record-payment.png` });
  await admin.getByRole('button', { name: 'Record payment' }).last().click();
  ok('part-paid after withholding tax', await seen(admin.getByText('Part-paid').first()) && await seen(admin.getByText('Receipt: FIRS/WHT/2027/00412')));
  await admin.getByRole('button', { name: 'Record payment' }).click();
  await admin.getByLabel('Amount (₦)').fill('999,999');
  await admin.getByRole('button', { name: 'Record payment' }).last().click();
  ok('more than the balance is refused', await seen(admin.getByText(/That’s more than the balance of/)));
  await admin.getByLabel('Amount (₦)').fill('265,689.01');
  await admin.getByLabel('Reference', { exact: false }).fill('GTB-TRF-88812');
  await admin.getByRole('button', { name: 'Record payment' }).last().click();
  ok('paid in full', await seen(admin.getByRole('heading', { level: 1 }).locator('..').getByText('Paid', { exact: true })) && !(await admin.getByRole('button', { name: 'Record payment' }).isVisible()));
  await admin.screenshot({ path: `${DOCS}/desktop-paid.png`, fullPage: true });
  await admin.getByRole('button', { name: 'Reverse' }).last().click();
  await admin.getByLabel('Why?').fill('Recorded against the wrong invoice');
  await admin.getByRole('button', { name: 'Reverse payment' }).click();
  ok('reversed: crossed out with the reason, part-paid again', await seen(admin.getByText(/Reversed by Ngozi Okafor .*: Recorded against the wrong invoice/)) && await seen(admin.getByText('Part-paid').first()));

  // ── An overdue one (sent with past dates through the API), a cancelled one, a copy ──
  const items = [{ description: 'Retainer: December', quantity: 1, unitPrice: '150,000' }];
  const late = await call(admin, 'POST', '/invoices', { clientId: client.body.id, caseId: kase.body.id, issueDate: plusDays(today, -30), dueDate: plusDays(today, -3), vat: false, note: null, items });
  await call(admin, 'POST', `/invoices/${late.body.id}/send`, { email: false });
  const wrong = await call(admin, 'POST', '/invoices', { clientId: client.body.id, caseId: null, issueDate: today, dueDate: plusDays(today, 14), vat: false, note: null, items });
  await call(admin, 'POST', `/invoices/${wrong.body.id}/send`, { email: false });
  await admin.goto(firmUrl(`/invoices/${wrong.body.id}`));
  await admin.getByRole('button', { name: 'More actions' }).click();
  await admin.getByRole('menuitem', { name: 'Cancel invoice' }).click();
  await admin.getByLabel('Reason').fill('Raised against the wrong client');
  await admin.getByRole('button', { name: 'Cancel invoice' }).click();
  ok('cancel keeps the number, says Cancelled', await seen(admin.getByText(/Cancelled by Ngozi Okafor on .*: Raised against the wrong client/)) && await seen(admin.getByRole('heading', { name: `OKF-${year}-0003` })));
  await admin.getByRole('button', { name: 'More actions' }).click();
  await admin.getByRole('menuitem', { name: 'Make a copy' }).click();
  ok('copy opens as a new draft to edit', await seen(admin.getByRole('heading', { name: 'Edit draft invoice' })));

  // ── The list: outstanding and overdue totals; filters ──
  await admin.goto(firmUrl('/invoices'));
  ok('list shows outstanding and overdue', await seen(admin.getByRole('button', { name: /Outstanding/ })) && await seen(admin.getByRole('button', { name: /Overdue ₦150,000\.00/ })));
  ok('overdue row says Overdue', await seen(admin.getByRole('listitem').filter({ hasText: `OKF-${year}-0002` }).getByText('Overdue')));
  await admin.screenshot({ path: `${DOCS}/desktop-list.png`, fullPage: true });
  await admin.getByRole('button', { name: /Overdue ₦/ }).click();
  ok('overdue filter shows only the late one', await rowsAre(admin, 1) && await seen(admin.getByText(`OKF-${year}-0002`)));
  await admin.getByRole('button', { name: /Overdue ₦/ }).click();
  await admin.getByLabel('Search by invoice number or client').fill('0003');
  ok('search by number', await rowsAre(admin, 1) && await seen(admin.getByRole('list', { name: 'Invoices' }).getByText('Cancelled')));

  // ── Delete the copy (a draft) → Trash → restore ──
  await admin.getByLabel('Search by invoice number or client').fill('');
  await rowsAre(admin, 4);
  await admin.getByLabel('Status').selectOption('DRAFT');
  await rowsAre(admin, 1);
  await admin.getByRole('list', { name: 'Invoices' }).getByRole('link').first().click();
  await admin.getByRole('heading', { name: 'Draft invoice' }).waitFor();
  await admin.getByRole('button', { name: 'More actions' }).click();
  await admin.getByRole('menuitem', { name: 'Delete draft' }).click();
  await admin.getByRole('button', { name: 'Delete draft' }).click();
  await admin.waitForURL(/\/invoices$/);
  await admin.goto(firmUrl('/trash'));
  ok('trash lists the draft invoice', await seen(admin.getByText('Draft invoice for Adeyemi Holdings Ltd')));
  await admin.getByRole('region', { name: 'Draft invoices' }).getByRole('button', { name: 'Restore' }).click().catch(async () => {
    await admin.getByRole('button', { name: 'Restore' }).last().click();
  });
  ok('restored from trash', await seen(admin.getByText('Draft invoice for Adeyemi Holdings Ltd restored')));

  // ── Client and case pages show their invoices ──
  await admin.goto(firmUrl(`/clients/${client.body.id}`));
  ok('client page: Invoices card', await seen(admin.getByRole('heading', { name: 'Invoices' })) && await seen(admin.getByText(number)));
  await admin.goto(firmUrl(`/cases/${kase.body.id}`));
  ok('case page: Invoices card with New invoice', await seen(admin.getByRole('heading', { name: 'Invoices' })) && await seen(admin.getByRole('link', { name: 'New invoice' })));
  await admin.getByRole('heading', { name: 'Invoices' }).scrollIntoViewIfNeeded();
  await admin.screenshot({ path: `${DOCS}/desktop-case-invoices.png` });

  // ── Staff: off by default; the Admin lets them record payments ──
  await staff.goto(firmUrl(`/invoices/${late.body.id}`));
  ok('staff (off): no access to an invoice', await seen(staff.getByText(/not here|Ask an Admin/)));
  await admin.goto(firmUrl('/settings/invoices'));
  await admin.getByRole('switch', { name: 'Staff can view invoices and record payments' }).click();
  ok('switch saved', await seen(admin.getByText('Staff can now view invoices on their cases and record payments')));
  await staff.goto(firmUrl('/invoices'));
  ok('staff (on): Invoices in the sidebar', await seen(nav(staff).getByRole('link', { name: 'Invoices' })));
  ok('staff: no New invoice button', !(await staff.getByRole('link', { name: 'New invoice' }).isVisible()));
  ok('staff: sees sent invoices on their case only (2)', await rowsAre(staff, 2));
  await staff.getByText(`OKF-${year}-0002`).click();
  await staff.getByRole('button', { name: 'Record payment' }).click();
  await staff.getByLabel('Amount (₦)').fill('50,000');
  await staff.getByRole('button', { name: 'Record payment' }).last().click();
  ok('staff recorded a payment, with their name', await seen(staff.getByText('Recorded by Sade Bello')));
  ok('staff: no Cancel or Copy', !(await staff.getByRole('button', { name: 'More actions' }).isVisible()));

  // ── Audit log: Invoices area, amounts but no references ──
  await admin.goto(firmUrl('/settings/audit?area=invoices'));
  ok('audit: payment recorded with amount and method', await seen(admin.getByText('Amount: ₦50,000.00').first()) && await seen(admin.getByText('How: Bank transfer').first()));
  ok('audit: references never shown', !(await admin.getByText('GTB-TRF-88812').isVisible()) && !(await admin.getByText('FIRS/WHT/2027/00412').isVisible()));

  // ── Phone ──
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await phoneCtx.addCookies(await ctx.cookies());
  const phone = await phoneCtx.newPage();
  await phone.goto(firmUrl('/invoices'));
  await phone.getByRole('heading', { name: 'Invoices' }).waitFor();
  const wide = await phone.evaluate(() => document.documentElement.scrollWidth);
  ok('phone list: no sideways scroll', wide <= 390, String(wide));
  await phone.screenshot({ path: `${DOCS}/phone-list.png`, fullPage: true });
  await phone.goto(invoiceUrl);
  await phone.getByRole('heading', { name: number }).waitFor();
  ok('phone invoice: no sideways scroll', (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await phone.screenshot({ path: `${DOCS}/phone-invoice.png`, fullPage: true });
  await phone.goto(firmUrl('/invoices/new'));
  await phone.getByRole('heading', { name: 'New invoice' }).waitFor();
  await phone.locator('#item-0-desc').fill('Consultation');
  await phone.getByLabel('Unit price (₦)').fill('50,000');
  ok('phone form: no sideways scroll', (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await phone.screenshot({ path: `${DOCS}/phone-new-invoice.png`, fullPage: true });
  await phone.goto(firmUrl('/settings/invoices'));
  await phone.getByLabel('Bank').waitFor();
  ok('phone settings: no sideways scroll', (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 390);
  await phone.screenshot({ path: `${DOCS}/phone-settings.png`, fullPage: true });

  console.log(`\nLogin: ${adminEmail} / ${password}  (firm ${slug})`);
} catch (e) {
  ok('script ran to the end', false, e.message.split('\n')[0]);
  // Where it stopped: the call that failed, and each open page's address and screen.
  console.log(`STOPPED AT ${e.message.split('\n').find((l) => /waiting for|locator\(|getBy/.test(l)) ?? ''}`);
  let i = 0;
  for (const p of browser.contexts().flatMap((c) => c.pages())) {
    console.log(`STOPPED PAGE ${++i}: ${p.url()}`);
    await p.screenshot({ path: `${SHOTS}stopped-${i}.png`, fullPage: true }).catch(() => {});
  }
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length} passed, ${results.filter((r) => r.startsWith('FAIL')).length} failed`);
}
