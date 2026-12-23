// Renderer statistics for one chapter in the dev viewer.
//   node tools/stats.cjs <chapterId> [--q 2] [--w 1440] [--h 900] [--mobile]
// Prints draw calls / triangles / points per frame at several progress values, the build time and any console errors.
// Note: the totals include ~16 draw calls and ~20 triangles of post-processing, plus the shared overlay (2 calls, ~3.6k triangles, ~400 points on desktop).
const { chromium } = require('playwright');
(async () => {
  const [id, ...rest] = process.argv.slice(2);
  const o = { q: 2, w: 1440, h: 900 };
  for (let i = 0; i < rest.length; i++) { const k = rest[i].replace(/^--/, ''); if (k === 'mobile') o.mobile = true; else o[k] = Number(rest[++i]); }
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.h }, isMobile: !!o.mobile, hasTouch: !!o.mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`http://127.0.0.1:4173/dev/chapter.html?c=${id}&q=${o.q}&dpr=1&t=9&shot=1&p=0.5`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__ready === true || window.__error, null, { timeout: 90000 }).catch(() => errors.push('timeout waiting for first frames'));
  console.log(`chapter ${id}  tier ${o.q}  ${o.w}x${o.h}   create(): ${await page.evaluate(() => window.__createMs)} ms`);
  for (const p of [0.05, 0.25, 0.5, 0.75, 0.95]) {
    await page.evaluate((v) => { document.getElementById('p').value = v; }, p);
    await page.waitForTimeout(900);
    const s = await page.evaluate(() => ({ ...window.__film.stage.stats }));
    console.log(`  p=${p.toFixed(2)}  calls ${s.calls}  triangles ${s.triangles}  points ${s.points}`);
  }
  if (errors.length) console.log('CONSOLE ERRORS:\n' + [...new Set(errors)].join('\n')); else console.log('no console errors');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
