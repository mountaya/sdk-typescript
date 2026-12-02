import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { afterAll, expect, test } from "vite-plus/test";

import { authoredFiles } from "../../lib/proseSources.mjs";

/**
 * A `vi.mock` on a relative path that no longer resolves does NOTHING, and says nothing.
 *
 * Vitest matches a mock by the specifier the importer wrote, so a stub keyed on a module that
 * has moved simply never matches: the real module loads, the suite renders more than it meant
 * to, and whether that fails at all depends on what the real thing reaches for.
 *
 * Neither the compiler nor the linter can see it. `vi.mock`'s first argument is a string
 * literal, so `tsc` has nothing to check and the linter has nothing to flag — which is why the only
 * way to hold it is a scan.
 *
 * Mountaya's platform carries the same gate, and it is here because the class bit this
 * repository too: three stubs keyed on paths a directory move had flattened, one of which had
 * been silently inert for a whole landing. Two trees, one failure mode, one shape of check.
 *
 * Only RELATIVE paths are checked. A bare specifier is a package, which resolves through
 * `node_modules` and the workspace links, and a mock on one is either intercepting or the
 * package is missing — a state every other gate already fails on.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * Every hand-written test module under a root, as paths from it. The walk is the one the prose
 * gates share, so the suites under `tests/` and a directory added tomorrow are read with the
 * packages' and the root gates'.
 */
const suitesUnder = (root) =>
  authoredFiles(root).filter((path) => /\.test\.[cm]?[jt]sx?$/.test(path));

// The extensions a specifier may omit, plus the directory-index forms. A mock is written the
// way the import beside it is written, so it inherits the resolver's own tolerances.
const CANDIDATES = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".mts", "/index.ts", "/index.tsx"];

const resolves = (from, specifier) => {
  // A `.js` suffix on a TypeScript path is the ESM spelling of a `.ts` file, and this repository
  // writes that form everywhere its packages import across a directory.
  const bare = specifier.replace(/\.js$/, "");
  const base = resolve(dirname(from), bare);

  return CANDIDATES.some((suffix) => {
    const candidate = base + suffix;

    return existsSync(candidate) && statSync(candidate).isFile();
  });
};

const MOCK = /\bvi\.(?:mock|doMock|unmock|mocked)?\s*\(\s*["'](\.[^"']*)["']/g;

const mocksIn = (file) =>
  [...readFileSync(file, "utf8").matchAll(MOCK)].map(([, specifier]) => specifier ?? "");

/** Every relative mock under a root that resolves to no module, as `<suite> mocks <specifier>`. */
const brokenMocksUnder = (root) =>
  suitesUnder(root).flatMap((path) =>
    mocksIn(join(root, path))
      .filter((specifier) => !resolves(join(root, path), specifier))
      .map((specifier) => `${path} mocks ${specifier}`),
  );

/** The planted trees of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

test("a mock on a path that moved is found in a suite of any tree, and one that resolves is not", () => {
  const root = mkdtempSync(join(tmpdir(), "mock-paths-"));
  planted.push(root);

  const mocks = (...specifiers) =>
    `import { vi } from "vitest";\n\n${specifiers.map((specifier) => `vi.mock("${specifier}");\n`).join("")}`;

  for (const [path, text] of Object.entries({
    "package.json": JSON.stringify({ workspaces: ["packages/*"] }),
    "packages/probe/src/rules/here.ts": "export const here = 1;\n",
    "packages/probe/src/rules/probe.test.ts": mocks("./here.js", "./moved.js"),
    "packages/probe/src/rules/support.ts": mocks("./nowhere.js"),
    "tests/consumer/composition/dialogs/index.ts": "export const dialogs = 1;\n",
    "tests/consumer/composition/hostSeams.test.tsx": mocks(
      "./dialogs",
      "../moved/away.js",
      "vitest",
    ),
  })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }

  // The positive control: a broken path fails by suite and specifier, under tests/ as under a
  // package. A file that is no suite is not read, and neither is a bare specifier.
  expect(brokenMocksUnder(root)).toEqual([
    "packages/probe/src/rules/probe.test.ts mocks ./moved.js",
    "tests/consumer/composition/hostSeams.test.tsx mocks ../moved/away.js",
  ]);
});

const files = suitesUnder(ROOT);

test("every relative vi.mock path resolves to a module that exists", () => {
  expect(
    brokenMocksUnder(ROOT),
    "A mock on a path that moved intercepts nothing and reports nothing: repoint it, or drop it.",
  ).toEqual([]);
});

test("the scan reaches the suites and the mocks inside them", () => {
  // Two positive controls, because either half going quiet leaves an empty list to compare and
  // a green run that checked nothing. Both floors sit well under the measured counts, for the
  // reason every anti-vacuity floor in these repositories now states: they are controls over a
  // SCAN, and a floor tracking the count has to be edited by whoever adds or retires a suite.
  expect(files.length).toBeGreaterThan(100);
  expect(files.flatMap((path) => mocksIn(join(ROOT, path))).length).toBeGreaterThan(40);

  // And the reach itself: each tree that holds suites is in the walk.
  for (const tree of ["packages/", "scripts/", "tests/consumer/"]) {
    expect(
      files.some((path) => path.startsWith(tree)),
      `the scan reached no suite under ${tree}`,
    ).toBe(true);
  }
});
