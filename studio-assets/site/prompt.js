// What a visitor copies: the plain-English prompt, the HTML and the React version.
// The server (index.js) and the page (app.js) both use this file, so the text at
// /studio/assets/<id>.txt and the text on the clipboard cannot drift apart.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RSAPrompt = factory();
})(typeof self === 'undefined' ? this : self, function () {
  'use strict';
  const HOME = 'bookwithregent.com/studio/assets';
  const escapeText = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const HEX = /^#[0-9a-f]{6}$/i;

  /** Keep only values a control allows. Share links come from outside, so this is the gate. */
  function clean(piece, values) {
    const out = {};
    for (const control of piece.controls) {
      const key = control.var || control.key;
      if (!values || !Object.prototype.hasOwnProperty.call(values, key)) continue;
      const value = values[key];
      if (control.type === 'color') { if (HEX.test(value)) out[key] = String(value).toLowerCase(); }
      else if (control.type === 'range') {
        const n = Number(value);
        if (Number.isFinite(n)) out[key] = Math.min(control.max, Math.max(control.min, Math.round(n * 1000) / 1000));
      } else if (control.type === 'select') { if (control.options.some(o => o.value === value)) out[key] = value; }
      else if (control.type === 'text') out[key] = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, control.max || 60);
    }
    return out;
  }
  const keyOf = control => control.var || control.key;
  const valueOf = (control, values) => values && keyOf(control) in values ? values[keyOf(control)] : control.value;
  const cssValue = (control, value) => control.type === 'range' ? value + (control.unit || '') : String(value);
  function show(control, value) {
    if (control.type === 'range') return value + (control.unit || (/speed/i.test(control.label) ? '×' : ''));
    if (control.type === 'text') return '“' + value + '”';
    if (control.type === 'select') { const hit = control.options.find(o => o.value === value); return hit ? hit.label.toLowerCase() : value; }
    return String(value).toUpperCase();
  }

  // ── Color ────────────────────────────────────────────────────────────────
  const lin = c => (c /= 255) <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  const gam = c => c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055;
  const parts = hex => { const n = parseInt(hex.slice(1), 16); return [lin(n >> 16), lin(n >> 8 & 255), lin(n & 255)]; };
  const light = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b;
  function toLch(hex) {
    const [r, g, b] = parts(hex);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    const L = .2104542553 * l + .793617785 * m - .0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
    return [L, Math.hypot(A, B), Math.atan2(B, A)];
  }
  function toRgb([L, C, h]) {
    const a = C * Math.cos(h), b = C * Math.sin(h);
    const l = (L + .3963377774 * a + .2158037573 * b) ** 3, m = (L - .1055613458 * a - .0638541728 * b) ** 3, s = (L - .0894841775 * a - 1.291485548 * b) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + .2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s, -.0041960863 * l - .7034186147 * m + 1.707614701 * s];
  }
  /** Out of range colors lose chroma, never hue. */
  function toHex([L, C, h]) {
    let c = C, rgb = toRgb([L, c, h]);
    while (c > 0 && rgb.some(v => v < -.001 || v > 1.001)) rgb = toRgb([L, c = Math.max(0, c - .004), h]);
    return '#' + rgb.map(v => Math.round(255 * gam(Math.min(1, Math.max(0, v)))).toString(16).padStart(2, '0')).join('');
  }
  const gap = (a, b) => { const x = toLch(a), y = toLch(b); return Math.hypot(x[0] - y[0], x[1] * Math.cos(x[2]) - y[1] * Math.cos(y[2]), x[1] * Math.sin(x[2]) - y[1] * Math.sin(y[2])); };
  const contrast = (a, b) => { const x = light(parts(a)), y = light(parts(b)); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const inks = new Map();
  /** Text for a colored ground: a very dark or very pale version of that same color. */
  function inkOf(ground) {
    if (inks.has(ground)) return inks.get(ground);
    const [L, C, h] = toLch(ground);
    const walk = (dark, from, chroma, want) => {
      let best = null;
      for (let l = from; dark ? l >= .12 : l <= 1; l += dark ? -.02 : .02) { best = toHex([l, dark ? Math.min(Math.max(C * chroma, Math.min(C * 1.7, .09)), .14) : Math.min(C * chroma, .09), h]); if (contrast(best, ground) >= want) return best; }
      return best;
    };
    const dark = L > .62;
    let ink = walk(dark, dark ? .34 : .92, dark ? .8 : .35, dark ? 7 : 5.8);
    if (contrast(ink, ground) < 4.6) ink = walk(!dark, dark ? .9 : .34, .4, 4.6);
    // Half way between dark and light only pure black or white can be read.
    if (contrast(ink, ground) < 4.6) ink = contrast('#000000', ground) > contrast('#ffffff', ground) ? '#000000' : '#ffffff';
    const under = light(parts(ink)) < light(parts(ground)), blend = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * t + parseInt(b.slice(i, i + 2), 16) * (1 - t)).toString(16).padStart(2, '0')).join('');
    let soft = walk(under, under ? .56 : .7, .8, 4.7); if (contrast(soft, ground) < 4.6) soft = ink;
    let pill = blend(ink, ground, .1); if (contrast(ink, pill) < 4.6) pill = blend(under ? '#ffffff' : '#000000', ground, .18);
    const out = { ink, soft, pill };
    if (inks.size > 600) inks.clear();
    inks.set(ground, out); return out;
  }

  // Names people say. The exact hex always travels with the word, further down.
  const NAMES = 'coral ff5a36,tangerine ff8a1f,orange f0701a,honey f2b01e,amber e0a11b,mustard c99a1c,lemon ffd93b,butter ffdf8e,cream fff4dc,ivory fffaf0,lime a8cf2a,leaf green 4fa83d,grass green 3f9a4d,pale green c5e495,sage a9bc97,olive 7d8433,pine 1b7a55,forest green 0f3324,emerald 12a06a,mint 93e5c0,teal 12908e,dark teal 12493a,turquoise 35c4c0,pool blue 3fa7cf,sky blue a9d3f7,light blue bfd9ee,ice blue dcecf8,bright blue 3f9bf0,denim 2f5f9c,cobalt 2034cb,royal blue 3b55f0,navy 1b2350,midnight 14163a,periwinkle 9aa6ff,lilac cbc2ff,lavender b3a1f2,violet 6a45d8,purple 7b2fb0,plum 8a2f5c,dark plum 4e1437,magenta d02f94,pink ff8fb5,pale pink ffc4bc,blush f3cfc6,rose e8457a,raspberry b52e5c,cherry d2243c,red e0352b,brick b0432b,burgundy 6e1a2c,salmon ff9c84,peach ffc49a,apricot f8b06a,sand eac79a,tan d2ab7c,clay d08a5a,caramel b5713a,rust b4501f,chocolate 6a3014,dark brown 3a1f12,black 0d0d0f,ink 1a1b24,charcoal 34353c,slate 5d6776,grey 8d8f94,silver c4c8ce,fog c6cfda,pale gray e4e5e6,stone cfc8bb,bone ece7de,off-white f6f5f1,white ffffff'
    .split(',').map(row => { const at = row.lastIndexOf(' '); return [row.slice(0, at), '#' + row.slice(at + 1)]; });
  const named = new Map();
  function nameOf(hex) {
    hex = bare(hex).toLowerCase();
    if (!HEX.test(hex)) return hex;
    if (!named.has(hex)) { if (named.size > 2000) named.clear(); let best = NAMES[0], d = 9; for (const row of NAMES) { const g = gap(hex, row[1]); if (g < d) { d = g; best = row; } } named.set(hex, best[0]); }
    return named.get(hex);
  }

  // ── The sentence ─────────────────────────────────────────────────────────
  // Every word a visitor can change is one part with a key. The page draws those
  // parts as the controls; the clipboard gets the same parts joined up.
  const bare = value => String(value).replace(/[\u0001\u0002]/g, '');
  const SCALES = [
    [/frost|fog|blur|soft|haze/i, ['clear', 'light', 'soft', 'heavy', 'thick']],
    [/corner|rounding/i, ['square', 'slightly round', 'rounded', 'round', 'fully round']],
    [/^fill$/i, ['very light', 'light', 'half', 'strong', 'solid']],
    [/^line$/i, ['very thin', 'thin', 'medium', 'thick', 'very thick']],
    [/size|scale|width|length|spacing|height|weight|thickness|ripple|drop|lift|line|cord|rim|rise|shape/i, ['very small', 'small', 'medium', 'large', 'very large']],
    [/wind|rain|sun|bright|gloss|bend|sway|swing|grain|thump|shudder|swell|comb|tight|magnify/i, ['very gentle', 'gentle', 'medium', 'strong', 'very strong']],
    [/./, ['very low', 'low', 'medium', 'high', 'very high']]
  ];
  const PACES = [[.4, 'very slowly'], [.65, 'slowly'], [1, 'steadily'], [1.5, 'quickly'], [2.2, 'very quickly']];
  const paceWord = n => n < .5 ? PACES[0][1] : n < .85 ? PACES[1][1] : n < 1.25 ? PACES[2][1] : n < 1.85 ? PACES[3][1] : PACES[4][1];
  function wordFor(control, raw) {
    const value = bare(raw);
    if (control.type === 'color') return nameOf(value);
    if (control.type === 'text') return '“' + value + '”';
    if (control.type === 'select') return show(control, value);
    const n = Number(value);
    if (isSpeed(control)) return paceWord(n);
    if (/^deg/.test(control.unit || '')) return Math.round(n) + ' degrees';
    if (!control.unit && control.step >= 1 && control.max <= 30) return String(n);
    if (n === 0 && control.min === 0 && !/frost|fog|blur|soft|corner/i.test(control.label)) return 'off';
    const at = (n - control.min) / (control.max - control.min || 1);
    return SCALES.find(row => row[0].test(control.label))[1][Math.min(4, Math.floor(at * 5))];
  }
  const isSpeed = control => control.type === 'range' && control.var === '--speed';
  const mainOf = piece => piece.controls.find(c => c.type === 'color' && c.role === 'main') || piece.controls.find(c => c.type === 'color');
  /** A kit piece is a solid card, so the card's color is the one people see first. */
  const baseOf = piece => piece.controls.find(c => c.type === 'color' && c.role === 'surface');
  const accentOf = piece => piece.controls.find(c => c.type === 'color' && c.role === 'accent');

  // "Hold to confirm" needs a noun after it; "Oven dial" already is one.
  const NOUNS = /(?:^|[ -])(stack|switch|box|clock|lock|tower|map|belt|slab|shop|core|tray|bar|toast|planner|dock|pane|panel|card|key|pill|window|button|sign|doorbell|field|dial|lamp|counter|slider|list|rating|menu|printer|fan|mixtape|note|ticket|form|picker|tile|chart|graph|gauge|meter|ring|calendar|ticker|headline|title|marquee|badge|gallery|bell|cube|drum|toggle|checkbox|stepper|table|timeline|wheel|loader|background)$/i;
  function callOf(piece) {
    if (piece.say) return piece.say;
    const name = piece.name.charAt(0).toLowerCase() + piece.name.slice(1), noun = piece.noun || '';
    const whole = noun && !new RegExp('\\b' + noun + '$', 'i').test(name) && (piece.nounAlways || !NOUNS.test(name) && !/ (at|for|in|on) /.test(name)) ? name + ' ' + noun : name;
    return (/^[aeiou]/i.test(whole) ? 'an ' : 'a ') + whole;
  }
  const ALIAS = { on: 'on side', 'when on': 'pressed color', off: 'off side', magnify: 'zoom', 'hold for': 'hold', 'raised by': 'height', 'count from': 'count', first: 'first word', second: 'second word', third: 'third word', 'fabric one': 'first fabric', 'fabric two': 'second fabric', 'fabric three': 'third fabric', 'fabric four': 'fourth fabric' };
  const labelOf = control => { const l = control.label.toLowerCase().replace(/ says$/, ''); return ALIAS[l] || l; };
  const list = (items, last) => items.flatMap((item, i) => i === 0 ? item : [{ text: i === items.length - 1 ? last : ', ' }, ...item]);
  const word = (control, values) => { const raw = valueOf(control, values); return { text: wordFor(control, raw), key: keyOf(control), kind: isSpeed(control) ? 'speed' : control.type, color: control.type === 'color' ? bare(raw) : null }; };

  const onGround = (piece, ground) => ({ text: nameOf(ground || piece.ground), key: '@ground', kind: 'ground', color: ground || piece.ground });
  /** The opening sentence: which piece, what color, on what, how fast. */
  function lead(piece, values, ground) {
    const main = mainOf(piece), base = baseOf(piece), speed = piece.controls.find(isSpeed), out = [{ text: 'Add ' }, { text: callOf(piece), key: '@piece', kind: 'piece' }, { text: ' to my site' }];
    if (main) out.push({ text: ', in ' }, word(main, values));
    if (base) out.push({ text: ' on ' }, word(base, values));
    else if (!piece.fill) out.push({ text: ' on ' }, onGround(piece, ground));
    if (speed) out.push({ text: ', moving ' }, word(speed, values));
    out.push({ text: '.' });
    return out;
  }
  /** Everything else a piece lets you set, as one or two more sentences. */
  function rest(piece, values, ground) { // a soft piece is one with its page, so the page is not a second choice
    const main = mainOf(piece), base = baseOf(piece), out = [];
    const looks = piece.controls.filter(c => c !== main && c !== base && !isSpeed(c) && c.type !== 'text');
    const texts = piece.controls.filter(c => c.type === 'text');
    if (looks.length) out.push({ text: ' Make ' }, ...list(looks.map(c => [{ text: 'the ' + labelOf(c) + ' ' }, word(c, values)]), ' and '), { text: '.' });
    if (texts.length) out.push({ text: ' Use ' }, ...list(texts.map(c => {
      const label = labelOf(c);
      return [word(c, values), { text: /^(once|while|when|after|before) /.test(label) ? ' ' + label : ' as the ' + label }];
    }), ' and '), { text: '.' });
    if (base && !piece.melt) out.push({ text: ' The page behind it is ' }, onGround(piece, ground), { text: '.' });
    return out;
  }
  const sentence = (piece, values, ground) => lead(piece, values, ground).concat(rest(piece, values, ground));
  const plain = list => list.map(p => p.text).join('');
  const safe = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const HINT = { piece: 'Change the piece', color: 'Change this color', ground: 'Change the background', speed: 'Change the speed', range: 'Change this setting', select: 'Change this setting', text: 'Change these words' };
  function wordHtml(p, live, href) {
    const paint = p.kind === 'color' ? ` style="--c:${p.color};--ci:${inkOf(p.color.toLowerCase()).ink}"` : '', body = safe(p.text) + (p.kind === 'speed' ? '<i></i>' : '');
    if (!live) return `<span class="w ${p.kind}"${paint}>${body}</span>`;
    const does = ` data-w="${safe(p.key)}" aria-description="${HINT[p.kind]}"`;
    return p.kind === 'piece' ? `<a class="w piece" href="${href}" draggable="false"${does}>${body}</a>` : `<button type="button" class="w ${p.kind}"${does}${paint}>${body}</button>`;
  }
  /** The sentence as HTML. A comma or a full stop never leaves the word before it. */
  function say(parts, live, href) {
    let out = '', eaten = 0;
    parts.forEach((p, i) => {
      const prev = parts[i - 1], next = parts[i + 1];
      if (!p.key) { let text = p.text.slice(eaten); eaten = 0; if (next && next.key) text = text.replace(/[“(]$/, ''); out += safe(text); return; }
      const before = prev && !prev.key ? (prev.text.match(/[“(]$/) || [''])[0] : '', after = next && !next.key ? (next.text.match(/^[.,”)]+/) || [''])[0] : '';
      eaten = after.length; const word = wordHtml(p, live, href);
      out += before || after ? `<span class="nb">${safe(before)}${word}${safe(after)}</span>` : word;
    });
    return out;
  }
  const exact = (piece, values) => piece.controls.map(c => c.label + ' ' + show(c, valueOf(c, values))).join(', ') + '.';

  /** Write the chosen values into the defaults on the outer class. */
  const cssFor = (piece, values) => cssOf(piece, values).replace(/\[data-edit/g, '[data-part');
  function cssOf(piece, values) {
    const at = piece.css.search(new RegExp('\\.' + piece.id + '\\s*\\{'));
    if (at < 0) return piece.css;
    const end = piece.css.indexOf('}', at);
    let head = piece.css.slice(at, end);
    for (const control of piece.controls) {
      if (!control.var || !values || !(control.var in values)) continue;
      head = head.replace(new RegExp('(' + control.var + '\\s*:\\s*)[^;]+;'), (_, name) => name + cssValue(control, values[control.var]) + ';');
    }
    return piece.css.slice(0, at) + head + piece.css.slice(end);
  }
  function htmlFor(piece, values) {
    let html = piece.html;
    for (const control of piece.controls) {
      if (control.type !== 'text') continue;
      const value = escapeText(valueOf(control, values));
      html = html.replace(new RegExp('(data-edit="' + control.key + '"[^>]*>)[^<]*(<)', 'g'), (_, open, close) => open + value + close);
    }
    // The marks go, unless the piece's own CSS is hung on them. Then they get a plain name.
    return piece.css.includes('[data-edit') ? html.replace(/(\s)data-edit=/g, '$1data-part=') : html.replace(/\s+data-edit="[^"]*"/g, '');
  }
  function credit(piece) {
    const from = piece.name + ', from Regent Studio (' + HOME + '/' + piece.id + ').';
    if (!piece.credit) return from + ' Free to use on any site.';
    const c = piece.credit;
    return from + ' Based on work by ' + c.by + ' (' + c.url + '), ' + (c.license || 'MIT') + ' License' + (c.copyright ? ', ' + c.copyright : '') + '.';
  }
  // Open licenses ask for their notice in every copy, so borrowed pieces carry it at the end of the code.
  const NOTICE = {
    MIT: 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions: The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
    ISC: 'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies. THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.'
  };
  /** The license a borrowed piece keeps, with its copyright line first, or nothing. */
  function notice(piece) {
    const c = piece.credit, text = c && NOTICE[c.license || 'MIT'];
    return text ? (c.license || 'MIT') + ' License. ' + (c.copyright || 'Copyright (c) ' + c.by) + '. ' + text : '';
  }
  function code(piece, values) {
    return '<!-- ' + credit(piece) + ' -->\n<style>\n' + cssFor(piece, values) + '\n</style>\n\n' + htmlFor(piece, values) +
      (piece.js ? '\n\n<script>\n' + jsFor(piece) + '\n</script>' : '') + (notice(piece) ? '\n\n<!-- ' + notice(piece) + ' -->' : '');
  }
  /** Each copy on a page is set up once, however often the script runs: two copies pasted in, or React running effects twice. */
  const jsFor = piece => piece.js.replace(/^(document\.querySelectorAll\('\.[\w-]+)('\)\.forEach\()(?:(\w+)|\((\w+), (\w+)\)) => \{/, (_, a, b, one, root = one, copy) => `${a}:not([data-ready])${b}${root} => {\n  ${root}.dataset.ready = '';` +
    // Fields and labels are tied by name, and radio buttons with one name are one group in the whole page. Each copy gets names of its own.
    (copy ? `\n  const ${copy} = Math.random().toString(36).slice(2, 8);` : '') + (/type="radio"/.test(piece.html) ? `\n  (own => ${root}.querySelectorAll('[type=radio]').forEach(el => { el.name += own; el.checked = el.defaultChecked; }))(Math.random().toString(36).slice(2, 8));` : ''));
  /** The kits are drawn in typefaces anyone can load for free. */
  const TYPE = { 'Mona Sans': 'Mona+Sans:wdth,wght@75..125,200..900', 'Google Sans Flex': 'Google+Sans+Flex:wdth,wght,ROND@25..151,1..1000,0..100', 'Schibsted Grotesk': 'Schibsted+Grotesk:wght@400..900' };
  /** Google's copy of Inter leaves out the round “a”, so this one comes from the people who draw it. */
  const INTER = '- The type is Inter with its round “a” (font-feature-settings: "cv11"), free from its makers. Load it if my site does not have it: <link rel="stylesheet" href="https://rsms.me/inter/inter.css">';
  const typeNote = css => css.includes('"cv11"') ? [INTER] : Object.keys(TYPE).filter(name => css.includes(name)).slice(0, 1).map(name => `- The type is ${name}, free from Google Fonts. Load it if my site does not have it: <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${TYPE[name]}&display=swap">`);
  /** What an AI needs to build the rest of a site in one of the kits. */
  function style(kit, home) {
    return [`Build my site in the ${kit.title} style, a free UI kit from Regent Studio.`, '', kit.rules, '', '## Ready-made pieces', '',
      `Use these before you draw your own. Each link is one piece as markdown, with its code as HTML and as React. Settings go in the address, for example ?c1=0f62fe.`, '',
      ...kit.pieces.map(p => `- [${p.name}](${home}/${p.id}.md): ${p.about}`), '',
      `See them move: ${home}${kit.at}${kit.spot}`].join('\n');
  }
  function prompt(piece, values, ground) {
    return [
      plain(sentence(piece, values, ground)),
      '',
      'Exact settings: ' + exact(piece, values),
      'What it is: ' + piece.about,
      'How it moves: ' + piece.motion,
      '',
      'How to build it:',
      '- Use the code below as the source of truth. Keep its proportions, colors, layering and timing.',
      '- If my project uses a framework, turn it into one component there and keep the class names.',
      '- The settings are CSS variables on the outer class. Leave them there so I can change them later.',
    ].concat(typeNote(piece.css), piece.notes.map(note => '- ' + note), piece.fill ? [] : piece.melt ? ['- Give the page behind it the same color as the card, ' + String(valueOf(baseOf(piece), values)).toUpperCase() + '. The light and the shadow only look soft when the two are one surface.'] : ['- It is shown on ' + nameOf(ground || piece.ground) + ' (' + bare(ground || piece.ground).toUpperCase() + '). Match its contrast if my background is different.'], [
      '- Do not add any libraries, and keep the prefers-reduced-motion rules.',
      '- Place it where it fits my page, then check it at phone width.',
      '',
      '```html',
      code(piece, values),
      '```'
    ]).join('\n');
  }

  // ── React ────────────────────────────────────────────────────────────────
  const ATTR = { class: 'className', for: 'htmlFor', tabindex: 'tabIndex', maxlength: 'maxLength', minlength: 'minLength', readonly: 'readOnly', autocomplete: 'autoComplete', inputmode: 'inputMode', viewbox: 'viewBox', novalidate: 'noValidate', spellcheck: 'spellCheck', datetime: 'dateTime', enterkeyhint: 'enterKeyHint', autocapitalize: 'autoCapitalize', autocorrect: 'autoCorrect', autofocus: 'autoFocus', srcset: 'srcSet', colspan: 'colSpan', rowspan: 'rowSpan', checked: 'defaultChecked', value: 'defaultValue', 'xlink:href': 'xlinkHref' };
  const VOID = /^(area|br|col|hr|img|input|wbr)$/;
  const camel = name => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', bull: '•', middot: '·', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', hellip: '…', times: '×', deg: '°', ndash: '–', mdash: '—', rarr: '→', larr: '←', euro: '€', pound: '£', copy: '©' };
  const decode = text => text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITY[name] ?? all);
  /** The pieces are small, well-formed markup, so a small reader is enough. It runs on the server too, where there is no DOM. */
  function parse(html) {
    const top = { kids: [] }, open = [top];
    const token = /<!--[\s\S]*?-->|<\/([\w:-]+)\s*>|<([\w:-]+)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*(\/?)>|[^<]+/g;
    for (let m; (m = token.exec(html));) {
      const into = open[open.length - 1];
      if (m[1]) { while (open.length > 1 && open.pop().tag.toLowerCase() !== m[1].toLowerCase()); }
      else if (m[2]) {
        const svg = m[2] === 'svg' || !!into.svg && into.tag !== 'foreignObject', node = { tag: svg ? m[2] : m[2].toLowerCase(), svg, kids: [], attrs: [] };
        for (const [, name, , a, b, c] of m[3].matchAll(/([^\s=>/]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) node.attrs.push([svg ? name : name.toLowerCase(), decode(a ?? b ?? c ?? '')]);
        into.kids.push(node); if (!m[4] && !VOID.test(node.tag)) open.push(node);
      } else if (!m[0].startsWith('<!--')) into.kids.push({ text: decode(m[0]) });
    }
    return top.kids;
  }
  function jsx(node, depth, own) {
    const pad = '  '.repeat(depth);
    if (node.text !== undefined) {
      const text = node.text.replace(/\s+/g, ' ');
      return text.trim() ? pad + (/[{}<>]/.test(text) ? '{' + JSON.stringify(text.trim()) + '}' : text.trim()) + '\n' : '';
    }
    const { tag } = node;
    if (tag === 'textarea' && node.kids.length) node = { ...node, kids: [], attrs: [...node.attrs, ['value', node.kids.map(k => k.text || '').join('')]] };
    const attrs = node.attrs.map(([key, value]) => {
      if (key === 'style') {
        const style = value.split(';').filter(s => s.includes(':')).map(s => {
          const i = s.indexOf(':'), k = s.slice(0, i).trim(), v = s.slice(i + 1).trim();
          return JSON.stringify(k.startsWith('--') ? k : camel(k)).replace(/^"([a-zA-Z]+)"$/, '$1') + ': ' + JSON.stringify(v);
        });
        return ' style={{ ' + style.join(', ') + ' }}';
      }
      let name = key;
      if (name === 'value' && !/^(input|textarea|select)$/.test(tag)) name = 'value';
      else if (ATTR[name]) name = ATTR[name];
      else if (/^(aria|data)-/.test(name)) name = key;
      else if (node.svg || name.includes('-')) name = camel(name);
      if (own.has(value) && /^(id|name|for|aria-\w+)$/.test(key)) return ' ' + name + '={id + "-' + value + '"}';
      return value === '' && !/^(alt|className)$/.test(name) ? ' ' + name : ' ' + name + '=' + (/["{}\\]/.test(value) ? '{' + JSON.stringify(value) + '}' : '"' + value + '"');
    }).join('');
    const inner = node.kids.map(child => jsx(child, depth + 1, own)).join('');
    if (!inner || VOID.test(tag)) return pad + '<' + tag + attrs + ' />\n';
    const only = node.kids.length === 1 && node.kids[0].text !== undefined;
    return only ? pad + '<' + tag + attrs + '>' + inner.trim() + '</' + tag + '>\n' : pad + '<' + tag + attrs + '>\n' + inner + pad + '</' + tag + '>\n';
  }
  const nameFor = piece => piece.id.split('-').map(w => w[0].toUpperCase() + w.slice(1)).join('').replace(/^\d/, 'N$&');
  function react(piece, values) {
    // What ties a label to its field, or radio buttons to each other, gets a name of its own in every copy.
    const html = htmlFor(piece, values), code = piece.css + (piece.js || ''), own = new Set([...html.matchAll(/ (?:for|aria-controls|aria-labelledby|aria-describedby)="([\w-]+)"/g), ...(piece.js ? [] : html.matchAll(/type="radio"[^>]*? name="([\w-]+)"|name="([\w-]+)"[^>]*? type="radio"/g))].map(m => m[1] || m[2]).filter(id => !code.includes('#' + id) && !code.includes('"' + id) && !code.includes("'" + id)));
    const roots = parse(html).map(n => jsx(n, 3, own)).join(''), uses = [piece.js && 'useEffect', own.size && 'useId'].filter(Boolean);
    const tick = s => s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
    // Plain DOM code in a typed project: the two marks keep the checkers from stopping a build over it.
    return '/* eslint-disable */\n// @ts-nocheck\n// ' + credit(piece) + '\n' + (piece.js ? '"use client";\n\n' : '') + (uses.length ? 'import { ' + uses.join(', ') + ' } from "react";\n\n' : '\n') +
      'const css = `\n' + tick(cssFor(piece, values)) + '\n`;\n\nexport default function ' + nameFor(piece) + '() {\n' + (own.size ? '  const id = useId();\n' : '') +
      (piece.js ? '  useEffect(() => {\n' + jsFor(piece).split('\n').map(l => l ? '    ' + l : l).join('\n') + '\n  }, []);\n\n' : '') +
      '  return (\n    <>\n      <style>{css}</style>\n' + roots + '    </>\n  );\n}\n' + (notice(piece) ? '\n// ' + notice(piece) + '\n' : '');
  }
  // How the wall is laid out. Here because the browser needs it too: search results are packed again.
  /** The box a piece is shown in, and the narrower one it is shown in on a phone. */
  const frameCss = p => p.frame ? `--w0:${p.frame[0]};--h0:${p.frame[1]}` + (p.phone ? `;--w1:${p.phone[0]};--h1:${p.phone[1]}` : '') : '';
  /** Where each piece of a line stands, center to center, in its own pixels. The line has no ends, and k may fall between two. */
  const SPACE = 36;
  /** On the line an icon gets a card of its own to stand on. */
  const lineBox = (p, phone) => /^(soft-)?icon-/.test(p.id) ? [270, 270] : phone && p.phone || p.frame || [360, 300];
  const slotCss = p => { const [w, h] = lineBox(p), [w1, h1] = lineBox(p, true); return `--w0:${w};--h0:${h};--w1:${w1};--h1:${h1}`; };
  function along(line, phone) {
    // Soft pieces cast light and shadow on the page, so they stand further apart.
    const wide = p => lineBox(p, phone)[0] + (p.melt ? phone ? 8 : 44 : 0), n = line.length, stops = [0];
    for (let i = 0; i < n; i++) stops.push(stops[i] + (wide(line[i]) + wide(line[(i + 1) % n])) / 2 + SPACE);
    const whole = k => Math.floor(k / n) * stops[n] + stops[((k % n) + n) % n];
    const at = k => { const a = Math.floor(k), f = k - a; return f ? whole(a) + (whole(a + 1) - whole(a)) * f : whole(a); };
    /** The other way round: which place is x pixels along. */
    at.back = x => { const turn = Math.floor(x / stops[n]); let rest = x - turn * stops[n], i = 0; while (i < n - 1 && stops[i + 1] <= rest) i++; return turn * n + i + (rest - stops[i]) / (stops[i + 1] - stops[i]); };
    return at;
  }

  // Dense grid packing leaves holes when the sizes do not add up. Simulate it for
  // each column count and widen the smallest pieces until every row is full.
  const SPAN = { s: [1, 1], w: [2, 1], t: [1, 2], l: [2, 2] };
  function holes(sizes, cols) {
    const rows = [];
    const free = (r, c) => !(rows[r] && rows[r][c]);
    for (const size of sizes) {
      const w = Math.min(SPAN[size][0], cols), h = SPAN[size][1];
      place: for (let r = 0; ; r++) for (let c = 0; c + w <= cols; c++) {
        let ok = true;
        for (let y = 0; y < h && ok; y++) for (let x = 0; x < w && ok; x++) ok = free(r + y, c + x);
        if (!ok) continue;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) (rows[r + y] ||= [])[c + x] = true;
        break place;
      }
    }
    return rows.reduce((n, row) => n + (cols - Array.from({ length: cols }, (_, c) => row[c]).filter(Boolean).length), 0);
  }
  function fitSizes(sizes, cols) {
    const out = sizes.slice();
    let left = holes(out, cols);
    // Widening from the end keeps the opening of each shelf as it was designed.
    for (let i = out.length - 1; left > 0 && i >= 0; i--) {
      if (out[i] !== 's') continue;
      out[i] = 'w';
      const next = holes(out, cols);
      if (next < left) left = next; else out[i] = 's';
    }
    for (let i = out.length - 1; left > 0 && i >= 0; i--) {
      if (out[i] !== 'w' && out[i] !== 't') continue;
      const was = out[i]; out[i] = 's';
      const next = holes(out, cols);
      if (next < left) left = next; else out[i] = was;
    }
    // Still a hole: change any two pieces, as near the end of the shelf as possible.
    const turn = { s: ['w', 't'], w: ['s', 'l'], t: ['s', 'l'], l: ['w', 't'] };
    search: for (let i = out.length - 1; left > 0 && i >= 0; i--) for (const a of turn[out[i]]) {
      const was = out[i]; out[i] = a;
      if (!holes(out, cols)) { left = 0; break search; }
      for (let j = i - 1; j >= Math.max(0, i - 9); j--) for (const b of turn[out[j]]) {
        const old = out[j]; out[j] = b;
        if (!holes(out, cols)) { left = 0; break search; }
        out[j] = old;
      }
      out[i] = was;
    }
    return out;
  }

  /** Does a text have this search word? Short ones count only at the start of a word, so that “ai” does not find “daily”. */
  const says = (text, word) => word.length > 3 ? text.includes(word) : (' ' + text.replace(/[^\p{L}\p{N}]+/gu, ' ')).includes(' ' + word);

  return { says, holes, fitSizes, frameCss, slotCss, along, style, clean, say, sentence, lead, rest, plain, callOf, wordFor, nameOf, mainOf, baseOf, accentOf, isSpeed, PACES, inkOf, toLch, toHex, gap, contrast, cssFor, htmlFor, jsFor, nameFor, credit, notice, NOTICE, code, prompt, react, keyOf, valueOf, cssValue, show };
});
