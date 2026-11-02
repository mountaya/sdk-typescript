import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// happy-dom because this package is React components and hooks, and both need a document to
// render into. `@mountaya/elements`, the package under it, runs under node for the opposite
// reason and opts single suites into happy-dom.
export default defineConfig({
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
    // one, which is why `boundary.test.ts` pins the maplibre-gl identity outright.
    //
    // The two @mountaya entries are the same rule applied to our own packages: a second copy
    // of either would carry a second module registry and a second set of class identities.
    // @mountaya/client is listed ahead of being installed here on purpose: this package
    // never imports it, and if that ever changes through a transitive edge, it should arrive
    // deduped rather than as the one library nobody thought to list.
    dedupe: ["@mountaya/client", "@mountaya/elements", "maplibre-gl", "react", "react-dom"],
  },
  // The same list on the SSR side, which the root `vitest.config.mts` explains.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
    environment: "happy-dom",
    // A document loads nothing by itself here, so no test reaches a host it never named: an
    // iframe's page, a stylesheet, a script and a popup each stay unfetched, and a load the
    // settings refuse fires `load` rather than an error the console guard would fail on.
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
    // Half the machine's cores: turbo runs this suite beside another package's, and two suites at
    // vitest's default each start a worker per core but one.
    maxWorkers: "50%",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // The flags and the module every vitest config in the repository loads, for the reasons
    // `scripts/vitest-hygiene.mjs` gives: a spy, a stubbed global or a stubbed variable lasts
    // one test, output on `console.error` or `console.warn` that a test did not declare fails
    // it, and so does a request that would leave the machine.
    restoreMocks: true,
    setupFiles: ["../../scripts/vitest-hygiene.mjs"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
