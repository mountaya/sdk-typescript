import { defineConfig } from "tsup";

// Same shape as @mountaya/client: dual ESM/CJS with both .d.ts and .d.cts, because under
// "type": "module" a single .d.ts is read as ESM even when resolving `require`.
//
// Every peer is external. Bundling React or TanStack Query into a binding package would
// give the consumer a second copy of each, which for React means two renderers and hooks
// that throw, and for TanStack Query means two caches that never see each other's writes.
// The `"use client"` directive the root's chunks carry is applied by
// `scripts/add-client-directive.mjs`, not from here: `treeshake` runs this output back through
// Rollup, which drops module-level directives by design, so a `banner` here would be emitted
// and then silently removed. That script's header carries the whole argument, and its
// `DIRECTIVE_FREE` list names the `./query` chunks it leaves unmarked.
export default defineConfig({
  clean: true,
  dts: true,
  // A map and never a list, so that two builds of one tree write the same chunks:
  // `scripts/packaging.test.mjs` holds it, and says what a list costs.
  entry: {
    index: "src/index.ts",
    query: "src/query.ts",
  },
  external: ["react", "react-dom", "@tanstack/react-query", "@mountaya/client"],
  format: ["esm", "cjs"],
  // Each entry is one self-contained file. `./query` must reach no chunk that carries the
  // directive, and a chunk the two entries shared would carry it, because the root imports it and
  // the directive script marks every chunk it is not told to leave. A shared chunk's name is a
  // content hash, so no list could name it ahead of the build either.
  //
  // What it costs is the key builders and read options compiled into both entries, which an
  // application loading both pays for twice. They hold no state, so the two copies build equal
  // keys and the one cache serves both.
  splitting: false,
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
