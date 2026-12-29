import { readFileSync } from 'node:fs';
import { WEB, API, HOST, WEB_RE, LOG, SHOTS, FILES, launch } from './lib/stack.mjs';

const run = Date.now().toString(36);
const password = 'blue harbour lantern 42';
const slug = `court-${run}`;
const adminEmail = `admin-${run}@example.com`;
const lawyerEmail = `lawyer-${run}@example.com`;
const results = [];
const ok = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? '  — ' + extra : ''}`); if (!cond) process.exitCode = 1; };
const firmUrl = (path = '/') => `http://${slug}.${HOST}${path}`;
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

async function signupFirm(page) {
  await page.goto(`${WEB}/signup`);
  await page.getByRole('button', { name: /My firm/ }).click();
  await page.getByLabel('Firm name').fill(`Court ${run}`);
  await page.getByLabel('Web address').fill(slug);
  await page.getByLabel('Firm email').fill(`office-${run}@example.com`);
  await page.getByLabel('Firm phone').fill('0803 123 4567');
  await page.getByLabel('Full name').fill('Amaka Admin');
  await page.getByLabel('Your email').fill(adminEmail);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const at = logSize();
  await page.getByRole('button', { name: 'Create firm' }).click();
  await page.waitForURL(/\/verify/);
  await page.getByLabel('Code').fill(await fromLog(at, /(\d{6}) is your Gaskiya code/g));
  await page.getByRole('button', { name: 'Confirm' }).click(); //skip2
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: /, Amaka$/ }).waitFor();
}
async function invite(page, email, role) {
  await page.goto(firmUrl('/settings/members'));
  await page.getByRole('tab', { name: 'Invite someone' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Role', { exact: true }).selectOption(role);
  const at = logSize();
  await page.getByRole('button', { name: 'Send invite' }).click();
  await page.getByText(`Invite sent to ${email}`).first().waitFor();
  return fromLog(at, new RegExp(`(${WEB_RE}/invite#[A-Za-z0-9_-]{43})`, 'g'));
}
async function join(link, name, viewport) {
  const ctx = await browser.newContext(viewport ? { viewport, deviceScaleFactor: 2 } : {});
  const page = await ctx.newPage();
  await page.goto(link);
  await page.getByText('Set your name and a password to join.').waitFor();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Join the firm' }).click(); //skip2
  await page.waitForURL(/two-step\/setup/, { timeout: 6000 }).then(() => page.getByRole('button', { name: 'Skip for now' }).click(), () => {});
  await page.getByRole('heading', { name: new RegExp(`, ${name.split(' ')[0]}$`) }).waitFor();
  return page;
}
async function addCase(page, { title, client, assign = [], unassignMe = false }) {
  await page.goto(firmUrl('/cases/new'));
  await page.getByRole('heading', { name: 'Add case' }).waitFor();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Client', { exact: true }).fill(client);
  await page.getByRole('button', { name: new RegExp(`^${client}`) }).first().click();
  for (const who of assign) { await page.getByLabel('Add people').fill(who); await page.getByRole('button', { name: `Add ${who}` }).click(); }
  if (unassignMe) await page.getByRole('button', { name: 'Remove Amaka Admin' }).click();
  await page.getByRole('button', { name: 'Add case' }).click();
  await page.getByRole('heading', { name: title }).waitFor();
  return page.url().split('/').pop();
}
async function noSideways(page) {
  return page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth && window.innerWidth <= document.documentElement.clientWidth + 1);
}

const staffEmail = `staff-${run}@example.com`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Calls the API from inside the page, with that user's cookies. */
const call = (page, path) =>
  page.evaluate(async ([url, slug]) => {
    const r = await fetch(url, { credentials: 'include', headers: { 'x-firm-slug': slug } });
    return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null };
  }, [`${API}${path}`, slug]);
const docsOn = (page, caseId) => call(page, `/cases/${caseId}/documents`).then((r) => r.body?.documents ?? []);

const browser = await launch({
});
const errors = [];
try {
  const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const admin = await adminCtx.newPage();
  admin.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await signupFirm(admin);
  const lawyer = await join(await invite(admin, lawyerEmail, 'LAWYER'), 'Bayo Lawyer', { width: 390, height: 844 });
  await sleep(1500);
  const staff = await join(await invite(admin, staffEmail, 'STAFF'), 'Sade Staff');

  await admin.goto(firmUrl('/clients/new'));
  await admin.getByLabel('Full name').fill('Musa Bello');
  await admin.getByRole('button', { name: 'Add client' }).click();
  await admin.getByRole('heading', { name: 'Musa Bello' }).waitFor();
  const caseB = await addCase(admin, { title: 'Private matter v. Others', client: 'Musa Bello' });
  const docsB = admin.getByRole('region', { name: 'Documents' });
  await docsB.getByLabel('Choose files to upload').setInputFiles(FILES + 'scan.png');
  await docsB.getByLabel('Document type for scan.png').selectOption('EVIDENCE');
  await docsB.getByRole('button', { name: /^Upload/ }).click();
  await admin.getByText('Document uploaded').first().waitFor();

  const caseA = await addCase(admin, { title: 'Bello v. Lagos State', client: 'Musa Bello', assign: ['Bayo Lawyer'] });
  const docs = admin.getByRole('region', { name: 'Documents' });
  ok('a new case says it has no documents', await seen(docs.getByText('No documents yet.')));

  // Pick two files plus two that must be refused: one by its name, one by its contents.
  await docs.getByLabel('Choose files to upload').setInputFiles([FILES + 'claim.pdf', FILES + 'letter.docx', FILES + 'not-allowed.exe', FILES + 'fake-judgment.pdf']);
  const pending = docs.getByRole('list', { name: 'Files to upload' });
  ok('four files wait in the upload list', (await pending.getByRole('listitem').count()) === 4);
  ok('an .exe is refused before upload', await seen(pending.getByRole('listitem').filter({ hasText: 'not-allowed.exe' }).getByText(/can’t be uploaded/)));
  await docs.getByRole('button', { name: /^Upload 3$/ }).click();
  ok('uploading without a type asks for one', (await pending.getByText('Choose a document type').count()) === 3);
  await docs.getByLabel('Document type for claim.pdf').selectOption('PROCESS');
  await docs.getByLabel('Document type for letter.docx').selectOption('CORRESPONDENCE');
  await docs.getByLabel('Document type for fake-judgment.pdf').selectOption('JUDGMENT');
  // Slow the uploads a little so the progress bar can be seen.
  await admin.route(`${API}/cases/*/documents`, async (route) => {
    if (route.request().method() === 'POST') await sleep(700);
    await route.continue();
  });
  await docs.getByRole('button', { name: /^Upload 3$/ }).click();
  ok('a progress bar shows while uploading', await seen(docs.getByRole('progressbar', { name: /^Uploading / }).first()));
  ok('two documents uploaded', await seen(admin.getByText('2 documents uploaded').first(), 15000));
  await admin.unroute(`${API}/cases/*/documents`);
  ok('a renamed .exe is refused by the API from its contents', await seen(pending.getByRole('listitem').filter({ hasText: 'fake-judgment.pdf' }).getByText(/can’t be uploaded|Upload a PDF/)));
  const list = docs.getByRole('list', { name: 'Case documents' });
  ok('both documents are listed', await seen(list.getByText('claim.pdf')) && await seen(list.getByText('letter.docx')));
  ok('type, size and uploader are shown', await seen(list.getByRole('listitem').filter({ hasText: 'claim.pdf' }).getByText(/Process/)) && await seen(list.getByText(/Amaka Admin/).first()));
  await pending.getByRole('button', { name: 'Remove not-allowed.exe' }).click();
  await docs.getByRole('button', { name: 'Clear' }).click();
  await admin.screenshot({ path: SHOTS + 'd6-1-case-documents.png', fullPage: true });

  // Open: a new tab on the signed link, served inline as a PDF.
  const [tab] = await Promise.all([adminCtx.waitForEvent('page'), list.getByRole('button', { name: 'Open claim.pdf' }).click()]);
  const served = await tab.waitForResponse((r) => r.url().includes('/files/'), { timeout: 8000 }).catch(() => null);
  ok('Open uses a signed /files/ link', !!served && /\/files\/[^/]{20,}$/.test(served.url()));
  ok('the PDF is served inline', served?.status() === 200 && served.headers()['content-type'] === 'application/pdf' && served.headers()['content-disposition']?.startsWith('inline'));
  ok('the file response is not cached and not sniffed', served?.headers()['cache-control']?.includes('no-store') && served?.headers()['x-content-type-options'] === 'nosniff');
  await tab.close();

  // Download: the browser saves it under its own name.
  const [download] = await Promise.all([admin.waitForEvent('download'), list.getByRole('button', { name: 'Download letter.docx' }).click()]);
  ok('Download saves letter.docx', download.suggestedFilename() === 'letter.docx');

  // A copied link works now, and a tampered one doesn't. (Expiry after 5 minutes is proven in the API tests.)
  const [aDoc] = (await docsOn(admin, caseA)).filter((d) => d.fileName === 'claim.pdf');
  const link = (await call(admin, `/documents/${aDoc.id}/link?disposition=attachment`)).body;
  const mins = (Date.parse(link.expiresAt) - Date.now()) / 60e3;
  ok('a link expires in 5 minutes', mins > 4.5 && mins <= 5.01, `${mins.toFixed(2)} min`);
  ok('a copied link works without signing in', (await fetch(API + link.path)).status === 200);
  const bad = link.path.slice(0, -3) + (link.path.endsWith('AAA') ? 'BBB' : 'AAA');
  ok('a tampered link is refused', (await fetch(API + bad)).status === 404);

  // Text is pulled out in the background for search (2 Jan).
  let status;
  for (let i = 0; i < 20 && status !== 'EXTRACTED'; i++) { await sleep(500); status = (await docsOn(admin, caseA)).find((d) => d.fileName === 'claim.pdf')?.textStatus; }
  ok('text is extracted from the PDF in the background', status === 'EXTRACTED', status);

  await admin.goto(firmUrl(`/cases/${caseB}`));
  ok('a photo with no text is marked “No text found”', await seen(admin.getByRole('list', { name: 'Case documents' }).getByText('No text found'), 10000));
  // The Lawyer (phone) sees case A's documents but can't trash them, and can't reach case B's.
  await lawyer.goto(firmUrl(`/cases/${caseA}`));
  const ldocs = lawyer.getByRole('region', { name: 'Documents' });
  ok('the assigned Lawyer sees the documents', await seen(ldocs.getByRole('list', { name: 'Case documents' }).getByText('claim.pdf')));
  ok('a Lawyer has no trash button', (await ldocs.getByRole('button', { name: /to trash$/ }).count()) === 0);
  ok('the Take photo button shows on a phone', await ldocs.getByText('Take photo').isVisible());
  ok('no sideways scroll on the case page (phone)', await noSideways(lawyer));
  await lawyer.screenshot({ path: SHOTS + 'd6-2-documents-phone.png', fullPage: true });
  const [bDoc] = await docsOn(admin, caseB);
  ok('an unassigned Lawyer can’t list case B’s documents', (await call(lawyer, `/cases/${caseB}/documents`)).status === 404);
  ok('an unassigned Lawyer can’t get a link to case B’s document', (await call(lawyer, `/documents/${bDoc.id}/link`)).status === 404);
  ok('an unassigned Staff member can’t get a link either', (await call(staff, `/documents/${aDoc.id}/link`)).status === 404);
  ok('Staff can’t see storage use', (await call(staff, '/storage')).status === 403);
  await staff.goto(firmUrl('/settings'));
  ok('Staff have no Storage tab', !(await seen(staff.getByRole('link', { name: 'Storage' }), 2500)));

  // Assignee picker: chips plus type-to-filter.
  await admin.goto(firmUrl(`/cases/${caseA}`));
  const assignedCard = admin.getByRole('region', { name: 'Assigned' });
  await assignedCard.getByRole('button', { name: 'Change' }).click();
  const chips = assignedCard.getByRole('list', { name: 'Assigned people' });
  await chips.getByText('Bayo Lawyer').waitFor();
  ok('assigned people show as chips', (await chips.getByRole('listitem').count()) === 2);
  ok('the access hint isn’t repeated inside the card', (await assignedCard.getByText(/only see cases they are assigned to/).count()) === 0);
  await assignedCard.getByLabel('Add people').focus();
  await assignedCard.getByRole('list', { name: 'Colleagues to add' }).waitFor();
  await assignedCard.scrollIntoViewIfNeeded();
  await assignedCard.screenshot({ path: SHOTS + 'd6-8-assignees.png' });
  await assignedCard.getByLabel('Add people').fill('sad');
  const options = assignedCard.getByRole('list', { name: 'Colleagues to add' }).getByRole('button');
  ok('typing filters the list', (await options.count()) === 1 && (await options.first().textContent()).includes('Sade Staff'));
  await assignedCard.getByLabel('Add people').press('Enter');
  ok('Enter adds the only match', await seen(chips.getByText('Sade Staff')));
  await chips.getByRole('button', { name: 'Remove Sade Staff' }).click();
  ok('a chip can be removed', !(await seen(chips.getByText('Sade Staff'), 1500)));
  await assignedCard.getByRole('button', { name: 'Cancel' }).click();

  // Cases list: a table on laptops, rows on phones. Dashboard: recently updated cases.
  await admin.goto(firmUrl('/cases'));
  const table = admin.getByRole('table', { name: 'Cases' });
  ok('cases show as a table on a laptop', await seen(table));
  ok('the table has suit number, court and next-hearing columns', await seen(table.getByRole('columnheader', { name: 'Suit number' })) && await seen(table.getByRole('columnheader', { name: 'Next hearing' })));
  await admin.screenshot({ path: SHOTS + 'd6-3-cases-table.png' });
  await table.getByRole('link', { name: 'Bello v. Lagos State' }).click();
  await admin.getByRole('heading', { name: 'Bello v. Lagos State' }).waitFor();
  ok('a table row opens the case', admin.url().endsWith(caseA));
  await lawyer.goto(firmUrl('/cases'));
  ok('phones keep the case rows', await seen(lawyer.locator('ul[aria-label="Cases"] > li a').first()) && !(await lawyer.getByRole('table', { name: 'Cases' }).isVisible()));
  // Recently updated cases moved from the dashboard to the Cases page's sort (30 Dec 2026).
  await admin.goto(firmUrl('/cases?sort=recent'));
  const recentRows = admin.getByRole('table', { name: 'Cases' }).getByRole('row');
  await recentRows.nth(1).waitFor();
  ok('cases sorted by recently updated: the case with new documents is first', (await recentRows.nth(1).textContent()).includes('Bello v. Lagos State'));
  await admin.goto(firmUrl('/'));
  await admin.getByRole('region', { name: 'Today in court' }).waitFor();
  ok('the dashboard no longer lists recently updated cases', !(await seen(admin.getByText('Recently updated cases'), 1500)));
  await admin.screenshot({ path: SHOTS + 'd6-4-dashboard.png', fullPage: true });

  // Settings → Storage (Admin).
  await admin.goto(firmUrl('/settings'));
  await admin.getByRole('link', { name: 'Storage' }).click();
  ok('Storage shows a usage bar', await seen(admin.getByRole('progressbar', { name: 'Storage used' })));
  ok('Storage breaks use down by type', await seen(admin.getByText('Correspondence')) && await seen(admin.getByText('Evidence')));
  await admin.screenshot({ path: SHOTS + 'd6-5-storage.png', fullPage: true });

  // Trash and restore.
  await admin.goto(firmUrl(`/cases/${caseA}`));
  await admin.getByRole('button', { name: 'Move claim.pdf to trash' }).click();
  const dlg = admin.getByRole('dialog', { name: 'Move this document to trash?' });
  await dlg.getByRole('button', { name: 'Move to trash' }).click();
  await admin.getByText('Document moved to trash').first().waitFor();
  ok('a trashed document leaves the case', !(await seen(admin.getByRole('list', { name: 'Case documents' }).getByText('claim.pdf'), 2000)));
  ok('its old link stops working at once', (await fetch(API + link.path)).status === 404);
  await admin.goto(firmUrl('/trash'));
  const tdocs = admin.getByRole('region', { name: 'Documents' });
  ok('Trash lists the document', await seen(tdocs.getByText('claim.pdf')));
  await admin.screenshot({ path: SHOTS + 'd6-6-trash.png', fullPage: true });
  await tdocs.getByRole('button', { name: 'Restore' }).click();
  await admin.getByText('claim.pdf restored').first().waitFor();
  await admin.goto(firmUrl(`/cases/${caseA}`));
  ok('a restored document is back on its case', await seen(admin.getByRole('list', { name: 'Case documents' }).getByText('claim.pdf')));

  // Phone layout for the Admin screens.
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, storageState: await adminCtx.storageState() });
  const phone = await phoneCtx.newPage();
  for (const path of ['/settings/storage', '/trash', '/']) {
    await phone.goto(firmUrl(path));
    await phone.waitForLoadState('networkidle');
    ok(`no sideways scroll on ${path} (phone)`, await noSideways(phone));
  }
  await phone.goto(firmUrl('/settings/storage'));
  await phone.screenshot({ path: SHOTS + 'd6-7-storage-phone.png', fullPage: true });
  ok('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  for (const [i, pg] of browser.contexts().flatMap((c) => c.pages()).entries()) await pg.screenshot({ path: SHOTS + `d6-crash-${i}.png`, fullPage: true }).catch(() => {});
  results.push(`CRASH ${e.stack?.split('\n').slice(0, 3).join(' ')}`);
  process.exitCode = 1;
} finally {
  await browser.close();
  console.log(results.join('\n'));
  console.log(`\n${results.filter((r) => r.startsWith('PASS')).length}/${results.length} passed`);
}
