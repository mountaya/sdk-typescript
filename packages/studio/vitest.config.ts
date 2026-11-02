import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

// The default environment is node, and this package never needs another. It renders nothing: it is
// rules, contracts, stores and the handlers a tool bus dispatches to. Its one reach into a page's
// document is `browserSaveFile`, a seam implementation a host chooses, and its suite runs that
// against a stand-in document here. A suite that reached for `happy-dom` would be a suite whose
// subject belongs one package up.
export default defineConfig({
  resolve: {
    // Each sibling's source, for the reason the root `vitest.config.mts` gives.
    conditions: ["@mountaya/source", ...defaultClientConditions],
    // One copy of each, for the reason `tsup.config.ts` externalizes them: a suite resolving two
    // copies of zod reports `instanceof ZodError` false, and two of zustand gives a test its own
    // store while the code under test writes another. Neither fails with an error message.
    //
    // Every entry is a bare PACKAGE name, never a subpath. Vite reduces a specifier to its
    // package id before testing this list, so `zustand/vanilla`, which is what the stores are
    // actually imported as, would match nothing and dedupe nothing while reading exactly like
    // the entry that would. `scripts/dedupe-specifiers.test.mjs` fails a subpath here.
    dedupe: ["@mountaya/client", "@mountaya/elements", "zod", "zustand"],
  },
  // The same list on the SSR side, which the root `vitest.config.mts` explains.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
    // Node 25 and later define a `localStorage` of their own: without `--localstorage-file` it
    // reads as undefined and prints an ExperimentalWarning in every file that touches it, which
    // the storage seams' suites do on purpose. Switching it off makes `localStorage` absent, as
    // it is in a worker, and a Node that keeps its own off accepts the flag as a no-op.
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
