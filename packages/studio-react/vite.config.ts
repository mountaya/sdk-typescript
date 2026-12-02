import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vite-plus";

import { gateTasks } from "../../scripts/check/gateTasks.mjs";
import { packConfig } from "../../scripts/pack/packOptions.mjs";

export default defineConfig({
  // No banner: the Street View loader and its coverage probe live in `@mountaya/elements-react`, beside
  // the control that reaches the same SDK, and that package owns the ambient types and declares
  // `@types/google.maps` for them.
  //
  // Bundling a peer would be two copies: two renderers and hooks that throw, two WebGL contexts, or a
  // `StudioProvider` context whose consumers resolve a different instance than its producer, which
  // renders as every capability reading false. The entries share a design system, a glyph table, a set
  // of primitives and the contexts a host provides, and that shared half is one chunk every entry points
  // at, in either format, rather than a copy per entry.
  //
  // The `"use client"` directive every chunk carries is applied by
  // `scripts/pack/add-client-directive.mjs`.
  //
  // The entries are a map and never a list, so that two builds of one tree write the same files:
  // `scripts/check/packaging/packaging.test.mjs` holds it. What every package is built with besides
  // is stated in `scripts/pack/packOptions.mjs`.
  pack: packConfig({
    directory: import.meta.dirname,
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
    // No external does anything when it loads, for the reason `@mountaya/studio`'s configuration gives:
    // the entries share their chunks, and one that reads a name of an external leaves the load of it
    // in a chunk that reads none.
    inertExternals: true,
  }),
  run: { tasks: gateTasks(import.meta.dirname) },
  resolve: {
    // Each sibling's source, for the reason the root `vitest.config.mts` gives.
    conditions: ["@mountaya/source", ...defaultClientConditions],
    // One copy of each library the suite reaches for, and of each package under it.
    //
    // Sharing one workspace hoists most of this, and none of it reliably: npm keeps a single
    // maplibre-gl and a single React while every package agrees on a version, and nests a
    // second copy under whichever one disagrees. A workspace link also still resolves to its
    // real path, so a module inside @mountaya/elements looks for a bare specifier from THERE.
    // Deduping states the requirement instead of depending on an install that happens to
    // satisfy it.
    //
    // Neither duplication announces itself. Two maplibre-gl instances each register their
    // own worker, so a request made through one is answered by neither, and `instanceof
    // LngLatBounds` across the boundary is simply false. Two Reacts throw about an invalid
    // hook call at best and resolve a context to the other copy's default at worst. What
    // they have in common is that the symptom reads as our bug rather than as a resolution
    // one, which is why `@mountaya/elements-react`'s `boundary.test.ts` pins the maplibre-gl
    // identity outright.
    //
    // The @mountaya entries are the same rule applied to our own packages: a second copy of any
    // would carry a second module registry and a second set of class identities.
    // `@mountaya/elements-react` matters most here: every surface in this package reads a React
    // context PRODUCED there, and two copies resolve two contexts: every element the studio
    // draws then reads the default one (no client, no map, the bundled icons, the English
    // words), with nothing thrown.
    dedupe: [
      "@mountaya/client",
      "@mountaya/elements",
      "@mountaya/elements-react",
      "maplibre-gl",
      "react",
      "react-dom",
    ],
  },
  // The same list on the SSR side, which the root `vitest.config.mts` explains.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
    // happy-dom because this package is React components and hooks, and both need a document to
    // render into. `@mountaya/studio`, the package under it, runs under node for the opposite reason.
    environment: "happy-dom",
    // A document loads nothing by itself here, so no test reaches a host it never named: the
    // embed preview's iframe, a stylesheet, a script and a popup each stay unfetched, and a load
    // the settings refuse fires `load` rather than an error the console guard would fail on.
    // happy-dom throws on a misspelled key, so a typo here fails every suite rather than
    // switching a setting off.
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
    // the document's: without `--localstorage-file` it reads as undefined and prints an
    // ExperimentalWarning in every file that touches it. Switching Node's off hands a test the
    // Storage a browser has, and a Node that keeps its own off accepts the flag as a no-op.
    execArgv: ["--no-experimental-webstorage"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // The flags and the module every vitest config in the repository loads, for the reasons
    // `scripts/check/vitest-hygiene.mjs` gives: a spy, a stubbed global or a stubbed variable lasts
    // one test, output on `console.error` or `console.warn` that a test did not declare fails
    // it, and so does a request that would leave the machine.
    //
    // `test/setupTimeouts.ts` is this package's own: a timeout a suite starts ends with the
    // suite, as a browser ends a document's timers with the document. One that no unmount clears
    // otherwise fires on Node's timer after the environment has taken the window away, which ends
    // a run on exit 1 with every test passing.
    //
    // The order of `setupFiles` is load-bearing. Each module registers an `afterAll` as it is
    // evaluated, and those hooks run in reverse order of registration. The hygiene module's hook
    // lets a timer the last test started fire and judges what it prints, and the scope's hook
    // clears that timer. So the scope is listed first and ends last: a warning a component
    // defers past its render still fails the file that caused it.
    //
    // The list is an order only while the setup files load one after another, which
    // `sequence.setupFiles: "list"` states: loaded in parallel, the two modules register their
    // hooks in whichever order their imports settle.
    restoreMocks: true,
    sequence: { setupFiles: "list" },
    setupFiles: ["./test/setupTimeouts.ts", "../../scripts/check/vitest-hygiene.mjs"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
