// The task graph: what a workspace's scripts wait for, what they read, and what they write.
//
// `gateTasks` answers the `run.tasks` of a package's `vite.config.ts`, one `gate:<script>` task for
// each script of its `package.json` the table below names. The task runs the script, so a command is
// written once, where a person runs it too. The prefix keeps the two apart: a task and a script may
// not share a name, and a root script that fans out to tasks of its own name runs each of them twice.
//
// **Every edge is written out.** Vite Task reads a package's workspace dependencies off the
// `workspace:` protocol, which npm does not have, so here `dependsOn: { from }` and the order of
// `-r` hold nothing, and say nothing about it. A task named whole is an edge, and one that names no
// task is an error. `scripts/check/run-gate.mjs` holds the plan to the edges stated here before it
// runs.
//
// **Every input is named.** The runner also watches what a task reads, and that alone would not do:
// what it watched is hashed once the task has ended, so a file saved while a gate runs would be
// recorded as the one it read, and a process it cannot watch leaves no trace. A glob is hashed
// before the task starts. What a task writes is stated for the same reason: a pass that is replayed
// restores the build it names and nothing else, never a source file a script may rewrite.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

/** The directories whose packages hold tasks, from the root. */
const GROUPS = ["packages"];

/**
 * The root files a package's scripts read. `scripts/check/gateTasks.test.mjs` derives the set from
 * the packages and fails this list where the two differ: one left out replays a pass after it
 * changed.
 */
export const ROOT_INPUTS = [
  "oxc.config.mjs",
  "scripts/check/gateTasks.mjs",
  "scripts/check/readme/check-readme-snippets.mjs",
  "scripts/check/readme/lib/consumerSnippets.mjs",
  "scripts/check/vitest-hygiene.mjs",
  "scripts/generate/generate-readme-exports.mjs",
  "scripts/generate/generate-readme-props.mjs",
  "scripts/lib/directRun.mjs",
  "scripts/lib/licenceFiles.mjs",
  "scripts/lib/moduleSubpaths.mjs",
  "scripts/lib/proseSources.mjs",
  "scripts/lib/publicSurface.mjs",
  "scripts/lint/rules.mjs",
  "scripts/pack/add-client-directive.mjs",
  "scripts/pack/checkedCompiler.cjs",
  "scripts/pack/compose-styles.mjs",
  "scripts/pack/packOptions.mjs",
  "scripts/pack/typecheck.mjs",
  "scripts/pack/typescriptApi.mjs",
  "tsconfig.base.json",
  "tsconfig.test.base.json",
];

/**
 * The scripts the graph runs. `after` names what each waits for: a script of its own package, or
 * of every package it depends on. `writes` is what a replayed pass restores.
 */
export const GATES = {
  attw: { after: { own: ["build"] } },
  build: { after: { dependencies: ["build"] }, writes: ["dist/**"] },
  lint: { after: { dependencies: ["build"] } },
  publint: { after: { own: ["build"] } },
  // Its own build, because a suite reads the package's `dist` too, and its dependencies' suites,
  // because one that builds empties a `dist` this one may be reading.
  test: { after: { dependencies: ["test"], own: ["build"] } },
  typecheck: { after: { dependencies: ["build"] } },
};

const read = (directory) => JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));

/** Every workspace that holds tasks, by name: its directory and its manifest. */
export const workspaces = (root = ROOT) =>
  new Map(
    GROUPS.flatMap((group) =>
      readdirSync(join(root, group))
        .map((name) => join(root, group, name))
        .filter((directory) => existsSync(join(directory, "package.json")))
        .map((directory) => {
          const manifest = read(directory);

          return [manifest.name, { directory, manifest }];
        }),
    ),
  );

/** The workspaces a manifest depends on, in any way, in order. */
export const dependenciesOf = (manifest, known) =>
  [
    ...new Set(
      ["dependencies", "devDependencies", "peerDependencies"].flatMap((field) =>
        Object.keys(manifest[field] ?? {}),
      ),
    ),
  ]
    .filter((name) => known.has(name))
    .sort();

/** A workspace's dependencies, and theirs. */
const reachedFrom = (name, known, seen = new Set()) => {
  for (const next of dependenciesOf(known.get(name).manifest, known)) {
    if (!seen.has(next)) {
      seen.add(next);
      reachedFrom(next, known, seen);
    }
  }

  return [...seen].sort();
};

/** The tasks one task waits for, each by its whole name. */
export const edgesOf = (name, script, known) => {
  const { manifest } = known.get(name);
  const { dependencies = [], own = [] } = GATES[script].after;
  const has = (owner, wanted) => known.get(owner).manifest.scripts?.[wanted] !== undefined;

  return [
    ...own.filter((wanted) => has(name, wanted)).map((wanted) => `${name}#gate:${wanted}`),
    ...dependenciesOf(manifest, known).flatMap((sibling) =>
      dependencies
        .filter((wanted) => has(sibling, wanted))
        .map((wanted) => `${sibling}#gate:${wanted}`),
    ),
  ];
};

/**
 * gateTasks answers the tasks of the package at `directory`, for its `run.tasks`.
 *
 * @param {string} directory The package's directory.
 */
export const gateTasks = (directory) => {
  const known = workspaces();
  const { name, scripts = {} } = read(directory);
  const siblings = reachedFrom(name, known).map((sibling) =>
    known.get(sibling).directory.slice(ROOT.length + 1),
  );
  const inRoot = (pattern) => ({ base: "workspace", pattern });

  return Object.fromEntries(
    Object.keys(GATES)
      .filter((script) => scripts[script] !== undefined)
      .map((script) => [
        `gate:${script}`,
        {
          cache: {
            // The Node a pass was earned on: the floor's is no evidence about the ceiling.
            env: ["GATE_NODE"],
            input: [
              { auto: true },
              ...["src/**", "test/**", "bench/**", "scripts/**", "*.json", "*.ts"],
              ...(script === "build" ? ["!src/**/*.test.ts", "!src/**/*.test.tsx"] : ["*.md"]),
              // The build's own output is what a suite, publint and attw read, and what a build
              // writes.
              ...(script === "build" ? ["!dist/**"] : ["dist/**"]),
              ...siblings.flatMap((sibling) => [
                inRoot(`${sibling}/src/**`),
                inRoot(`${sibling}/dist/**`),
                inRoot(`${sibling}/package.json`),
              ]),
              ...ROOT_INPUTS.map(inRoot),
              inRoot("package-lock.json"),
            ],
            output: GATES[script].writes ?? [],
            // What a terminal and a machine set, which changes how a run prints and not what it
            // answers: handed to the task, and no part of what it is cached under.
            untrackedEnv: ["FORCE_COLOR", "LC_ALL", "NO_COLOR", "TMPDIR"],
          },
          command: `npm run ${script}`,
          dependsOn: edgesOf(name, script, known),
        },
      ]),
  );
};
