#!/usr/bin/env node
/**
 * One file-layout convention, across every package here.
 *
 *   node scripts/check/source/lint-file-structure.mjs
 *
 * A deliberate TWIN of `frontend/scripts/check/lint-file-structure.mjs` in `mountaya/platform`:
 * the same case rules, the same carve-outs, the same one-violation-per-line output. Both repos
 * record it as a twin in their duplication gates — `scripts/check/source/vendoring.test.mjs` here —
 * because two copies that drift are worse than one copy in the wrong place, and this rule cannot
 * live in either repository alone: it is about how a reader navigates BOTH.
 *
 * It adds one rule the platform's does not have, and that rule is the point of this file:
 *
 * ## One kind of file per directory
 *
 * A directory answers "what kind of thing is this", never "what topic is this" — the topic is
 * the directory ABOVE it. So `itinerary/rules/`, `itinerary/handlers/`, `itinerary/components/`,
 * and never `itinerary/` holding all three.
 *
 * The reason is not tidiness. These packages are the template for a Dart, Swift and Kotlin SDK,
 * and a port's first job is to find every rule and reimplement it. Under a topic-only layout
 * that is a reading exercise over every file in the tree; under this one it is a directory
 * listing. The same property serves a reviewer asking "what does this domain decide" and a
 * bundler question — `rules/` is renderer-free by construction, so a boundary test can assert it
 * by path rather than by import graph.
 *
 * The kinds are closed. A new one is a decision about the whole family and belongs in this list,
 * not in a directory somebody made.
 *
 * ## What it will not do
 *
 * It does not read a file's contents. "Is this a component" is decided by the extension and the
 * case, exactly as the platform's does, because a lint that parsed every file to decide where it
 * belongs would be a second type-checker with a worse error message.
 *
 * ## What it walks
 *
 * `src/`, `test/` and `scripts/` of every package. `src/` is held to every rule. `test/` is held
 * to the helper rules: it holds the helpers several domains share, which is why it exists and
 * why it is flat, where a helper of one domain lives in that domain's `testing/`. `scripts/` is
 * held to the helper rules as well: a package keeps its generators there as JavaScript, and a
 * TypeScript module added to it is hand-written source like any other.
 *
 * ## What it leaves alone, by name
 *
 * Any other directory of a package that holds a TypeScript module is one no rule above reads.
 * So it is either named in {@link OUTSIDE_THE_CONVENTION}, with the sentence saying why the
 * convention does not govern it, or it fails as `outside-the-convention`. `bench/` is the
 * one named there: a benchmark is no shipped source and no suite.
 *
 * ## No empty directories
 *
 * The layout's promise is that a directory listing answers "what does this domain decide". A
 * directory holding nothing answers it with a lie — six of them said a package had providers, a
 * cache surface and three rule sets that did not exist. They survive a refactor because git does
 * not track a directory and a working tree does, so they are invisible in a diff and present in
 * every `ls` a reader runs.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { exit } from "node:process";
import { fileURLToPath } from "node:url";

import { isDirectRun } from "../../lib/directRun.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * The kinds a directory may be, and nothing else.
 *
 * Each is a question with one answer per file in it:
 *
 *  - `components` — it renders. Only in a `*-react` package; a boundary test holds that.
 *  - `contracts` — it declares a shape something is validated against.
 *  - `engines`   — it is an object with a LIFECYCLE: constructed over something, holding mutable
 *                  state, torn down or cleared. Only where a pure function could not do the job.
 *  - `handlers`  — it performs one named verb.
 *  - `hooks`     — it is a React hook. Only in a `*-react` package.
 *  - `providers` — it mounts a context. Only in a `*-react` package.
 *  - `rules`     — it decides something, as pure functions and data. The default for logic.
 *  - `stores`    — it holds state outside React.
 *  - `testing`   — it is a fixture or a double a consumer's suite imports. A published kind.
 *
 * `rules` absorbs anything that does not obviously belong to one of the others, which is
 * deliberate: a list that needed a new kind per module would be a list of directories rather
 * than a rule about them.
 *
 * **Why `engines` is the exception to that.** `rules` had absorbed every stateful class in
 * `@mountaya/elements` — the map facade, the five TerraDraw engines, the collaboration session,
 * the recorder, every layer renderer — which left a listing of every `rules` directory returning essentially the whole
 * package and the convention's stated purpose unmet in the one package ports care most about. A
 * port author's first question is not "what does this decide", it is "what must be an OBJECT
 * rather than a function", because that is the part they cannot transliterate: a class with a
 * constructor, a teardown and a lifetime tied to a map is a different porting job from a pure
 * function over coordinates. a listing of `engines` directories is now that answer, and `rules` means what
 * it says again.
 *
 * The test is the three-part one above, and all three parts carry weight. An `Error` subclass is
 * constructed and holds fields and is not an engine — it has no lifetime. A memoizing index is,
 * even with no `dispose()`, because its cache IS state a caller has to invalidate.
 */
const KINDS = new Set([
  "components",
  "contracts",
  "engines",
  "handlers",
  "hooks",
  "providers",
  "rules",
  "stores",
  "testing",
]);

/**
 * Filenames that bypass every rule, matching the platform's list exactly.
 *
 * A config file's name is the framework's; a generated file is not hand-written; an ambient
 * declaration is a TypeScript convention older than any of this.
 *
 * Exported so `lint-file-structure.test.mjs` can hold each pattern to still being for something:
 * a carve-out is a hole in the rule, and a hole nobody can point at a file for is a hole that
 * widens when someone reaches for the name it happens to match. Two of the three are RESERVED here
 * — no `.config.*` or `.d.ts` lives under any package's `src/` today — and that suite records which
 * and why, so "reserved" stays a statement somebody made rather than a thing nobody checked.
 */
export const CARVE_OUTS = [/\.config\.(ts|cts|mts|tsx)$/, /\.gen\.ts$/, /\.d\.ts$/];

/**
 * The directories of a package the convention does not govern, each valued by the sentence
 * saying why.
 *
 * The convention exists so that a port finds every rule by a directory listing and a reader
 * finds a suite beside its subject. A directory holding neither has nothing for it to arrange.
 * It is named here and not skipped in silence, so that "no rule reads this" is a decision with
 * its reason beside it: `lint-file-structure.test.mjs` holds each entry to a module some
 * package still keeps there.
 */
export const OUTSIDE_THE_CONVENTION = {
  bench:
    "A benchmark is no shipped source and no suite. `vitest bench` finds it by its " +
    "`.bench.ts` name, no module imports it, no tarball carries it, and it states no rule a " +
    "port would have to find.",
};

/** The directories of a package the walk reads, each under rules of its own. */
const WALKED = new Set(["src", "test", "scripts"]);

/** PascalCase and lowerCamelCase, alphanumerics only. */
const PASCAL = /^[A-Z][A-Za-z0-9]*$/;
const CAMEL = /^[a-z][A-Za-z0-9]*$/;

/** Every package directory that has a `src/`. */
const packages = () =>
  readdirSync(join(ROOT, "packages"))
    .map((name) => join(ROOT, "packages", name))
    .filter((dir) => statSync(dir).isDirectory() && existsSync(join(dir, "src")));

/**
 * The `index.ts` files a package's manifest actually names, as absolute paths.
 *
 * Derived from `exports` rather than from a directory convention, which is what keeps the rule
 * true as entry points are added: a barrel is legitimate exactly when something publishes it,
 * and a barrel nobody publishes is an intra-package re-export that defeats tree-shaking and
 * hides where a symbol really lives.
 *
 * Read off the `@mountaya/source` condition, the one every package here publishes its own
 * TypeScript under — so this script encodes no assumption about where a barrel sits.
 */
const entryBarrels = (packageDir) => {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));
  const found = new Set();

  const walk = (node) => {
    if (typeof node === "string") {
      if (node.endsWith(".ts") || node.endsWith(".tsx")) {
        found.add(join(packageDir, node));
      }

      return;
    }

    for (const value of Object.values(node ?? {})) {
      walk(value);
    }
  };

  walk(manifest.exports ?? {});

  return found;
};

/** The directories a tool writes, which hold nothing written by hand at any depth. */
const TOOL_WRITTEN = new Set(["node_modules", "dist"]);

/** Every `.ts`/`.tsx` under a directory, skipping build output. */
const sources = function* (dir) {
  if (!existsSync(dir)) return;

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (TOOL_WRITTEN.has(entry.name)) {
      continue;
    }

    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* sources(full);
    } else if (/\.tsx?$/.test(entry.name)) {
      yield full;
    }
  }
};

/** The basename a test mirrors: `Foo.test.tsx` → `Foo.tsx`. */
const subjectOf = (name) => name.replace(/\.test(\.tsx?)$/, "$1");

/**
 * checkFile runs every rule against one file.
 *
 * Returns `{ rule, file, hint }` per violation; an empty list means it passes.
 */
const checkFile = (file, packageDir, barrels) => {
  const violations = [];
  const name = basename(file);
  const relPath = relative(ROOT, file);

  if (CARVE_OUTS.some((pattern) => pattern.test(name))) {
    return violations;
  }

  const src = join(packageDir, "src");
  const parent = basename(dirname(file));
  const inPackageRoot = dirname(file) === src;
  const subject = subjectOf(name);
  const isTest = subject !== name;

  // Rule 1: a barrel is legitimate exactly where the manifest publishes one, and an entry point
  // is exempt from everything below — its name and its place are the `exports` map's decision,
  // not this file's. `@mountaya/client` publishes `./browser` from `src/browser.ts`, which is
  // neither an `index.ts` nor a kind directory and is right where it is.
  if (barrels.has(file)) {
    return violations;
  }

  if (name === "index.ts" || name === "index.tsx") {
    violations.push({
      file: relPath,
      hint: "Publish it in `exports`, or inline the re-exports at the call sites — an intra-package barrel defeats tree-shaking and hides where a symbol lives.",
      rule: "barrel-is-published",
    });

    return violations;
  }

  // Rule 2: no kebab-case, ever, and no dot-suffixed topic (`foo.schema.ts`).
  const stem = subject.replace(/\.tsx?$/, "");
  if (stem.includes("-")) {
    violations.push({
      file: relPath,
      hint: `Rename to camelCase or PascalCase (e.g. ${stem.replace(/-([a-z])/g, (_m, c) => c.toUpperCase())}).`,
      rule: "no-kebab-case",
    });
  }

  if (stem.includes(".")) {
    violations.push({
      file: relPath,
      hint: "Fold the dotted topic into the name or into the module that owns it — a second dot segment is a directory doing the work of a filename.",
      rule: "no-dotted-topic",
    });
  }

  // Rule 3: case. A `.tsx` may be a component (Pascal) or a hook/utility (camel); a `.ts` is
  // always camel. Applied to the SUBJECT's basename, so a test mirrors its source's case.
  //
  // Skipped where rule 2 already fired: a kebab or a dotted stem is neither case by
  // construction, and reporting both says the same thing twice with the vaguer hint second.
  if (violations.length > 0) {
    return violations;
  }

  if (subject.endsWith(".tsx")) {
    if (!PASCAL.test(stem) && !CAMEL.test(stem)) {
      violations.push({
        file: relPath,
        hint: "Rename to PascalCase (a component) or camelCase (a hook or a utility).",
        rule: "tsx-case",
      });
    }
  } else if (!CAMEL.test(stem)) {
    violations.push({
      file: relPath,
      hint: "Rename to camelCase — a `.ts` file holds logic, and logic is lowerCamelCase.",
      rule: "ts-camel-case",
    });
  }

  // Rule 4: a test sits with what it tests.
  //
  // Beside the file it names where there is one, and otherwise in a directory that holds
  // something to test — a suite over three components of one control, a suite over both halves
  // of a catalog. What it may not be is alone: a `.test.ts` in a directory with no source in it
  // is a suite that has drifted from its subject, and that is the thing worth catching. Asking
  // for a one-to-one name would instead ask a reader to split a suite that reads as one.
  //
  // A suite at the package `src/` root is a GATE over the package itself — `boundary.test.ts`,
  // `packaging.test.ts`, `surface.test.ts` — and has nowhere else to be.
  if (isTest) {
    if (inPackageRoot) {
      return violations;
    }

    const directory = dirname(file);
    const hasSubject = readdirSync(directory).some(
      (entry) => /\.tsx?$/.test(entry) && subjectOf(entry) === entry,
    );

    if (!hasSubject) {
      violations.push({
        file: relPath,
        hint: `Move it beside what it tests — this directory holds no source. If it is a gate over the whole package, it belongs at the package's \`src/\` root.`,
        rule: "test-with-its-subject",
      });
    }

    return violations;
  }

  // Rule 5: one kind of file per directory. Every source file names its kind in its parent
  // directory; the tests took the rule above and returned before reaching this one, because a
  // test's kind is the kind of what it tests.
  if (!KINDS.has(parent)) {
    violations.push({
      file: relPath,
      hint: `Move it into a \`${[...KINDS].join("` / `")}\` directory of its domain — a directory says what KIND of thing is in it, and the domain is the directory above.`,
      rule: "kind-directory",
    });
  }

  return violations;
};

/**
 * checkDirectories reports a directory that holds nothing, anywhere under a walked root.
 *
 * "Holds nothing" means no file at any depth, not no entry: a directory of empty directories is
 * the same lie one level up. Walked separately from the files because a file-driven walk cannot
 * see a directory with no files in it — which is exactly how six of them survived.
 */
const checkDirectories = (dir) => {
  const violations = [];

  const walk = (current) => {
    let files = 0;

    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;

      if (entry.isDirectory()) {
        files += walk(join(current, entry.name));
      } else {
        files += 1;
      }
    }

    if (files === 0) {
      violations.push({
        file: `${relative(ROOT, current)}/`,
        hint: "Delete it. A directory says what KIND of thing is in it, so an empty one tells every reader and every port author that a domain decides something it does not.",
        rule: "no-empty-directory",
      });
    }

    return files;
  };

  if (existsSync(dir)) walk(dir);

  return violations;
};

/**
 * checkHelper runs the rules that apply to a package's `test/` directory.
 *
 * Not `checkFile`: the kind rule cannot apply, because the whole reason a helper is here rather
 * than in a domain's `testing/` is that it belongs to no ONE domain. What does apply is the
 * naming law, and the flatness — a `test/` growing subdirectories is a second source tree
 * governed by none of the rules above, which is the shape this directory has to be kept out of.
 */
const checkHelper = (file, testDir) => {
  const violations = [];
  const name = basename(file);
  const relPath = relative(ROOT, file);

  if (CARVE_OUTS.some((pattern) => pattern.test(name))) return violations;

  if (dirname(file) !== testDir) {
    violations.push({
      file: relPath,
      hint: "Keep `test/` flat, or move the helper into the `testing/` directory of the one domain that uses it — a nested tree here is a second source tree with none of the rules above.",
      rule: "flat-test-helpers",
    });

    return violations;
  }

  if (subjectOf(name) !== name) {
    violations.push({
      file: relPath,
      hint: "Move it beside what it tests. `test/` holds helpers several domains share, and a suite that lives here is a suite no reader of its subject will find.",
      rule: "test-beside-subject",
    });

    return violations;
  }

  const stem = name.replace(/\.tsx?$/, "");
  if (!CAMEL.test(stem)) {
    violations.push({
      file: relPath,
      hint: "Rename to camelCase — a helper is a module of functions, whatever its extension, and the `.tsx` is a render helper rather than a component.",
      rule: "helper-camel-case",
    });
  }

  return violations;
};

/**
 * checkUnwalked reports each directory of a package that holds a TypeScript module, that the
 * walk does not read, and that {@link OUTSIDE_THE_CONVENTION} does not name.
 *
 * One violation a directory, since the repair is one decision: the module moves under a walked
 * directory, or the directory takes its sentence. A directory a tool writes is never entered,
 * and a file a carve-out names is no module a rule would read.
 */
const checkUnwalked = (packageDir) =>
  readdirSync(packageDir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        !TOOL_WRITTEN.has(entry.name) &&
        !WALKED.has(entry.name) &&
        !Object.hasOwn(OUTSIDE_THE_CONVENTION, entry.name) &&
        [...sources(join(packageDir, entry.name))].some(
          (file) => !CARVE_OUTS.some((pattern) => pattern.test(basename(file))),
        ),
    )
    .map((entry) => ({
      file: `${relative(ROOT, join(packageDir, entry.name))}/`,
      hint: "No rule reads a module here. Move it under `src/`, `test/` or `scripts/`, or name the directory in OUTSIDE_THE_CONVENTION with the sentence saying why the convention leaves it alone.",
      rule: "outside-the-convention",
    }));

/** runLint walks every package and returns every violation. */
export const runLint = (root = ROOT) => {
  const found = [];

  for (const packageDir of root === ROOT ? packages() : [root]) {
    const barrels = entryBarrels(packageDir);
    const src = join(packageDir, "src");
    const testDir = join(packageDir, "test");

    for (const file of sources(src)) {
      found.push(...checkFile(file, packageDir, barrels));
    }

    if (existsSync(testDir)) {
      for (const file of sources(testDir)) {
        found.push(...checkHelper(file, testDir));
      }
    }

    // `scripts/` holds no `.ts` today, so this walk is empty and is here to stay that way: a
    // source file added there is hand-written, and is read as a helper is.
    for (const file of sources(join(packageDir, "scripts"))) {
      found.push(...checkHelper(file, join(packageDir, "scripts")));
    }

    found.push(...checkDirectories(src), ...checkDirectories(testDir));
    found.push(...checkUnwalked(packageDir));
  }

  return found;
};

if (isDirectRun(import.meta.url)) {
  const violations = runLint();

  if (violations.length === 0) {
    console.log("lint-file-structure: every file is where its kind says it goes.");
    exit(0);
  }

  const byRule = new Map();
  for (const violation of violations) {
    byRule.set(violation.rule, [...(byRule.get(violation.rule) ?? []), violation]);
  }

  console.error(
    `lint-file-structure: ${violations.length} violation(s) across ${byRule.size} rule(s).\n`,
  );

  for (const [rule, bucket] of byRule) {
    console.error(`  [${rule}] ${bucket.length} file(s)`);
    console.error(`    ${bucket[0].hint}`);
    for (const violation of bucket.slice(0, 20)) {
      console.error(`      - ${violation.file}`);
    }

    if (bucket.length > 20) {
      console.error(`      … and ${bucket.length - 20} more`);
    }

    console.error("");
  }

  exit(1);
}
