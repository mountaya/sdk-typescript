import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// happy-dom because these are React hooks: they need a document to render into. The
// client package next door runs under node for the opposite reason.
export default defineConfig({
  resolve: {
    // Each sibling's source, for the reason the root `vitest.config.mts` gives.
    conditions: ["@mountaya/source", ...defaultClientConditions],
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
    // the document's: without `--localstorage-file` it reads as undefined, and a worker that
    // touches it prints an ExperimentalWarning. Switching Node's off hands a test the Storage a
    // browser has, and a Node that keeps its own off accepts the flag as a no-op.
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
