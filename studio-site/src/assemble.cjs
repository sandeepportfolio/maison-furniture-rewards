#!/usr/bin/env node
/* Puts the parts of the home page together into one file: root/studio.html (an in-between file, not committed).
 *
 *   node assemble.cjs      parts/page.html + parts/style.css + parts/js/*.js + pictures/* -> root/studio.html
 *   node make-site.cjs     then packs ../public: the finished pages of regentstudio.dev
 *
 * Nothing here touches the pages of the other site.
 */
const fs = require('fs'), path = require('path');
const HERE = __dirname, PARTS = path.join(HERE, 'parts');
const REPO = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(PARTS, name), 'utf8').replace(/\s+$/, '');
const font = fs.readFileSync(path.join(REPO, 'public/images/studio/fonts/vend-sans.woff2')).toString('base64');

/* The newer pictures and the menu are components with files of their own (pictures/<name>/component.html, .css, .js).
 * Each has a slot in page.html, its styles go in after the page's own, and its one function is declared in the
 * page's script before the film asks for it. A component that is not there yet leaves its slot empty. */
const PICTURES = path.join(HERE, 'pictures');
const piece = (name, file) => { const at = path.join(PICTURES, name, file); return fs.existsSync(at) ? fs.readFileSync(at, 'utf8').replace(/\s+$/, '') : ''; };
const withRoot = markup => markup.replace(/<([a-z]+)\b/i, '<$1 data-picture');          // the film finds a picture's root by this
const SLOTS = { APPS: ['apps', 'makeApps'], AUTOMATION: ['automation', 'makeAutomation'], INCLUDED: ['included', 'makeIncluded'], PRICING: ['pricing', 'makeBill'], SHOWCASE: ['showcase', 'makeShowcase'] };
const sceneOfSlot = { APPS: 'apps', AUTOMATION: 'automation', INCLUDED: 'included', PRICING: 'pricing', SHOWCASE: 'work' };
const made = Object.entries(SLOTS).filter(([, [name]]) => piece(name, 'component.js'));
const menu = { html: piece('menu', 'component.html'), css: piece('menu', 'component.css'), js: piece('menu', 'component.js') };
// the menu's file holds two pieces: the button for the bar and the dialog itself
const part = (markup, which) => { const m = which === 'button' ? markup.match(/<button\b[^>]*class="[^"]*mn-[\s\S]*?<\/button>/) : markup.match(/<dialog\b[\s\S]*<\/dialog>/); return m ? m[0] : ''; };
const picturesCss = [...made.map(([, [name]]) => piece(name, 'component.css')), menu.css].filter(Boolean).join('\n\n');
const picturesJs = '/* ── The newer pictures and the menu: each is one function, kept as its maker wrote it ── */\n'
  + [...made.map(([, [name]]) => piece(name, 'component.js')), menu.js].filter(Boolean).join('\n\n')
  + `\npage.pictures = { ${made.map(([slot, [, fn]]) => `${sceneOfSlot[slot]}: ${fn}`).join(', ')} };` + (menu.js ? '\npage.makeMenu = makeMenu;' : '');

const css = read('style.css').replace('{{VEND_SANS}}', font).replace('{{PICTURES_CSS}}', () => picturesCss);
const parts = fs.readdirSync(path.join(PARTS, 'js')).filter(f => f.endsWith('.js')).sort().map(f => [f, read('js/' + f)]);
parts.push(['15-pictures.js', picturesJs]);
const js = parts.sort((a, b) => a[0] < b[0] ? -1 : 1).map(([, text]) => text).join('\n\n');
let body = read('page.html');
for (const [slot, [name]] of Object.entries(SLOTS)) {
  body = body.replace('<!--' + slot + '-->', () => withRoot(piece(name, 'component.html')));
  body = body.replace('<!--' + slot + '-SR-->', () => piece(name, 'sr.txt'));
}
body = body.replace('<!--MENU-BUTTON-->', () => part(menu.html, 'button')).replace('<!--MENU-->', () => part(menu.html, 'dialog'));
const html = body
  .replace('{{MARK_HERO}}', () => read('mark-hero.svg'))
  .replace('{{MARK_DONE}}', () => read('mark-done.svg'))
  .replace('{{STYLE}}', () => css)
  .replace('{{SCRIPT}}', () => js);

const left = html.match(/\{\{[A-Z_]+\}\}/g);
if (left) throw new Error('Unfilled: ' + left.join(', '));
fs.mkdirSync(path.join(HERE, 'root'), { recursive: true });
fs.writeFileSync(path.join(HERE, 'root/studio.html'), html + '\n');
console.log('studio.html', Buffer.byteLength(html), 'bytes;', css.length - font.length, 'css,', js.length, 'js,', font.length, 'font');
