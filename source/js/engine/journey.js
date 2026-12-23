// The journey maps the page scroll onto the film: which chapter is on screen, how far through it we are,
// and how much of the between-chapter veil covers the frame.
//
// DOM contract: every cinematic section is   <section data-chapter="sangeet" ...>
//   - it is taller than the viewport (e.g. 300svh) and holds a sticky 100svh stage for its copy
//   - optional data-subject="left|center|right" (desktop) and data-subject-mobile="top|center|bottom"
//     say where the 3D subject should sit so the copy has clean negative space.
// Sections marked [data-opaque] fully hide the canvas while they cover the viewport (we stop rendering then).
import { clamp, smoothstep } from '../lib/util.js';

const HANDOFF = 0.12; // share of a chapter's life spent arriving / leaving through the veil

export function createJourney({ chapters }) {
  // chapters: [{ id, el }] in DOM order
  let knots = [];          // [scrollY, s] pairs, s is the journey coordinate (chapter index + progress)
  let vh = window.innerHeight;
  let opaque = [];
  const n = chapters.length;

  function measure() {
    vh = window.innerHeight;
    const y0 = window.scrollY;
    knots = [];
    chapters.forEach((c, i) => {
      const r = c.el.getBoundingClientRect();
      const top = r.top + y0;
      const start = top;                               // section top reaches viewport top
      const end = Math.max(start, top + r.height - vh); // section bottom reaches viewport bottom
      c.groundBefore = c.el.dataset.veilIn || null;   // CSS colour of the page section above this chapter (if any)
      c.groundAfter = c.el.dataset.veilOut || null;   // ...and of the one below
      c.a0 = i === 0 ? 0 : HANDOFF;
      c.a1 = i === n - 1 && !c.groundAfter ? 0 : HANDOFF; // the last chapter only veils out if a page section follows it
      c.top = top; c.height = r.height; c.start = start; c.end = end;
      knots.push([start, i + c.a0], [end, i + 1 - c.a1]);
    });
    opaque = Array.from(document.querySelectorAll('[data-opaque]')).map((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + y0, r.bottom + y0];
    });
  }

  function sAt(y) {
    if (!knots.length) return 0;
    if (y <= knots[0][0]) return knots[0][1];
    const last = knots[knots.length - 1];
    if (y >= last[0]) return last[1];
    for (let i = 0; i < knots.length - 1; i++) {
      const [y0, s0] = knots[i];
      const [y1, s1] = knots[i + 1];
      if (y >= y0 && y <= y1) return y1 === y0 ? s1 : s0 + ((y - y0) / (y1 - y0)) * (s1 - s0);
    }
    return last[1];
  }

  /** Everything the renderer needs to know for scroll position y. */
  function sample(y = window.scrollY) {
    const s = sAt(y);
    const index = clamp(Math.floor(s + 1e-6), 0, n - 1);
    const progress = clamp(s - index, 0, 1);
    let veil = 0;
    let veilDir = 0; // 0 = rising (leaving), 1 = falling (arriving)
    const c = chapters[index];
    const a0 = c.a0, a1 = c.a1;
    if (a0 > 0 && progress < a0) { veil = 1 - progress / a0; veilDir = 1; }
    if (a1 > 0 && progress > 1 - a1) { veil = (progress - (1 - a1)) / a1; veilDir = 0; }
    veil = smoothstep(0, 1, veil);
    // "hold" = progress through the pinned part only (0 when the veil has just lifted, 1 when it starts to return)
    const hold = clamp((progress - a0) / (1 - a0 - a1), 0, 1);
    // is the canvas completely hidden behind an opaque editorial section?
    let covered = false;
    for (const [t, b] of opaque) { if (t <= y + 1 && b >= y + vh - 1) { covered = true; break; } }
    return { s, index, id: c.id, progress, hold, veil, veilDir, covered, units: y / Math.max(1, vh), groundBefore: c.groundBefore, groundAfter: c.groundAfter };
  }

  /** Scroll position at which chapter `id` is at progress p (for nav links / tests). */
  function scrollFor(id, p = 0.2) {
    const c = chapters.find((ch) => ch.id === id);
    if (!c) return 0;
    const a0 = c.a0, a1 = c.a1;
    const t = clamp((p - a0) / (1 - a0 - a1), 0, 1);
    return c.start + (c.end - c.start) * t;
  }

  measure();
  return { measure, sample, scrollFor, chapters, HANDOFF };
}
