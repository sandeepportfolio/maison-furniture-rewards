// The admin portal. mount(rootElement, { siteUrl }) draws it inside rootElement: the sign-in card first, then the
// workspace. It works on its own page (admin/index.html, siteUrl "../") and inside the public page ("#admin", "./").
import { deps } from './deps.js';
import { h } from './ui/dom.js';
import { signIn } from './ui/signin.js';
import { workspace } from './ui/workspace.js';

const SHEETS = [['tokens', new URL('../../css/tokens.css', import.meta.url).href], ['admin', new URL('../admin.css', import.meta.url).href]];

function styles() {
  return Promise.all(SHEETS.map(([name, href]) => {
    if (name === 'tokens' && getComputedStyle(document.documentElement).getPropertyValue('--indigo').trim()) return null;
    if (Array.from(document.styleSheets).some((s) => s.href === href)) return null;
    return new Promise((resolve) => {
      const link = h('link', { rel: 'stylesheet', href, 'data-sta': name });
      link.onload = resolve; link.onerror = resolve;
      document.head.append(link);
    });
  }));
}

export async function mount(rootElement, options = {}) {
  const siteUrl = options.siteUrl || '../';
  await styles();
  const root = h('div.sta', { 'data-lenis-prevent': '', lang: 'en' });
  rootElement.append(root);
  let current = null;

  function open({ user, key, stay }) {
    const gate = current; current = null;
    const w = workspace(root, { deps, siteUrl, user, key, stay, onSignOut: () => { current = null; gateway(); } });
    if (gate) gate.remove();
    current = { remove: w.destroy, ws: w.ws };
  }
  function gateway() {
    current = signIn(root, { deps, siteUrl, onDone: async (s) => { await deps.session.remember(s.user, s.key, s.stay); open(s); } });
  }

  let saved = null;
  try { saved = await deps.session.resume(); } catch (e) { saved = null; }
  if (saved && saved.key) open(saved); else gateway();

  return {
    root,
    get workspace() { return current && current.ws ? current.ws : null; },
    destroy() { if (current) current.remove(); root.remove(); },
  };
}
