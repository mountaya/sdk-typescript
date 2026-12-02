import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";

import { afterAll, expect, test } from "vite-plus/test";

/**
 * `tests/consumer/composition` is for the wiring no package can hold, and for nothing else.
 *
 * It is the only directory here that mounts React, so it is the only one with a gravitational
 * pull: a component test is easier to write against a mounted host than against the package
 * that ships the component, and every one written here is a test that has left the package it
 * belongs to. What makes that expensive rather than untidy is where the coverage then lives —
 * a `studio-react` component proved in `tests/consumer` is a component whose own package
 * reports it as uncovered, and whose suite a reader of that package will not find.
 *
 * The rule is therefore a PROPERTY rather than a request: a suite here must reach at least two
 * `@mountaya/*` packages. A test that names one is a test that package could have written, and
 * the directory's whole justification is the composition each package's own `boundary.test.ts`
 * forbids it from assembling.
 *
 * It is a root gate for the reason `lint:naming` is: the subject spans packages, so no package
 * can run it. And it reads the imports rather than a list, so a suite added tomorrow is covered
 * the moment it exists.
 */

const COMPOSITION = join(import.meta.dirname, "..", "..", "..", "tests", "consumer", "composition");

/**
 * Every suite under a directory, at any depth, in either syntax a suite is written in. A
 * directory that does not exist holds none, which the walk's control below reads as a failure
 * for the composition directory itself.
 */
const suitesUnder = (directory) =>
  existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);

        if (entry.isDirectory()) {
          return entry.name === "node_modules" ? [] : suitesUnder(path);
        }

        return /\.test\.[cm]?tsx?$/.test(entry.name) ? [path] : [];
      })
    : [];

/**
 * The `@mountaya/*` packages a file imports, by package rather than by specifier.
 *
 * `@mountaya/studio` and `@mountaya/studio/seams` are ONE package: the subpath is an entry
 * point, and a suite reaching two entries of one package is still a suite one package could
 * have written. Collapsing them here is what keeps the rule about composition rather than about
 * how many import lines a file has.
 */
const packagesImported = (source) => {
  const found = new Set();

  for (const match of source.matchAll(/from\s+"(@mountaya\/[^"]+)"/g)) {
    const specifier = match[1];
    const [scope, name] = specifier.split("/");

    found.add(`${scope}/${name}`);
  }

  return found;
};

/**
 * The packages each suite under a directory reaches, keyed by the suite's path from that
 * directory, slash-separated.
 */
const reachedUnder = (directory) =>
  Object.fromEntries(
    suitesUnder(directory)
      .sort()
      .map((path) => [
        relative(directory, path).split(sep).join("/"),
        [...packagesImported(readFileSync(path, "utf8"))].sort(),
      ]),
  );

/** The planted trees of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("the walk reads a suite at any depth, and nothing where the directory is not there", () => {
  const root = mkdtempSync(join(tmpdir(), "cross-package-suites-"));
  planted.push(root);

  for (const [path, text] of Object.entries({
    "dialogs/rename.test.tsx": 'import { RenameDialog } from "@mountaya/studio-react";\n',
    "hostSeams.test.tsx":
      'import { ToolBus } from "@mountaya/studio";\n' +
      'import { inertStudioLinks } from "@mountaya/studio/seams";\n' +
      'import { MountayaStudioHost } from "@mountaya/studio-react";\n',
    "node_modules/planted/index.test.ts": 'import { x } from "@mountaya/client";\n',
    "plain.test.ts": 'import { Mountaya } from "@mountaya/client";\n',
    "support/render.tsx": 'import { MountayaStudioHost } from "@mountaya/studio-react";\n',
  })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  // The positive control: a nested suite and a `.ts` one are read, each by the packages it
  // reaches, two entries of one package counting once. A helper is no suite.
  expect(reachedUnder(root)).toEqual({
    "dialogs/rename.test.tsx": ["@mountaya/studio-react"],
    "hostSeams.test.tsx": ["@mountaya/studio", "@mountaya/studio-react"],
    "plain.test.ts": ["@mountaya/client"],
  });

  expect(reachedUnder(join(root, "renamed-away"))).toEqual({});
});

test("every composition suite reaches at least two @mountaya packages", () => {
  const reached = reachedUnder(COMPOSITION);

  console.log(`cross-package-suites: ${Object.keys(reached).length} checked, 0 exempt`);

  // The walk's control: a directory that was renamed, or a pattern that stopped matching, would
  // leave nothing to judge and a rule that holds of nothing.
  expect(
    Object.keys(reached).length,
    "the walk found no suite under tests/consumer/composition: point COMPOSITION at the " +
      "directory the consumer suite's composition project reads",
  ).toBeGreaterThan(0);

  // Reported as the packages each suite reached rather than as a boolean, so a failure says
  // which suite is a single-package test and what that package is — which is the same sentence
  // as the fix: move it there.
  const single = Object.entries(reached).filter(([, packages]) => packages.length < 2);

  expect(
    single,
    "A composition suite that names one @mountaya package is a test that package could have written. Move it into that package's own src/ and leave this directory for the wiring a boundary test forbids a package from assembling.",
  ).toEqual([]);
});
