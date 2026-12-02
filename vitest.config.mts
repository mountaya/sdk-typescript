import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vite-plus";

import { afterBuildIncludes } from "./scripts/check/gatePhases.mjs";

// Vitest config for `scripts/`, which is not an npm workspace and so is never reached by
// `npm test`'s task graph. Without this the `scripts/*.test.mjs` suites that keep the vendoring
// honest are dead files: they pass by never running, and a rule that stopped firing would
// report a clean tree.
//
// `.mts` rather than `.ts` because the workspace root declares `"type": "module"` but Vite
// still resolves a plain `.ts` config through the nearest package boundary; naming the
// extension removes the question.
//
// `include` is explicit and narrow on purpose. Vitest resolves the nearest config from the
// cwd, so each package still uses its own; this one only ever runs when invoked from the
// repository root, and an open glob here would re-run every package suite outside its own
// environment and dedupe list.
export default defineConfig({
  resolve: {
    // `conformance.test.mjs` reads some capabilities through a relative `src/**.ts` path and
    // others through a `@mountaya/*` specifier, and without this line those two spellings run
    // against two different artifacts: a workspace link resolves through `exports`, whose
    // `import` condition points at `dist/`. Nothing orders the root suite against a build
    // (the root gates run outside the task graph, and the `lint` project before
    // any build at all), so a specifier-shaped runner
    // would check whatever `dist/` happens to hold, and a mutation to the source it claims to
    // prove would leave it green. Every package's `exports` declares the `@mountaya/source`
    // condition for exactly this: it points the same subpath at `src/`.
    //
    // Every package config whose suite imports a sibling names the same condition, so the suite
    // sees a change to the sibling with no build between the two. Vite replaces its default
    // conditions with a list a config names, so the defaults follow the condition: without them a
    // dependency loses `module`, `development|production` and the platform's own condition.
    conditions: ["@mountaya/source", ...defaultClientConditions],
    // One copy of each, for the reason each package's own config gives: a suite resolving two
    // copies of zod reports `instanceof ZodError` false, and two of zustand gives a test its own
    // store while the code under test writes another. Neither fails with an error message.
    dedupe: ["@mountaya/client", "@mountaya/elements", "@mountaya/studio", "zod", "zustand"],
  },
  // Vitest resolves a test file's imports through the SSR pipeline, so the condition has to be
  // declared on both sides: `resolve` alone is the client graph, and a node suite would go on
  // reading `dist/`. The server side's defaults follow it, for the same reason.
  ssr: {
    resolve: {
      conditions: ["@mountaya/source", ...defaultServerConditions],
    },
  },
  test: {
    environment: "node",
    globals: false,
    // Two projects, cut by where a gate can run, for the reasons `scripts/check/gatePhases.mjs`
    // gives: `lint` reads the tree as it is written and runs in `npm run lint`, which the
    // pre-commit hook runs, and `test` reads what a build writes and runs in `npm test`, after
    // the task graph has built every package. Each `extends` this block, so the resolution above and the
    // hygiene below are stated once and hold for both. `include` is stated on each project
    // alone, because a merge joins lists: a pattern written here would reach both.
    projects: [
      {
        extends: true,
        test: {
          exclude: afterBuildIncludes(),
          include: ["scripts/**/*.test.mjs"],
          name: "lint",
        },
      },
      {
        extends: true,
        test: {
          include: afterBuildIncludes(),
          name: "test",
        },
      },
    ],
    // The flags and the module every vitest config loads, for the reasons
    // `scripts/check/vitest-hygiene.mjs` gives: a spy, a stubbed global or a stubbed variable lasts
    // one test, output on `console.error` or `console.warn` that a test did not declare fails
    // it, and so does a request that would leave the machine.
    restoreMocks: true,
    setupFiles: ["scripts/check/vitest-hygiene.mjs"],
    unstubEnvs: true,
    unstubGlobals: true,
  },
});
