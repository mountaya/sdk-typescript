import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vite-plus";

import { gateTasks } from "../../scripts/check/gateTasks.mjs";
import { packConfig } from "../../scripts/pack/packOptions.mjs";

export default defineConfig({
  // The root entry, then one entry per family a consumer takes without the rest. The root, editor,
  // testing, video and view are bound to the renderer (the root publishes the map and the
  // `maplibregl` namespace). Every other entry imports no `maplibre-gl` at run time, so a worker, a
  // server or a package that never draws takes it with no renderer. `errors` and `units` are the
  // leaves the others reach: the error family a consumer catches, and every unit conversion.
  // `map-client` is types alone: its declarations name no renderer, which those of `editor` cannot
  // promise.
  //
  // The renderer-bound entries are separate for the mirror reason: `editor` reaches terra-draw and the
  // routing plugin, and `video` reaches the muxer, so a consumer who imports none of them installs
  // none of their peers. `view` is the map client with neither, for a host that shows a map and never
  // edits one: a recording it drives takes its recorder from `video`. The entries share chunks, so this
  // costs no duplicated code and no second copy of a function.
  //
  // `maplibre-gl` is an optional peer, and stays an import. Peer, because only peer resolution keeps
  // one copy in the tree: two copies fail as a worker that never answers and an `instanceof` that
  // returns false. Optional, because most of what this package publishes never draws, and an
  // application that draws a map names it on its install line. `terra-draw`, its MapLibre adapter and
  // `mediabunny` are optional peers of the entries that reach them alone. `@mountaya/client` is a peer
  // and is never bundled: the artifact holds no client code, so "never calls fetch" is a property of
  // the build rather than a promise about the source.
  //
  // CSS is not built here. `../../scripts/pack/compose-styles.mjs` writes dist/styles.css from
  // maplibre-gl's own stylesheet and the package's sheet, with a licence banner, which is why that
  // entry is dist-only while every JavaScript entry also resolves to src under the
  // `@mountaya/source` condition.
  //
  // The entries are a map and never a list, so that two builds of one tree write the same files:
  // `scripts/check/packaging/packaging.test.mjs` holds it. What every package is built with besides
  // is stated in `scripts/pack/packOptions.mjs`.
  pack: packConfig({
    directory: import.meta.dirname,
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
  }),
  run: { tasks: gateTasks(import.meta.dirname) },
  resolve: {
    // Each sibling's source, for the reason the root `vitest.config.mts` gives.
    conditions: ["@mountaya/source", ...defaultClientConditions],
    // One maplibre-gl for the whole suite, for the reason `pack` above leaves it an import
    // one step earlier: two copies fail as a worker that never answers a request made through
    // the other and an `instanceof` that is simply false, never as an error. @mountaya/client
    // is the same rule applied to our own packages: a second copy carries a second set of class
    // identities.
    //
    // No module of this package imports zod or zustand, so their entries hold a suite to one
    // copy only once one does: two copies of zod report `instanceof ZodError` false, and two of
    // zustand give a test its own store while the code under test writes another. Neither
    // fails with an error message.
    //
    // Every entry is a bare PACKAGE name, never a subpath. Vite reduces a specifier to its
    // package id before testing this list, so `zustand/vanilla` would match nothing and dedupe
    // nothing, while reading exactly like the entry that would.
    // `scripts/check/packaging/dedupe-specifiers.test.mjs` fails a subpath here.
    dedupe: ["@mountaya/client", "maplibre-gl", "zod", "zustand"],
  },
  // The same list on the SSR side, which the root `vitest.config.mts` explains.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
    // The default environment is node. Most of this package is arithmetic (geometry, camera
    // bounds, the profile scale) and runs faster without a DOM. The cases that need one, the
    // façade's above all, opt in with `// @vitest-environment happy-dom`, which is why
    // happy-dom is a devDependency of a package whose default environment is node.
    // Read by the files that opt into happy-dom, and by no other. A document loads nothing by
    // itself here, so no test reaches a host it never named: an iframe's page, a stylesheet, a
    // script and a popup each stay unfetched, and a load the settings refuse fires `load`
    // rather than an error the console guard would fail on. happy-dom throws on a misspelled
    // key, so a typo here fails those files rather than switching a setting off.
    environmentOptions: {
      happyDOM: {
        settings: {
          disableJavaScriptFileLoading: true,
          enableCSSFileLoading: false,
          enableIframePageLoading: false,
          handleDisabledFileLoadingAsSuccess: true,
          navigation: { disableChildFrameNavigation: true, disableChildPageNavigation: true },
        },
      },
    },
    // Node 25 and later define a `localStorage` of their own, which vitest leaves in place of
    // the document's: without `--localstorage-file` it reads as undefined, and a worker that
    // touches it prints an ExperimentalWarning. Switching Node's off hands a happy-dom file the
    // Storage a browser has, and a Node that keeps its own off accepts the flag as a no-op.
    execArgv: ["--no-experimental-webstorage"],
    // Half the machine's cores: the gate runs this suite beside another package's, and two suites at
    // Vitest's default each start a worker per core but one.
    maxWorkers: "50%",
    include: ["src/**/*.test.ts"],
    // The flags and the module every vitest config in the repository loads, for the reasons
    // `scripts/check/vitest-hygiene.mjs` gives: a spy, a stubbed global or a stubbed variable lasts
    // one test, output on `console.error` or `console.warn` that a test did not declare fails
    // it, and so does a request that would leave the machine.
    restoreMocks: true,
    setupFiles: ["../../scripts/check/vitest-hygiene.mjs"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
