// Screenshot helper.  node tools/shot.cjs "<url>" out.png [--w 1440] [--h 900] [--dpr 1] [--wait 600] [--scroll 0.5 | --y 1200 | --chapter sangeet --p 0.5 | --sel "#faq" --offset 0] [--full] [--mobile] [--reduce] [--nojs]
// Waits for window.__ready (set by the page / dev harness) before capturing. Prints console errors.
const { chromium } = require('playwright');
(async () => {
  const [url, out, ...rest] = process.argv.slice(2);
  const o = { w: 1440, h: 900, dpr: 1, wait: 600 };
  for (let i = 0; i < rest.length; i++) {
    const k = rest[i].replace(/^--/, '');
    if (['full', 'mobile', 'reduce', 'nojs'].includes(k)) o[k] = true;
    else if (['chapter', 'sel'].includes(k)) o[k] = rest[++i];
    else o[k] = Number(rest[++i]);
  }
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({
    viewport: { width: o.w, height: o.h }, deviceScaleFactor: o.dpr,
    isMobile: !!o.mobile, hasTouch: !!o.mobile, reducedMotion: o.reduce ? 'reduce' : 'no-preference', javaScriptEnabled: !o.nojs,
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: 'load' });
  if (!o.nojs) await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 60000 }).catch(() => errors.push('timeout waiting for __ready'));
  // --chapter <id> --p <0..1>: jump to that point of a cinematic chapter.   --sel "<css>": scroll an element to the top (minus --offset px)
  if (o.chapter) {
    await page.evaluate(({ id, p }) => { const s = window.__site; s.jump(s.journey.scrollFor(id, p)); }, { id: o.chapter, p: o.p ?? 0.5 });
  } else if (o.sel) {
    await page.evaluate(({ sel, off }) => { const el = document.querySelector(sel); const y = el.getBoundingClientRect().top + scrollY - (off || 0); window.__site && window.__site.jump ? window.__site.jump(y) : scrollTo(0, y); }, { sel: o.sel, off: o.offset });
  } else if (o.scroll !== undefined || o.y !== undefined) {
    await page.evaluate(({ f, y }) => {
      const max = document.documentElement.scrollHeight - innerHeight;
      const to = y !== undefined ? y : max * f;
      if (window.__site && window.__site.jump) window.__site.jump(to); else window.scrollTo(0, to);
    }, { f: o.scroll, y: o.y });
  }
  await page.waitForTimeout(o.wait);
  await page.screenshot({ path: out, fullPage: !!o.full });
  if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n'));
  console.log('saved', out);
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
