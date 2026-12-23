// Smoke test before publishing: loads the page, visits every world stop and page section, and fails on any console error,
// any island that did not build, or horizontal overflow.   node tools/smoke.cjs [baseUrl]
const { chromium } = require('playwright');
(async () => {
  const base = process.argv[2] || 'http://127.0.0.1:4173/';
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const out = { errors: [], islands: [], overflow: [] };
  for (const vp of [{ width: 1280, height: 800 }, { width: 390, height: 844, mobile: true }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: !!vp.mobile, hasTouch: !!vp.mobile });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') out.errors.push(`[${vp.width}] ${m.text()}`.slice(0, 300)); });
    page.on('pageerror', (e) => out.errors.push(`[${vp.width}] uncaught: ${String(e)}`.slice(0, 300)));
    await page.goto(base + '?skipintro&q=0&dpr=0.5&t=6', { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 60000 }).catch(() => out.errors.push('timeout waiting for ready'));
    if (await page.evaluate(() => window.__error)) out.errors.push('boot error: ' + await page.evaluate(() => window.__error));
    const ids = await page.evaluate(() => Array.from(document.querySelectorAll('[data-chapter]')).map((e) => e.dataset.chapter));
    for (const id of ids) {
      await page.evaluate((i) => { const s = window.__site; s.jump(s.journey.scrollFor(i, 0.4)); }, id);
      await page.waitForTimeout(350);
    }
    if (!vp.mobile) out.islands = await page.evaluate(() => { const f = window.__site.film; if (!f) return ['no film']; const w = f.ensure(0).world; return w ? w.islands.map((i) => (i.built ? 'ok' : 'MISSING:' + i.id)) : ['no world']; });
    for (const sel of ['#invitation', '#glance', '#travel', '#faq']) {
      await page.evaluate((s2) => { const el = document.querySelector(s2); if (el) window.__site.jump(el.getBoundingClientRect().top + scrollY); }, sel);
      await page.waitForTimeout(250);
    }
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 1) out.overflow.push(`${vp.width}px viewport: page is ${over}px wider than the screen`);
    await ctx.close();
  }
  await browser.close();
  out.errors = [...new Set(out.errors)];
  const bad = out.errors.length || out.islands.some((s) => s !== 'ok') || out.overflow.length;
  console.log(JSON.stringify(out, null, 1));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
