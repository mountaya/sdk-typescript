import { describe, expect, it } from "vite-plus/test";

import { workspaces } from "./lib/gateTasks.mjs";
import {
  expectedTasks,
  plannedTasks,
  planProblems,
  runProblems,
  summaryTasks,
} from "./run-gate.mjs";

/**
 * The guard around the task runner, held on what it has to refuse.
 *
 * The runner's exit code says nothing about a task that never ran, so what a run is judged by is the
 * plan before it and the summary after it. Each way one of those can be wrong is planted here: the
 * guard is the one thing that would say so, and a guard that stopped looking passes everything.
 */

const EXPECTED = new Map([
  ["a#gate:build", []],
  ["b#gate:build", ["a#gate:build"]],
]);
const PLANNED = [...EXPECTED];
const edgesFor = (name) => EXPECTED.get(name) ?? [];

describe("a plan", () => {
  it("passes where it holds every task once, waiting for what it has to", () => {
    expect(planProblems(EXPECTED, PLANNED, edgesFor)).toEqual([]);
  });

  it("is refused where a task is missing, doubled or ordered otherwise", () => {
    expect(planProblems(EXPECTED, [PLANNED[0]], edgesFor)).toEqual([
      "b#gate:build is not in the plan",
    ]);
    expect(planProblems(EXPECTED, [...PLANNED, PLANNED[1]], edgesFor)).toEqual([
      "b#gate:build is planned twice",
    ]);
    expect(planProblems(EXPECTED, [PLANNED[0], ["b#gate:build", []]], edgesFor)).toEqual([
      "b#gate:build waits for nothing where it has to wait for a#gate:build",
    ]);
    expect(
      planProblems(EXPECTED, [["a#gate:build", ["b#gate:build"]], PLANNED[1]], edgesFor),
    ).toEqual(["a#gate:build waits for b#gate:build where it has to wait for nothing"]);
    // A plan that could not be read holds nothing, and every task is missing from it.
    expect(planProblems(EXPECTED, plannedTasks(undefined, String), edgesFor)).toHaveLength(2);
  });

  it("is read through the plans its steps hold", () => {
    const plan = {
      0: {
        dependsOn: [],
        name: "gate:build",
        package: "packages/a",
        steps: [
          {
            plan: {
              1: { dependsOn: ["packages/a#x"], name: "y", package: "packages/b", steps: [] },
            },
          },
        ],
      },
    };

    expect(plannedTasks(plan, (directory) => directory.replace("packages/", ""))).toEqual([
      ["a#gate:build", []],
      ["b#y", ["a#x"]],
    ]);
  });

  it("is expected to hold every package that has the script", () => {
    const known = workspaces();

    expect([...expectedTasks("build", known).keys()].sort()).toEqual(
      [...known.keys()].map((name) => `${name}#gate:build`).sort(),
    );
    expect(expectedTasks("build", known).get("@mountaya/client#gate:build")).toEqual([]);
    expect(expectedTasks("no-such-script", known).size).toBe(0);
  });
});

describe("a run", () => {
  const SUMMARY = [
    "Task Details:",
    "  [1] a#gate:build: ~/packages/a$ npm run build ✓ (exit code: 0)",
    "      → Cache disabled",
    "  [2] b#gate:build: ~/packages/b$ npm run build ✗ (exit code: 1)",
  ].join("\n");

  it("is read off its own summary", () => {
    expect(summaryTasks(SUMMARY)).toEqual([
      ["a#gate:build", true],
      ["b#gate:build", false],
    ]);
    // A task's own output that looks like one is indented as no summary line is.
    expect(summaryTasks("[1] a#gate:build: npm run build ✓")).toEqual([]);
  });

  it("passes where each task is reported once, as passed", () => {
    expect(
      runProblems(
        ["a#gate:build", "b#gate:build"],
        [
          ["a#gate:build", true],
          ["b#gate:build", true],
        ],
      ),
    ).toEqual([]);
  });

  it("is refused where a task failed, was not run, or was run twice", () => {
    expect(runProblems(["a#gate:build", "b#gate:build"], summaryTasks(SUMMARY))).toEqual([
      "b#gate:build failed",
    ]);
    expect(runProblems(["a#gate:build", "c#gate:build"], summaryTasks(SUMMARY))).toEqual([
      "c#gate:build was run 0 times",
    ]);
    expect(
      runProblems(
        ["a#gate:build"],
        [
          ["a#gate:build", true],
          ["a#gate:build", true],
        ],
      ),
    ).toEqual(["a#gate:build was run 2 times"]);
    // The runner's answer to a cache it could not read: nothing ran, and it answered 0.
    expect(runProblems(["a#gate:build"], summaryTasks(""))).toEqual([
      "a#gate:build was run 0 times",
    ]);
  });
});
