#!/usr/bin/env node
/**
 * Every gate this repository holds a change to.
 *
 * Depot CI runs it on every push, through `mise run ci` (`.depot/workflows/ci.yml`), and a person
 * runs it the same way before a push to learn the answer first. A commit runs the cheaper half:
 * the pre-commit hook's `mise run ci:quick` is the rendered files' check (`mise run agents:check`)
 * and `npm run lint`, which takes every root gate that needs no build
 * (`scripts/check/gatePhases.mjs`), so a rule a change breaks in source stops the commit rather
 * than the run after the push. It is a different command from `npm ci`, which is
 * npm's clean install and the first step below.
 *
 * ## The steps, in the order a failure is cheapest to read
 *
 * 1. **`npm ci`**: the lockfile, installed as written into an empty `node_modules`. A tree that
 *    still holds a package the manifests dropped builds with a dependency nobody declares, and a
 *    lockfile out of step with a manifest fails here rather than on a contributor's next install.
 * 2. **`npm run verify`**: lint, test, build, publint and attw across every package, in the order
 *    `AGENTS.md` gives. The task graph follows the dependencies, so a package
 *    always type-checks against a fresh build of what it consumes.
 * 3. **`npm run lint:examples`, then `npm run build:examples`**: whether a real application can
 *    build the packages, a bundler rather than `tsc` doing the resolving. A chunk missing its
 *    `"use client"`, or a stylesheet that resolves to nothing, compiles and fails here.
 * 4. **`npm run test:install`**, on the ceiling only: the packages installed from each README's
 *    install line into a clean directory outside the workspace. It reaches the npm registry, so
 *    it can fail on a release this repository did not make, and that failure is the finding.
 *
 * Whether the renderer actually draws is not here: `npm run test:browser` drives Playwright, and
 * `mise run ci:browser` runs it, which CI does on every push as a job of its own beside this run,
 * because `happy-dom` has no GL context, so a map that paints nothing passes every step above. A
 * release needs CI green on its commit, that job included.
 *
 * The last one runs on one Node version because it asks npm and a bundler, neither of which a
 * second Node version answers differently; `scripts/check/consumer-install.test.mjs` holds the
 * install matrix's coverage in `verify`, on every version.
 *
 * ## The Node versions
 *
 * Two, each read where it is already written. The floor is the root manifest's `engines.node`,
 * which `scripts/check/packaging/packaging.test.mjs` holds every package's `engines.node` to, so
 * the floor a consumer is promised is the Node a run proves. The ceiling is the Node `mise.toml`
 * pins, the one this repository is developed on and a release is built on. The manifest is JSON and
 * holds no comment, so the reasons are here.
 *
 * The floor is the oldest Node in long-term support, not the newest release. These are browser,
 * React Native and worker libraries: nothing they import needs a current runtime, and a higher
 * floor refuses every consumer who runs an older one for a reason that is not in the source. Its
 * release within that line is the first that runs a TypeScript file with no flag, 22.18: the Node
 * examples' `dev` script and the client's README run `node src/main.ts`, which fails on an earlier
 * 22 with `ERR_UNKNOWN_FILE_EXTENSION`, and `scripts/check/ci.test.mjs` holds the floor to it. The
 * toolchain the run starts installs asks for less (Vite and its React plugin 22.12, the graph
 * sequencer Changesets installs 22.13).
 * The ceiling stays current, because it answers a different question: the floor is what a
 * consumer may run, and the ceiling is what this repository is developed on. Moving the floor is
 * the root's `engines.node`, each package's, and the `ci` task of `mise.toml`, three edits the
 * packaging gate names.
 *
 * A run proves the version it is started on and no other, so it refuses a Node that is neither
 * end: a pass there is evidence about neither. `mise run ci` runs it once on each end, the floor
 * first through `mise exec node@<floor>` and then the ceiling, and is what CI runs on every push.
 * The task writes the floor a second time because a task that read it from the manifest would need
 * a template mise asks to trust, and the packaging gate holds that copy to `engines.node`.
 * `npm run ci` alone is one run, on the Node it is started on.
 *
 * ## What every step runs under
 *
 * - `CI=true`. `scripts/check/contract/contract-checkout.test.mjs` and
 *   `scripts/check/contract/conformance.test.mjs` tolerate a missing `../schemas` checkout in an
 *   ordinary run and refuse it under `CI`, since a missing checkout there means a gate that never
 *   ran, and `scripts/check/readme/skill-snippets.test.mjs` does the same with the `../ai` checkout
 *   whose skills it compiles. Playwright reads it too: `.only` fails the run, a failed test retries
 *   once with a trace, and the report is written as HTML.
 * - `GATE_CACHE=off`. Every task runs, and none is answered from an earlier pass
 *   (`scripts/check/run-gate.mjs`). `CI=true` says the same; stated, a run reads it on its face.
 * - `NEXT_TELEMETRY_DISABLED=1`, which the install runner and the Next example set as well, stated
 *   here so the run says so on its face.
 *
 * The contract and the skills are checked before anything runs, because `verify` reaches them
 * minutes in.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isDirectRun } from "../lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

/** The sibling checkout the contract gates read, beside this repository rather than in it. */
const SCHEMAS = join(ROOT, "..", "schemas");

/** The sibling checkout the skill snippet gate reads: Mountaya's product skills. */
const SKILLS = join(ROOT, "..", "ai", "skills");

/**
 * The steps of a run, in order. `ceiling` marks one that runs on the ceiling alone.
 * `report` names what a failed step leaves behind to read.
 */
export const STEPS = [
  { command: ["npm", "ci"], label: "npm ci" },
  { command: ["npm", "run", "verify"], label: "npm run verify" },
  { command: ["npm", "run", "lint:examples"], label: "npm run lint:examples" },
  { command: ["npm", "run", "build:examples"], label: "npm run build:examples" },
  { ceiling: true, command: ["npm", "run", "test:install"], label: "npm run test:install" },
];

/** The variables every step runs under, over the caller's own. */
export const ENVIRONMENT = {
  CI: "true",
  GATE_CACHE: "off",
  NEXT_TELEMETRY_DISABLED: "1",
};

/**
 * nodeFloorOf answers the Node floor a manifest states: the release its `engines.node` names as
 * `>=MAJOR.MINOR.PATCH`, or `undefined` where it states none in that form. A floor written any
 * other way (a caret, a major alone, a union of ranges) names no release a run can be started on,
 * so it reads as no floor rather than being guessed at.
 */
export const nodeFloorOf = (manifest) => {
  const range = manifest?.engines?.node;

  return typeof range === "string" ? /^>=(\d+\.\d+\.\d+)$/.exec(range)?.[1] : undefined;
};

/**
 * The text of the table of a `mise.toml` that `header` opens, from the line after the header to
 * the next one, or `""` where the file has no such table. The file is small and this repository
 * carries no TOML reader, so a table is found by its shape.
 */
const tableOf = (miseToml, header) => {
  const opening = header.replace(/[.[\]"]/g, "\\$&");

  return (
    new RegExp(`^${opening}\\n([\\s\\S]*?)(?=^\\[|(?![\\s\\S]))`, "m").exec(miseToml ?? "")?.[1] ??
    ""
  );
};

/**
 * nodePinOf answers the Node version a `mise.toml` pins, from the file's text: the release a plain
 * `node = "MAJOR.MINOR.PATCH"` line under `[tools]` names, or `undefined` where none does. A pin
 * written any other way (a range, a major alone, an inline table) reads as no pin rather than
 * being guessed at.
 */
export const nodePinOf = (miseToml) =>
  /^node = "(\d+\.\d+\.\d+)"$/m.exec(tableOf(miseToml, "[tools]"))?.[1];

/**
 * ciTaskNodesOf answers every Node a `mise.toml`'s `ci` task starts a run on by name, in the order
 * its lines name them: each `node@<version>` of the `[tasks.ci]` table, as written. The run on the
 * pin names no version, so a task that runs there alone answers none.
 */
export const ciTaskNodesOf = (miseToml) =>
  [...tableOf(miseToml, "[tasks.ci]").matchAll(/\bnode@([^\s'"]+)/g)].map((match) => match[1]);

/**
 * planFor answers what a run does on the Node version `node`, given the root manifest, the Node
 * `mise.toml` pins (`pinnedNode`, `undefined` where it pins none), what the sibling contract
 * checkout is missing and whether the sibling skills checkout is: `{ refusal }` with the fix
 * named, or `{ leg, others, steps }` where `leg` says which end the version is and `others` the
 * end still to run.
 */
export const planFor = ({ contractMissing, manifest, node, pinnedNode, skillsMissing = false }) => {
  const floor = nodeFloorOf(manifest);

  if (floor === undefined) {
    return {
      refusal: [
        "The root manifest's `engines.node` states no exact floor, so no release of Node proves the",
        "range the packages publish.",
        "",
        '  Fix: write it as ">=major.minor.patch", the oldest Node the packages support.',
      ].join("\n"),
    };
  }

  if (pinnedNode === undefined) {
    return {
      refusal: [
        "`mise.toml` pins no exact Node under `[tools]`, so nothing names the ceiling a run proves",
        "the packages on.",
        "",
        '  Fix: pin `node = "major.minor.patch"` there, the Node this repository is developed on.',
      ].join("\n"),
    };
  }

  if (floor.localeCompare(pinnedNode, undefined, { numeric: true }) > 0) {
    return {
      refusal: [
        `The floor \`engines.node\` states (${floor}) is above the Node \`mise.toml\` pins`,
        `(${pinnedNode}), so the packages would publish a range this repository is not developed in.`,
        "",
        "  Fix: lower the floor or raise the pin, then re-run.",
      ].join("\n"),
    };
  }

  const versions = [...new Set([floor, pinnedNode])];

  if (!versions.includes(node)) {
    return {
      refusal: [
        `Node ${node} is not a version this repository runs on (${versions.join(", ")}), so a`,
        "pass here would prove neither end of the range the packages publish.",
        "",
        "  Fix: run `mise run ci`, which runs each of them, or run the floor alone with",
        `       \`mise exec node@${floor} -- npm run ci\`.`,
      ].join("\n"),
    };
  }

  if (contractMissing.length > 0) {
    return {
      refusal: [
        "The contract checkout beside this repository is missing what the contract gates read:",
        "",
        ...contractMissing.map((path) => `    ../schemas/${path}`),
        "",
        "  Fix: clone the `schemas` repository beside this one, at the commit you mean to check",
        "       against, and re-run.",
      ].join("\n"),
    };
  }

  if (skillsMissing) {
    return {
      refusal: [
        "The skills checkout beside this repository is missing what the skill snippet gate reads:",
        "",
        "    ../ai/skills",
        "",
        "  Fix: clone the `ai` repository beside this one and re-run.",
      ].join("\n"),
    };
  }

  const leg = versions.length === 1 ? "floor and ceiling" : node === floor ? "floor" : "ceiling";

  return {
    leg,
    others: versions.filter((version) => version !== node),
    steps: STEPS.filter((step) => step.ceiling !== true || node === pinnedNode),
  };
};

/** The paths of the contract checkout the gates read that are absent. */
const contractMissingAt = (schemas) =>
  ["VERSION", join("sdk", "registry.yaml")].filter((path) => !existsSync(join(schemas, path)));

if (isDirectRun(import.meta.url)) {
  const mise = join(ROOT, "mise.toml");
  const plan = planFor({
    contractMissing: contractMissingAt(SCHEMAS),
    manifest: JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")),
    node: process.versions.node,
    pinnedNode: existsSync(mise) ? nodePinOf(readFileSync(mise, "utf8")) : undefined,
    skillsMissing: !existsSync(SKILLS),
  });

  if (plan.refusal !== undefined) {
    process.stderr.write(`\nci: refusing to run.\n\n${plan.refusal}\n\n`);
    process.exit(1);
  }

  const contract = readFileSync(join(SCHEMAS, "VERSION"), "utf8").trim();

  process.stdout.write(
    `ci: Node ${process.versions.node}, the ${plan.leg}, against the contract at ${contract}.\n`,
  );

  for (const [index, step] of plan.steps.entries()) {
    process.stdout.write(`\nci: [${index + 1}/${plan.steps.length}] ${step.label}\n\n`);

    const [command, ...args] = step.command;
    const run = spawnSync(command, args, {
      cwd: ROOT,
      env: { ...process.env, ...ENVIRONMENT },
      stdio: "inherit",
    });

    if (run.status !== 0) {
      const reason = run.error?.message ?? `exit ${run.status ?? run.signal}`;

      process.stderr.write(
        `\nci: failed at ${step.label} (${reason}).${step.report === undefined ? "" : `\n    ${step.report}`}\n`,
      );
      process.exit(run.status === null || run.status === 0 ? 1 : run.status);
    }
  }

  process.stdout.write(
    `\nci: passed on Node ${process.versions.node}.${
      plan.others.length === 0
        ? "\n"
        : ` \`mise run ci\` runs it on ${plan.others.join(" and ")} too.\n`
    }`,
  );
}
