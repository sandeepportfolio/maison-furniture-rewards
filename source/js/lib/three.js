// Single entry point for three.js + its add-ons. This file is what the dev server serves (the vendored bundle).
// tools/build.mjs swaps it for the published builds, keeping only the names the site uses: write `THREE.Name`
// or a named import from this file, and pass the namespace on only under the name `THREE`, so the build can see them.
export * from '../../vendor/three.min.js';
