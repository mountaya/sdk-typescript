import { defineConfig } from "tsup";

// Everything that has to exist exactly once in the consumer's tree.
//
// tsup externalizes `dependencies` and `peerDependencies` on its own, so Mantine and the
// `@mountaya` peers are covered by package. The list below names what a manifest field does
// not reach: `react-dom` rides with `react` rather than being asked for separately, and the
// `@mountaya/elements/*` subpaths (and the other packages' subpaths) need naming because tsup
// matches externals by exact specifier rather than by package.
//
// Bundling any of them is two copies: two renderers and hooks that throw, two WebGL contexts
// fighting over one canvas, or a `StudioProvider` context whose consumers resolve a different
// instance than its producer, which renders as every capability reading false.
//
// The `"use client"` directive every chunk carries is applied by
// `scripts/add-client-directive.mjs`, not from here: `treeshake` runs this output back through
// Rollup, which drops module-level directives by design.
export default defineConfig({
  clean: true,
  // No banner: the Street View loader and its coverage probe live in `@mountaya/elements-react`,
  // beside the control that reaches the same SDK, and that package owns the ambient types and
  // declares `@types/google.maps` for them.
  //
  // `true` rather than an object, and the distinction matters more than it looks: OMITTING this
  // key does not fall back to emitting declarations, it emits none, and tsup reports that
  // build as a success. A package that silently stops shipping types fails nowhere near itself.
  dts: true,
  // A map and never a list, so that two builds of one tree write the same chunks:
  // `scripts/packaging.test.mjs` holds it, and says what a list costs.
  entry: {
    index: "src/index.ts",
    "copilot/index": "src/copilot/index.ts",
    "embed/index": "src/embed/index.ts",
    "headless/index": "src/headless/index.ts",
    "import/index": "src/import/index.ts",
    "map/index": "src/map/index.ts",
    "testing/index": "src/testing/index.ts",
    "video/index": "src/video/index.ts",
  },
  // Stated, because the default differs by format: tsup splits the ESM half and leaves each
  // CommonJS entry to bundle every module it reaches. Stated true, the CommonJS half is split as
  // well. The entries share a design system, a glyph table, a set of primitives and the contexts
  // a host provides, and splitting keeps that shared half one chunk every entry points at, in
  // either format, rather than a copy per entry.
  splitting: true,
  external: [
    "react",
    "react-dom",
    "maplibre-gl",
    "@mountaya/elements",
    "@mountaya/elements/icons",
    "@mountaya/elements/profile",
    "@mountaya/elements-react",
    "@mountaya/elements-react/editor",
    "@mountaya/studio",
    "@mountaya/studio/handlers",
    "@mountaya/studio/strings",
  ],
  format: ["esm", "cjs"],
  // The maps carry the mapping and not a copy of the source.
  //
  // Every package here ships `src/` in its own tarball (`scripts/packaging.test.mjs` asserts
  // it), and a map's `sources` are `../src/…` relative to `dist`, so a debugger resolves them
  // against files that are already installed. Embedding the source a second time would make the
  // maps most of what a consumer downloads.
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
