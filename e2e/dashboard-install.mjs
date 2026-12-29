// The dashboard's install card (29 Dec 2026): slim; on phones straight after "Today in court",
// wider in the side column under Quick actions; never above the tiles; "Not now" doesn't cover
// Install and hides every copy for good; "Install app" stays in the account menu.
// Headless Chromium never offers to install, so the browser's offer is played into the page.
import { SHOTS, WEB, firmUrl, launch } from './lib/stack.mjs';

const DASH = firmUrl('demo-chambers', '/');
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`); };
const overlap = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;

/** What Chrome does when the page could be installed. */
const offerInstall = (page) => page.evaluate(() => {
  const e = new Event('beforeinstallprompt');
  e.prompt = async () => {};
  e.userChoice = Promise.resolve({ outcome: 'dismissed' });
  window.dispatchEvent(e);
});

/** Measure only once the lists have loaded: a list still loading is shorter than it will be. */
async function settled(page) {
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"], main .animate-pulse'));
}

const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(`${WEB}/login`);
  await page.getByLabel('Email').fill('demo.admin@example.ng');
  await page.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
  await page.getByRole('button', { name: /Log in/ }).click();
  await page.waitForURL(/demo-chambers/, { timeout: 15000 });
  await page.evaluate(() => localStorage.removeItem('gaskiya:install-dismissed'));

  const card = page.locator('[data-part="install-card"]').locator('visible=true');
  const today = page.getByRole('region', { name: 'Today in court' });

  for (const width of [1280, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(DASH);
    await today.waitFor();
    await offerInstall(page);
    await card.waitFor({ timeout: 5000 });
    await settled(page);
    ok(`${width}: one install card shows`, (await page.getByText('Install Gaskiya', { exact: true }).locator('visible=true').count()) === 1);
    const c = await card.boundingBox();
    const t = await today.boundingBox();
    const tiles = await page.getByRole('link', { name: /^Today/ }).first().boundingBox();
    ok(`${width}: below the tiles, not a banner above them`, c.y > tiles.y + tiles.height, `card y ${Math.round(c.y)}, tiles end ${Math.round(tiles.y + tiles.height)}`);
    // Two columns by the page's own width (52rem), not the window's: at 1024 beside the
    // sidebar the dashboard is one column, so the card takes its phone place.
    const twoColumns = (await page.locator('main').boundingBox()).width > t.width + 200;
    if (!twoColumns) ok(`${width}: one column, so straight after Today in court`, c.y > t.y + t.height && c.y - (t.y + t.height) < 40, `gap ${Math.round(c.y - t.y - t.height)}px`);
    else ok(`${width}: in the side column`, c.x >= t.x + t.width, `card x ${Math.round(c.x)}, Today in court ends ${Math.round(t.x + t.width)}`);
    const quick = page.getByText('Quick actions', { exact: true });
    if (twoColumns && (await quick.count())) {
      const q = await page.locator('div', { has: quick }).filter({ has: page.getByRole('list') }).last().boundingBox();
      ok(`${width}: under Quick actions`, c.y >= q.y + q.height, `card y ${Math.round(c.y)}, Quick actions end ${Math.round(q.y + q.height)}`);
    }
    const install = await card.getByRole('button', { name: 'Install' }).boundingBox();
    const notNow = await card.getByRole('button', { name: 'Not now' }).boundingBox();
    ok(`${width}: "Not now" doesn't cover Install`, !overlap(install, notNow));
    await page.screenshot({ path: `${SHOTS}install-${width}.png` });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(DASH);
  await today.waitFor();
  await offerInstall(page);
  await card.waitFor({ timeout: 5000 });
  await settled(page);
  const c = await card.boundingBox();
  const t = await today.boundingBox();
  // The card that follows Today in court on a phone: the next region down the page.
  const below = await page.getByRole('region').evaluateAll((els, top) =>
    els.map((e) => e.getBoundingClientRect()).filter((r) => r.top + window.scrollY > top).map((r) => r.top + window.scrollY).sort((a, b) => a - b)[0] ?? null,
  t.y + t.height);
  ok('390: straight after Today in court', c.y > t.y + t.height && c.y - (t.y + t.height) < 40, `gap ${Math.round(c.y - t.y - t.height)}px`);
  ok('390: before the next list', below === null || c.y + c.height <= below, `card ends ${Math.round(c.y + c.height)}, next starts ${below === null ? 'none' : Math.round(below)}`);
  await page.screenshot({ path: `${SHOTS}install-390.png`, fullPage: true });

  await card.getByRole('button', { name: 'Not now' }).click();
  ok('"Not now" hides it', (await page.getByText('Install Gaskiya', { exact: true }).count()) === 0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(DASH);
  await today.waitFor();
  await offerInstall(page);
  await page.waitForTimeout(500);
  ok('stays hidden after a reload, on wider screens too', (await page.getByText('Install Gaskiya', { exact: true }).count()) === 0);
  await page.getByRole('button', { name: 'Your account' }).click();
  ok('"Install app" is still in the account menu', await page.getByRole('menuitem', { name: 'Install app' }).waitFor({ timeout: 3000 }).then(() => true, () => false));
  await page.keyboard.press('Escape');
} catch (e) {
  ok('script ran to the end', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
}
