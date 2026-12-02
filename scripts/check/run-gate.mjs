#!/usr/bin/env node
// Runs one script in every workspace that has it, in the order the workspaces depend on each other,
// and fails unless each of them ran.
//
//   node scripts/check/run-gate.mjs build
//
// The task runner (`vp run`) answers with an exit code, and that code is not enough: a run that
// could not read its cache ends at once with nothing run and 0 (voidzero-dev/vite-plus#2636), a
// filter that matches nothing ends with 0 too, and a task that lost an edge runs in the wrong order
// and passes most of the time. So the answer is checked against what the manifests say it has to
// be, twice. Before the run, the plan has to hold every expected task once, waiting for exactly the
// tasks `scripts/check/gateTasks.mjs` states. After it, every one of them has to be in the run's
// own summary, once and passed.
//
// A pass may be replayed from the cache on a laptop. Under `CI`, or with `GATE_CACHE=off`, nothing is
// read from it and nothing is written.

import { spawn, spawnSync } from "node:child_process";
import { join } from "node:path";
import process, { argv, env, exit, stderr, stdout } from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";
import { edgesOf, GATES, workspaces } from "./gateTasks.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const VP = join(ROOT, "node_modules", ".bin", "vp");

/** How many tasks run at once: each build of the larger packages holds a compiler program. */
const CONCURRENCY = "4";

/** The tasks a script has to run: each by its whole name, with the tasks it waits for. */
export const expectedTasks = (script, known) =>
  new Map(
    [...known.keys()]
      .filter((name) => known.get(name).manifest.scripts?.[script] !== undefined)
      .map((name) => [`${name}#gate:${script}`, edgesOf(name, script, known)]),
  );

/** Every task a plan holds, nested plans included, as `[whole name, the tasks it waits for]`. */
export const plannedTasks = (plan, nameOf) =>
  Object.values(plan ?? {}).flatMap((task) => [
    [
      `${nameOf(task.package)}#${task.name}`,
      (task.dependsOn ?? []).map((id) => {
        const [directory, name] = id.split("#");

        return `${nameOf(directory)}#${name}`;
      }),
    ],
    ...task.steps.flatMap((step) => plannedTasks(step.plan, nameOf)),
  ]);

/**
 * What is wrong with a plan, one sentence each: a task it misses, holds twice or orders otherwise.
 *
 * @param expected The tasks the script has to run, each with the tasks it waits for.
 * @param planned The tasks the plan holds, as {@link plannedTasks} answers them.
 * @param edgesFor The tasks any task of the graph waits for, for the ones the plan adds before it.
 */
export const planProblems = (expected, planned, edgesFor) => {
  const times = new Map();
  for (const [name] of planned) {
    times.set(name, (times.get(name) ?? 0) + 1);
  }
  const sorted = (names) => names.toSorted().join(", ");

  return [
    ...[...expected.keys()]
      .filter((name) => !times.has(name))
      .map((name) => `${name} is not in the plan`),
    ...[...times].filter(([, count]) => count > 1).map(([name]) => `${name} is planned twice`),
    ...planned
      .map(([name, edges]) => [name, edges, edgesFor(name)])
      .filter(([, edges, stated]) => sorted(edges) !== sorted(stated))
      .map(
        ([name, edges, stated]) =>
          `${name} waits for ${sorted(edges) || "nothing"} where it has to wait for ${
            sorted(stated) || "nothing"
          }`,
      ),
  ];
};

/** What the summary of a run says of each task: its whole name, and whether it passed. */
export const summaryTasks = (output) =>
  [...output.matchAll(/^\s+\[\d+\] (\S+?): .* (✓|✗)(?: .*)?$/gmu)].map(([, name, mark]) => [
    name,
    mark === "✓",
  ]);

/** What is wrong with a run, one sentence each: a task it did not report once, as passed. */
export const runProblems = (wanted, reported) =>
  wanted.flatMap((name) => {
    const found = reported.filter(([task]) => task === name);
    if (found.length !== 1) {
      return [`${name} was run ${found.length} times`];
    }

    return found[0][1] ? [] : [`${name} failed`];
  });

const run = async (script) => {
  if (GATES[script] === undefined) {
    throw new Error(`no task graph for ${script}: one of ${Object.keys(GATES).join(", ")}`);
  }

  const known = workspaces();
  const expected = expectedTasks(script, known);
  const nameOf = (directory) =>
    [...known].find(([, entry]) => entry.directory === join(ROOT, directory))?.[0] ?? directory;
  const edgesFor = (task) => {
    const [name, wanted] = task.split("#gate:");

    return known.has(name) && GATES[wanted] !== undefined ? edgesOf(name, wanted, known) : [];
  };
  const environment = {
    ...env,
    // A cached task is handed FORCE_COLOR=1 where nothing states one, and an uncached one is not: a
    // suite that reads a child's output by its text would read colour codes in one and not the other.
    FORCE_COLOR: env.FORCE_COLOR ?? "0",
    GATE_NODE: process.versions.node,
  };
  const uncached = env.CI !== undefined || env.GATE_CACHE === "off";
  const args = [
    "run",
    ...[...expected.keys()].flatMap((name) => ["--filter", name.split("#")[0]]),
    "--fail-if-no-match",
    "--concurrency-limit",
    CONCURRENCY,
    ...(uncached ? ["--no-cache"] : []),
  ];

  const planned = spawnSync(VP, [...args, "--dry-run", "--json", `gate:${script}`], {
    cwd: ROOT,
    encoding: "utf8",
    env: environment,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (planned.status !== 0) {
    throw new Error(`the run could not be planned:\n${planned.stderr}${planned.stdout}`);
  }
  const tasks = plannedTasks(JSON.parse(planned.stdout).plan, nameOf);
  const misplanned = planProblems(expected, tasks, edgesFor);
  if (misplanned.length > 0) {
    throw new Error(`the plan is not the one the manifests give:\n  ${misplanned.join("\n  ")}`);
  }

  let output = "";
  const child = spawn(VP, [...args, "-v", `gate:${script}`], {
    cwd: ROOT,
    env: environment,
    stdio: ["inherit", "pipe", "pipe"],
  });
  for (const [stream, sink] of [
    [child.stdout, stdout],
    [child.stderr, stderr],
  ]) {
    stream.setEncoding("utf8");
    stream.on("data", (text) => {
      output += text;
      sink.write(text);
    });
  }
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  const status = await new Promise((settle) => {
    child.on("close", (code, signal) => settle(signal === null ? code : 1));
  });

  // oxlint-disable-next-line no-control-regex -- a colour code starts with one.
  const plain = output.replace(/\u001B\[[0-9;]*m/g, "");
  const problems = runProblems(
    tasks.map(([name]) => name),
    summaryTasks(plain),
  );
  if (status !== 0 || problems.length > 0) {
    throw new Error(
      `${status === 0 ? "the runner answered 0, and" : `the runner answered ${status}:`}\n  ${
        problems.join("\n  ") || "every task is reported as passed"
      }`,
    );
  }
};

if (isDirectRun(import.meta.url)) {
  run(argv[2]).catch((error) => {
    stderr.write(`run-gate ${argv[2] ?? ""}: ${error.message}\n`);
    exit(1);
  });
}
