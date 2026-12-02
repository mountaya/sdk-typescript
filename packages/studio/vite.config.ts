import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vite-plus";

import { gateTasks } from "../../scripts/check/gateTasks.mjs";
import { packConfig } from "../../scripts/pack/packOptions.mjs";

export default defineConfig({
  // The root entry, then one opt-in entry per family a consumer takes whole or not at all. `handlers`
  // is the tool surface a bus registers; `engines` is the stateful machines a binding drives;
  // `strings` is the studio's copy in English, and `strings/fr` its French; `agent` is the routing
  // tables the co-pilot drives the studio through; `plugins` is what a third party may add to a studio;
  // `seams` is what a host answers for it; `testing` is the fixtures a consumer's own suite stands on;
  // `time` is one function over `suncalc`. Not one of them belongs on the path of someone who wanted
  // the rules a segment chain obeys.
  //
  // zod holds every contract this package validates at a seam, and a consumer who already has zod 4
  // must resolve ONE copy or a `ZodError` thrown through our schemas stops being narrowable on their
  // side. `zustand/vanilla` holds the stores, and two copies of a store module are two stores: a surface
  // reading one while a tool writes the other, with nothing failing. `@mountaya/elements` is the
  // renderer-free half this package builds on and `@mountaya/client` is a type-only peer, so bundling
  // either would put code in this artifact that the never-rules say cannot be here.
  //
  // The entries are a map and never a list, so that two builds of one tree write the same files:
  // `scripts/check/packaging/packaging.test.mjs` holds it. What every package is built with besides
  // is stated in `scripts/pack/packOptions.mjs`.
  pack: packConfig({
    directory: import.meta.dirname,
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
    // No external does anything when it loads, which the bundler is told so that a file loads only
    // the externals it reads. `sideEffects: false` in the manifest is the same statement made to a
    // consumer's bundler. `scripts/check/packaging/external-effects.test.mjs` holds the manifest to
    // it, fails a source here that writes a bare import of an external, and reads every built file
    // for a load the setting should have dropped.
    inertExternals: true,
  }),
  run: { tasks: gateTasks(import.meta.dirname) },
  resolve: {
    // Each sibling's source, for the reason the root `vitest.config.mts` gives.
    conditions: ["@mountaya/source", ...defaultClientConditions],
    // One copy of each, for the reason `pack` above leaves them imports: a suite resolving two
    // copies of zod reports `instanceof ZodError` false, and two of zustand gives a test its own
    // store while the code under test writes another. Neither fails with an error message.
    //
    // Every entry is a bare PACKAGE name, never a subpath. Vite reduces a specifier to its package
    // id before testing this list, so `zustand/vanilla`, which is what the stores are actually
    // imported as, would match nothing and dedupe nothing while reading exactly like the entry that
    // would. `scripts/check/packaging/dedupe-specifiers.test.mjs` fails a subpath here.
    dedupe: ["@mountaya/client", "@mountaya/elements", "zod", "zustand"],
  },
  // The same list on the SSR side, which the root `vitest.config.mts` explains.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
    // The default environment is node, and this package never needs another. It renders nothing: it is
    // rules, contracts, stores and the handlers a tool bus dispatches to. Its one reach into a page's
    // document is `browserSaveFile`, a seam implementation a host chooses, and its suite runs that
    // against a stand-in document here. A suite that reached for `happy-dom` would be a suite whose
    // subject belongs one package up.
    // Node 25 and later define a `localStorage` of their own: without `--localstorage-file` it
    // reads as undefined and prints an ExperimentalWarning in every file that touches it, which
    // the storage seams' suites do on purpose. Switching it off makes `localStorage` absent, as
    // it is in a worker, and a Node that keeps its own off accepts the flag as a no-op.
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
