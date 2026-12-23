# Vendored libraries

Minified ES-module bundles of open-source libraries, built once with esbuild from the npm packages:

| File | Package | Licence |
|---|---|---|
| `three.min.js` | three 0.187.0 + add-ons (EffectComposer, RenderPass, ShaderPass, UnrealBloomPass, OutputPass, RoomEnvironment, BufferGeometryUtils, ParametricGeometry, RoundedBoxGeometry, MeshSurfaceSampler, ImprovedNoise, SimplexNoise, SVGLoader) | MIT |
| `gsap.min.js` | gsap 3.15.1 (core, ScrollTrigger, SplitText, CustomEase, DrawSVGPlugin) | GSAP standard licence (free) |
| `lenis.min.js` | lenis 1.3.30 | MIT |

Site code never imports these directly: it goes through `js/lib/three.js`, `js/lib/gsap.js`, `js/lib/lenis.js`.

These files serve the dev server (`tools/serve.mjs`) and `dev/chapter.html` only. Published builds do not ship them:
`tools/build.mjs` bundles the same versions straight from the npm packages (`pages`) or points at jsDelivr (`artifact`),
and includes only the add-ons and plugins the site's code names. A new add-on has to be in `three.min.js` here and in the
`ADDONS` table in `tools/build.mjs`.
