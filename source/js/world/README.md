# Building an island (isometric 3D)

The world is one scene with six islands. `js/world/world.js` owns the camera route, the river, the boat, the lights, the backdrop and the per-stop colour themes. **You own exactly one file: `js/world/islands/<id>.js`.** Read `world.js`, `toolkit.js` and the other islands first.

```js
import * as tk from '../toolkit.js';
const { THREE, PAL, mat, metal, glowMat, box, cyl, cone, ball, capsule, torus, lathe, disc, group, at, Choreo, TAU, rng, clamp, lerp } = tk;

export default {
  id: 'sangeet',
  // colours of the world while the camera is here (blended with the neighbours during travel)
  theme: { top: '#27105c', bottom: '#c0288a', glow: '#ff5fa2', ground: '#b955e0', shadow: '#1a063c', gridAlpha: 0.08, sun: '#fff0d6', sunPower: 1.9, hemiPower: 0.7, bloom: 0.3 },
  // camera framing: `size` = world units visible top-to-bottom on landscape; `minWidth` = units that must fit across on portrait; `offset` = look-at point relative to the island centre
  focus: { size: 27, minWidth: 27, offset: [0, 2, 0] },
  // tint of the shared drifting petals
  overlay: { petals: 0.2, dust: 0, colors: ['#ff5fa2', '#ffc531', '#7ee8d6'], light: 1.2 },
  // optional slow camera push while the island holds: h = 0..1 → [dx, dy, dz]
  pan: (h) => [h * -0.8, 0, h * 1.0],

  build(ctx) {            // ctx = { THREE, tk, quality, renderer, index }
    const g = new THREE.Group();     // local space: island centre at (0,0,0), floor at y = 0, platform top at y ≈ 0.6
    const ch = new Choreo();         // entrance choreography (see below)
    …
    return {
      group: g, choreo: ch,
      update({ a, u, d, near, time, dt, frame }) { … },   // every frame while the island is near the camera
    };
  },
};
```

## The picture

- **Isometric, orthographic.** The camera looks from (+x, +y, +z) toward the island, so you see each object's top, its +x face (right) and its +z face (left). On screen +x runs down-right, +z down-left, +y up. The back corner of the island (−x, −z) is the top of the picture; the front corner (+x, +z) is the bottom. Tall things go at the back, low things at the front, so nothing important hides. `tk.text3d` faces +z by default.
- Islands are about 15 × 15 units. The river passes the front corner at about (+6.5, +6.5) and the boat sails on it. Neighbouring islands are 30 units away along +x or +z.
- **Style: a beautifully made wooden toy set / clay render.** Rounded boxes, turned (lathe) forms, spheres, cylinders; matte saturated colours from `PAL`; brass and gold via `metal()`; a few glowing things via `glowMat()` (lamps, bulbs, fire). Soft real shadows are already on. Keep shapes chunky and readable at small size: no thin spindly detail, nothing thinner than 0.05 units.
- Compose like an illustrator: one clear focal object, the giant numeral as backdrop architecture, supporting props in clusters, breathing room on the platform. Vary heights. Use 4–6 colours per island, not 15.
- Copy sits beside the island (landscape) or above/below it (portrait), so the island must read well as a compact diamond.

## Motion graphics (this is the point)

1. **Assembly** — `Choreo` plays every entrance from one number `a` (0 → 1) as the camera approaches:
   `ch.pop(obj, at)` scale-in with overshoot · `ch.drop(obj, at, {from: 5})` fall and bounce · `ch.rise(obj, at)` grow from the floor · `ch.spin(obj, at)` · `ch.slide(obj, at, {from: [x,y,z]})` · `ch.stagger(list, at, step, kind)`. `at` is 0..1; default duration 0.22.
   Give it rhythm: platform first, then big masses, then the numeral digit by digit, then props in ripples, people last, lights and garlands as the final flourish. Position/rotate/scale an object **before** registering it (Choreo records the resting pose). If you also animate an object's scale every frame, wrap it in a `group()` and pop the group.
2. **Scroll beats** — `u` runs 0 → 1 while the page is pinned on your island. Tie one or two unmistakable moments to it (lights switch on in sequence, a curtain drops, a shower begins, a camera flashes, lamps light one by one). They must also read correctly when scrolled backwards.
3. **Life** — loops from `time`: bobbing dancers on a shared beat, flickering flames (scale, never to zero), twinkling bulbs, swaying garlands (`garland.userData.sway(time, amt)`), slow turns. Subtle and synchronised beats random jitter.

`a` = assembly 0..1 · `u` = pinned progress 0..1 · `d` = stops from the camera (<0 approaching, 0..1 on it, >1 passed) · `near` 0..1 · `frame.hold`, `frame.portrait`, `frame.quality`.

## Rules

- **Deterministic**: no `Math.random()` / `Date.now()`; use `rng(seed)`.
- **Budget per island**: ≤ 140 meshes (draw calls), ≤ 60k triangles, ≤ 3 lights (point lights only for flames, modest range). Instance anything repeated more than ~8 times (`tk.garland`, `tk.stringLights`, `tk.shower`, or your own `THREE.InstancedMesh`). No per-frame allocations, no geometry rebuilt per frame. Scale counts with `ctx.quality.count(n, min)`.
- Re-use `mat()` / `metal()` / `glowMat()` (cached) rather than `new` materials. Keep emissive power modest: only flames and bulbs should bloom.
- Do not touch the scene, camera, lights or renderer. Do not import other islands. Everything you add goes inside your returned `group`.
- No flame ever dims or disappears once lit. See the cultural rules in `docs/BRIEF.md` §2.

## Toolkit (`js/world/toolkit.js`) at a glance

`PAL` palette · `mat(color, {rough, metal, emissive, flat, side})`, `metal(color)`, `glowMat(color, power)` · `box(w,h,d,color,r)`, `cyl(rTop,rBot,h,color)`, `cone`, `ball(r,color)`, `capsule`, `torus(R,r,color)`, `lathe([[r,y],…],color)`, `disc(r,color,y)` · `group(...)`, `at(obj,x,y,z,ry,s)` · `text3d('14', {size, depth, color, side})` (digits, S, &, T; `.userData.chars`) · `person({kind:'bride'|'groom'|'woman'|'man', body, accent, h})` · `lamp(s)`, `lampPost(h)`, `bulb(r,color,power)` · `marigold(r,color)`, `garland(a,b,{sag,n,colors,every})`, `stringLights(a,b,{n,sag,colors})`, `toranam(a,b,n)` · `bananaTree(h)`, `tree(h,color)`, `palm(h)` · `platform({w,d,h,top,side})`, `steps(...)` · `shower({count,size,colors,shape:'petal'|'grain'|'square',scale})` · `Choreo`.
The toolkit is shared: do not edit it. Build anything else you need inside your island file (helper functions at the top are fine) and mention gaps in your report.

## Looking at it

```bash
cd /home/user/srinivas-weds-thapaswini
# one stop in isolation (p = progress through the stop; 0.3 is "arrived"; t = seconds, freezes time)
node tools/shot.cjs "http://127.0.0.1:4173/dev/chapter.html?c=sangeet&p=0.3&t=6&q=2&dpr=1&subject=right&overlay=0&shot=1" /abs/out.png --w 1440 --h 900 --wait 1300
node tools/shot.cjs "http://127.0.0.1:4173/dev/chapter.html?c=sangeet&p=0.3&t=6&q=1&dpr=2&msubject=top&overlay=0&shot=1" /abs/out-m.png --w 390 --h 844 --mobile --dpr 2 --wait 1500
node tools/stats.cjs sangeet        # draw calls / triangles (the totals include ~16 calls of post-processing; shadows roughly double the scene's calls)
```
In the isolated viewer only your island exists, the previous stop is empty and `a` is driven by the approach, so **use `p` ≥ 0.05 for the assembled island**; to see the assembly itself, view the previous stop file's travel: there is none in isolation, so check assembly on the real page instead:
`node tools/shot.cjs "http://127.0.0.1:4173/?skipintro&q=2&dpr=1&t=6" out.png --w 1440 --h 900 --chapter <previous id> --p 0.8` (0.62 → 0.97 covers the build-in), and your scroll beats with `--chapter <your id> --p 0.2 … 0.9`.
Subjects on the real page: hero `right/bottom` · sangeet `right/top` · haldi `left/top` · wedding `right/top` · reception `left/top` · finale `center/center` (landscape / portrait).
Read every PNG and be your own harshest critic: does it look like a frame from a polished motion-graphics film, or like a pile of primitives?
