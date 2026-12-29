// Files in the bucket (decided 30 Dec 2026: documents in Cloudflare R2; the e2e stack uses the
// local Garage with the same s3 driver). On a demo case: a 12 MB PDF uploads, passes the virus
// check, and downloads byte for byte through its signed link (streamed by the API); moved to
// trash and deleted for good, its link stops working and the file is gone.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FILES, REPO, WEB, db as e2eDb, firmUrl, launch, stored } from './lib/stack.mjs';

const SLUG = 'demo-chambers';
const run = Date.now().toString(36);
const NAME = `Bundle ${run}.pdf`;
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; if (!cond) process.exitCode = 1; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`); };
const seen = (loc, timeout = 8000) => loc.waitFor({ timeout }).then(() => true, () => false);
const sha = (b) => createHash('sha256').update(b).digest('hex');

// A real PDF's start, then random bytes: 12 MB, under the 50 MB limit.
const pdf = readFileSync(join(REPO, 'apps/api/test/fixtures/claim.pdf'));
const data = Buffer.concat([pdf, randomBytes(12 * 1024 * 1024 - pdf.length)]);
writeFileSync(FILES + NAME, data);

const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })).newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('Email').fill('demo.admin@example.ng');
  await page.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
  await page.getByRole('button', { name: /Log in/ }).click();
  await page.waitForURL(/demo-chambers/, { timeout: 15000 });

  // The first open case.
  await page.goto(firmUrl(SLUG, '/cases'));
  const first = page.locator('main a[href*="/cases/0"]').first();
  await first.waitFor();
  await first.click();
  const docs = page.getByRole('region', { name: 'Documents' });
  await docs.waitFor();

  await docs.getByLabel('Choose files to upload').setInputFiles(FILES + NAME);
  await docs.getByLabel(`Document type for ${NAME}`).selectOption('EVIDENCE');
  await docs.getByRole('button', { name: 'Upload 1' }).click();
  const row = docs.getByRole('list', { name: 'Case documents' }).getByRole('listitem').filter({ hasText: NAME });
  ok('a 12 MB PDF uploads', await seen(row, 30000));
  // The virus check runs in the background; the row allows Download once it's clean.
  const download = row.getByRole('button', { name: `Download ${NAME}` });
  let clean = false;
  for (let i = 0; i < 30 && !clean; i++) {
    await page.reload();
    await row.waitFor();
    clean = await download.isEnabled().catch(() => false);
    if (!clean) await page.waitForTimeout(1000);
  }
  ok('… and passes the virus check', clean);

  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), download.click()]);
  const got = readFileSync(await file.path());
  ok('downloads byte for byte through its signed link', got.length === data.length && sha(got) === sha(data), `${got.length} bytes`);
  const link = file.url();
  const db = await e2eDb();
  const key = (await db.query('select storage_key from documents where file_name = $1', [NAME])).rows[0]?.storage_key;
  await db.end();
  ok('the file is in the bucket, at its size', !!key && stored(key) === data.length);
  ok('the link is the API\'s, never the bucket\'s', /\/files\//.test(link) && !/3900|r2\.cloudflarestorage|r2\.dev/.test(link));

  // Trash, then delete for good.
  await row.getByRole('button', { name: `Move ${NAME} to trash` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Move to trash' }).click();
  // The dialog first: while it is open the page behind it is hidden from role queries.
  await page.getByRole('dialog').waitFor({ state: 'detached', timeout: 8000 });
  ok('moved to trash', await row.waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));
  const after = await fetch(link);
  ok('… and its link stops working at once', after.status === 404, `status ${after.status}`);
  await page.goto(firmUrl(SLUG, '/trash'));
  const tab = page.getByRole('tab', { name: /Documents/ });
  if (await tab.count()) await tab.click();
  await page.getByRole('button', { name: `Delete ${NAME} forever` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete for good' }).click();
  ok('deleted for good', await seen(page.getByText(`${NAME} deleted for good`).first()));
  ok('… and gone from the bucket', stored(key) === null);
  ok('… and it is not in Trash any more', !(await page.getByRole('button', { name: `Delete ${NAME} forever` }).count()));
} catch (e) {
  ok('script ran to the end', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
}
