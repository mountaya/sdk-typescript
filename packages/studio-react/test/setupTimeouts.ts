import { afterAll } from "vite-plus/test";

import { scopeTimeouts } from "./timeoutScope.js";

/**
 * The setup module that ends a suite's timeouts with the suite.
 *
 * `vite.config.ts` loads it before each test file. It opens one scope over the file's
 * `setTimeout`, and the `afterAll` below clears whatever the file started and left pending,
 * before the environment takes the window away. A timeout started between that hook and the
 * teardown, by an animation frame still pending, is cleared as it starts.
 *
 * The timeout this exists for is one no unmount reaches: an effect that starts one and returns
 * no cleanup, or a frame nobody cancels that starts one after the unmount. A browser ends it with
 * the document. Here Node fires it a delay later, and a state update it runs then is a
 * `ReferenceError: window is not defined` in a worker whose tests all passed, and a run that
 * exits 1. `src/fileTimeouts.test.tsx` holds both sequences.
 *
 * `vite.config.ts` lists this module ahead of `scripts/check/vitest-hygiene.mjs`, and the order is
 * the point. `afterAll` hooks run in reverse order of registration, so the hook below is the
 * file's last. The hygiene module's own comes before it: its closing drain lets a timer the last
 * test started fire, and fails the file on what that timer prints. A scope that ended first
 * would clear the timer, and the warning would be neither printed nor judged.
 *
 * `setInterval` is left alone: nothing in the package's suites loses the handle of one.
 */
const scope = scopeTimeouts(globalThis);

afterAll(() => {
  scope.end();
});
