import { WEB, firmUrl, launch } from './lib/stack.mjs';
const BASE = WEB;
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'} ${m}`); };
const b = await launch();

const contrast = () => {
  const L = (rgb) => { const c = rgb.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cv = document.createElement('canvas'); cv.width = cv.height = 1; const cx = cv.getContext('2d', { willReadFrequently: true });
  const parse = (s) => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = s; cx.fillRect(0, 0, 1, 1); const d = cx.getImageData(0, 0, 1, 1).data; return { rgb: [d[0], d[1], d[2]], a: d[3] / 255 }; };
  const bgOf = (el) => { let layers = []; for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) { layers.push(c); if (c.a >= 1) break; } } let out = [255, 255, 255]; for (const l of layers.reverse()) out = out.map((v, i) => v * (1 - l.a) + l.rgb[i] * l.a); return out; };
  const bad = [];
  for (const el of document.querySelectorAll('main *, header *, footer *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    if (!r.width || cs.visibility === 'hidden' || el.closest('.sr-only,[aria-hidden="true"]')) continue;
    const fg = parse(cs.color); const bg = bgOf(el);
    const f = fg.rgb.map((v, i) => v * fg.a + bg[i] * (1 - fg.a));
    const [hi, lo] = [L(f), L(bg)].sort((a, b) => b - a); const ratio = (hi + 0.05) / (lo + 0.05);
    const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && +cs.fontWeight >= 700);
    if (ratio < (large ? 3 : 4.5)) bad.push(`${el.textContent.trim().slice(0, 40)} ${ratio.toFixed(2)}`);
  }
  return bad;
};

for (const [name, vp] of [['laptop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  const p = await b.newPage({ viewport: vp });
  for (const [path, title, h1] of [
    ['/', 'Gaskiya · Practice management for Nigerian law firms', 'Never miss a court date.'],
    ['/pricing', 'Pricing · Gaskiya', 'Pricing'],
    ['/privacy', 'Privacy policy · Gaskiya', 'Privacy policy'],
    ['/terms', 'Terms of service · Gaskiya', 'Terms of service'],
  ]) {
    const res = await p.goto(BASE + path, { waitUntil: 'networkidle' });
    ok(res.status() === 200, `${name} ${path} loads`);
    ok((await p.title()) === title, `${name} ${path} title "${await p.title()}"`);
    ok((await p.locator('h1').innerText()).trim() === h1, `${name} ${path} h1`);
    ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} ${path} no sideways scroll`);
    const bad = await p.evaluate(contrast);
    ok(bad.length === 0, `${name} ${path} text contrast${bad.length ? ': ' + bad.join(' | ') : ''}`);
    if (path === '/privacy' || path === '/terms') ok(await p.getByRole('note').getByText('Draft.').isVisible(), `${name} ${path} marked Draft`);
    if (path === '/privacy') {
      // Providers (decided 30 Dec 2026): only documents, backups and the database are said to be in the EU.
      const text = await p.locator('main').innerText();
      ok(/Cloudflare[^\n]*documents[^\n]*European Union/.test(text) && /Railway[^\n]*European Union/.test(text), `${name} privacy: documents, backups and database kept in the EU`);
      ok(!/Bunny/.test(text) || /Bunny[^\n]*demo video/.test(text), `${name} privacy: Bunny only for the demo video`);
      ok(!/(Resend|Sentry|Paystack)[^\n]*kept in the European Union/.test(text), `${name} privacy: no EU claim for Resend, Sentry or Paystack`);
    }
    const og = await p.locator('meta[property="og:image"]').getAttribute('content');
    ok(!!og && og.includes('opengraph-image'), `${name} ${path} has og:image`);
    // every image loaded
    for (let y = 0; y < (await p.evaluate(() => document.documentElement.scrollHeight)); y += 700) { await p.mouse.wheel(0, 700); await p.waitForTimeout(80); }
    await p.waitForLoadState('networkidle');
    const broken = await p.evaluate(() => [...document.images].filter((i) => i.getClientRects().length && (!i.complete || !i.naturalWidth)).map((i) => i.src));
    ok(broken.length === 0, `${name} ${path} images load ${broken.join(',')}`);
  }
  // nav and footer links
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: /Try free|Start free trial/ }).click();
  await p.waitForURL('**/signup'); ok(true, `${name} nav trial button -> /signup`);
  await p.goto(BASE + '/', { waitUntil: 'networkidle' });
  await p.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Log in' }).click();
  await p.waitForURL('**/login'); ok(true, `${name} nav Log in -> /login`);
  for (const [label, path] of [['Pricing', '/pricing'], ['Privacy policy', '/privacy'], ['Terms of service', '/terms']]) {
    await p.goto(BASE + '/', { waitUntil: 'networkidle' });
    await p.getByRole('navigation', { name: 'Footer' }).getByRole('link', { name: label }).click();
    await p.waitForURL('**' + path); ok(true, `${name} footer ${label}`);
  }
  // annual toggle
  await p.goto(BASE + '/pricing', { waitUntil: 'networkidle' });
  await p.getByRole('radio', { name: /Annual/ }).check({ force: true });
  ok(await p.getByText('₦450,000').first().isVisible() && await p.getByText('a year', { exact: false }).first().isVisible(), `${name} annual toggle shows yearly prices`);
  ok(await p.getByText('₦37,500 a month, paid yearly').isVisible(), `${name} annual shows monthly equivalent`);
  const ent = await p.getByRole('region', { name: 'Enterprise' }).getByRole('link', { name: 'hello@gaskiya.ng' }).getAttribute('href');
  ok(ent?.startsWith('mailto:hello@gaskiya.ng'), `${name} Enterprise mailto`);
  // FAQ opens
  await p.getByText('What happens when the trial ends?').click();
  ok(await p.getByText('Nothing is deleted.').first().isVisible(), `${name} FAQ opens`);
  await p.close();
}

const req = await b.newContext();
const rob = await (await req.request.get(BASE + '/robots.txt')).text();
ok(rob.includes('Allow: /') && rob.includes('Disallow: /login') && rob.includes(`Sitemap: ${WEB}/sitemap.xml`), 'main robots.txt');
const frob = await (await req.request.get(firmUrl('demo-ym0s4', '/robots.txt'), { maxRedirects: 0 })).text();
ok(/Disallow: \/\s*$/m.test(frob) && !frob.includes('Allow: /\n'), `firm subdomain robots.txt blocks all`);
const sm = await (await req.request.get(BASE + '/sitemap.xml')).text();
ok(['/pricing', '/privacy', '/terms'].every((x) => sm.includes(x)) && !sm.includes('/firm'), 'sitemap lists the 4 public pages');
const ogHtml = await (await req.request.get(BASE + '/')).text();
const ogPath = new URL(ogHtml.match(/property="og:image" content="([^"]+)"/)[1].replace(/&amp;/g, '&')).pathname;
const ogr = await req.request.get(BASE + ogPath);
ok(ogr.status() === 200 && ogr.headers()['content-type'] === 'image/png', 'OG image renders');
const fs = await import('node:fs'); fs.writeFileSync('og.png', await ogr.body());
await b.close();
console.log(`\n${pass} passed, ${fail} failed`);
