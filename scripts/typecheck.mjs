#!/usr/bin/env node
// Type-checks the two programs of a package, each to its end.
//
//   node ../../scripts/typecheck.mjs
//
// A package compiles as two programs. `tsconfig.json` is the source a build ships.
// `tsconfig.test.json` is that source with its suites, the helpers they share and the
// configuration files at the package's root. Chained with `&&`, the second runs only where the
// first passes, so one error in the source hides every error of the suites. A checkout whose
// neighbour is not built is in that state for as long as it lasts: the source program reads a
// sibling through its `dist`, fails on a name the sibling's source has since published, and
// while it fails the suites are type-checked by nothing.
//
// So both programs run, in the order above, whatever the first one answers, and the exit code is
// non-zero where either failed. The compiler prints its diagnostics as it always does, and one
// line after them says which programs failed, since the two print the errors of the source
// they share and a reader has to know whether the second list holds more than the first.
//
// The compiler is the one the package installs, resolved from the package's own manifest, so a
// package that pins another TypeScript is checked by the one it pins. It is found through the
// manifest's `bin`, because TypeScript 7's `exports` publish no path to its executable.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process, { cwd, execPath } from "node:process";

import { isDirectRun } from "./lib/directRun.mjs";

/** The programs of a package, in the order they are checked: what ships, then what tests it. */
export const PROGRAMS = ["tsconfig.json", "tsconfig.test.json"];

/** The `typecheck` script of a package that runs this module, as its manifest writes it. */
export const TYPECHECK_SCRIPT = "node ../../scripts/typecheck.mjs";

/**
 * What is wrong with one `typecheck` script, as a sentence, or `undefined` for the script that
 * runs this module.
 *
 * Any other spelling is a fault, a chain of two compiler runs first among them: `&&` ends at the
 * first program that fails, and a script that names one program checks no suite at all.
 */
export const typecheckFaultOf = (script) =>
  script === TYPECHECK_SCRIPT
    ? undefined
    : `\`typecheck\` is \`${script}\`, which does not run each of ${PROGRAMS.join(" and ")} to ` +
      `its end. Write it as \`${TYPECHECK_SCRIPT}\``;

/**
 * Type-checks every program of the package at `directory` and answers each with whether it
 * passed, in the order of {@link PROGRAMS}. A program whose configuration is not on the disk
 * answers `missing: true` and is not compiled.
 *
 * @throws {Error} When the package installs no TypeScript to check it with.
 */
const typecheck = (directory) => {
  const manifest = createRequire(join(directory, "package.json")).resolve(
    "typescript/package.json",
  );
  const compiler = join(dirname(manifest), JSON.parse(readFileSync(manifest, "utf8")).bin.tsc);

  return PROGRAMS.map((project) => {
    if (!existsSync(join(directory, project))) {
      return { missing: true, passed: false, project };
    }

    const { status } = spawnSync(execPath, [compiler, "--noEmit", "--project", project], {
      cwd: directory,
      stdio: "inherit",
    });

    return { missing: false, passed: status === 0, project };
  });
};

/** The line a run ends on: how many programs were checked, and which did not pass. */
export const summaryOf = (results) => {
  const failed = results.filter(({ passed }) => !passed);
  const checked = `typecheck: ${results.length} programs checked`;

  return failed.length === 0
    ? checked
    : `${checked}, ${failed.length} failed (${failed
        .map(({ missing, project }) => (missing ? `${project} is not on the disk` : project))
        .join(", ")})`;
};

if (isDirectRun(import.meta.url)) {
  const results = typecheck(cwd());
  const passed = results.every((result) => result.passed);

  (passed ? console.log : console.error)(summaryOf(results));
  process.exitCode = passed ? 0 : 1;
}
