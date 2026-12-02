import { defineConfig } from "vite-plus";

import { fmt, lint } from "./oxc.config.mjs";

// The root's half of Vite+: what `vp lint`, `vp fmt` and `vp check` read. The tasks `vp run` runs are
// each package's own (`scripts/check/gateTasks.mjs`), and the root suites have `vitest.config.mts`.
export default defineConfig({
  fmt,
  lint,
  // A script is cached as a task or not at all: `scripts/check/run-gate.mjs` runs the tasks.
  run: { cache: { scripts: false, tasks: true } },
});
