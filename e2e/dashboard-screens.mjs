// Dashboard screens for review (30 Dec 2026): Admin and Lawyer of the demo firm at 390, 1024,
// 1280 and 1440 px (whole page), plus the first screen without scrolling at 1280.
// `E2E_SCREENS=1 node e2e/dashboard-screens.mjs before|after` writes docs/screens/dashboard/<label>/;
// without E2E_SCREENS, e2e/.output/screens/. Not in CHECKS: it saves pictures, it doesn't assert.
import { WEB, firmUrl, launch, screensDir } from './lib/stack.mjs';

const label = process.argv[2] ?? 'now';
const dir = screensDir(`dashboard/${label}`);
const people = [
  ['admin', 'demo.admin@example.ng'],
  ['lawyer', 'demo.lawyer@example.ng'],
];
const browser = await launch();
try {
  for (const [who, email] of people) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    await page.goto(`${WEB}/login`);
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
    await page.getByRole('button', { name: /Log in/ }).click();
    await page.waitForURL(/demo-chambers/, { timeout: 15000 });
    // The install card only shows where the browser offers to install; keep pictures comparable.
    await page.evaluate(() => localStorage.setItem('gaskiya:install-dismissed', '1'));
    for (const width of [390, 1024, 1280, 1440]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(firmUrl('demo-chambers', '/'));
      await page.getByRole('region', { name: 'Today in court' }).waitFor();
      await page.waitForLoadState('networkidle');
      await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"], main .animate-pulse'));
      await page.screenshot({ path: `${dir}/${who}-${width}.png`, fullPage: true });
      if (width === 1280) await page.screenshot({ path: `${dir}/${who}-1280-first-screen.png` });
    }
    await ctx.close();
  }
  console.log(`Saved to ${dir}`);
} finally {
  await browser.close();
}
