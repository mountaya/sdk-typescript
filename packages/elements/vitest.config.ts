import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// The default environment is node. Most of this package is arithmetic (geometry, camera
// bounds, the profile scale) and runs faster without a DOM. The cases that need one, the
// façade's above all, opt in with `// @vitest-environment happy-dom`, which is why
// happy-dom is a devDependency of a package whose default environment is node.
export default defineConfig({
  resolve: {
    // Each sibling's source, for the reason the root `vitest.config.mts` gives.
    conditions: ["@mountaya/source", ...defaultClientConditions],
    // One maplibre-gl for the whole suite, for the reason `tsup.config.ts` keeps it external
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
    // `scripts/dedupe-specifiers.test.mjs` fails a subpath here.
    dedupe: ["@mountaya/client", "maplibre-gl", "zod", "zustand"],
  },
  // The same list on the SSR side, which the root `vitest.config.mts` explains.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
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
    // Half the machine's cores: turbo runs this suite beside another package's, and two suites at
    // vitest's default each start a worker per core but one.
    maxWorkers: "50%",
    include: ["src/**/*.test.ts"],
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
