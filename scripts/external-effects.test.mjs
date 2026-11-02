import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import ts from "@typescript/typescript6";
import { describe, expect, it, test } from "vitest";

/**
 * What a build may assume of an external it reads nothing from, and what a source may then ask
 * of one.
 *
 * tsup builds a package in passes: esbuild bundles, and Rollup then shakes each file esbuild
 * wrote, alone. esbuild drops the statements that read an external's names and keeps the import,
 * since it cannot know what loading the module does. Rollup prunes the names and keeps the
 * statement, for the same reason. What is left is a file that loads a package and reads nothing
 * from it: `require('zustand/vanilla');` on a line of its own in a CommonJS entry, paid by every
 * consumer who requires that entry and read by none of them.
 *
 * `treeshake: { moduleSideEffects: "no-external" }` in a `tsup.config.ts` is the build stating
 * that no external does anything when it loads, so Rollup drops the statement with its names.
 * The option is silent in both directions, which is why the rules below stand around it.
 *
 * **No built file loads an external for its effects alone.** Read over every package's `dist`,
 * with no list of packages: a build that leaves such a load fails by its file, its line and the
 * specifier, and the repair is the option. A package that means the load (a stylesheet, a
 * polyfill) says so here, by a sentence.
 *
 * **A source built under the option writes no bare import of an external.** `import "x";` asks
 * for exactly what the option says no external has, and the build drops it without a word. So
 * each module of such a package is read through the parser, and a bare import fails by path,
 * line and specifier before a build runs. A statement that compiles to one counts as one: under
 * `verbatimModuleSyntax`, `import { type A } from "x"` keeps its `from "x"` and binds nothing.
 *
 * **The option stands only beside the same promise about the package's own modules.** Rollup's
 * pass resolves nothing, so a sibling chunk is an external to it, and an entry's bare load of a
 * chunk goes with the rest. That is what a consumer's bundler already does with a package whose
 * manifest states `sideEffects: false`, so a build states the option only where the manifest
 * names no JavaScript as having effects.
 *
 * Runs from the root suite, after the builds, as `tarball.test.mjs` does: the first rule reads
 * `dist`, and an unbuilt package fails it by name.
 */

const ROOT = join(import.meta.dirname, "..");

/** Every workspace package, read from disk so a new directory is governed without an edit here. */
const packages = readdirSync(join(ROOT, "packages"))
  .filter((name) => statSync(join(ROOT, "packages", name)).isDirectory())
  .map((name) => {
    const dir = join(ROOT, "packages", name);

    return { dir, manifest: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) };
  })
  .sort((a, b) => (a.manifest.name < b.manifest.name ? -1 : 1));

/**
 * The built files a load may be left in, each with the sentence that says why it is meant.
 *
 * A key is `<package> <path from the package> <specifier>`. An entry that matches no load fails
 * as stale.
 */
const MEANT_LOADS = {};

/** Whether a specifier names something outside the package: neither relative nor absolute. */
const isExternal = (specifier) => !specifier.startsWith(".") && !specifier.startsWith("/");

/** The one-based line a node starts on. */
const lineOf = (source, node) =>
  source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

/**
 * bareExternalImportsOf lists the statements of one source module that load an external and
 * bind nothing from it, each as `{ line, specifier }`.
 *
 * These spellings compile to a bare import under `verbatimModuleSyntax`: `import "x"`, an
 * `import { ... } from "x"` whose every name is marked `type` (or that names nothing), and the
 * `export { ... } from "x"` of the same shape. `import type` and `export type` are erased whole
 * and load nothing, and a default, a namespace or one value name binds something.
 */
const bareExternalImportsOf = (text, fileName = "module.ts") => {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, false);
  const found = [];

  for (const statement of source.statements) {
    const specifier = statement.moduleSpecifier;

    if (specifier === undefined || !ts.isStringLiteral(specifier) || !isExternal(specifier.text)) {
      continue;
    }

    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const names = clause?.namedBindings;
      const bindsNothing =
        clause === undefined ||
        (!clause.isTypeOnly &&
          clause.name === undefined &&
          names !== undefined &&
          ts.isNamedImports(names) &&
          names.elements.every((element) => element.isTypeOnly));

      if (bindsNothing) {
        found.push({ line: lineOf(source, statement), specifier: specifier.text });
      }
    } else if (ts.isExportDeclaration(statement)) {
      const names = statement.exportClause;

      if (
        !statement.isTypeOnly &&
        names !== undefined &&
        ts.isNamedExports(names) &&
        names.elements.every((element) => element.isTypeOnly)
      ) {
        found.push({ line: lineOf(source, statement), specifier: specifier.text });
      }
    }
  }

  return found;
};

test("the source rule reads each spelling that compiles to a bare import, and no other", () => {
  const planted = [
    'import "zod";',
    'import {} from "valibot";',
    'import { type A } from "arktype";',
    'export { type B } from "yup";',
    'export {} from "superstruct";',
    'import "./register";',
    'import type { C } from "zod";',
    'import { parse, type D } from "zod";',
    'import zod from "zod";',
    'import * as z from "zod";',
    'export type { E } from "zod";',
    'export * from "zod";',
    'export { parse } from "zod";',
    "// import 'runtypes';",
    "export const text = `",
    'import "io-ts";',
    "`;",
  ].join("\n");

  expect(bareExternalImportsOf(planted)).toEqual([
    { line: 1, specifier: "zod" },
    { line: 2, specifier: "valibot" },
    { line: 3, specifier: "arktype" },
    { line: 4, specifier: "yup" },
    { line: 5, specifier: "superstruct" },
  ]);
});

/**
 * bareExternalLoadsOf lists the top-level statements of one built file that load an external and
 * read nothing from it, each as `{ line, specifier }`: `import "x";` in an ES module, and
 * `require("x");` as a statement of its own in a CommonJS one.
 *
 * A file is parsed only when a line of it opens like such a statement, which is how both
 * bundlers print one, so the walk over a whole `dist` costs a parse for the files in doubt alone.
 * The parse is what tells a statement from the same words inside a string a bundle carries.
 */
const bareExternalLoadsOf = (text, fileName = "module.js") => {
  if (!/^(?:import\s*["']|require\(["'])/m.test(text)) {
    return [];
  }

  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS,
  );
  const found = [];

  for (const statement of source.statements) {
    let specifier;

    if (ts.isImportDeclaration(statement) && statement.importClause === undefined) {
      specifier = statement.moduleSpecifier;
    } else if (
      ts.isExpressionStatement(statement) &&
      ts.isCallExpression(statement.expression) &&
      ts.isIdentifier(statement.expression.expression) &&
      statement.expression.expression.text === "require"
    ) {
      specifier = statement.expression.arguments[0];
    }

    if (specifier !== undefined && ts.isStringLiteral(specifier) && isExternal(specifier.text)) {
      found.push({ line: lineOf(source, statement), specifier: specifier.text });
    }
  }

  return found;
};

test("the built rule reads a bare load in either module system, and no load that binds a name", () => {
  expect(
    bareExternalLoadsOf(
      [
        "'use strict';",
        "var zod = require('zod');",
        "require('zustand/vanilla');",
        "require('./chunk-AAAA.cjs');",
        "exports.parse = zod.parse;",
      ].join("\n"),
      "index.cjs",
    ),
  ).toEqual([{ line: 3, specifier: "zustand/vanilla" }]);
  expect(
    bareExternalLoadsOf(
      [
        "import { z } from 'zod';",
        'import "@mountaya/elements/style";',
        "import './chunk-AAAA.js';",
        "export { z };",
      ].join("\n"),
    ),
  ).toEqual([{ line: 2, specifier: "@mountaya/elements/style" }]);
  // The same words inside a string a bundle carries are no statement.
  expect(bareExternalLoadsOf("const usage = `\nrequire('zod');\nimport 'zod';\n`;\n")).toEqual([]);
  expect(bareExternalLoadsOf("export const one = 1;\n")).toEqual([]);
});

/** Every file under a directory whose name a predicate accepts, by absolute path. */
const filesUnder = (dir, accepts) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(join(dir, entry.name), accepts)
      : accepts(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );

/** A module a build reads: TypeScript, and neither a suite nor an ambient declaration. */
const isBuiltSource = (name) =>
  /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) && !name.endsWith(".d.ts");

/** A file a build writes for a module system to load. */
const isBuiltModule = (name) => /\.(?:js|cjs|mjs)$/.test(name);

/** Whether one build configuration states that no external has effects. */
const assumesInertExternals = (config) =>
  typeof config.treeshake === "object" &&
  config.treeshake !== null &&
  config.treeshake.moduleSideEffects === "no-external";

/** Whether a manifest names no JavaScript module of its package as having effects. */
const promisesInertModules = (manifest) =>
  manifest.sideEffects === false ||
  (Array.isArray(manifest.sideEffects) &&
    manifest.sideEffects.every((pattern) => pattern.endsWith(".css")));

test("the option is read off a configuration as tsup takes it", () => {
  expect(assumesInertExternals({ treeshake: { moduleSideEffects: "no-external" } })).toBe(true);
  expect(assumesInertExternals({ treeshake: true })).toBe(false);
  expect(assumesInertExternals({ treeshake: { moduleSideEffects: true } })).toBe(false);
  expect(assumesInertExternals({})).toBe(false);
  expect(promisesInertModules({ sideEffects: false })).toBe(true);
  expect(promisesInertModules({ sideEffects: ["*.css"] })).toBe(true);
  expect(promisesInertModules({ sideEffects: ["*.css", "./dist/register.js"] })).toBe(false);
  expect(promisesInertModules({})).toBe(false);
});

test("the walk found the packages it is about to make claims over", () => {
  // Every rule below is "this list is empty", so a walk that found nothing would pass them all.
  expect(packages.length).toBeGreaterThan(4);
});

const builtFiles = [];
const matched = new Set();

for (const { dir, manifest } of packages) {
  describe(`${manifest.name} and the externals it loads`, () => {
    it("leaves no built file loading an external for its effects alone", () => {
      const dist = join(dir, "dist");

      expect(
        statSync(dist, { throwIfNoEntry: false })?.isDirectory(),
        `${manifest.name} is not built: this rule reads its dist`,
      ).toBe(true);

      const files = filesUnder(dist, isBuiltModule);

      // The walk's control: a package builds a file for each module system of an entry at the
      // least.
      expect(files.length, manifest.name).toBeGreaterThan(1);
      builtFiles.push(...files);

      const loads = files.flatMap((file) =>
        bareExternalLoadsOf(readFileSync(file, "utf8"), file).map(({ line, specifier }) => ({
          key: `${manifest.name} ${relative(dir, file)} ${specifier}`,
          line,
        })),
      );

      for (const { key } of loads) {
        if (key in MEANT_LOADS) {
          matched.add(key);
        }
      }

      expect(
        loads
          .filter(({ key }) => !(key in MEANT_LOADS))
          .map(({ key, line }) => `${key} (line ${line})`),
        "each of these files loads a package and reads nothing from it. State " +
          '`treeshake: { moduleSideEffects: "no-external" }` in the package\'s tsup.config.ts, or ' +
          "name the load in MEANT_LOADS with the sentence that says why it is meant",
      ).toEqual([]);
    });

    it("asks no external for its effects where its build says none has any", async () => {
      // The configuration as tsup reads it, so an option a config computes is judged by its value.
      const { default: config } = await import(pathToFileURL(join(dir, "tsup.config.ts")).href);

      if (!assumesInertExternals(config)) {
        return;
      }

      expect(
        promisesInertModules(manifest),
        `${manifest.name} builds as though no external has effects, and Rollup's pass takes a ` +
          "sibling chunk for one: state `sideEffects: false` (or stylesheets alone) in its manifest",
      ).toBe(true);

      const sources = filesUnder(join(dir, "src"), isBuiltSource);

      // The walk's control: an empty list of modules would satisfy the rule below.
      expect(sources.length, manifest.name).toBeGreaterThan(5);

      expect(
        sources.flatMap((file) =>
          bareExternalImportsOf(readFileSync(file, "utf8"), file).map(
            ({ line, specifier }) => `${relative(ROOT, file)}:${line} loads "${specifier}"`,
          ),
        ),
        `${manifest.name}'s build drops a load of an external that binds nothing, in silence. ` +
          "Read a name from the module, or build the package without the option",
      ).toEqual([]);
    });
  });
}

test("at least one build states the option, so the source rule read a tree", async () => {
  const stating = [];

  for (const { dir, manifest } of packages) {
    const { default: config } = await import(pathToFileURL(join(dir, "tsup.config.ts")).href);

    if (assumesInertExternals(config)) {
      stating.push(manifest.name);
    }
  }

  // The studio's CommonJS entries are where such a load shows without the option, so its build
  // is one of them.
  expect(stating).toContain("@mountaya/studio");

  console.log(
    `external-effects: ${builtFiles.length} built files checked, ${Object.keys(MEANT_LOADS).length} ` +
      `exempt (sources read under the option: ${stating.join(", ")})`,
  );
});

test("every load recorded as meant is still a load a build leaves", () => {
  expect(Object.keys(MEANT_LOADS).filter((key) => !matched.has(key))).toEqual([]);

  for (const reason of Object.values(MEANT_LOADS)) {
    expect(reason.length).toBeGreaterThan(40);
  }
});
