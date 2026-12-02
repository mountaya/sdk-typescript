import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { gatesAfterBuild } from "./gatePhases.mjs";

/**
 * Every root gate runs, by exactly one of the two projects of the root `vitest.config.mts`.
 *
 * The projects are cut by `scripts/check/gatePhases.mjs`: `lint` takes every gate it does not name
 * and runs at the commit, `test` takes the ones it names and runs after the build. A gate neither
 * project collects is run by nobody, and a run that never collected a file is green about it; a
 * gate both collect runs twice and, worse, at a commit it cannot judge. So the files on disk are
 * held against the files the runner itself lists for the root configuration, which is the one
 * answer that cannot drift from the patterns, as `tests/consumer/collection.test.ts` does for its
 * own two projects.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/** The runner's own entry, which `vitest list` is asked through. */
const RUNNER = join(ROOT, "node_modules", "vitest", "vitest.mjs");

/** Every root gate under a directory, by its path from the repository root, slash-separated. */
const gatesUnder = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : gatesUnder(path);
    }

    return entry.name.endsWith(".test.mjs") ? [relative(ROOT, path).split(sep).join("/")] : [];
  });

/**
 * What stands between the gates on disk and the gates the projects collect, as sentences: a gate
 * no project collects, and a gate more than one does.
 */
const collectionFaults = (onDisk, collected) =>
  onDisk.flatMap((path) => {
    const projects = collected.filter((entry) => entry.path === path).map(({ project }) => project);

    if (projects.length === 1) {
      return [];
    }

    return projects.length === 0
      ? [`${path} is collected by no project: no include of vitest.config.mts matches it`]
      : [`${path} is collected by ${projects.join(" and ")}`];
  });

/** One entry of `vitest list --filesOnly --json`, narrowed from what the runner printed. */
const listedEntry = (entry) => {
  if (typeof entry?.file !== "string" || typeof entry?.projectName !== "string") {
    throw new Error(
      `vitest list printed an entry with no file or no project: ${JSON.stringify(entry)}`,
    );
  }

  return { path: relative(ROOT, entry.file).split(sep).join("/"), project: entry.projectName };
};

describe("the two projects of the root gates", () => {
  it("read a gate no project collects, and one two projects do", () => {
    const collected = [
      { path: "scripts/a.test.mjs", project: "lint" },
      { path: "scripts/b.test.mjs", project: "lint" },
      { path: "scripts/b.test.mjs", project: "test" },
    ];

    expect(
      collectionFaults(
        ["scripts/a.test.mjs", "scripts/b.test.mjs", "scripts/lib/c.test.mjs"],
        collected,
      ),
    ).toEqual([
      "scripts/b.test.mjs is collected by lint and test",
      "scripts/lib/c.test.mjs is collected by no project: no include of vitest.config.mts matches it",
    ]);
    expect(collectionFaults(["scripts/a.test.mjs"], collected)).toEqual([]);
  });

  it("collect every gate under scripts exactly once, the ones the build list names in test", () => {
    const listed = spawnSync(
      process.execPath,
      [RUNNER, "list", "--root", ROOT, "--filesOnly", "--json"],
      { encoding: "utf8" },
    );

    expect(listed.status, listed.stderr).toBe(0);

    const printed = JSON.parse(listed.stdout);

    if (!Array.isArray(printed)) {
      throw new Error("vitest list printed no list of files.");
    }

    const collected = printed.map(listedEntry);
    const onDisk = gatesUnder(join(ROOT, "scripts"));

    // The walk's control, and the runner's: this gate is on disk and runs at the commit.
    expect(onDisk).toContain("scripts/check/gatePhases.test.mjs");
    expect(collected).toContainEqual({
      path: "scripts/check/gatePhases.test.mjs",
      project: "lint",
    });
    expect(collectionFaults(onDisk, collected)).toEqual([]);

    // The build list is the whole of the test project, so a name it holds is never left at the
    // commit and a gate it does not hold never waits for the build.
    expect(
      collected
        .filter(({ project }) => project === "test")
        .map(({ path }) => path)
        .sort(),
    ).toEqual([...gatesAfterBuild.keys()].map((name) => `scripts/${name}`).sort());
  });
});

describe("the build list", () => {
  it("names gates that exist, each with the sentence that says what it reads", () => {
    expect(gatesAfterBuild.size).toBeGreaterThan(0);

    for (const [name, reason] of gatesAfterBuild) {
      expect(existsSync(join(ROOT, "scripts", name)), `${name} is not a gate on disk`).toBe(true);
      expect(reason, `${name}'s reason is not a sentence`).toMatch(/^[A-Z].*\.$/);
    }
  });
});
