import { defineConfig } from "vite-plus";

import { gateTasks } from "../../scripts/check/gateTasks.mjs";
import { packConfig } from "../../scripts/pack/packOptions.mjs";

export default defineConfig({
  // Two entry points, not one with a conditional export. `browser.ts` deliberately does not
  // re-export the secret-key constructor, so a bundler resolving the browser entry cannot reach it at
  // all. The runtime guard in core/rules/auth.ts is the second line of defence, for the case where a
  // bundler resolves the Node entry into a browser build.
  //
  // The `@mountaya/source` export condition in package.json points at src/, and `files` ships src
  // beside dist (minus the suite) so it resolves for a real install.
  // scripts/check/packaging/packaging.test.mjs asserts both halves. It is what spares a consuming
  // checkout a rebuild per edit (the loop where a change appears not to have landed), and every
  // @mountaya package carries it for that reason.
  //
  // The condition is namespaced rather than named `development` for the reason a published condition
  // has to be: `development` is one Vite sets for every consumer by default, so every application
  // bundling this package in dev mode would be served raw TypeScript and need a toolchain that
  // transpiles node_modules, a dev build that breaks where the production build (resolving
  // `import`/`require` into dist) is fine. `@mountaya/source` is set by no toolchain on its own, so
  // it reaches src only for a workspace that asks in so many words.
  //
  // The declarations come out as a few shared chunks, and every consumer's editor loads most of them
  // to type `new Mountaya(...)`. Splitting them by surface does not help: the `Mountaya` class names
  // all three surfaces and the root re-exports every schema namespace beside it, so the root's type
  // graph is the whole graph however the bytes are arranged. The one arrangement that shrinks it is a
  // single entry point, by the re-export lines the chunk indirection costs, and it would take
  // `./browser` away, which is a credential boundary rather than a convenience. Most of it is
  // generated from the contract, so its size tracks the contract's, which is why there is no
  // assertion on it anywhere: a byte threshold over generated output goes red on the day the contract
  // adds an endpoint, and that is not a regression.
  //
  // The entries are a map and never a list, so that two builds of one tree write the same files:
  // `scripts/check/packaging/packaging.test.mjs` holds it. What every package is built with besides
  // is stated in `scripts/pack/packOptions.mjs`.
  pack: packConfig({
    directory: import.meta.dirname,
    entry: {
      index: "src/index.ts",
      "admin/index": "src/admin/index.ts",
      browser: "src/browser.ts",
      "events/index": "src/events/index.ts",
    },
    // Each CommonJS entry bundles its own copy of what the entries share, so under `require` the
    // root and `./browser` publish separate error classes and an error a client of one entry throws
    // is no `instanceof` the class the other publishes. `COMMONJS_COPIES` in
    // `scripts/check/consumer-install.mjs` states that copy, and the install matrix fails the
    // statement once the two entries share their classes under `require`.
    selfContained: ["cjs"],
  }),
  run: { tasks: gateTasks(import.meta.dirname) },
  test: {
    // The default environment is node: this is a client for servers and browsers alike, and its
    // browser behaviour (the guard that refuses a secret key in a page, and a relative
    // base URL read off `location`) is reached by stubbing those globals rather than by a DOM.
    include: ["src/**/*.test.ts"],
    // The flags and the module every vitest config in the repository loads, for the reasons
    // `scripts/check/vitest-hygiene.mjs` gives: a spy, a stubbed global or a stubbed variable lasts
    // one test, output on `console.error` or `console.warn` that a test did not declare fails
    // it, and so does a request that would leave the machine. So the globals a test stubs are
    // the runner's to undo, and a transport under test answers through a stubbed `fetch` or
    // the client's own `fetch` option, never a real host.
    restoreMocks: true,
    setupFiles: ["../../scripts/check/vitest-hygiene.mjs"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
