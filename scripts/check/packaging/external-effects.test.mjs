import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

import ts from "@typescript/typescript6";
import { describe, expect, it, test } from "vite-plus/test";

/**
 * What a build may assume of an external it reads nothing from, and what a source may then ask
 * of one.
 *
 * A bundler drops the statements that read an external's names and keeps the import, since it
 * cannot know what loading the module does. What is left is a file that loads a package and reads
 * nothing from it: `require("zustand/vanilla");` on a line of its own in a CommonJS entry, or a
 * binding of it that nothing reads, paid by every consumer who requires that entry and read by none
 * of them.
 *
 * `inertExternals: true` in a package's `pack` block is the build stating that no external does
 * anything when it loads, so the bundler drops the statement with its names. The option is silent in both directions, which is why the rules below
 * stand around it.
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
 * **The option stands only beside the same promise about the package's own modules.** A build that
 * says loading another package does nothing, and a manifest that says loading this one does, are two
 * answers to one question. `sideEffects: false` is what a consumer's bundler reads, so a build
 * states the option only where the manifest names no JavaScript as having effects.
 *
 * **No built declaration imports an external for nothing.** A declaration has no effect to import
 * for, and a line that binds no name still asks a consumer's compiler for the package: an optional
 * peer nobody installed fails the type-check of an application that never reaches it.
 *
 * Runs from the root suite, after the builds, as `tarball.test.mjs` does: the first rule reads
 * `dist`, and an unbuilt package fails it by name.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** How long reading one package's built files may take: the larger ones are parsed whole. */
const WALK_TIMEOUT_MS = 60_000;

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

/** The external an expression loads: `require("x")`, or the same inside the interop helper. */
const requiredBy = (expression) => {
  if (expression === undefined || !ts.isCallExpression(expression)) {
    return;
  }

  const [argument] = expression.arguments;

  return ts.isIdentifier(expression.expression) && expression.expression.text === "require"
    ? argument
    : requiredBy(argument);
};

/** How many times each identifier is written in a module, its declaration among them. */
const mentionsIn = (source) => {
  const mentions = new Map();
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      mentions.set(node.text, (mentions.get(node.text) ?? 0) + 1);
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  return mentions;
};

/**
 * How many mentions of a name are no reading of it: its declaration, and the line that hands it to
 * the interop helper and takes the answer back (`x = __toESM(x);`), which names it twice.
 */
const unreadMentions = (text, name) => {
  const written = name.replaceAll("$", "\\$");
  const rewrapped = new RegExp(`^${written} = [\\w$.]*__toESM\\(${written}\\);$`, "m");

  return rewrapped.test(text) ? 3 : 1;
};

/**
 * bareExternalLoadsOf lists the top-level statements of one built file that load an external and
 * read nothing from it, each as `{ line, specifier }`: `import "x";` in an ES module, and in a
 * CommonJS one `require("x");` as a statement of its own, or the binding of one that no other line
 * reads.
 *
 * A file is parsed only when a line of it opens like such a statement, which is how the bundler
 * prints one, so the walk over a whole `dist` costs a parse for the files in doubt alone. The parse
 * is what tells a statement from the same words inside a string a bundle carries.
 */
const bareExternalLoadsOf = (text, fileName = "module.js") => {
  if (
    !/^(?:import\s*["']|require\(["']|(?:let|const|var) [\w$]+ = .*\brequire\(["'])/m.test(text)
  ) {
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
  let mentions;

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
    } else if (ts.isVariableStatement(statement)) {
      mentions ??= mentionsIn(source);
      const unread = statement.declarationList.declarations.find(
        ({ initializer, name }) =>
          requiredBy(initializer) !== undefined &&
          ts.isIdentifier(name) &&
          mentions.get(name.text) === unreadMentions(text, name.text),
      );

      specifier = unread && requiredBy(unread.initializer);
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
  // A binding that no line reads is the same load, and one a line reads is not.
  expect(
    bareExternalLoadsOf(
      [
        '"use strict";',
        'let zod = require("zod");',
        'let zustand_vanilla = require("zustand/vanilla");',
        'let react_markdown = require("react-markdown");',
        "react_markdown = __toESM(react_markdown);",
        'let remark_gfm = require("remark-gfm");',
        "remark_gfm = __toESM(remark_gfm);",
        'const require_chunk = require("./chunk-AAAA.cjs");',
        "exports.parse = zod.parse;",
        "exports.plugins = [remark_gfm.default];",
      ].join("\n"),
      "index.cjs",
    ),
  ).toEqual([
    { line: 3, specifier: "zustand/vanilla" },
    { line: 4, specifier: "react-markdown" },
  ]);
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

/** A declaration a build writes, for either module system. */
const isBuiltDeclaration = (name) => /\.d\.c?ts$/.test(name);

/** Whether one build configuration states that no external has effects. */
const assumesInertExternals = ({ treeshake }) =>
  typeof treeshake === "object" &&
  treeshake !== null &&
  Array.isArray(treeshake.moduleSideEffects) &&
  treeshake.moduleSideEffects.some(
    ({ external, sideEffects }) => external === true && sideEffects === false,
  );

/** The build configurations of a package, as the build reads them, so a computed one is judged too. */
const buildsOf = async (dir) => {
  const { default: config } = await import(pathToFileURL(join(dir, "vite.config.ts")).href);

  return [config.pack].flat();
};

/** Whether a manifest names no JavaScript module of its package as having effects. */
const promisesInertModules = (manifest) =>
  manifest.sideEffects === false ||
  (Array.isArray(manifest.sideEffects) &&
    manifest.sideEffects.every((pattern) => pattern.endsWith(".css")));

test("the option is read off a configuration as the build takes it", () => {
  const stating = (rule) => ({ treeshake: { moduleSideEffects: [rule] } });

  expect(assumesInertExternals(stating({ external: true, sideEffects: false }))).toBe(true);
  expect(assumesInertExternals(stating({ external: true, sideEffects: true }))).toBe(false);
  expect(assumesInertExternals(stating({ external: false, sideEffects: false }))).toBe(false);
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
    it(
      "leaves no built file loading an external for its effects alone",
      { timeout: WALK_TIMEOUT_MS },
      () => {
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
            "`inertExternals: true` in the package's `pack` block, or name the load in MEANT_LOADS " +
            "with the sentence that says why it is meant",
        ).toEqual([]);
      },
    );

    it("leaves no built declaration importing an external it reads nothing from", () => {
      const declarations = filesUnder(join(dir, "dist"), isBuiltDeclaration);

      // The walk's control: a package builds a declaration for each module system at the least.
      expect(declarations.length, manifest.name).toBeGreaterThan(1);

      expect(
        declarations.flatMap((file) =>
          bareExternalImportsOf(readFileSync(file, "utf8"), file).map(
            ({ line, specifier }) => `${relative(ROOT, file)}:${line} imports "${specifier}"`,
          ),
        ),
        "a consumer's compiler resolves each of these packages for no name of it. The build drops " +
          "such an import (`unreadTypes` in scripts/pack/packOptions.mjs)",
      ).toEqual([]);
    });

    it("asks no external for its effects where its build says none has any", async () => {
      if (!(await buildsOf(dir)).some(assumesInertExternals)) {
        return;
      }

      expect(
        promisesInertModules(manifest),
        `${manifest.name} builds as though no external has effects, and its manifest says loading ` +
          "it has some: state `sideEffects: false` (or stylesheets alone)",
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
    if ((await buildsOf(dir)).some(assumesInertExternals)) {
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
