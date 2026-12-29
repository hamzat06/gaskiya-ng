// Signs the console's test operator in (e2e-ops@example.test, made by pnpm e2e:reset from
// prisma/seed-e2e-operator.ts). Never a real operator: their two-step secret is never in a test
// database.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { OPS, OUTPUT, apiExec } from './stack.mjs';

/** Codes are single use: remember the last 30-second step used, across checks in one run. */
const STEP_FILE = `${OUTPUT}/ops-last-step`;
let lastStep = existsSync(STEP_FILE) ? Number(readFileSync(STEP_FILE, 'utf8')) : 0;
const code = () => apiExec('npx', ['tsx', 'test/helpers/e2e-operator.ts', 'code']).trim();

/** Signs the console check operator in; waits for a fresh 30-second step (codes are single use). */
export async function opsLogin(browser, opts) {
  const p = await (await browser.newContext(opts)).newPage();
  await p.goto(`${OPS}/login`);
  await p.getByLabel('Email').fill('e2e-ops@example.test');
  await p.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
  await p.getByRole('button', { name: 'Continue' }).click();
  await p.getByLabel('6-digit code').waitFor();
  while (Math.floor(Date.now() / 30000) <= lastStep) await p.waitForTimeout(1000);
  lastStep = Math.floor(Date.now() / 30000);
  writeFileSync(STEP_FILE, String(lastStep));
  await p.getByLabel('6-digit code').fill(code());
  await p.getByRole('button', { name: 'Sign in' }).click();
  await p.getByRole('heading', { name: 'Dashboard' }).waitFor({ timeout: 15000 });
  return p;
}
