import { defineConfig } from "tsup";

// What stays external, and why. tsup externalizes `dependencies` and `peerDependencies` on its own;
// the list below writes the answer down so a module that must exist once in a consumer's tree is
// never bundled by accident.
//
// `maplibre-gl` is an optional peer. Peer, because only peer resolution keeps one copy in the
// tree: two copies fail as a worker that never answers and an `instanceof` that returns false.
// Optional, because most of what this package publishes never draws, and an application that
// draws a map names it on its install line. `terra-draw`, its MapLibre adapter and `mediabunny`
// are optional peers of the entries that reach them alone. `@mountaya/client` is a peer and is
// never bundled: the artifact holds no client code, so "never calls fetch" is a property of the
// build rather than a promise about the source.
//
// CSS is not built here. `../../scripts/compose-styles.mjs` writes dist/styles.css from
// maplibre-gl's own stylesheet and the package's sheet, with a licence banner, which is why that
// entry is dist-only while every JavaScript entry also resolves to src under the
// `@mountaya/source` condition.
export default defineConfig({
  clean: true,
  dts: true,
  // The root entry, then one entry per family a consumer takes without the rest. The root,
  // editor, testing, video and view are bound to the renderer (the root publishes the map and the
  // `maplibregl` namespace). Every other entry imports no `maplibre-gl` at run time, so a worker,
  // a server or a package that never draws takes it with no renderer. `errors` and `units` are
  // the leaves the others reach: the error family a consumer catches, and every unit
  // conversion. `map-client` is types alone: its declarations name no renderer, which those of
  // `editor` cannot promise.
  //
  // The renderer-bound entries are separate for the mirror reason: `editor` reaches terra-draw
  // and the routing plugin, and `video` reaches the muxer, so a consumer who imports
  // none of them installs none of their peers. `view` is the map client with neither, for a host
  // that shows a map and never edits one: a recording it drives takes its recorder from `video`.
  // esbuild hoists what the entries share into chunks, so this costs no duplicated code and no
  // second copy of a function.
  //
  // A map and never a list, so that two builds of one tree write the same chunks:
  // `scripts/packaging.test.mjs` holds it, and says what a list costs.
  entry: {
    index: "src/index.ts",
    "agent/index": "src/agent/index.ts",
    "camera/index": "src/camera/index.ts",
    "collab/index": "src/collab/index.ts",
    "data/index": "src/data/index.ts",
    "editor/index": "src/editor/index.ts",
    "errors/index": "src/errors/index.ts",
    "geo/index": "src/geo/index.ts",
    "icons/index": "src/icons/index.ts",
    "i18n/index": "src/i18n/index.ts",
    "i18n/fr/index": "src/i18n/fr/index.ts",
    "layers/index": "src/layers/index.ts",
    "map-client/index": "src/map-client/index.ts",
    "navigation/index": "src/navigation/index.ts",
    "profile/index": "src/profile/index.ts",
    "search/index": "src/search/index.ts",
    "seams/index": "src/seams/index.ts",
    "style/index": "src/style/index.ts",
    "timezone/index": "src/timezone/index.ts",
    "testing/index": "src/testing/index.ts",
    "units/index": "src/units/index.ts",
    "video/index": "src/video/index.ts",
    "view/index": "src/view/index.ts",
  },
  external: [
    "maplibre-gl",
    "mediabunny",
    "@mountaya/client",
    "terra-draw",
    "terra-draw-maplibre-gl-adapter",
  ],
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
  // against files that are already installed. Embedded a second time, the source would be most
  // of what a consumer downloads: most of every `.map`, and the maps in turn most of the
  // unpacked size of the largest package.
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
