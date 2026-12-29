// Layout sweep: main pages at six widths, as the demo Admin. Usage: node sweep.mjs <folder> [page...]
import './lib/reset-first.mjs';
import { mkdirSync } from 'node:fs';
import { OUTPUT, WEB as MAIN, firmUrl, launch, sql } from './lib/stack.mjs';

const OUT = `${OUTPUT}/sweep/${process.argv[2] ?? 'now'}`;
mkdirSync(OUT, { recursive: true });
const WEB = firmUrl('demo-chambers', '');
const WIDTHS = [390, 768, 1024, 1180, 1280, 1440];

const kase = { id: sql(`select c.id from cases c join firms f on f.id = c.firm_id where f.slug = 'demo-chambers' and c.title = 'State v Danjuma'`) };

const PAGES = {
  dashboard: '/', case: `/cases/${kase.id}`, hearings: '/hearings', cases: '/cases', clients: '/clients',
  invoices: '/invoices', billing: '/settings/billing', storage: '/settings/storage', analytics: '/analytics',
};
const pick = process.argv.slice(3);
const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(`${MAIN}/login`);
  await page.getByLabel('Email').fill('demo.admin@example.ng');
  await page.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
  await page.getByRole('button', { name: /Log in/ }).click();
  await page.waitForURL(/demo-chambers/, { timeout: 15000 });
  for (const [name, path] of Object.entries(PAGES)) {
    if (pick.length && !pick.includes(name)) continue;
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`${WEB}${path}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(1200);
      await page.screenshot({ path: `${OUT}/${name}-${w}.png`, fullPage: true });
    }
  }
} finally {
  await browser.close();
}
console.log(`saved to ${OUT}`);
