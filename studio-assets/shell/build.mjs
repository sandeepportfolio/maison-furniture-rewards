// Renders the desktop frame of the assets library with Astryx and writes two plain files the server reads:
// site/shell.json (the markup) and site/shell.css (only the rules that markup uses). Nothing of React or Astryx reaches a visitor.
//   cd studio-assets/shell && npm ci && npm run build
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import postcss from 'postcss';

const here = new URL('./', import.meta.url), at = p => new URL(p, here), read = p => fs.readFileSync(at(p), 'utf8');
execFileSync('npx', ['astryx', 'theme', 'build', './theme.ts', '--out', './.out/theme.css'], { cwd: here, stdio: ['ignore', 'ignore', 'inherit'] });
await build({ entryPoints: [at('shell.tsx').pathname], outfile: at('.out/shell.mjs').pathname, bundle: true, platform: 'node', format: 'esm', jsx: 'automatic', packages: 'external', logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' } });
const { renderToStaticMarkup } = createRequire(import.meta.url)('react-dom/server');
const shell = await import(at('.out/shell.mjs').href);

/** The theme wrapper goes around the whole frame once, not around every part. */
const bare = node => renderToStaticMarkup(node).replace(/^<div[^>]*data-astryx-theme[^>]*>([\s\S]*)<\/div>$/, '$1');
const frame = renderToStaticMarkup(shell.frame), [open, close] = frame.split('{{BODY}}');
if (close === undefined) throw new Error('The frame has no place for the page');
const icon = name => read(`node_modules/lucide-static/icons/${name}.svg`).replace(/<!--[\s\S]*?-->/g, '').replace(/<svg[^>]*>/, '<svg viewBox="0 0 24 24">').replace(/\s*\n\s*/g, '').trim();
const icons = Object.fromEntries(Object.entries({ ...shell.icons, search: 'search' }).map(([key, name]) => [key, icon(name)]));
const out = { about: 'Written by studio-assets/shell/build.mjs. Change shell.tsx, not this.', open, close, intro: bare(shell.intro), steps: bare(shell.steps), side: bare(shell.side), room: { on: bare(shell.room(true)), off: bare(shell.room(false)) }, icons };
fs.writeFileSync(at('../site/shell.json'), JSON.stringify(out, null, 1) + '\n');

// Astryx ships every rule of every component. Keep what this markup can use.
const markup = [out.open, out.close, out.intro, out.steps, out.side, ...Object.values(out.room)].join('');
const used = new Set([...markup.matchAll(/class="([^"]*)"/g)].flatMap(m => m[1].split(/\s+/)));
const root = postcss.parse([read('node_modules/@astryxdesign/core/dist/astryx.css'), read('.out/theme.css')].join('\n'));
root.walkComments(c => { c.remove(); });
root.walkRules(rule => {
  if (rule.parent.type === 'atrule' && /keyframes$/.test(rule.parent.name)) return;
  // The page styles its own plain tags.
  if (/^:where\((h1|h\d|p|small|code|hr)\b/.test(rule.selector)) return void rule.remove();
  const keep = rule.selectors.filter(s => [...s.replace(/\\./g, '_').matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)].every(m => used.has(m[1])));
  if (keep.length) rule.selectors = keep; else rule.remove();
});
for (let gone = true; gone;) {
  gone = false; const text = root.toString();
  const names = new Set([...text.matchAll(/var\(\s*(--[\w-]+)/g)].map(m => m[1])), moves = [...text.matchAll(/animation(?:-name)?\s*:\s*([^;}]+)/g)].map(m => m[1]).join(' ');
  root.walkDecls(/^--/, d => { if (!names.has(d.prop)) { d.remove(); gone = true; } });
  root.walkAtRules(r => { if (/keyframes$/.test(r.name) ? !moves.includes(r.params) : r.name === 'property' ? !names.has(r.params) : r.nodes && !r.nodes.length) { r.remove(); gone = true; } });
  root.walkRules(r => { if (!r.nodes.length) { r.remove(); gone = true; } });
}
const css = root.toString().replace(/\s*\n\s*/g, '');
fs.writeFileSync(at('../site/shell.css'), `/* Astryx (Meta, MIT License). Written by studio-assets/shell/build.mjs. */\n${css}\n`);
console.log(`shell.json ${JSON.stringify(out).length} bytes, shell.css ${css.length} bytes`);
