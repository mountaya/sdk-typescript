/**
 * Every suite in this directory is run, by exactly one of its two projects.
 *
 * The projects are cut by globs: the node one takes `*.test.ts` outside `composition/`, the
 * other takes what `composition/` holds. A suite written where neither reaches, a `*.test.tsx`
 * beside the node suites, is collected by nobody, and a run that never collected a file is
 * green about it. So the files on disk are held against the files the runner itself lists for
 * this directory's configuration, which is the one answer that cannot drift from the globs.
 */

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { expect, test } from "vite-plus/test";

const HERE = import.meta.dirname;

/** The runner's own entry, which `vitest list` is asked through. */
const RUNNER = join(HERE, "..", "..", "node_modules", "vitest", "vitest.mjs");

/** Every suite under a directory, by its path from this one, slash-separated. */
const suitesUnder = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : suitesUnder(path);
    }

    return /\.test\.[cm]?tsx?$/.test(entry.name) ? [relative(HERE, path).split(sep).join("/")] : [];
  });

/**
 * What stands between the suites on disk and the suites the projects collect, as sentences:
 * a suite no project collects, and a suite more than one does.
 */
const collectionFaults = (
  onDisk: readonly string[],
  collected: readonly { readonly path: string; readonly project: string }[],
): string[] =>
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
const listedEntry = (entry: unknown): { path: string; project: string } => {
  if (
    typeof entry !== "object" ||
    entry === null ||
    !("file" in entry) ||
    typeof entry.file !== "string" ||
    !("projectName" in entry) ||
    typeof entry.projectName !== "string"
  ) {
    throw new Error(
      `vitest list printed an entry with no file or no project: ${JSON.stringify(entry)}`,
    );
  }

  return { path: relative(HERE, entry.file).split(sep).join("/"), project: entry.projectName };
};

test("the rule reads a suite no project collects, and one two projects do", () => {
  const collected = [
    { path: "client/retry.test.ts", project: "node" },
    { path: "composition/host.test.tsx", project: "composition" },
    { path: "composition/rules.test.ts", project: "composition" },
    { path: "composition/rules.test.ts", project: "node" },
  ];

  expect(
    collectionFaults(
      [
        "client/retry.test.ts",
        "composition/host.test.tsx",
        "composition/rules.test.ts",
        "elements/profile.test.tsx",
      ],
      collected,
    ),
  ).toEqual([
    "composition/rules.test.ts is collected by composition and node",
    "elements/profile.test.tsx is collected by no project: no include of vitest.config.mts matches it",
  ]);
  expect(collectionFaults(["client/retry.test.ts"], collected)).toEqual([]);
});

test("every suite under tests/consumer is collected by exactly one project", () => {
  const listed = spawnSync(
    process.execPath,
    [RUNNER, "list", "--root", HERE, "--filesOnly", "--json"],
    { encoding: "utf8" },
  );

  expect(listed.status, listed.stderr).toBe(0);

  const printed: unknown = JSON.parse(listed.stdout);

  if (!Array.isArray(printed)) {
    throw new Error("vitest list printed no list of files.");
  }

  const collected = printed.map(listedEntry);
  const onDisk = suitesUnder(HERE);

  // The walk's control, and the runner's: this suite is on disk and in the node project.
  expect(onDisk).toContain("collection.test.ts");
  expect(collected).toContainEqual({ path: "collection.test.ts", project: "node" });
  // Both projects collect something, so neither half of the directory is read as empty.
  expect(new Set(collected.map(({ project }) => project))).toEqual(
    new Set(["composition", "node"]),
  );

  expect(collectionFaults(onDisk, collected)).toEqual([]);
});
