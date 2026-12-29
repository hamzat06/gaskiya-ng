// Item 4 check: at 768, 1024 and 1180 px, on the case page and Settings → Billing, the hearing
// card's parts and each plan card's chip and price never overlap or leave their card
// (bounding boxes). Browser-check database only, reset first.
import './lib/reset-first.mjs';
import { OUTPUT, WEB as MAIN, firmUrl, launch, sql } from './lib/stack.mjs';

const WEB = firmUrl('demo-chambers', '');
const kase = { id: sql(`select c.id from cases c join firms f on f.id = c.firm_id where f.slug = 'demo-chambers' and c.title = 'State v Danjuma'`) };

let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`); };
const overlap = (a, b) => a.x < b.x + b.width - 0.5 && b.x < a.x + a.width - 0.5 && a.y < b.y + b.height - 0.5 && b.y < a.y + a.height - 0.5;
const inside = (a, c) => a.x >= c.x - 0.5 && a.y >= c.y - 0.5 && a.x + a.width <= c.x + c.width + 0.5 && a.y + a.height <= c.y + c.height + 0.5;
const fmt = (b) => b ? `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}×${Math.round(b.height)}` : 'none';

const browser = await launch();
try {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  await page.goto(`${MAIN}/login`);
  await page.getByLabel('Email').fill('demo.admin@example.ng');
  await page.getByLabel('Password', { exact: true }).fill('blue harbour lantern 42');
  await page.getByRole('button', { name: /Log in/ }).click();
  await page.waitForURL(/demo-chambers/, { timeout: 15000 });

  for (const w of [768, 1024, 1180]) {
    await page.setViewportSize({ width: w, height: 900 });
    // Case page: date box, details, actions and the "Tell the client" row.
    await page.goto(`${WEB}/cases/${kase.id}`);
    const card = page.locator('[data-part="hearing-card"]');
    await card.waitFor();
    await page.locator('[data-part="hearing-tell"]').getByText('Open the client').waitFor({ timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(400);
    const box = async (sel) => (await card.locator(sel).count()) ? card.locator(sel).first().boundingBox() : null;
    const c = await card.boundingBox();
    const parts = {
      date: await box('[data-part="hearing-main"] > :first-child'),
      details: await box('[data-part="hearing-details"]'),
      actions: await box('[data-part="hearing-actions"]'),
      tell: await box('[data-part="hearing-tell"]:not(:empty)'),
    };
    for (const [n, b] of Object.entries(parts)) if (b) ok(`${w}px case: ${n} inside the card`, inside(b, c), `${fmt(b)} in ${fmt(c)}`);
    const names = Object.keys(parts).filter((n) => parts[n]);
    for (let i = 0; i < names.length; i++)
      for (let j = i + 1; j < names.length; j++)
        ok(`${w}px case: ${names[i]} and ${names[j]} don't overlap`, !overlap(parts[names[i]], parts[names[j]]), `${fmt(parts[names[i]])} / ${fmt(parts[names[j]])}`);
    ok(`${w}px case: details keep at least 11rem`, (parts.details?.width ?? 0) >= 176 - 0.5, fmt(parts.details));
    // Every action button inside the card and clear of the details.
    for (const btn of await card.locator('[data-part="hearing-actions"] button').all()) {
      const b = await btn.boundingBox();
      ok(`${w}px case: "${(await btn.innerText()).trim()}" inside and clear of the details`, inside(b, c) && !overlap(b, parts.details) && !overlap(b, parts.date), fmt(b));
    }

    // Billing: each plan card's chip, name and price.
    await page.goto(`${WEB}/settings/billing`);
    const cards = page.locator('[role="group"][aria-label$=" plan"]');
    await cards.first().waitFor();
    await page.waitForTimeout(400);
    for (const pc of await cards.all()) {
      const name = await pc.getAttribute('aria-label');
      const cb = await pc.boundingBox();
      const h3 = await pc.locator('[data-part="plan-head"] h3').boundingBox();
      const price = await pc.locator('[data-part="plan-price"]').boundingBox();
      ok(`${w}px billing ${name}: name inside`, inside(h3, cb), fmt(h3));
      ok(`${w}px billing ${name}: price inside`, inside(price, cb), fmt(price));
      if (await pc.locator('[data-part="plan-chip"]').count()) {
        const chip = await pc.locator('[data-part="plan-chip"]').boundingBox();
        ok(`${w}px billing ${name}: chip inside the card`, inside(chip, cb), `${fmt(chip)} in ${fmt(cb)}`);
        ok(`${w}px billing ${name}: chip clear of the name`, !overlap(chip, h3), `${fmt(chip)} / ${fmt(h3)}`);
      }
      // The price block's two lines: price alone on line 1, then full price and "a month".
      const lines = await pc.locator('[data-part="plan-price"] > p').count();
      ok(`${w}px billing ${name}: price block is two lines`, lines === 2);
    }
  }
} finally {
  await browser.close();
}
console.log(`${pass} passed, ${fail} failed`);
