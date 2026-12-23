// Build script.
//   node tools/build.mjs                        → ./index.html assembled from src/ (the dev server does the same on every request)
//   node tools/build.mjs pages    [--out <dir>] → dist/pages     self-contained static site (GitHub Pages or any static host)
//   node tools/build.mjs artifact [--out <dir>] → dist/artifact  same site; libraries from jsDelivr, fonts from Google Fonts
// Both targets ship one minified stylesheet, one minified bundle of the site's own JavaScript and a lightly minified page.
//   pages:    three.js goes into a second chunk that is fetched in parallel; GSAP and Lenis are inside the bundle.
//   artifact: three.js and its add-ons are ES modules on jsDelivr (import map + modulepreload); GSAP and Lenis are the
//             minified UMD files of their packages, loaded as deferred scripts ahead of the bundle.
// Needs a node_modules folder holding esbuild, three, gsap and lenis (nothing is installed into the project):
//   NPM_DIR=/path/to/node_modules   (default: ./node_modules, then the folder named in NPM_FALLBACK below)
// Other environment: OUT_DIR (same as --out), SITE_URL (pages: absolute address for the link-preview image),
//   CDN_BASE (artifact: a jsDelivr mirror for local testing), THREE_INLINE=1 (load three.js with the bundle instead of lazily).
import { readFile, writeFile, mkdir, rm, cp, readdir } from 'node:fs/promises';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname, join, relative, posix, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { gzipSync, brotliCompressSync } from 'node:zlib';
import { execFile } from 'node:child_process';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function assemble() {
  let html = await readFile(resolve(root, 'src/index.html'), 'utf8');
  const re = /^([ \t]*)<!--\s*@include\s+([\w./-]+)\s*-->/gm;
  for (const m of [...html.matchAll(re)]) {
    let part;
    try { part = await readFile(resolve(root, 'src', m[2]), 'utf8'); }
    catch (e) { part = `<!-- missing partial: ${m[2]} -->`; }
    html = html.replace(m[0], () => part.trimEnd());
  }
  return html;
}

// ---------------------------------------------------------------- configuration

const VERSIONS = { three: '0.187.0', gsap: '3.15.1', lenis: '1.3.30' };   // the versions vendored in vendor/ for the dev server
const NPM_FALLBACK = '/tmp/claude-0/s/903989358250/scratchpad/npm/node_modules';
const CDN = 'https://cdn.jsdelivr.net/npm';
// Only the axes the site uses: Bricolage has no width axis here and Anek Telugu neither (font-stretch is never set).
const GOOGLE_FONTS = 'https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,200..800&family=Figtree:wght@300..900&family=Anek+Telugu:wght@100..800&display=swap';
const FONT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
// Font files the first screen waits for (main.js holds the sections until these three have loaded): [family, Google subset]
const FIRST_FONTS = [['Bricolage Grotesque', 'latin'], ['Figtree', 'latin'], ['Anek Telugu', 'telugu']];

const LIB = { three: 'js/lib/three.js', gsap: 'js/lib/gsap.js', lenis: 'js/lib/lenis.js' };
// three.js add-ons the dev bundle (vendor/three.min.js) offers: [exported names, file under three/examples/jsm]
const ADDONS = [
  [['EffectComposer'], 'postprocessing/EffectComposer.js'], [['RenderPass'], 'postprocessing/RenderPass.js'], [['ShaderPass'], 'postprocessing/ShaderPass.js'],
  [['UnrealBloomPass'], 'postprocessing/UnrealBloomPass.js'], [['OutputPass'], 'postprocessing/OutputPass.js'], [['Pass', 'FullScreenQuad'], 'postprocessing/Pass.js'],
  [['RoomEnvironment'], 'environments/RoomEnvironment.js'], [['mergeGeometries', 'mergeVertices', 'toCreasedNormals'], 'utils/BufferGeometryUtils.js'],
  [['ParametricGeometry'], 'geometries/ParametricGeometry.js'], [['RoundedBoxGeometry'], 'geometries/RoundedBoxGeometry.js'],
  [['MeshSurfaceSampler'], 'math/MeshSurfaceSampler.js'], [['ImprovedNoise'], 'math/ImprovedNoise.js'], [['SimplexNoise'], 'math/SimplexNoise.js'], [['SVGLoader'], 'loaders/SVGLoader.js'],
];
// GSAP plugins beyond the core: [export, file in the package (ESM), minified UMD file, pattern that shows the site uses it]
const GSAP_PLUGINS = [
  ['ScrollTrigger', 'ScrollTrigger.js', 'dist/ScrollTrigger.min.js', null],
  ['SplitText', 'SplitText.js', 'dist/SplitText.min.js', null],
  ['CustomEase', 'CustomEase.js', 'dist/CustomEase.min.js', /\bCustomEase\b/],
  ['DrawSVGPlugin', 'DrawSVGPlugin.js', 'dist/DrawSVGPlugin.min.js', /\bDrawSVGPlugin\b|drawSVG/],
];

const toPosix = (p) => p.split(sep).join('/');
const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);

function npmDir() {
  const tried = [process.env.NPM_DIR, resolve(root, 'node_modules'), NPM_FALLBACK].filter(Boolean);
  const dir = tried.find((d) => ['esbuild', 'three', 'gsap', 'lenis'].every((p) => existsSync(join(d, p, 'package.json'))));
  if (!dir) {
    throw new Error(`The build needs esbuild, three, gsap and lenis. Install them anywhere and point NPM_DIR at that node_modules folder:\n` +
      `  npm install --prefix /some/dir esbuild three@${VERSIONS.three} gsap@${VERSIONS.gsap} lenis@${VERSIONS.lenis}\n` +
      `  NPM_DIR=/some/dir/node_modules node tools/build.mjs pages\n(looked in: ${tried.join(', ')})`);
  }
  for (const [pkg, want] of Object.entries(VERSIONS)) {
    const got = JSON.parse(readFileSync(join(dir, pkg, 'package.json'), 'utf8')).version;
    if (got !== want) throw new Error(`${pkg}@${got} is installed in ${dir}, but the site is built and tested with ${pkg}@${want}`);
  }
  return dir;
}

// ---------------------------------------------------------------- what the site's own code uses

// import(`./dir/${x}.js`) → a table of plain import() calls, so every possible target is an ordinary dynamic import
function expandTemplateImports(code, file) {
  return code.replace(/\bimport\(\s*`(\.\.?\/[^`$]*)\$\{([^{}`]+)\}([^`$/]*)`\s*\)/g, (whole, pre, expr, post) => {
    const cut = pre.lastIndexOf('/') + 1, base = pre.slice(0, cut), head = pre.slice(cut);
    let names = [];
    try { names = readdirSync(resolve(dirname(file), base)); } catch (e) { return whole; }
    const hits = names.filter((n) => n.startsWith(head) && n.endsWith(post) && n.length > head.length + post.length).sort();
    if (!hits.length) return whole;
    const table = hits.map((n) => `${JSON.stringify(base + n)}:()=>import(${JSON.stringify(base + n)})`).join(',');
    return `(({${table}})[\`${pre}\${${expr}}${post}\`]||(()=>Promise.reject(new Error("Module not found"))))()`;
  });
}
const templateImports = {
  name: 'template-imports',
  setup(build) {
    build.onLoad({ filter: /\.js$/ }, async (args) => {
      if (args.namespace !== 'file' || !args.path.startsWith(join(root, 'js') + sep)) return;
      const code = await readFile(args.path, 'utf8');
      if (!code.includes('import(`')) return;
      return { contents: expandTemplateImports(code, args.path), loader: 'js', resolveDir: dirname(args.path) };
    });
  },
};

/** The module graph of js/main.js and what it needs from the libraries. */
async function analyse(esbuild, npm) {
  const pre = await esbuild.build({ entryPoints: ['js/main.js'], absWorkingDir: root, bundle: true, format: 'esm', write: false, metafile: true, outdir: 'unused', logLevel: 'silent', plugins: [templateImports] });
  const inputs = pre.metafile.inputs;
  const statics = (f) => (inputs[f]?.imports || []).filter((i) => i.kind === 'import-statement' && !i.external).map((i) => i.path);
  // modules that reach three.js through static imports: they can only run once three.js is there
  const needsThree = new Set([LIB.three]);
  for (let grew = true; grew;) {
    grew = false;
    for (const f of Object.keys(inputs)) if (!needsThree.has(f) && statics(f).some((d) => needsThree.has(d))) { needsThree.add(f); grew = true; }
  }
  const fromEntry = new Set(['js/main.js']);
  for (const f of fromEntry) for (const d of statics(f)) fromEntry.add(d);
  const unexpanded = Object.values(inputs).some((i) => i.imports.some((x) => x.path.includes('*')));

  const own = Object.keys(inputs).filter((f) => f.startsWith('js/') && !Object.values(LIB).includes(f)).sort();
  const sources = Object.fromEntries(await Promise.all(own.map(async (f) => [f, await readFile(resolve(root, f), 'utf8')])));
  const text = Object.values(sources).join('\n');

  // ---- three.js: the names the site touches
  const all = new Set(Object.keys(await import(pathToFileURL(join(npm, 'three/build/three.module.js')).href)));
  const addonOf = new Map(ADDONS.flatMap(([names, path]) => names.map((n) => [n, path])));
  const names = new Set();
  let whole = null;   // set to a reason when the code handles the three.js namespace in a way this scan cannot follow
  for (const m of text.matchAll(/\bTHREE\.([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  for (const [f, code] of Object.entries(sources)) {
    const specs = new Set(inputs[f].imports.filter((i) => i.path === LIB.three && i.original).map((i) => i.original));
    for (const spec of specs) {
      const q = spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      for (const m of code.matchAll(new RegExp(`(?:import|export)\\s*\\{([^}]*)\\}\\s*from\\s*['"]${q}['"]`, 'g'))) for (const part of m[1].split(',')) { const n = part.trim().split(/\s+as\s+/)[0].trim(); if (n) names.add(n); }
      if (new RegExp(`export\\s*\\*\\s*from\\s*['"]${q}['"]`).test(code)) whole = `${f} re-exports everything from ${spec}`;
    }
    // every other mention of the namespace must only hand it on under the same name: `import * as THREE`, `const THREE = …`, `{ THREE, … }`
    const bare = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
    for (const m of bare.matchAll(/\bTHREE\b(?!\s*\.\s*[A-Za-z_$])/g)) {
      const before = bare.slice(Math.max(0, m.index - 60), m.index), after = bare.slice(m.index + 5, m.index + 40);
      const passedOn = /[{,]\s*$/.test(before) && /^\s*[,}]/.test(after) && enclosing(bare, m.index) === '{';
      if (/\bimport\s*\*\s*as\s+$/.test(before) || (/\b(?:const|let|var)\s+$/.test(before) && /^\s*=[^=]/.test(after)) || passedOn) continue;
      whole = `${f}: "${(before.slice(-30) + 'THREE' + after.slice(0, 20)).replace(/\s+/g, ' ').trim()}"`;
    }
  }
  for (const [n] of addonOf) if (new RegExp(`\\b${n}\\b`).test(text)) names.add(n);
  const three = {
    core: (whole ? [...all] : [...names].filter((n) => all.has(n))).sort(),
    addons: ADDONS.map(([list, path]) => [list.filter((n) => names.has(n)), path]).filter(([list]) => list.length),
    whole,
  };
  const gsap = GSAP_PLUGINS.filter(([, , , used]) => !used || used.test(text));
  return { inputs, needsThree, eagerThree: fromEntry.has(LIB.three) || unexpanded, three, gsap, own };
}
/** The bracket that encloses position i: '{', '(' or '['. */
function enclosing(code, i) {
  let depth = 0;
  for (let k = i - 1; k >= 0; k--) {
    const c = code[k];
    if (c === '}' || c === ')' || c === ']') depth++;
    else if (c === '{' || c === '(' || c === '[') { if (depth === 0) return c; depth--; }
  }
  return '';
}

// ---------------------------------------------------------------- JavaScript

/**
 * One bundle of the site's own code (js/app.js). Modules that main.js imports dynamically stay lazy inside the file.
 * three.js is not part of it:
 *   lazy:  it is fetched (see `threeLoader`) when the first module that needs it is imported; those imports wait for it.
 *   eager: it is a static import of the bundle (when main.js itself reaches three.js, or with THREE_INLINE=1).
 */
async function bundleApp(esbuild, npm, info, { libs, threeLoader, external = [], siblings = [], lazy }) {
  const virtual = {
    'site:three-holder': 'export const lib = { three: null };',
    'site:three-loader': threeLoader,
  };
  const sitePlugin = {
    name: 'site-libs',
    setup(build) {
      // the three files in js/lib/ are the only place a library is named: swap them for this target's version
      build.onLoad({ filter: /[\\/]js[\\/]lib[\\/](three|gsap|lenis)\.js$/ }, (args) => {
        const key = toPosix(relative(root, args.path));
        if (args.namespace === 'file' && libs[key] != null) return { contents: libs[key], loader: 'js', resolveDir: npm };
      });
      build.onResolve({ filter: /^site:/ }, (args) => ({ path: args.path, namespace: 'site-virtual' }));
      // sibling chunks are referenced as written (they sit next to js/app.js)
      build.onResolve({ filter: /^\.\// }, (args) => (siblings.includes(args.path) ? { path: args.path, external: true } : undefined));
      build.onLoad({ filter: /.*/, namespace: 'site-virtual' }, (args) => ({ contents: virtual[args.path], loader: 'js', resolveDir: npm }));
      if (!lazy) return;
      // a dynamic import of a module that needs three.js goes through a gate that waits for three.js first
      build.onResolve({ filter: /^\.\.?\// }, async (args) => {
        if (args.kind !== 'dynamic-import' || args.namespace !== 'file' || args.pluginData?.gated) return;
        const real = await build.resolve(args.path, { resolveDir: args.resolveDir, kind: 'import-statement', pluginData: { gated: true } });
        if (real.errors.length || real.external || !info.needsThree.has(toPosix(relative(root, real.path)))) return;
        return { path: real.path, namespace: 'site-gate' };
      });
      build.onLoad({ filter: /.*/, namespace: 'site-gate' }, (args) => ({
        // A module that exports then() is a thenable: import() of the gate settles with whatever then() passes on,
        // here the real module, imported once three.js has arrived.
        contents: `import { loadThree } from 'site:three-loader';\nexport function then(resolve, reject) { loadThree().then(() => import(${JSON.stringify(args.path)})).then(resolve, reject); }\n`,
        loader: 'js', resolveDir: dirname(args.path),
      }));
    },
  };
  const result = await esbuild.build({
    entryPoints: ['js/main.js'], absWorkingDir: root, outfile: 'js/app.js', write: false, metafile: true,
    bundle: true, format: 'esm', target: 'es2020', minify: true, charset: 'utf8', legalComments: 'eof',
    nodePaths: [npm], external, plugins: [sitePlugin, templateImports], logLevel: 'warning',
  });
  if (lazy) {
    // the gate is the only safe way in: a static path from main.js to three.js would run before three.js has arrived
    const out = Object.values(result.metafile.outputs)[0];
    if (!Object.keys(out.inputs).some((k) => k.startsWith('site-gate:'))) console.warn('note: nothing imports three.js dynamically; it will never be loaded');
  }
  return result.outputFiles[0].text;
}

function threeExports(info) {
  const lines = [`export { ${info.three.core.join(', ')} } from 'three';`];
  for (const [names, path] of info.three.addons) lines.push(`export { ${names.join(', ')} } from 'three/addons/${path}';`);
  return lines.join('\n') + '\n';
}
const threeNames = (info) => [...info.three.core, ...info.three.addons.flatMap(([names]) => names)];
const lazyThreeShim = (info) => `import { lib } from 'site:three-holder';\nexport const { ${threeNames(info).join(', ')} } = lib.three;\n`;

// ---------------------------------------------------------------- CSS

// What the opener needs to be painted: these files whole, and the opener's own block of hero.css (up to the hero heading).
const FIRST_CSS = ['css/tokens.css', 'css/base.css'];
const OPENER_CSS = { file: 'css/sections/hero.css', until: '/* ---------- hero ---------- */' };

/**
 * All local stylesheets of the page, in link order, minified in two parts:
 *   first: inlined in the head. The browser can paint the opener from it at once.
 *   css:   everything else as one file, linked right after the opener (see rewriteHead).
 * The tokens and the base come first in the page either way, so the cascade is what it is with the separate files.
 */
async function bundleCss(esbuild, html, { fontFaces = null } = {}) {
  const hrefs = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]).filter((h) => !/^(https?:)?\/\//.test(h));
  if (FIRST_CSS.some((f, i) => hrefs[i] !== f)) throw new Error(`src/index.html: the first stylesheets have to be ${FIRST_CSS.join(', ')}`);
  let first = fontFaces || '', css = '', opener = '';
  for (const href of hrefs) {
    const inline = FIRST_CSS.includes(href);
    let part = await readFile(resolve(root, href), 'utf8');
    if (/@import\b|@charset\b/.test(part.replace(/\/\*[\s\S]*?\*\//g, ''))) throw new Error(`${href}: @import/@charset cannot be concatenated; link the file from src/index.html instead`);
    if (fontFaces != null) part = part.replace(/@font-face\s*\{[^}]*\}\s*/g, '');   // fonts come from Google Fonts
    // url() is relative to its stylesheet: point it at the same file from css/site.css, or from the page when inlined
    part = part.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => (/^(data:|https?:|\/|#)/.test(u) ? m : `url(${q}${posix.relative(inline ? '.' : 'css', posix.normalize(posix.join(posix.dirname(href), u)))}${q})`));
    if (href === OPENER_CSS.file) {
      const end = part.indexOf(OPENER_CSS.until);
      if (end < 0 || !part.slice(0, end).includes('html.js .opener')) throw new Error(`${href}: the opener's rules have to come first, followed by the line ${OPENER_CSS.until}`);
      opener = part.slice(0, end);   // (it stays in the stylesheet as well)
    }
    if (inline) first += part + '\n'; else css += part + '\n';
  }
  if (!opener) throw new Error(`src/index.html no longer links ${OPENER_CSS.file}`);
  // whitespace and comments only: no rule is rewritten, merged or reordered
  const mini = async (code) => (await esbuild.transform(code, { loader: 'css', minifyWhitespace: true, legalComments: 'none', charset: 'utf8' })).code.trim();
  return { first: await mini(first + opener), css: await mini(css), hrefs };
}

function fetchText(url, userAgent) {
  const viaFetch = async () => {
    const res = await fetch(url, { headers: { 'user-agent': userAgent }, signal: AbortSignal.timeout(15000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };
  // Node's fetch ignores HTTPS_PROXY on some versions; curl honours it
  const viaCurl = () => new Promise((ok, fail) => execFile('curl', ['-fsSL', '--max-time', '20', '-A', userAgent, url], { maxBuffer: 1 << 22 }, (err, out) => (err ? fail(err) : ok(out))));
  return viaFetch().catch(viaCurl);
}

/** The @font-face rules Google Fonts serves a current browser, fetched now so the page needs no extra stylesheet round trip. */
async function googleFontFaces() {
  try {
    const css = await fetchText(GOOGLE_FONTS, FONT_UA);
    const faces = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*(@font-face\s*\{[^}]*\})/g)].map(([, subset, rule]) => ({
      subset, rule, family: (rule.match(/font-family:\s*'([^']+)'/) || [])[1], url: (rule.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.woff2)\)/) || [])[1],
    }));
    if (!faces.length || faces.some((f) => !f.family || !f.url || !/unicode-range/.test(f.rule) || !/font-display:\s*swap/.test(f.rule))) throw new Error('unexpected stylesheet');
    const preload = FIRST_FONTS.map(([family, subset]) => faces.find((f) => f.family === family && f.subset === subset)?.url).filter(Boolean);
    return { css: faces.map((f) => f.rule).join('\n') + '\n', preload, urls: faces.map((f) => f.url) };
  } catch (e) {
    console.warn(`note: could not read the Google Fonts stylesheet (${e.message || e}); the page links to it instead`);
    return null;
  }
}

// ---------------------------------------------------------------- HTML

/**
 * Comments and line indentation only. A run of white space that held a line break still holds one, and a run without
 * one is left alone, so text lays out the same (elements styled white-space: pre must keep their text on one line).
 */
function minifyHtml(html) {
  return html.split(/(<(script|style|pre|textarea)\b[\s\S]*?<\/\2>)/gi).map((part, i) => (i % 3 === 0
    ? part.replace(/<!--[\s\S]*?-->/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n')
    : i % 3 === 1 ? part : '')).join('');
}

const PAGE_STYLES = /<!-- @page-styles\b[^>]*-->/;
const MAIN_SCRIPT = '<script type="module" src="js/main.js" data-required></script>';
function rewriteHead(html, { cssHref, firstCss, hrefs, beforeCss = [], afterCss = [], appSrc }) {
  const first = `<link rel="stylesheet" href="${hrefs[0]}">`;
  if (!html.includes(first) || !html.includes(MAIN_SCRIPT) || !html.includes('</head>') || !PAGE_STYLES.test(html)) throw new Error('src/index.html: the stylesheet links, the @page-styles comment, the module script or </head> are not where the build expects them');
  // Only what the opener needs is in the head. A stylesheet in the body holds back the painting of what follows it, not of
  // what stands before it, and scripts still wait for it: so the opener shows first and nothing is ever seen unstyled.
  html = html.replace(first, () => [...beforeCss, `<style>${firstCss}</style>`, `<link rel="preload" href="${cssHref}" as="style">`].join('\n'));
  html = html.replace(PAGE_STYLES, () => `<link rel="stylesheet" href="${cssHref}">`);
  for (const h of hrefs.slice(1)) html = html.replace(`<link rel="stylesheet" href="${h}">\n`, '');
  html = html.replace('</head>', [...afterCss, '</head>'].join('\n'));
  return html.replace(MAIN_SCRIPT, `<script type="module" src="${appSrc}" data-required></script>`);
}

// ---------------------------------------------------------------- targets

async function copyTree(from, to, skip = () => false) {
  await cp(resolve(root, from), to, { recursive: true, filter: (src) => !skip(src) });
}
async function put(out, file, data) {
  await mkdir(dirname(join(out, file)), { recursive: true });
  await writeFile(join(out, file), data);
}

// The admin and the content overlay (docs/ADMIN.md). A deploy replaces the hosting branch with the output folder, so
// the output carries what is already PUBLISHED there (content.json, and the admin/vault.json and admin/auth.json the
// admin may have committed), read from SITE_URL, never a fresh copy on top of it. Without SITE_URL, or with
// CONTENT=default, it carries the copies in this folder.
async function copyAdmin(out, esbuild, googleFonts = false) {
  // The admin portal is PAUSED (docs/ADMIN-PAUSED.md): nothing of it is shipped unless a build asks for it with ADMIN=on.
  if (process.env.ADMIN !== 'on') return;
  const skip = (s) => s.endsWith('.md') || s.endsWith('.mjs');   // under admin/ every .mjs is a test or a test helper
  await copyTree('admin', join(out, 'admin'), skip);
  // These run beside the bundle, not inside it: boot.js has to work before (and without) js/app.js, and the admin and
  // its preview load the rest on demand from these addresses.
  await copyTree('js/content', join(out, 'js/content'), (s) => /\.(md|mjs)$/.test(s));
  await put(out, 'js/content/boot.js', (await esbuild.transform(await readFile(resolve(root, 'js/content/boot.js'), 'utf8'), { minify: true, format: 'esm', target: 'es2020' })).code);
  await put(out, 'js/lib/beats.js', await readFile(resolve(root, 'js/lib/beats.js')));
  let tokens = await readFile(resolve(root, 'css/tokens.css'), 'utf8');
  if (googleFonts) {   // this target carries no font files
    tokens = tokens.replace(/@font-face\s*\{[^}]*\}\s*/g, '');
    const page = join(out, 'admin/index.html');
    await writeFile(page, (await readFile(page, 'utf8')).replace(/^<link rel="preload"[^>]*as="font"[^>]*>\n/gm, '').replace('<link rel="stylesheet" href="../css/tokens.css">', `<link rel="stylesheet" href="${GOOGLE_FONTS}">\n<link rel="stylesheet" href="../css/tokens.css">`));
  }
  await put(out, 'css/tokens.css', tokens);
  const site = process.env.SITE_URL && process.env.CONTENT !== 'default' ? process.env.SITE_URL.replace(/\/?$/, '/') : '';
  for (const file of ['content.json', 'admin/vault.json', 'admin/auth.json']) {
    let body = null;
    if (site) {
      const res = await fetch(site + file, { cache: 'no-store' }).catch((e) => ({ ok: false, status: e.message }));
      if (!res.ok && res.status !== 404) throw new Error(`Could not read ${site}${file} (${res.status}). Building now could overwrite published edits; try again, or set CONTENT=default to ship the default on purpose.`);
      if (res.ok) { body = await res.text(); try { JSON.parse(body); } catch (e) { body = null; } }
    }
    if (body == null && file === 'content.json') body = await readFile(resolve(root, file), 'utf8').catch(() => '{"v":1,"rev":0}\n');
    if (body == null) continue;
    await mkdir(dirname(join(out, file)), { recursive: true });
    await writeFile(join(out, file), body);
  }
  if (!site) console.log('note: content.json in the output is the default. Do not let a deploy replace a published content.json, admin/vault.json or admin/auth.json (build with SITE_URL, or leave those three out when copying).');
}

/**
 * A browser may hold the previous index.html for some minutes after a deploy. The files it names carry a hash of their
 * content, so without them that visitor would get a page with no styles and no script. The output therefore also carries
 * the hashed files of the version before: the one already in the output folder, and the one published at SITE_URL.
 * Returns [name, bytes] pairs.
 */
async function previousAssets(out) {
  const kept = new Map();
  const collect = async (read) => {
    const page = await read('index.html');
    for (const [name] of String(page || '').matchAll(/\b(?:css\/site|js\/app|js\/three)\.[0-9a-f]{8}\.(?:css|js)\b/g)) {
      if (!kept.has(name)) { const body = await read(name); if (body) kept.set(name, body); }
    }
  };
  await collect((name) => readFile(join(out, name)).catch(() => null));
  const site = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  if (process.env.SITE_URL) {
    await collect(async (name) => {
      try {
        const res = await fetch(site + name, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (res.ok) return Buffer.from(await res.arrayBuffer());
        if (res.status !== 404) console.warn(`note: could not read ${site}${name} (HTTP ${res.status}); keep the css/ and js/ files published there when you deploy`);
      } catch (e) { console.warn(`note: could not read ${site}${name} (${e.message}); keep the css/ and js/ files published there when you deploy`); }
      return null;
    });
  }
  return kept;
}

async function buildPages(out, esbuild, npm) {
  const info = await analyse(esbuild, npm);
  const lazy = !info.eagerThree && !process.env.THREE_INLINE;
  const gsapLib = `import { gsap } from 'gsap';\n${info.gsap.map(([name, file]) => `import { ${name} } from 'gsap/${file}';`).join('\n')}\n` +
    `gsap.registerPlugin(${info.gsap.map(([name]) => name).join(', ')});\nexport { gsap, ${info.gsap.map(([name]) => name).join(', ')} };\n`;
  const libs = { [LIB.gsap]: gsapLib, [LIB.lenis]: `export { default } from 'lenis';\n` };
  const preload = [];
  let threeLoader = '', siblings = [];
  if (lazy) {
    // three.js and the add-ons in use, tree-shaken to the names the site touches, as a chunk of its own
    const chunk = await esbuild.build({ stdin: { contents: threeExports(info), resolveDir: npm, loader: 'js' }, bundle: true, format: 'esm', target: 'es2020', minify: true, legalComments: 'eof', write: false, nodePaths: [npm], logLevel: 'warning' });
    const code = chunk.outputFiles[0].text, name = `three.${hash(code)}.js`;
    await put(out, `js/${name}`, code);
    libs[LIB.three] = lazyThreeShim(info);
    threeLoader = `import { lib } from 'site:three-holder';\nlet pending;\nexport const loadThree = () => (pending ||= import('./${name}').then((m) => { lib.three = m; }));\n`;
    siblings = [`./${name}`];
    preload.push(`js/${name}`);
  } else libs[LIB.three] = threeExports(info);
  const app = await bundleApp(esbuild, npm, info, { libs, threeLoader, siblings, lazy });
  const appName = `js/app.${hash(app)}.js`;
  await put(out, appName, app);

  let html = await assemble();
  const { first, css, hrefs } = await bundleCss(esbuild, html);
  const cssName = `css/site.${hash(css)}.css`;
  await put(out, cssName, css);

  // SITE_URL (e.g. https://name.github.io/repo/) makes the link-preview image an absolute URL, which WhatsApp and others need
  const site = (process.env.SITE_URL || '').replace(/\/?$/, '/');
  if (process.env.SITE_URL) html = html.replace('content="assets/og.jpg"', `content="${site}assets/og.jpg"`).replace('<meta property="og:type" content="website">', `<meta property="og:type" content="website">\n<meta property="og:url" content="${site}">`);
  html = rewriteHead(html, { cssHref: cssName, firstCss: first, hrefs, appSrc: appName, afterCss: [appName, ...preload].map((f) => `<link rel="modulepreload" href="${f}">`) });
  await put(out, 'index.html', minifyHtml(html));
  for (const dir of ['fonts', 'assets']) await copyTree(dir, join(out, dir), (s) => /\.(md|py)$/.test(s));
  await copyAdmin(out, esbuild);
  await put(out, '.nojekyll', '');
  return { info, lazy, external: [] };
}

async function buildArtifact(out, esbuild, npm, cdn) {
  const info = await analyse(esbuild, npm);
  const lazy = !info.eagerThree && !process.env.THREE_INLINE;
  // every library URL is a file of the npm package at the pinned version, exactly as jsDelivr serves it
  const used = [];
  const cdnUrl = (pkg, file) => {
    if (!existsSync(join(npm, pkg, file))) throw new Error(`${pkg}@${VERSIONS[pkg]} has no file ${file}`);
    const url = `${cdn}/${pkg}@${VERSIONS[pkg]}/${file}`;
    if (!used.some((u) => u.url === url)) used.push({ url, proof: join(npm, pkg, file) });
    return url;
  };
  // three.js modules: the main build, the add-ons in use, and everything they import by relative path
  for (const [, path] of info.three.addons) cdnUrl('three', `examples/jsm/${path}`);
  const threeFiles = [];
  for (const queue = ['build/three.module.js', ...info.three.addons.map(([, path]) => `examples/jsm/${path}`)]; queue.length;) {
    const f = queue.shift();
    if (threeFiles.includes(f) || !existsSync(join(npm, 'three', f))) continue;
    threeFiles.push(f);
    for (const m of readFileSync(join(npm, 'three', f), 'utf8').matchAll(/(?:\bfrom|\bimport)\s*['"](\.\.?\/[^'"]+)['"]/g)) queue.push(posix.normalize(posix.join(posix.dirname(f), m[1])));
  }
  const importmap = { imports: { three: cdnUrl('three', 'build/three.module.js'), 'three/addons/': `${cdn}/three@${VERSIONS.three}/examples/jsm/` } };
  const modulePreloads = threeFiles.sort((a, b) => readFileSync(join(npm, 'three', b)).length - readFileSync(join(npm, 'three', a)).length).map((f) => cdnUrl('three', f));
  // the page can run without Lenis (native scrolling) and without the plugins other than ScrollTrigger, so their loss must
  // not drop the curtain (see the error handler in src/index.html)
  const scripts = [[cdnUrl('gsap', 'dist/gsap.min.js'), true], ...info.gsap.map(([name, , umd]) => [cdnUrl('gsap', umd), name === 'ScrollTrigger']), [cdnUrl('lenis', 'dist/lenis.min.js'), false]];

  const plugins = info.gsap.map(([name]) => name);
  const libs = {
    // the deferred scripts above have run by the time a module executes
    // (without SplitText a text simply moves in one piece)
    [LIB.gsap]: `const { gsap, ${plugins.filter((n) => n !== 'SplitText').join(', ')} } = window;\nconst SplitText = window.SplitText || class { constructor(el) { this.elements = this.lines = this.words = this.chars = [].concat(el); } revert() {} };\ngsap.registerPlugin(${plugins.map((n) => (n === 'SplitText' ? 'window.SplitText' : n)).join(', ')});\nexport { gsap, ${plugins.join(', ')} };\n`,
    [LIB.lenis]: `export default window.Lenis;\n`,
    [LIB.three]: lazy ? lazyThreeShim(info) : threeExports(info),
  };
  const addonImports = info.three.addons.map(([, path]) => `import('three/addons/${path}')`);
  const threeLoader = `import { lib } from 'site:three-holder';\nlet pending;\nexport const loadThree = () => (pending ||= Promise.all([import('three'), ${addonImports.join(', ')}]).then((m) => { lib.three = Object.assign({}, ...m); }));\n`;
  const app = await bundleApp(esbuild, npm, info, { libs, threeLoader, external: ['three', 'three/addons/*'], lazy });
  await put(out, 'js/app.js', app);

  let html = await assemble();
  const fonts = await googleFontFaces();
  const { first, css, hrefs } = await bundleCss(esbuild, html, { fontFaces: fonts ? fonts.css : '' });
  await put(out, 'css/site.css', css);

  const fontHead = fonts
    ? ['<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', ...fonts.preload.map((u) => `<link rel="preload" href="${u}" as="font" type="font/woff2" crossorigin>`)]
    : ['<link rel="preconnect" href="https://fonts.googleapis.com">', '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>', `<link rel="stylesheet" href="${GOOGLE_FONTS}">`];
  const origin = new URL(cdn).origin;
  html = html
    .replace(/^<link rel="preload"[^>]*as="font"[^>]*>\n/gm, '')
    .replace(/^<meta property="og:image[^>]*>\n/gm, '').replace(/^<meta name="twitter:card"[^>]*>\n/gm, '');
  html = rewriteHead(html, {
    cssHref: 'css/site.css', firstCss: first, hrefs, appSrc: 'js/app.js',
    // the import map has to come before anything that loads a module
    beforeCss: [`<script type="importmap">${JSON.stringify(importmap)}</script>`, `<link rel="preconnect" href="${origin}" crossorigin>`, ...fontHead],
    afterCss: [
      // What the page boots with comes first, then three.js. Classic deferred scripts run in order, before the module
      // script at the end of the page; browsers fetch them at low priority unless told otherwise.
      ...scripts.map(([u, required]) => `<script defer crossorigin fetchpriority="high" src="${u}"${required ? ' data-required' : ''}></script>`),
      '<link rel="modulepreload" href="js/app.js">',
      ...modulePreloads.map((u) => `<link rel="modulepreload" href="${u}">`),
    ],
  });
  await put(out, 'index.html', minifyHtml(html));
  await copyTree('assets', join(out, 'assets'), (s) => s.endsWith('.md') || /og\.(jpg|png)$/.test(s));
  await copyAdmin(out, esbuild, true);
  const external = [...used, ...(fonts ? fonts.urls.map((url) => ({ url, proof: 'named in the Google Fonts stylesheet fetched by this build' })) : [{ url: GOOGLE_FONTS, proof: 'Google Fonts stylesheet (not fetched at build time)' }])];
  return { info, lazy, external };
}

// ---------------------------------------------------------------- report

async function listFiles(dir, base = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await listFiles(p, base)); else out.push(p.slice(base.length + 1));
  }
  return out.sort();
}

async function sizeTable(out) {
  const kb = (n) => (n / 1024).toFixed(1).padStart(8);
  const rows = [];
  for (const f of await listFiles(out)) {
    const buf = await readFile(join(out, f));
    const packed = /\.(woff2|jpg|jpeg|png|webp)$/.test(f);   // already compressed: servers send these as they are
    rows.push([toPosix(f), buf.length, packed ? buf.length : gzipSync(buf, { level: 9 }).length, packed ? buf.length : brotliCompressSync(buf).length]);
  }
  const width = Math.max(...rows.map((r) => r[0].length), 5);
  console.log(`${'file'.padEnd(width)}  ${'raw KB'.padStart(8)}  ${'gzip KB'.padStart(8)}  ${'br KB'.padStart(8)}`);
  for (const [f, raw, gz, br] of rows) console.log(`${f.padEnd(width)}  ${kb(raw)}  ${kb(gz)}  ${kb(br)}`);
  const sum = (i) => rows.reduce((s, r) => s + r[i], 0);
  console.log(`${`total (${rows.length} files)`.padEnd(width)}  ${kb(sum(1))}  ${kb(sum(2))}  ${kb(sum(3))}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const outAt = args.indexOf('--out');
  const outArg = outAt >= 0 ? args.splice(outAt, 2)[1] : process.env.OUT_DIR;
  const target = args[0];
  if (!target) {
    const html = await assemble();
    await writeFile(resolve(root, 'index.html'), html);
    console.log(`index.html written (${(html.length / 1024).toFixed(1)} KB)`);
  } else if (target === 'pages' || target === 'artifact') {
    const out = outArg ? resolve(outArg) : resolve(root, 'dist', target);
    const npm = npmDir();
    const esbuild = createRequire(join(npm, 'noop.js'))('esbuild');
    const previous = target === 'pages' ? await previousAssets(out) : new Map();
    await rm(out, { recursive: true, force: true });
    await mkdir(out, { recursive: true });
    const { info, lazy, external } = target === 'pages' ? await buildPages(out, esbuild, npm) : await buildArtifact(out, esbuild, npm, (process.env.CDN_BASE || CDN).replace(/\/$/, ''));
    for (const [name, body] of previous) if (!existsSync(join(out, name))) { await put(out, name, body); console.log(`kept from the previous version: ${name}`); }
    console.log(`${target} → ${out}`);
    console.log(`three.js: ${info.three.whole ? `whole library (${info.three.whole})` : `${info.three.core.length} names`} + add-ons ${info.three.addons.map(([, p]) => p.split('/').pop().replace('.js', '')).join(', ')}; ${lazy ? 'fetched in parallel, run when the film needs it' : 'loaded with the bundle'}`);
    console.log(`gsap: core + ${info.gsap.map(([name]) => name).join(', ')}\n`);
    await sizeTable(out);
    if (external.length) console.log(`\nexternal URLs (${external.length}):\n${external.map((e) => `  ${e.url}\n      ${e.proof}`).join('\n')}`);
  } else { console.error('usage: node tools/build.mjs [pages|artifact] [--out <dir>]'); process.exit(1); }
}
