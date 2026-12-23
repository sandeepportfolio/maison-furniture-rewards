// Shared timing for the wedding chapter, so the page copy and the 3D scene stay in step.
// Values are in "hold" units: 0 = the wedding scene has just been revealed, 1 = it is about to leave.
export const WEDDING_BEATS = {
  intro: [0.0, 0.2],        // title, date, dress
  jeelakarra: [0.23, 0.4],  // the curtain between the couple drops
  mangalya: [0.43, 0.59],   // three knots
  talambralu: [0.62, 0.79], // the shower of turmeric rice
  saptapadi: [0.82, 1.0],   // seven steps beside the fire
};
/** 0..1 presence of a beat at hold h, with soft shoulders (fade = shoulder width in hold units). */
export function beatAmount(name, h, fade = 0.035) {
  const [a, b] = WEDDING_BEATS[name];
  const up = Math.min(1, Math.max(0, (h - (a - fade)) / fade));
  const down = name === 'saptapadi' ? 1 : Math.min(1, Math.max(0, ((b + fade) - h) / fade));
  const s = (t) => t * t * (3 - 2 * t);
  return s(name === 'intro' ? 1 : up) * s(down);
}
