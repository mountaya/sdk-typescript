import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vite-plus";

import { gateTasks } from "../../scripts/check/gateTasks.mjs";
import { packConfig } from "../../scripts/pack/packOptions.mjs";

export default defineConfig({
  // Every peer stays an import. Bundling React or TanStack Query into a binding package would give
  // the consumer a second copy of each, which for React means two renderers and hooks that throw,
  // and for TanStack Query means two caches that never see each other's writes. The `"use client"`
  // directive the root's files carry is applied by `scripts/pack/add-client-directive.mjs`, whose
  // header carries the whole argument, and whose `DIRECTIVE_FREE` list names the `./query` files it
  // leaves unmarked.
  //
  // The entries are a map and never a list, so that two builds of one tree write the same files:
  // `scripts/check/packaging/packaging.test.mjs` holds it. What every package is built with besides
  // is stated in `scripts/pack/packOptions.mjs`.
  pack: packConfig({
    directory: import.meta.dirname,
    entry: {
      index: "src/index.ts",
      query: "src/query.ts",
    },
    // Each entry is one self-contained file. `./query` must reach no chunk that carries the directive,
    // and a chunk the two entries shared would carry it, because the root imports it and the directive
    // script marks every chunk it is not told to leave. A shared chunk's name is a content hash, so no
    // list could name it ahead of the build either.
    //
    // What it costs is the key builders and read options compiled into both entries, which an
    // application loading both pays for twice. They hold no state, so the two copies build equal keys
    // and the one cache serves both.
    selfContained: ["esm", "cjs"],
  }),
  run: { tasks: gateTasks(import.meta.dirname) },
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
    // happy-dom because these are React hooks: they need a document to render into. The
    // client package next door runs under node for the opposite reason.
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
    // Half the machine's cores: the gate runs this suite beside another package's, and two suites at
    // Vitest's default each start a worker per core but one.
    maxWorkers: "50%",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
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
