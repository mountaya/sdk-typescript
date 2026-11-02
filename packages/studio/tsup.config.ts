import { defineConfig } from "tsup";

// Every module that has to exist exactly once in the consumer's tree. tsup externalizes
// `dependencies` and `peerDependencies` on its own, so none of these is load-bearing: the list
// is the ANSWER written down, and it is complete for that reason.
//
// zod holds every contract this package validates at a seam, and a consumer who already has
// zod 4 must resolve ONE copy or a `ZodError` thrown through our schemas stops being
// narrowable on their side. `zustand/vanilla` holds the stores, and two copies of a store
// module are two stores: a surface reading one while a tool writes the other, with nothing
// failing. `@mountaya/elements` is the renderer-free half this package builds on and
// `@mountaya/client` is a type-only peer, so bundling either would put code in this artifact
// that the never-rules say cannot be here.
//
// The subpath spelling matters: `zustand/vanilla` is what the stores import, and listing bare
// `zustand` would externalize a specifier nothing uses while bundling the one that is.
export default defineConfig({
  clean: true,
  // OMITTING this key does not fall back to emitting declarations, it emits none, and tsup
  // reports that build as a success. `scripts/tarball.test.mjs` holds the declarations to exist.
  dts: true,
  // The root entry, then one opt-in entry per family a consumer takes whole or not at all.
  // `handlers` is the tool surface a bus registers; `engines` is the stateful machines a binding
  // drives; `strings` is the studio's copy in English, and `strings/fr` its French; `agent` is
  // the routing tables the co-pilot drives the studio through; `plugins` is what a third party
  // may add to a studio; `seams` is what a host answers for it; `testing` is the fixtures a
  // consumer's own suite stands on; `time` is one function over `suncalc`. Not one of them
  // belongs on the path of someone who wanted the rules a segment chain obeys.
  //
  // A map and never a list, so that two builds of one tree write the same chunks:
  // `scripts/packaging.test.mjs` holds it, and says what a list costs.
  entry: {
    index: "src/index.ts",
    "agent/index": "src/agent/index.ts",
    "engines/index": "src/engines/index.ts",
    "handlers/index": "src/handlers/index.ts",
    "plugins/index": "src/plugins/index.ts",
    "seams/index": "src/seams/index.ts",
    "strings/index": "src/strings/index.ts",
    "strings/fr/index": "src/strings/fr/index.ts",
    "testing/index": "src/testing/index.ts",
    "time/index": "src/time/index.ts",
  },
  external: ["@mountaya/client", "@mountaya/elements", "suncalc", "zod", "zustand/vanilla"],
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
  // Rollup's pass over each built file, told that no external does anything when it loads.
  //
  // esbuild drops the statements that read an external's names and keeps the import, and
  // Rollup prunes the names and keeps the statement, so `treeshake: true` leaves a CommonJS
  // entry requiring a package it reads nothing from: `require("zustand/vanilla");` on a line of
  // its own. Under this setting the statement goes with its names.
  //
  // Rollup's pass resolves nothing, so a sibling chunk is an external to it as well, and an
  // entry's bare load of one goes the same way. `sideEffects: false` in the manifest is the same
  // statement made to a consumer's bundler. `scripts/external-effects.test.mjs` holds the
  // manifest to it, fails a source here that writes a bare import of an external, and reads
  // every built file for a load the setting should have dropped.
  treeshake: { moduleSideEffects: "no-external" },
});
