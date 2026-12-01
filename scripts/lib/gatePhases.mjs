/**
 * Where each root gate runs: at the commit, or after the build.
 *
 * Every `scripts/*.test.mjs` runs in one of two places. A gate that reads the tree as it is
 * written runs in `npm run lint`, through `lint:gates`, which the pre-commit hook runs as
 * `mise run ci:quick`, so a rule a change breaks stops the commit rather than the push. A gate
 * named below runs in `npm test`, through `test:scripts`, after the task graph has built every package,
 * because it reads something a build writes or a checkout CI never has. `npm run verify` and CI
 * run both.
 *
 * A gate runs at the commit unless it is named here, so a new one is read at the next commit by
 * default. One that needs a build and is not named reads whatever `dist/` the last build left, and
 * fails on a clone that never built; naming it here with its reason is the fix. A gate named here
 * that needs nothing only waits longer than it has to. `gate-phases.test.mjs` holds every entry to
 * a gate on disk and every gate to exactly one project of the root `vitest.config.mts`.
 */

/** The gates that wait for the build, each with the sentence that says what it reads. */
export const gatesAfterBuild = new Map([
  [
    "bundle-size.test.mjs",
    "It measures the file each entry point builds to, and runs the build itself when a `dist/` is missing.",
  ],
  [
    "declaration-graph.test.mjs",
    "It resolves each entry point's types through `exports` into the declarations a build writes.",
  ],
  [
    "declaration-needs.test.mjs",
    "It compiles the declaration files each package ships, which only a build writes.",
  ],
  [
    "external-effects.test.mjs",
    "It reads every file a build writes, and refuses a package with no `dist/`.",
  ],
  [
    "tarball.test.mjs",
    "It packs each package as npm would publish it, and an unbuilt package packs none of the files its `exports` name.",
  ],
  [
    "option-validation.test.mjs",
    "Its program of the elements reads the client's types through `exports`, so before a build it judges the client's last declarations rather than its source.",
  ],
  [
    "vendoring.test.mjs",
    "It reads the `../platform` checkout, which CI never has, so at a commit it would judge a twin no run after the push judges.",
  ],
]);

/** The include patterns of the gates that wait for the build, from the root of the repository. */
export const afterBuildIncludes = () =>
  [...gatesAfterBuild.keys()].map((name) => `scripts/${name}`);
