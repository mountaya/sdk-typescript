import react from "@vitejs/plugin-react";
import { defaultClientConditions, defineConfig } from "vite";

/**
 * The example builds against the packages' SOURCE, not their `dist`.
 *
 * `@mountaya/source` is the condition every package in this family publishes its own TypeScript
 * under, and naming it here is what makes this example a gate rather than a demo: a change to a
 * component is compiled by this build on the next run, with no `npm run build` in between. A
 * demo pointed at `dist` would go on succeeding against whatever was built last, which is the
 * failure mode an example exists to catch.
 *
 * It is also the one thing in this file a consumer should NOT copy. Their bundler resolves the
 * published `dist` under the default conditions, which is what
 * `scripts/check/packaging/packaging.test.mjs` holds every package to (its "resolves to source only
 * under the scoped condition" rule).
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    // Vite replaces its default conditions with a list a config names, so they follow the
    // condition: without them a dependency loses `module`, `browser` and `development|production`.
    conditions: ["@mountaya/source", ...defaultClientConditions],
  },
});
