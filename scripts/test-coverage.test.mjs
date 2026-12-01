import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import picomatch from "picomatch";
import { glob } from "tinyglobby";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";

import { coverageFor } from "./test-coverage.mjs";

/**
 * The scope `scripts/test-coverage.mjs` hands vitest, read the way vitest reads it.
 *
 * Vitest lists a package's files with `tinyglobby` from the package's root, then keeps a file
 * when `picomatch` matches its ABSOLUTE path against `coverage.include` with `contains: true` and
 * `coverage.exclude` as the ignore list. `contains` lets a pattern match anywhere in the path, so
 * a pattern written from the package's root also matches a file of the package outside `src/`
 * wherever a directory above the package is named `src`, as `~/go/src/…` is. The cases below
 * plant a package under such a directory and ask both questions vitest asks.
 */

/** A scratch directory named `src`, with a package inside it. */
let scratch = "";
let root = "";

/** Every module the planted package holds, as paths from its root. */
const PLANTED = [
  "src/rule.ts",
  "src/view.tsx",
  "src/rule.test.ts",
  "src/operations.gen.ts",
  "src/ambient.d.ts",
  "test/helper.ts",
  "scripts/generate.ts",
];

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "test-coverage-")));
  root = join(scratch, "src", "packages", "planted");

  for (const path of PLANTED) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "export const value = 1;\n");
  }
});

afterAll(() => {
  rmSync(scratch, { force: true, recursive: true });
});

/** Whether vitest counts the module at `path`, as `isIncluded` of its coverage provider asks. */
const counted = (coverage, path) =>
  picomatch.isMatch(join(root, path), coverage.include, {
    contains: true,
    dot: true,
    ignore: coverage.exclude,
  });

test("a package under a directory named src is measured over its own src alone", () => {
  const coverage = coverageFor(root, "planted");

  expect(PLANTED.filter((path) => counted(coverage, path))).toEqual([
    "src/rule.ts",
    "src/view.tsx",
  ]);
});

test("the untested modules vitest lists from the package's root are its own src alone", async () => {
  const coverage = coverageFor(root, "planted");
  const listed = await glob(coverage.include, {
    absolute: true,
    cwd: root,
    dot: true,
    ignore: coverage.exclude,
    onlyFiles: true,
  });

  expect(
    listed
      .filter((file) => picomatch.isMatch(file, coverage.include, { contains: true, dot: true }))
      .map((file) => file.slice(root.length + 1))
      .sort(),
  ).toEqual(["src/rule.ts", "src/view.tsx"]);
});
