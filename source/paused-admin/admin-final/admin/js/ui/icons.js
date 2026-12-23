// Icon set for the admin: 24px grid, round 2.2px strokes, drawn to sit beside Figtree. Trusted constants only.
import { svg } from './dom.js';

const P = {
  undo: '<path d="M8.5 5 4 9.5 8.5 14"/><path d="M4.5 9.5H14a6 6 0 0 1 0 12h-3"/>',
  redo: '<path d="M15.500 5 20 9.500 15.500 14"/><path d="M19.500 9.500H10a6 6 0 0 0 0 12h3"/>',
  phone: '<rect x="6.500" y="2.500" width="11" height="19" rx="3"/><path d="M10.500 18.300h3"/>',
  desktop: '<rect x="2.500" y="4" width="19" height="13" rx="2.500"/><path d="M8.500 21h7M12 17v4"/>',
  external: '<path d="M13.500 4.500h6v6"/><path d="M19.500 4.500 11 13"/><path d="M18 14v3.500a2.500 2.500 0 0 1-2.500 2.500h-9A2.500 2.500 0 0 1 4 17.500v-9A2.500 2.500 0 0 1 6.500 6H10"/>',
  send: '<path d="M12 19V5"/><path d="m5.500 11.500 6.500-6.500 6.500 6.500"/>',
  search: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  check: '<path d="m5 12.500 4.500 4.500L19 7.500"/>',
  alert: '<path d="M12 8v5"/><circle cx="12" cy="16.600" r=".6" fill="currentColor"/><path d="M10.200 3.900 2.700 17a2.100 2.100 0 0 0 1.800 3.100h15a2.100 2.100 0 0 0 1.800-3.100L13.800 3.900a2.100 2.100 0 0 0-3.600 0Z"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.500"/><circle cx="12" cy="7.700" r=".6" fill="currentColor"/>',
  eye: '<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12Z"/><circle cx="12" cy="12" r="2.800"/>',
  eyeOff: '<path d="M4 4l16 16"/><path d="M9.900 5.800A8.700 8.700 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a15.600 15.600 0 0 1-2.900 3.700M14.500 14.600a2.800 2.800 0 0 1-3.900-3.900M6.300 7.300A15.300 15.300 0 0 0 2.500 12S6 18.500 12 18.500a8.600 8.600 0 0 0 3.300-.7"/>',
  lock: '<rect x="4.500" y="10.500" width="15" height="10.500" rx="3"/><path d="M8 10.500V7.500a4 4 0 0 1 8 0v3"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4.500 20.500a7.500 7.500 0 0 1 15 0"/>',
  right: '<path d="m9 5.500 6.500 6.500L9 18.500"/>',
  left: '<path d="M15 5.500 8.500 12l6.500 6.500"/>',
  down: '<path d="m5.500 9 6.500 6.500L18.500 9"/>',
  up: '<path d="m5.500 15 6.500-6.500 6.500 6.500"/>',
  arrowUp: '<path d="M12 19.500v-15M6 10.500l6-6 6 6"/>',
  arrowDown: '<path d="M12 4.500v15M6 13.500l6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4.500 7h15M9.500 7V4.500h5V7M6.500 7l.9 11.600a2 2 0 0 0 2 1.900h5.200a2 2 0 0 0 2-1.900L17.500 7M10 11v5.500M14 11v5.500"/>',
  grip: '<circle cx="9" cy="6.500" r="1.300" fill="currentColor" stroke="none"/><circle cx="15" cy="6.500" r="1.300" fill="currentColor" stroke="none"/><circle cx="9" cy="12" r="1.300" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.300" fill="currentColor" stroke="none"/><circle cx="9" cy="17.500" r="1.300" fill="currentColor" stroke="none"/><circle cx="15" cy="17.500" r="1.300" fill="currentColor" stroke="none"/>',
  reset: '<path d="M4.500 5v5h5"/><path d="M5 10a7.500 7.500 0 1 1-.4 5"/>',
  link: '<path d="M10 14a4.200 4.200 0 0 0 6 0l3-3a4.200 4.200 0 0 0-6-6l-1 1"/><path d="M14 10a4.200 4.200 0 0 0-6 0l-3 3a4.200 4.200 0 0 0 6 6l1-1"/>',
  calendar: '<rect x="3.500" y="5" width="17" height="15.500" rx="3.500"/><path d="M8 2.800v4.400M16 2.800v4.400M3.500 10.500h17"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.300l3.500 2.200"/>',
  pin: '<path d="M12 21.500s7-6.200 7-11.500a7 7 0 0 0-14 0c0 5.300 7 11.500 7 11.500Z"/><circle cx="12" cy="10" r="2.600"/>',
  download: '<path d="M12 4v11.500M6.500 10.500 12 16l5.500-5.500M4.500 20h15"/>',
  upload: '<path d="M12 16V4.500M6.500 9.500 12 4l5.500 5.500M4.500 20h15"/>',
  history: '<path d="M3.500 5v5h5"/><path d="M4 10a8.500 8.500 0 1 1 .8 6.500"/><path d="M12 7.500v5l3 2"/>',
  key: '<circle cx="8" cy="15.500" r="4.500"/><path d="m11.300 12.200 8.200-8.200M16 7.500l2.500 2.500M19.500 4l1.500 1.500"/>',
  cloud: '<path d="M7 19.500a4.500 4.500 0 0 1-.6-9 6 6 0 0 1 11.500 1.300A3.900 3.900 0 0 1 17.500 19.500"/><path d="M12 20.500v-7M9 16l3-3 3 3"/>',
  sliders: '<path d="M4 7h9M17.500 7H20M4 17h2.500M11 17h9"/><circle cx="15.300" cy="7" r="2.200"/><circle cx="8.700" cy="17" r="2.200"/>',
  text: '<path d="M5 6.500V5h14v1.500M12 5v14.500M9 19.500h6"/>',
  rings: '<circle cx="8.500" cy="13" r="5.500"/><circle cx="15.500" cy="13" r="5.500"/><path d="m7 5 1.500-2 1.500 2"/>',
  lamp: '<path d="M12 3c2.200 2.300 2.200 4.700 0 6.500-2.200-1.800-2.200-4.200 0-6.500Z"/><path d="M4.500 13h15a7.500 6 0 0 1-15 0Z"/><path d="M9 21h6M12 19v2"/>',
  question: '<path d="M9.200 9a3 3 0 1 1 4.300 2.700c-.9.500-1.500 1.200-1.500 2.300"/><circle cx="12" cy="17.300" r=".6" fill="currentColor"/><circle cx="12" cy="12" r="9.300"/>',
  pencil: '<path d="M4 20l1-4.500L16.500 4a2.100 2.100 0 0 1 3 3L8 18.500 4 20Z"/><path d="m14.500 6 3.500 3.500"/>',
  panel: '<rect x="3" y="4.500" width="18" height="15" rx="3"/><path d="M14.500 4.500v15"/>',
  copy: '<rect x="8.500" y="8.500" width="11.500" height="11.500" rx="2.500"/><path d="M15.500 5.500V5a1.500 1.500 0 0 0-1.500-1.500H5A1.500 1.500 0 0 0 3.500 5v9A1.500 1.500 0 0 0 5 15.500h.5"/>',
  logout: '<path d="M14 4.500h3.500A2.500 2.500 0 0 1 20 7v10a2.500 2.500 0 0 1-2.500 2.500H14"/><path d="M10 8l-4 4 4 4M6 12h9.500"/>',
  shirt: '<path d="M8.500 3.500 3 7l2.500 4 2-1v10.500h9V10l2 1L21 7l-5.500-3.500a3.500 3.500 0 0 1-7 0Z"/>',
  cube: '<path d="M12 2.800 20 7.300v9.400l-8 4.500-8-4.500V7.300l8-4.500Z"/><path d="M4.300 7.500 12 12l7.700-4.500M12 12v9"/>',
  sparkle: '<path d="M12 3.500c.6 4.700 3.300 7.400 8 8-4.700.6-7.400 3.300-8 8-.6-4.700-3.300-7.400-8-8 4.700-.6 7.400-3.300 8-8Z"/>',
  map: '<path d="m9 4.500-5.500 2v13l5.500-2 6 2 5.500-2v-13l-5.500 2-6-2Z"/><path d="M9 4.500v13M15 6.500v13"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  more: '<circle cx="5.500" cy="12" r="1.400" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.400" fill="currentColor" stroke="none"/><circle cx="18.500" cy="12" r="1.400" fill="currentColor" stroke="none"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.800 3 2.800 15 0 18M12 3c-2.800 3-2.800 15 0 18"/>',
  shield: '<path d="M12 3 4.500 6v5.500c0 4.600 3 8 7.500 9.500 4.500-1.500 7.500-4.900 7.500-9.500V6L12 3Z"/><path d="m9 12 2.200 2.200L15.200 10"/>',
};

export function icon(name, size) {
  const el = svg(P[name] || P.info, { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
  el.classList.add('sta-ic');
  if (size) { el.style.width = size; el.style.height = size; }
  return el;
}

// The muggu from the site's opener (dots and one unbroken line), reused on the sign-in tile.
export const MUGGU_DOTS = '<g class="sta-muggu__dots"><circle cx="100" cy="100" r="2.400"/><circle cx="133.1" cy="100" r="2.200"/><circle cx="162.6" cy="100" r="2.200"/><circle cx="192" cy="100" r="2.600"/><circle cx="123.4" cy="123.4" r="2.200"/><circle cx="144.2" cy="144.2" r="2.200"/><circle cx="165.1" cy="165.1" r="2.600"/><circle cx="100" cy="133.1" r="2.200"/><circle cx="100" cy="162.6" r="2.200"/><circle cx="100" cy="192" r="2.600"/><circle cx="76.6" cy="123.4" r="2.200"/><circle cx="55.8" cy="144.2" r="2.200"/><circle cx="34.9" cy="165.1" r="2.600"/><circle cx="66.9" cy="100" r="2.200"/><circle cx="37.4" cy="100" r="2.200"/><circle cx="8" cy="100" r="2.600"/><circle cx="76.6" cy="76.6" r="2.200"/><circle cx="55.8" cy="55.800" r="2.200"/><circle cx="34.9" cy="34.9" r="2.600"/><circle cx="100" cy="66.9" r="2.200"/><circle cx="100" cy="37.4" r="2.200"/><circle cx="100" cy="8" r="2.600"/><circle cx="123.4" cy="76.6" r="2.200"/><circle cx="144.2" cy="55.800" r="2.200"/><circle cx="165.1" cy="34.9" r="2.600"/></g>';
