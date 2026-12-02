#!/usr/bin/env node
/**
 * Measures what each package's own suite covers of that package's source, and reports it.
 *
 *   mise run test:coverage   (or npm run test:coverage)
 *
 * Every package runs its own suite through its own `vite.config.ts`, with coverage added from
 * here rather than written into every package's config: the scope is one decision, and a config
 * that restated it could drift from the others without anything noticing. The scope is `src/**`
 * minus what a number there would misreport:
 *
 * - `*.gen.ts`, because the contract writes it and a port generates its own;
 * - `*.test.*`, because a suite covering itself is not coverage;
 * - a barrel, because it runs nothing of its own: an index module whose every top-level
 *   statement is an import, a re-export, a type or an ambient declaration. Which modules those
 *   are is read from each one's statements rather than from its name, so an entry module that
 *   declares something (`@mountaya/client`'s root declares the `Mountaya` class) is counted like
 *   any other file;
 * - `*.d.ts`, because a declaration has no runtime to cover.
 *
 * `testing/` stays in: it ships, and a consumer runs it.
 *
 * Only a package's own suite counts toward its number. A suite in another package reaches this
 * one through its `exports`, which resolve to `dist/`, so nothing it runs is attributed here; and
 * a rule covered only from outside is a rule whose package does not test it, which is the thing
 * the number is for.
 *
 * Each package writes a text summary and a JSON summary under the repository's own coverage
 * directory, one directory per package (ignored by git), and the run ends with one table across
 * packages. It reports and never fails on a number: thresholds are a decision about each package,
 * and this script measures before anyone makes it. It exits non-zero when a suite fails, because a
 * number measured over a failing suite describes code that did not run the way its tests say.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { startVitest } from "vite-plus/test/node";

import { isDirectRun } from "../lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..", "..");
const PACKAGES = join(ROOT, "packages");

/** The packages with a source tree and a suite, derived from the workspace rather than listed. */
const packageNames = () =>
  readdirSync(PACKAGES)
    .filter(
      (name) =>
        existsSync(join(PACKAGES, name, "src")) &&
        existsSync(join(PACKAGES, name, "vite.config.ts")),
    )
    .sort();

/** A barrel's name. Only a module by this name is read for whether it runs anything. */
const INDEX_MODULE = /^index\.tsx?$/;

/** Every module named like a barrel under a directory. */
const indexModules = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return indexModules(path);
    }

    return INDEX_MODULE.test(entry.name) ? [path] : [];
  });

/**
 * Whether a module runs nothing of its own: every top-level statement is an import, a re-export,
 * a type, or a declaration marked `declare`. An import still runs what it imports, and that
 * module is measured where it lives.
 */
const runsNothing = (file) =>
  ts
    .createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      false,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    )
    .statements.every(
      (statement) =>
        ts.isImportDeclaration(statement) ||
        ts.isExportDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        (ts.canHaveModifiers(statement) &&
          (ts.getModifiers(statement) ?? []).some(
            (modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword,
          )),
    );

/** A package's barrels, as paths from its root. */
const barrelsOf = (root) =>
  indexModules(join(root, "src"))
    .filter(runsNothing)
    .map((file) => relative(root, file))
    .sort();

/**
 * A pattern written from a package's root, as the absolute pattern vitest reads.
 *
 * Vitest matches `coverage.include` and `coverage.exclude` against a module's absolute path and
 * lets a pattern match anywhere in it, so `src/**` written bare also matches a module of the
 * package outside `src/` wherever a directory above the package is named `src` (a checkout under
 * `~/go/src/`). Anchored at the root, a pattern matches the package's own `src/` alone, on every
 * machine.
 */
const anchored = (root, pattern) => join(root, pattern).split(sep).join("/");

/**
 * The coverage one package is measured with: the package at `root`, its reports under `name`.
 */
export const coverageFor = (root, name) => ({
  clean: true,
  enabled: true,
  exclude: ["src/**/*.gen.ts", "src/**/*.test.{ts,tsx}", "src/**/*.d.ts", ...barrelsOf(root)].map(
    (pattern) => anchored(root, pattern),
  ),
  include: [anchored(root, "src/**/*.{ts,tsx}")],
  provider: "v8",
  reportOnFailure: true,
  reporter: [
    ["text-summary"],
    ["text-summary", { file: "coverage-summary.txt" }],
    ["json-summary", { file: "coverage-summary.json" }],
  ],
  reportsDirectory: join(ROOT, "coverage", name),
});

/** Runs one package's suite under coverage, and says whether every test passed. */
const measure = async (name) => {
  const root = join(PACKAGES, name);

  console.log(`\ntest-coverage: @mountaya/${name}`);

  const vitest = await startVitest("test", [], {
    config: join(root, "vite.config.ts"),
    coverage: coverageFor(root, name),
    root,
    run: true,
    watch: false,
  });

  const { state } = vitest;
  const passed =
    state.getCountOfFailedTests() === 0 &&
    state.getFailedFilepaths().length === 0 &&
    state.getUnhandledErrors().length === 0;
  await vitest.close();

  return passed;
};

/** The totals the closing table reports, in its column order. */
const METRICS = ["lines", "branches", "functions", "statements"];

/** One row of the closing table: a name, then one right-aligned cell per metric. */
const row = (name, cells) => [name.padEnd(16), ...cells.map((cell) => cell.padStart(12))].join("");

/** A package's row: its totals as percentages, from the summary its run wrote. */
const rowOf = (name) => {
  const summary = join(ROOT, "coverage", name, "coverage-summary.json");

  if (!existsSync(summary)) {
    return `${name.padEnd(16)}(no summary written)`;
  }

  const { total } = JSON.parse(readFileSync(summary, "utf8"));

  return row(
    name,
    METRICS.map((metric) => total[metric].pct.toFixed(2)),
  );
};

/** Measures every package in turn, then prints the table and says which suite failed. */
const main = async () => {
  const names = packageNames();
  const failed = [];

  for (const name of names) {
    if (!(await measure(name))) {
      failed.push(name);
    }
  }

  console.log(
    [
      "",
      "test-coverage: src/** minus *.gen.ts, tests, barrels and declarations; package-local suites",
      row("package", METRICS),
      ...names.map(rowOf),
    ].join("\n"),
  );

  if (failed.length > 0) {
    console.error(
      `test-coverage: a suite failed in ${failed.join(", ")}, so its numbers describe code that ` +
        "did not run the way its tests say.",
    );
    process.exitCode = 1;
  }
};

if (isDirectRun(import.meta.url)) {
  await main();
}
