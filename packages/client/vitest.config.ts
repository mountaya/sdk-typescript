import { defineConfig } from "vitest/config";

// The default environment is node: this is a client for servers and browsers alike, and its
// browser behaviour (the guard that refuses a secret key in a page, and a relative
// base URL read off `location`) is reached by stubbing those globals rather than by a DOM.
export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // The flags and the module every vitest config in the repository loads, for the reasons
    // `scripts/vitest-hygiene.mjs` gives: a spy, a stubbed global or a stubbed variable lasts
    // one test, output on `console.error` or `console.warn` that a test did not declare fails
    // it, and so does a request that would leave the machine. So the globals a test stubs are
    // the runner's to undo, and a transport under test answers through a stubbed `fetch` or
    // the client's own `fetch` option, never a real host.
    restoreMocks: true,
    setupFiles: ["../../scripts/vitest-hygiene.mjs"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
