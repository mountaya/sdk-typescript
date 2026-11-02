import { defineConfig } from "tsup";

// Everything that has to exist exactly once in the consumer's tree. tsup externalizes
// `dependencies` and `peerDependencies` on its own, so the name that earns its place in this list
// is the one that is NOT a peer: react-dom rides with react rather than being asked for
// separately, so nothing declares it. Bundling it, or the renderer, is two copies: two renderers
// and hooks that throw, or two WebGL contexts fighting over one canvas. react, maplibre-gl and
// @mountaya/elements are covered by the peer rule and are named anyway, so the list reads as the
// whole answer.
//
// The `"use client"` directive every chunk carries is applied by
// `scripts/add-client-directive.mjs`, not from here: `treeshake` runs this output back through
// Rollup, which drops module-level directives by design, so a `banner` here would be emitted
// and then silently removed. That script's header carries the whole argument.
export default defineConfig({
  clean: true,
  // The declarations carry no banner. A `/// <reference types>` stamped on them is honoured by
  // every consumer's compiler that reads them, so it would put an ambient namespace into the
  // program of anyone importing any entry, whether or not they use what it describes. No
  // declaration here names one: `loadStreetViewLibrary` resolves with no value, so the Street
  // View loader's own reference serves its source alone and is dropped from the emitted
  // declarations, which `src/boundary.test.ts` asserts on the build.
  dts: true,
  // A map and never a list, so that two builds of one tree write the same chunks:
  // `scripts/packaging.test.mjs` holds it, and says what a list costs.
  entry: {
    index: "src/index.ts",
    "editor/index": "src/editor/index.ts",
    "elements/index": "src/elements/index.ts",
    "headless/index": "src/headless/index.ts",
  },
  external: ["react", "react-dom", "maplibre-gl", "@mountaya/elements"],
  format: ["esm", "cjs"],
  // Stated, because the default differs by format: tsup splits the ESM half and leaves each
  // CommonJS entry to bundle every module it reaches. Stated true, the CommonJS half is split as
  // well, so two entries a consumer requires share one copy of every module they both reach: one
  // context, one store, one class for `instanceof`. Under the default, a provider required from
  // one entry is a different object from the one a component of another entry reads.
  splitting: true,
  // The maps carry the mapping and not a copy of the source.
  //
  // Every package here ships `src/` in its own tarball (`scripts/packaging.test.mjs` asserts
  // it), and a map's `sources` are `../src/…` relative to `dist`, so a debugger resolves them
  // against files that are already installed. Embedding the source a second time would make the
  // maps most of what a consumer downloads: three quarters of every `.map`, and the maps in turn
  // most of the unpacked size of the largest package.
  //
  // What it costs is a consumer who publishes `dist` without `src` somewhere a debugger cannot
  // reach the package: a CDN bundle stripped of everything but the JavaScript. That is a
  // build they control, and the map still names the file it came from.
  esbuildOptions: (options) => {
    options.sourcesContent = false;
  },
  sourcemap: true,
  target: "es2023",
  treeshake: true,
});
