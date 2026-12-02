import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import elementsPackageJson from "../../elements/package.json" with { type: "json" };
import packageJson from "../package.json" with { type: "json" };

/**
 * The never-rules for @mountaya/studio.
 *
 * This package is the studio's logic with no renderer and no framework attached, and both
 * halves of that sentence are a promise rather than a description. The rules below are what
 * make them checkable: a scan of the source for what it must never name, and a walk of the
 * BUILT graph for what it must never reach, because an `external` that drifts or an entry
 * added to the wrong list is invisible in the source and decisive in the tarball.
 *
 * Why the promise is worth asserting: an outdoor platform's customers want these rules in their
 * own stack. That is only possible while a segment chain's contiguity can be computed without a
 * canvas, a React tree or a design system, so the day one of them arrives, the value of the
 * split is gone and nothing about a passing build would say so.
 */

const SRC = join(import.meta.dirname, ".");
const ROOT = join(SRC, "..");

/**
 * The entries of `@mountaya/elements` that bring the renderer, named here because only a reader
 * can say why each one does.
 *
 * It is the SAME list `@mountaya/elements`' own `boundary.test.ts` keeps as
 * `RENDERER_BOUND_ENTRIES`, and it is two lists rather than one for the reason every other
 * cross-package rule in this repository is: the list states which of the NEIGHBOUR's promises this
 * package leans on, and a package cannot import another package's suite. What it is not allowed to
 * be is a second opinion about which entries are free, which the derivation below holds.
 */
const RENDERER_BOUND_ELEMENTS = ["editor", "testing", "video", "view"];

/**
 * The entries of `@mountaya/elements` this package may reach AT RUNTIME, DERIVED from that
 * package's own manifest.
 *
 * Every one of them is renderer-free, which that package's own `boundary.test.ts` asserts over
 * its built graph, so this is a claim about which of its promises we lean on rather than a
 * second opinion about whether they hold.
 *
 * Derived rather than listed, because a hand-kept list goes stale in the quiet direction: an
 * entry MISSING from it is one the rule below reports as a forbidden runtime import, which reads
 * as a boundary violation in a file that did nothing wrong. A stale list sends a contributor
 * looking for a leak that is not there.
 *
 * `./editor`, `./draw`, `./testing` and `./video` are absent, and this package names them nowhere,
 * types included. A type import erases from the JavaScript and still ships in the declarations:
 * a `StudioToolContext.map` typed from `./editor` reaches `maplibre-gl` through the `.d.ts` of
 * every entry that names the context, so a consumer without the renderer installed meets TS2307
 * under `skipLibCheck: false` and a silent `any` under `true`. The map client's shapes come from
 * `./map-client`, which publishes the same types with no renderer in its declarations.
 *
 * The package ROOT is absent too: `@mountaya/elements`' root barrel constructs the map, so a
 * value this package took from it would put MapLibre in the graph of a package whose own README
 * opens by saying it renders nothing, and the built walk below stops at the package boundary, so
 * it sees `@mountaya/elements` and asks no further. The renderer-free values the studio reads
 * have entries that say so: `./style`, `./layers` and `./seams`.
 */
const RENDERER_FREE_ELEMENTS = [
  ...Object.keys(elementsPackageJson.exports)
    .filter((subpath) => subpath.startsWith("./"))
    .map((subpath) => subpath.slice(2))
    .filter((entry) => !entry.includes("."))
    .filter((entry) => !RENDERER_BOUND_ELEMENTS.includes(entry))
    .map((entry) => `@mountaya/elements/${entry}`),
];

/**
 * The renderer-free entries whose DECLARATIONS still name the renderer, so this package takes
 * values from them and never a type.
 *
 * `./style` runs without MapLibre, and its builders return MapLibre's own specification objects, so
 * its declarations import `maplibre-gl`; `scripts/check/packaging/declaration-graph.test.mjs`
 * exempts it by name for that reason. A colour or an attribution string taken from it erases to a
 * literal in this package's declarations. A type taken from it is a path from this package's
 * `.d.ts` into the renderer, which is why `MapLanguage` is named from `./i18n`, the entry that
 * publishes it with no renderer behind it.
 */
const NAMES_RENDERER_TYPES_ELEMENTS = ["@mountaya/elements/style"];

/**
 * The shipped source, which is every module a consumer's resolver can reach.
 *
 * `*.test.ts` is excluded because `files` leaves it out of the tarball. Nothing else is: the
 * suites' shared harnesses live in `test/`, a sibling of `src` that `files` does not name, so
 * they are outside this walk by their LOCATION rather than by a carve-out on their name. A
 * directory the tarball does not carry cannot be excused by accident, and it cannot be
 * un-excused by a rename.
 */
const everyModule = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return everyModule(full);
    }

    return /\.tsx?$/.test(entry) ? [full] : [];
  });

const files = everyModule(SRC).filter((file) => !/\.test\.tsx?$/.test(file));

/**
 * The suites, which is exactly what `files` leaves out: the positive control for the rules that
 * assert nothing SHIPPED reaches something. An absence is only a fact when the same scan finds
 * the thing somewhere.
 */
const testFiles = everyModule(SRC).filter((file) => /\.test\.tsx?$/.test(file));

/** A statement that names another module: an `import`, or an `export` with a `from`. */
interface ModuleStatement {
  /** Whether the statement begins `import` or `export`. */
  readonly form: "export" | "import";
  /** The module the statement names, as written between its quotes. */
  readonly specifier: string;
  /** Whether a type is taken: the statement is type-only, or a name in its brace list is. */
  readonly takesType: boolean;
  /** Whether the whole statement is `import type` or `export type`, so it erases from the output. */
  readonly typeOnly: boolean;
}

/** One module read through the parser, never as text. */
interface ModuleRead {
  /** The module's text with every comment taken out. A string literal stays as written. */
  readonly code: string;
  /** The specifier of every `import("...")` over a string literal, as a call or as a type. */
  readonly lazy: readonly string[];
  /** The parsed module, for a rule that reads a node and not a word. */
  readonly source: ts.SourceFile;
  /** Every `import` and every `export ... from` of the module, in order. */
  readonly statements: readonly ModuleStatement[];
}

/**
 * readModule reads one module's text the way the rules below need it.
 *
 * Through the parser, because a doc comment is prose: an `@example` that writes an `import`, a
 * sentence that names a library and a `//` inside a URL are none of them code, and a pattern run
 * over the text reads each of them as code. `path` chooses the grammar by its extension, so a
 * built chunk is read as the JavaScript it is. The deliberate twin of the reader in
 * `@mountaya/elements`' own `boundary.test.ts`.
 */
const readModule = (path: string, text: string): ModuleRead => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const statements: ModuleStatement[] = [];
  const lazy: string[] = [];
  let code = "";
  let tokenEnd = 0;

  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteralLike(node.moduleSpecifier)
    ) {
      const typeOnly = ts.isImportDeclaration(node)
        ? node.importClause?.isTypeOnly === true
        : node.isTypeOnly;
      const bindings = ts.isImportDeclaration(node)
        ? node.importClause?.namedBindings
        : node.exportClause;
      const namesType =
        bindings !== undefined &&
        (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
        bindings.elements.some((element) => element.isTypeOnly);

      statements.push({
        form: ts.isImportDeclaration(node) ? "import" : "export",
        specifier: node.moduleSpecifier.text,
        takesType: typeOnly || namesType,
        typeOnly,
      });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteralLike(argument)) {
        lazy.push(argument.text);
      }
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteralLike(node.argument.literal)
    ) {
      lazy.push(node.argument.literal.text);
    }

    const children = node.getChildren(source).filter((child) => !ts.isJSDoc(child));
    if (children.length > 0) {
      for (const child of children) {
        visit(child);
      }
      return;
    }

    // A token. Between two of them there is white space and there are comments, and nothing
    // else, so taking the comments out of that stretch takes out every comment and no code.
    const start = Math.max(tokenEnd, node.getStart(source));
    const end = Math.max(start, node.end);
    code += text.slice(tokenEnd, start).replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    code += text.slice(start, end);
    tokenEnd = end;
  };

  visit(source);

  return { code, lazy, source, statements };
};

/** Each module read once per run, by its path on disk. */
const modules = new Map<string, ModuleRead>();
const moduleAt = (path: string): ModuleRead => {
  let read = modules.get(path);
  if (read === undefined) {
    read = readModule(path, readFileSync(path, "utf8"));
    modules.set(path, read);
  }

  return read;
};

/** A module's text with its comments taken out. What a string holds stays. */
const code = (path: string): string => moduleAt(path).code;

/**
 * pageScripts names the modules whose strings hold code for ANOTHER page: a script or a module
 * this package writes for a publisher to paste and never runs. Keyed by the path below `src`,
 * each valued by the sentence saying what the code is.
 *
 * The reach rules read a module's strings as its code, deliberately, since a URL or a call
 * written into a string is how most reaches are made. Code handed to someone else's page is
 * the one string that is not: its `fetch` and its `window` are that page's, and this package
 * calls neither. So these modules are read by those rules with every string literal blanked
 * ({@link codeOutsideStrings}), and a reach in their own code still fails. An entry whose module
 * no longer holds such a string fails as stale, so the list cannot outlive its reason.
 */
const pageScripts: Readonly<Record<string, string>> = {
  "/embed/rules/snippet.ts":
    "buildEmbedSessionScript writes the script a publisher pastes beside the hosted embed's " +
    "iframe, which answers the embed's request for a session token from their own endpoint.",
  "/embed/rules/tableCode.ts":
    "buildEmbedTableCode writes the React module a developer pastes into their own application " +
    "to render one of an itinerary's tables, which asks their own endpoint for a session token " +
    "where the organization requires one.",
};

/**
 * outsideStrings is a module's code with its comments taken out and the text of every string
 * literal blanked, the quotes kept: what the module itself does, read apart from what it writes.
 * A template's substitutions are code, and stay.
 */
const outsideStrings = (path: string, text: string): string => {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext, true);
  const blanks: Array<[number, number]> = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      blanks.push([node.getStart(source) + 1, node.end - 1]);
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  let blanked = text;
  for (const [start, end] of blanks.sort(([a], [b]) => b - a)) {
    blanked = `${blanked.slice(0, start)}${" ".repeat(Math.max(0, end - start))}${blanked.slice(end)}`;
  }

  return readModule(path, blanked).code;
};

/** codeOutsideStrings is {@link outsideStrings} of the module on disk at `path`. */
const codeOutsideStrings = (path: string): string =>
  outsideStrings(path, readFileSync(path, "utf8"));

/** The code the reach rules read: a page script's module without its strings, any other whole. */
const reachCode = (path: string): string =>
  pageScripts[path.slice(SRC.length)] === undefined ? code(path) : codeOutsideStrings(path);

/** Every module a file names, through a statement or through an `import()`. */
const specifiersOf = ({ lazy, statements }: ModuleRead): string[] => [
  ...statements.map(({ specifier }) => specifier),
  ...lazy,
];

/** Whether a module constructs an `Intl` formatter itself: a `new Intl.Something(...)`. */
const constructsIntl = ({ source }: ModuleRead): boolean => {
  let found = false;

  const visit = (node: ts.Node): void => {
    if (
      ts.isNewExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      /(?:^|\.)Intl$/.test(node.expression.expression.getText(source))
    ) {
      found = true;
      return;
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** The class named by every `throw new Name(...)` of a module, in order. */
const thrownClassesOf = ({ source }: ModuleRead): string[] => {
  const thrown: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isThrowStatement(node) && ts.isNewExpression(node.expression)) {
      thrown.push(node.expression.expression.getText(source));
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return thrown;
};

/** Every `class Name extends Base` a module declares, as the name and the base it extends. */
const extendedClassesOf = ({ source }: ModuleRead): Map<string, string> => {
  const extended = new Map<string, string>();

  const visit = (node: ts.Node): void => {
    if (ts.isClassDeclaration(node) && node.name !== undefined) {
      for (const clause of node.heritageClauses ?? []) {
        const [base] = clause.types;
        if (clause.token === ts.SyntaxKind.ExtendsKeyword && base !== undefined) {
          extended.set(node.name.text, base.expression.getText(source));
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return extended;
};

/**
 * Every place a module reaches `@mountaya/elements` in a way its shipped declarations or its
 * runtime cannot afford, as `"<form> <specifier>"`.
 *
 * An import or re-export of a renderer-bound entry (the root, `./draw`, `./editor`, `./testing`,
 * `./video`) is a reach in any form, type-only included. So is an `import("...")` of one, which
 * is either a dynamic value import or a type query, and names the entry either way. An entry in
 * {@link NAMES_RENDERER_TYPES_ELEMENTS} is a reach only where a TYPE is taken: an `import type`,
 * an `export type`, a `type` name inside a brace list, or an `import("...")`, whose type is the
 * module's namespace.
 */
const elementsReachesIn = ({ lazy, statements }: ModuleRead): string[] => {
  const reaches: string[] = [];

  for (const { form, specifier, takesType } of statements) {
    if (!specifier.startsWith("@mountaya/elements")) {
      continue;
    }

    if (!RENDERER_FREE_ELEMENTS.includes(specifier)) {
      reaches.push(`${form} ${specifier}`);
      continue;
    }

    if (NAMES_RENDERER_TYPES_ELEMENTS.includes(specifier) && takesType) {
      reaches.push(`${form} type ${specifier}`);
    }
  }

  for (const specifier of lazy) {
    if (
      specifier.startsWith("@mountaya/elements") &&
      (!RENDERER_FREE_ELEMENTS.includes(specifier) ||
        NAMES_RENDERER_TYPES_ELEMENTS.includes(specifier))
    ) {
      reaches.push(`import() ${specifier}`);
    }
  }

  return reaches;
};

/** An expression with the `as const`, the `satisfies` and the parentheses around it taken off. */
const unwrapped = (expression: ts.Expression): ts.Expression =>
  ts.isAsExpression(expression) ||
  ts.isSatisfiesExpression(expression) ||
  ts.isParenthesizedExpression(expression)
    ? unwrapped(expression.expression)
    : expression;

/**
 * The tool names a module's contract tables declare: the keys of every top-level `const` whose
 * name ends in "ToolContracts" and whose value is an object literal.
 *
 * A key written in place is a declaration. A table spread into another declares nothing there,
 * so the assembled table, which writes no key of its own, answers an empty list.
 */
const declaredToolsOf = ({ source }: ModuleRead): string[] => {
  const tools: string[] = [];

  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) {
      continue;
    }

    for (const { initializer, name } of statement.declarationList.declarations) {
      const table = initializer === undefined ? undefined : unwrapped(initializer);
      if (
        !ts.isIdentifier(name) ||
        !name.text.endsWith("ToolContracts") ||
        table === undefined ||
        !ts.isObjectLiteralExpression(table)
      ) {
        continue;
      }

      for (const property of table.properties) {
        if (ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.name)) {
          tools.push(property.name.text);
        }
      }
    }
  }

  return tools;
};

/**
 * The module each default handler comes from, by tool name, as the specifier the handler
 * registry imports it by: the object `createStudioHandlers` returns, each value followed to the
 * import that binds it.
 *
 * A value that is no imported name answers `null`: a handler written in place has no module of
 * its own to sit in a topic, and the rule that reads this reports it.
 */
const defaultHandlerSpecifiersOf = ({ source }: ModuleRead): Map<string, string | null> => {
  const importedFrom = new Map<string, string>();
  const handlers = new Map<string, string | null>();

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteralLike(statement.moduleSpecifier)) {
      const bindings = statement.importClause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          importedFrom.set(element.name.text, statement.moduleSpecifier.text);
        }
      }

      continue;
    }

    if (!ts.isVariableStatement(statement)) {
      continue;
    }

    for (const { initializer, name } of statement.declarationList.declarations) {
      if (
        !ts.isIdentifier(name) ||
        name.text !== "createStudioHandlers" ||
        initializer === undefined ||
        !ts.isArrowFunction(initializer) ||
        ts.isBlock(initializer.body)
      ) {
        continue;
      }

      const defaults = unwrapped(initializer.body);
      if (!ts.isObjectLiteralExpression(defaults)) {
        continue;
      }

      for (const property of defaults.properties) {
        if (ts.isPropertyAssignment(property) && ts.isStringLiteralLike(property.name)) {
          handlers.set(
            property.name.text,
            ts.isIdentifier(property.initializer)
              ? (importedFrom.get(property.initializer.text) ?? null)
              : null,
          );
        }
      }
    }
  }

  return handlers;
};

/** A module that exists only as the text a control writes, read as a shipped module is. */
const probe = (text: string): ModuleRead => readModule("probe.ts", text);

describe("@mountaya/studio never-rules", () => {
  it("scans a non-trivial number of files", () => {
    // The control every rule below rests on. A walk that resolved nothing would report a clean
    // tree, and an emptiness assertion is the one shape that passes hardest when it breaks.
    expect(files.length).toBeGreaterThan(150);
    expect(testFiles.length).toBeGreaterThan(100);
  });

  it("reads a module through the parser, so a doc comment is neither a specifier nor code", () => {
    const read = probe(
      [
        "/**",
        " * Reads a preference the way the page's storage does.",
        " *",
        " * @example",
        ' * import { useMemo } from "react";',
        " * const format = new Intl.NumberFormat(locale);",
        " * throw new Error(localStorage.getItem(key));",
        " */",
        'import type { Position } from "geojson";',
        'import { type Clock, systemClock } from "./clock.js";',
        'export { distance } from "./distance.js";',
        'import "./effect.js";',
        'const lazy = () => import("./lazy.js");',
        'type Client = import("./client.js").Client;',
        "// fetch(url) is what this module never calls",
        'export const hint = "https://example.com/a"; // a trailing word',
        "export const pattern = /\\/\\*[^*]*\\*\\//;",
        "export type { Position };",
      ].join("\n"),
    );

    expect(read.statements).toEqual([
      { form: "import", specifier: "geojson", takesType: true, typeOnly: true },
      { form: "import", specifier: "./clock.js", takesType: true, typeOnly: false },
      { form: "export", specifier: "./distance.js", takesType: false, typeOnly: false },
      { form: "import", specifier: "./effect.js", takesType: false, typeOnly: false },
    ]);
    expect(read.lazy).toEqual(["./lazy.js", "./client.js"]);

    // The comments are gone, and what a string or a pattern holds is not one.
    expect(read.code).not.toMatch(/react|Intl|fetch|localStorage|trailing/);
    expect(read.code).toContain('"https://example.com/a";');
    expect(read.code).toContain("/\\/\\*[^*]*\\*\\//;");

    expect(constructsIntl(read)).toBe(false);
    expect(constructsIntl(probe("export const f = new Intl.NumberFormat();"))).toBe(true);
    expect(thrownClassesOf(read)).toEqual([]);
    expect(thrownClassesOf(probe('throw new RangeError("out of range");'))).toEqual(["RangeError"]);
  });

  it("never calls fetch or XMLHttpRequest", () => {
    // The division the whole family is built on: this package is handed a client and calls it.
    // A module that fetched would be duplicating `@mountaya/client` badly (its credentials, its
    // retries, its error taxonomy, its date decoding) and would do it in the one place a
    // consumer cannot swap out.
    for (const file of files) {
      expect(reachCode(file), file).not.toMatch(/\bfetch\s*\(/);
      expect(reachCode(file), file).not.toMatch(/\bXMLHttpRequest\b/);
    }
  });

  it("reads a page script's module without its strings, and holds the list to its reason", () => {
    // Each entry still writes a page script: read whole, it names a reach. A module that stopped
    // writing one has nothing left to exempt.
    for (const path of Object.keys(pageScripts)) {
      expect(code(join(SRC, path)), path).toMatch(/\bfetch\s*\(|\bwindow\.\w/);
    }

    // The blanking reaches a string's text and nothing else: a call in the module's own code is
    // still read.
    const fetchCall = /\bfetch\s*\(/;
    expect(outsideStrings("probe.ts", 'const script = "fetch(endpoint)";')).not.toMatch(fetchCall);
    expect(outsideStrings("probe.ts", "const script = `window.open(x)`;")).not.toMatch(
      /\bwindow\.\w/,
    );
    expect(outsideStrings("probe.ts", 'const script = "a"; fetch(endpoint);')).toMatch(fetchCall);
    expect(codeOutsideStrings(join(SRC, "embed/rules/snippet.ts"))).toMatch(
      /export const buildEmbedSessionScript/,
    );
  });

  it("does not depend on React, a renderer, or a design system", () => {
    // Three bans, one reason: this package has to be callable from a worker, a server render, a
    // Node script and a React Native runtime with no DOM. Each of these would end that, and each
    // would resolve quietly in this workspace, which has React, MapLibre and Mantine installed,
    // so nothing here would fail and the package would ship a dependency it declares nowhere.
    const BANNED = [
      /^react(?:-dom)?(?:\/|$)/,
      /^maplibre-gl(?:\/|$)/,
      /^@mantine\//,
      /^@mountaya\/[a-z-]*-react(?:\/|$)/,
    ];
    const banned = (read: ModuleRead): string[] =>
      specifiersOf(read).filter((specifier) => BANNED.some((pattern) => pattern.test(specifier)));

    for (const file of files) {
      expect(banned(moduleAt(file)), file).toEqual([]);
    }

    // The controls: each ban on the specifier it names, and prose that names one on nothing.
    expect(
      banned(
        probe(
          [
            'import { useMemo } from "react";',
            'import { createRoot } from "react-dom/client";',
            'import type { Map } from "maplibre-gl";',
            'export { Button } from "@mantine/core";',
            'const host = () => import("@mountaya/studio-react");',
          ].join("\n"),
        ),
      ),
    ).toEqual([
      "react",
      "react-dom/client",
      "maplibre-gl",
      "@mantine/core",
      "@mountaya/studio-react",
    ]);
    expect(
      banned(probe('/** A binding writes `import { useStore } from "react"`. */\nexport {};\n')),
    ).toEqual([]);
    expect(banned(probe('import { createStore } from "zustand/vanilla";'))).toEqual([]);
  });

  it("names no stacking order", () => {
    // The sibling of the ban above, for the leak an import cannot catch: a constant that names no
    // framework and exists only because of one. A modal's stacking order is a reason that is
    // Mantine's in every word (above a Modal's default 200, below Notifications' 400), so the
    // number means nothing in the one place this package exists to be re-read from, a port with
    // no Mantine in it. It sits beside the theme that explains it, in `@mountaya/studio-react`.
    //
    // A stacking order is a fact about a rendered document, and this package renders none. The map's
    // own ladder is `LayerRank` in `@mountaya/elements`, which is paint order inside a canvas rather
    // than a CSS concern, which is why the rule is spelled as z-index rather than as "layering".
    const stacking = /z[-_ ]?index/i;

    // Both controls, because a pattern this narrow is the kind that silently stops matching.
    expect(stacking.test("export const CONFIRM_MODAL_Z_INDEX = 250;")).toBe(true);
    expect(stacking.test("zIndex: COPILOT_PANEL_Z_INDEX")).toBe(true);
    expect(stacking.test("rankForTileLayer(layer, tileSourceLayerRanks)")).toBe(false);

    for (const file of files) {
      expect(code(file), `${file} names a stacking order`).not.toMatch(stacking);
    }
  });

  it("imports @mountaya/client for TYPES ONLY", () => {
    // The wire vocabulary is named here and fetched nowhere, so the client is an OPTIONAL peer:
    // a consumer driving the studio against their own transport installs no Mountaya client at
    // all, and an erased import is what makes that resolvable. A value import would make the
    // peer required in practice while the manifest went on calling it optional.
    //
    // The whole statement, never a `type` name inside a brace list: under `verbatimModuleSyntax`
    // an `import { type X } from "@mountaya/client"` erases its names and keeps the import.
    const valueReaches = (read: ModuleRead): string[] => [
      ...read.statements
        .filter(
          ({ specifier, typeOnly }) => /^@mountaya\/client(?:\/|$)/.test(specifier) && !typeOnly,
        )
        .map(({ form, specifier }) => `${form} ${specifier}`),
      ...read.lazy
        .filter((specifier) => /^@mountaya\/client(?:\/|$)/.test(specifier))
        .map((specifier) => `import() ${specifier}`),
    ];
    let named = 0;

    for (const file of files) {
      const read = moduleAt(file);

      expect(valueReaches(read), file).toEqual([]);
      named += read.statements.filter(({ specifier }) => specifier === "@mountaya/client").length;
    }

    // A positive control, then the planted ones: with no import of the client anywhere the loop
    // above asserts nothing.
    expect(named).toBeGreaterThan(0);
    expect(valueReaches(probe('import type { RestSchema } from "@mountaya/client";'))).toEqual([]);
    expect(valueReaches(probe('import { type RestSchema } from "@mountaya/client";'))).toEqual([
      "import @mountaya/client",
    ]);
    expect(valueReaches(probe('export { Mountaya } from "@mountaya/client";'))).toEqual([
      "export @mountaya/client",
    ]);
    expect(valueReaches(probe('const load = () => import("@mountaya/client/browser");'))).toEqual([
      "import() @mountaya/client/browser",
    ]);
  });

  it("names the elements' search entry for TYPES ONLY", () => {
    // Nearly every contract reads `bus/contracts/shared.ts`, so a value that module takes from
    // `@mountaya/elements/search` puts that entry, its engine included, in the runtime graph of
    // every studio entry that reaches a contract. The one value the contracts need of it, the
    // ceiling of a result limit, is published as well by `@mountaya/elements/geo`, which they
    // load already. So the search entry is named here for its types, which erase.
    const searchEntry = /^@mountaya\/elements\/search$/;
    const valueReaches = (read: ModuleRead): string[] => [
      ...read.statements
        .filter(({ specifier, typeOnly }) => searchEntry.test(specifier) && !typeOnly)
        .map(({ form, specifier }) => `${form} ${specifier}`),
      ...read.lazy
        .filter((specifier) => searchEntry.test(specifier))
        .map((specifier) => `import() ${specifier}`),
    ];
    let named = 0;

    for (const file of files) {
      const read = moduleAt(file);

      expect(
        valueReaches(read),
        `${relative(SRC, file)}: read SEARCH_LIMIT_MAX from @mountaya/elements/geo`,
      ).toEqual([]);
      named += read.statements.filter(({ specifier }) => searchEntry.test(specifier)).length;
    }

    // A positive control, then the planted ones: with no import of the entry anywhere the loop
    // above asserts nothing.
    expect(named).toBeGreaterThan(0);
    expect(
      valueReaches(probe('import type { SearchFetch } from "@mountaya/elements/search";')),
    ).toEqual([]);
    expect(
      valueReaches(probe('import { SEARCH_LIMIT_MAX } from "@mountaya/elements/search";')),
    ).toEqual(["import @mountaya/elements/search"]);
    expect(valueReaches(probe('const load = () => import("@mountaya/elements/search");'))).toEqual([
      "import() @mountaya/elements/search",
    ]);
  });

  it("reaches @mountaya/elements only through its renderer-free entries, types included", () => {
    // A VALUE import from `./editor`, `./draw` or `./video` puts MapLibre in the runtime graph of a
    // package that renders nothing. A TYPE import from one puts it in the declaration graph
    // instead: it erases from the JavaScript and ships in every `.d.ts` that names the type, so a
    // consumer who took this package precisely because it is renderer-free still needs
    // `maplibre-gl` installed to type-check it. Both are refused, and the map client's shapes are
    // named from `./map-client`, which publishes them with no renderer in its declarations.
    // `scripts/check/packaging/declaration-graph.test.mjs` walks the built declarations for the
    // same promise; this rule is the source half, which names the offending file.
    const offenders = files.flatMap((file) =>
      elementsReachesIn(moduleAt(file)).map((reach) => `${relative(SRC, file)}: ${reach}`),
    );

    expect(
      offenders,
      "Name the map client's shapes from @mountaya/elements/map-client and the label languages " +
        "from @mountaya/elements/i18n.",
    ).toEqual([]);

    // The planted controls. The first is the type-only import a rule reading only the import's
    // form would accept, which is exactly the reach this rule refuses.
    expect(
      elementsReachesIn(probe('import type { MapClient } from "@mountaya/elements/editor";')),
    ).toEqual(["import @mountaya/elements/editor"]);
    expect(
      elementsReachesIn(probe('import { type MapClient } from "@mountaya/elements/editor";')),
    ).toEqual(["import @mountaya/elements/editor"]);
    expect(
      elementsReachesIn(probe('export type { SegmentDraft } from "@mountaya/elements/video";')),
    ).toEqual(["export @mountaya/elements/video"]);
    expect(
      elementsReachesIn(probe('import type { MountayaMap } from "@mountaya/elements";')),
    ).toEqual(["import @mountaya/elements"]);
    expect(
      elementsReachesIn(probe('type C = import("@mountaya/elements/editor").MapClient;')),
    ).toEqual(["import() @mountaya/elements/editor"]);
    expect(
      elementsReachesIn(probe('import { type MapLanguage } from "@mountaya/elements/style";')),
    ).toEqual(["import type @mountaya/elements/style"]);

    // And the forms that stay allowed: any import of a renderer-free entry, and a value from one
    // whose declarations name the renderer.
    expect(
      elementsReachesIn(probe('import type { MapClient } from "@mountaya/elements/map-client";')),
    ).toEqual([]);
    expect(
      elementsReachesIn(probe('import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";')),
    ).toEqual([]);
    expect(
      elementsReachesIn(
        probe('import { languageEndonym, type MapLanguage } from "@mountaya/elements/i18n";'),
      ),
    ).toEqual([]);

    // Prose that writes an import is no reach.
    expect(
      elementsReachesIn(
        probe(
          '/** A host writes `import { MountayaMap } from "@mountaya/elements"`. */\nexport {};\n',
        ),
      ),
    ).toEqual([]);

    // The scan's own control: the shipped source names the map client's entry, so an empty list
    // above is a fact about the imports rather than a scan that stopped matching.
    const named = files.filter((file) =>
      specifiersOf(moduleAt(file)).includes("@mountaya/elements/map-client"),
    );

    expect(
      named.length,
      "nothing names ./map-client; is the scan reading anything?",
    ).toBeGreaterThan(0);
  });

  it("reaches zustand through its vanilla entry alone, never the React one", () => {
    // The one import that would quietly put React back in this package. `zustand`'s root and
    // `zustand/react` both pull `react`, and they resolve here because this workspace has React
    // installed, so nothing here would fail, and the package would ship a React dependency it
    // declares nowhere. `zustand/vanilla` is the framework-free half: a store is a subscribable
    // object, and turning one into a hook is the rendering package's job.
    //
    // Written as a specifier scan rather than as a built-graph walk because the graph cannot see
    // it: `zustand` is external in the bundle, so a `zustand/react` import would leave the built
    // chunks looking exactly as clean as they do now.
    let vanilla = 0;

    for (const file of files) {
      for (const specifier of specifiersOf(moduleAt(file))) {
        if (/^zustand(?:\/|$)/.test(specifier)) {
          expect(specifier, file).toBe("zustand/vanilla");
          vanilla += 1;
        }
      }
    }

    // A positive control: with no zustand import anywhere the loop above asserts nothing.
    expect(vanilla).toBeGreaterThan(0);
  });

  it("imports zod as a namespace, which every bundler prunes", () => {
    // Zod's root publishes `z` as a namespace object that carries every member, its locales
    // included. A named `import { z } from "zod"` hands esbuild that object whole, and esbuild
    // keeps it: a module that builds one `z.object` weighs 453,033 B minified (92,689 B gzip)
    // under esbuild with the named form and 84,253 B (24,785 B gzip) with `import * as z`, whose
    // members esbuild prunes one by one. Rollup prunes both forms alike, so the cost falls on a
    // consumer whose bundler is esbuild or built on it. A default `import z from "zod"` is the
    // same object under another name, and is refused alike. A type-only import is erased and is
    // free in every form.
    const whole: string[] = [];
    let checked = 0;

    for (const file of files) {
      const { source } = moduleAt(file);
      for (const statement of source.statements) {
        if (
          !ts.isImportDeclaration(statement) ||
          !ts.isStringLiteralLike(statement.moduleSpecifier) ||
          statement.moduleSpecifier.text !== "zod" ||
          statement.importClause === undefined ||
          statement.importClause.isTypeOnly
        ) {
          continue;
        }

        checked += 1;
        const bindings = statement.importClause.namedBindings;
        if (
          statement.importClause.name !== undefined ||
          (bindings !== undefined &&
            ts.isNamedImports(bindings) &&
            bindings.elements.some(
              (element) =>
                !element.isTypeOnly && (element.propertyName ?? element.name).text === "z",
            ))
        ) {
          whole.push(relative(SRC, file).split(sep).join("/"));
        }
      }
    }

    // No module is exempt: one that takes zod whole fails by its path.
    expect(whole.sort()).toEqual([]);
    expect(checked).toBeGreaterThan(0);
    console.info(`zod-namespace: ${checked} checked, 0 exempt`);
  });

  it("declares only the runtime dependencies it can justify one by one", () => {
    // Three packages and a type package, each with the reason it is here rather than a policy
    // about how many there should be. Each is reached by the studio's logic, which is why
    // `@mountaya/elements` carries none of them.
    //
    // zod is the validation at the tool seam, and it is a dependency rather than something
    // hand-rolled because the schemas ARE the mutation boundary: a studio's rules are only worth
    // exporting if a caller driving them from outside our own UI is held to the same checks our
    // UI is, and "parse at the boundary" is not a thing to reimplement per rule. It stays
    // external in the bundle so a consumer already on zod 4 resolves one copy, which is what
    // keeps a `ZodError` thrown through our schemas narrowable on their side.
    //
    // zustand holds the stores, and taking it beats writing one. `zustand/vanilla` is ~1 KB, has
    // no dependencies of its own, and names `react` only as an OPTIONAL peer, so the
    // framework-free promise survives the install. What taking the official package really buys
    // is not the kilobyte: a hand-rolled createStore would have to stay bug-for-bug compatible
    // with `zustand/react`'s useStore contract forever, since consumers subscribe through it.
    // The discipline is the entry point rather than the package, and the scan above enforces it.
    //
    // suncalc is the sun's position for a point and an instant, which the studio's hillshade
    // lights terrain from. A hard dependency rather than an optional peer: it is ~4 KB with no
    // dependencies of its own, and there is no seam a consumer could cut to avoid it that would
    // not also cut the overlay it serves. The alternative is not "install less"; it is a second
    // implementation of solar-position astronomy, which is exactly the kind of arithmetic that is
    // wrong by a few degrees for a decade before anyone notices. It is reached by `./time` alone,
    // which is why that entry exists.
    //
    // @types/geojson carries no runtime code, but a consumer type-checking against
    // `GeoJSON.Feature` in our published types needs it resolvable.
    expect(Object.keys(packageJson.dependencies).sort()).toEqual([
      "@types/geojson",
      "suncalc",
      "zod",
      "zustand",
    ]);

    // The peers, and the one that is optional. `@mountaya/elements` is required because this
    // package is built on its renderer-free entries; `@mountaya/client` is optional because it
    // is named for types alone, which the rule above holds.
    expect(Object.keys(packageJson.peerDependencies).sort()).toEqual([
      "@mountaya/client",
      "@mountaya/elements",
    ]);
    expect(Object.keys(packageJson.peerDependenciesMeta)).toEqual(["@mountaya/client"]);
  });

  it("declares a runtime home for every bare specifier the shipped source imports", () => {
    // The rule the two lists above exist for. A specifier with no home resolves in this
    // checkout (the workspace has everything installed) and fails in a consumer's, as a module
    // not found at the moment they import the entry that reaches it.
    // `geojson` resolves through `@types/geojson` and through nothing else, which is the one
    // place an import and its runtime home are spelled differently.
    const typesProviders: Record<string, string> = { geojson: "@types/geojson" };
    const homes = new Set([
      ...Object.keys(packageJson.dependencies),
      ...Object.keys(packageJson.peerDependencies),
    ]);
    const orphans = new Set<string>();

    for (const file of files) {
      for (const specifier of specifiersOf(moduleAt(file))) {
        if (specifier.startsWith(".") || specifier.startsWith("node:")) {
          continue;
        }
        const named = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : (specifier.split("/")[0] ?? "");
        const bare = typesProviders[named] ?? named;

        if (!homes.has(bare)) {
          orphans.add(`${relative(SRC, file)} → ${specifier}`);
        }
      }
    }

    expect([...orphans].sort()).toEqual([]);
  });

  it("never reaches its own barrel from inside a module", () => {
    // A module importing `../index.js` makes the barrel a cycle participant and drags every
    // entry's graph into every other's. The failure is not an error: it is a `./time` bundle
    // that suddenly carries the whole contract table because one module took a convenient
    // re-export.
    const reachesOwnBarrel = /^(?:(?:\.\.\/)+index\.js|@mountaya\/studio(?:\/.*)?)$/;

    for (const file of files) {
      if (file.endsWith(`${sep}index.ts`)) {
        continue;
      }

      expect(
        specifiersOf(moduleAt(file)).filter((specifier) => reachesOwnBarrel.test(specifier)),
        file,
      ).toEqual([]);
    }

    for (const specifier of [
      "../index.js",
      "../../index.js",
      "@mountaya/studio",
      "@mountaya/studio/seams",
    ]) {
      expect(specifier).toMatch(reachesOwnBarrel);
    }
    for (const specifier of [
      "./index.js",
      "../seams/index.js",
      "@mountaya/studio-react",
      "../rules/index.js",
    ]) {
      expect(specifier).not.toMatch(reachesOwnBarrel);
    }
  });

  it("ships no i18n runtime and no licensed glyph data", () => {
    // The two whole-family bans, restated here because both are about what a consumer is made
    // to carry, so the package a port is written from is exactly where they have to be readable.
    //
    // A second translation engine costs a tree that already has one: this package holds its own
    // bundle and resolves a sentence with a property read, so a `t()` here would be a runtime
    // nobody asked for behind a lookup that needs none.
    //
    // The Nucleo licence forbids redistribution outright ("You can't sublicense, resell,
    // share, or redistribute the icons or modified versions"), so no package in this family may
    // carry that path data. This one names GLYPHS without holding any: `maneuverIcon` maps each
    // routing maneuver onto a role, and a role is a name a provider answers. A role is a name;
    // a path is the artwork. Putting the second beside the first is the mistake this refuses,
    // and it would be invisible: the table would simply start working without a provider, and
    // the first anyone would hear of it is a licence audit.
    //
    // The glyph ban names the SCOPE rather than the families a menu happens to draw from.
    // Nucleo publishes one package per family, so a rule spelling `nucleo-ui` and `nucleo-core`
    // waves through `nucleo-social-media` and every family after it, and the licence draws no
    // such distinction.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/["']i18next|react-i18next/);
      expect(code(file), file).not.toMatch(/nucleo-|MARKER_ICON_MARKUP|MARKER_ICON_PATHS/);
    }

    // The control, and it is the reason this rule is worth having rather than merely tidy: the
    // vocabulary IS here, and the scan reads the file that holds it. An absence asserted over a
    // tree with no glyphs in it at all would be a fact about the walk.
    const vocabulary = files.filter((file) => /maneuverIcon/.test(code(file)));

    expect(
      vocabulary.length,
      "nothing names the glyph vocabulary: is the scan reading anything?",
    ).toBeGreaterThan(0);
  });

  it("keeps src/testing a leaf", () => {
    // `./testing` publishes fixtures: a seeded tool bus, a fake viewer, a cache double. They are
    // an entry so a consumer's suite can stand on the same doubles Mountaya's own suites do, and
    // the whole value of that is that a consumer who never writes such a test never resolves a
    // line of it.
    //
    // Which holds only while the arrow points one way. A fixture is the easiest thing in the tree
    // to reach for (it already builds the object the caller wants), and one shipped module
    // importing one puts a seeded store on the runtime path of whatever entry reaches it.
    const importsFixtures = (file: string): boolean =>
      specifiersOf(moduleAt(file)).some((specifier) => /(?:^|\/)testing\//.test(specifier));

    const offenders = files
      .filter((file) => !relative(SRC, file).startsWith(`testing${sep}`))
      .filter(importsFixtures)
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);

    // The control: the suites import the fixtures through the very specifier shape the rule looks
    // for, so an empty list above is a fact rather than a regex that stopped matching.
    const importers = testFiles.filter(importsFixtures);

    expect(
      importers.length,
      "no suite imports the fixtures: is the rule above reading anything?",
    ).toBeGreaterThan(0);
    // The first case to read every suite, and a module is parsed once per run: the time this
    // takes is the parse of the whole tree, which a busy runner stretches past the default.
  }, 30_000);

  it("reaches the itinerary REST adapter only through the persistence seam", () => {
    // An itinerary write a tool makes goes through `ctx.api.persistence`, the seam a host chooses
    // once for the mount: the REST adapter by default, a record in memory for a demo, a sandbox or
    // `./testing`'s bus. A module importing the adapter's functions itself writes past that
    // choice, and puts the whole adapter on the path of every entry that reaches the module. The
    // import adapter is on the path of every tool bus, so a record it reads back comes from
    // `restItineraryRecord.ts`, which holds the one read and none of the writes.
    const adapter = join(SRC, "itinerary", "handlers", "restItineraries.ts");
    const importers = files
      .filter((file) =>
        moduleAt(file).statements.some(
          ({ specifier, typeOnly }) =>
            !typeOnly &&
            specifier.startsWith(".") &&
            join(dirname(file), specifier.replace(/\.js$/, ".ts")) === adapter,
        ),
      )
      .map((file) => relative(SRC, file));

    // One importer and not none: the seam is the control, so an empty list is a scan that
    // stopped resolving rather than a rule that holds.
    expect(importers).toEqual([join("data", "rules", "persistence.ts")]);
  });

  it("keeps a tool's contract in the topic whose default handler implements it", () => {
    // A default handler is typed by its verb's name (`StudioToolDefinition`), so a contract entry
    // and its handler compile together whichever directories hold them. The layout says what the
    // compiler does not: the topic is the directory and the kind is the directory below it, so
    // a listing of one topic's contracts beside its handlers is what that topic decides.
    //
    // A contract filed under the topic its NAME suggests breaks that reading twice. A port that
    // reimplements a topic lists its contracts and misses every verb another directory states
    // for it. And a change to one topic's verbs edits a module of another, so two changes to two
    // topics meet in one file.
    //
    // The handler decides and the name does not, because the name is where a verb is said and
    // the handler is where it is done: `studio.itinerary.segment.merge` is said of an itinerary
    // and done by the segment chain. A namespace several topics implement is stated once per
    // topic, each in the module the namespace names, which `bus/contracts/studioTools.test.ts`
    // holds, and the assembled table spreads them all.
    //
    // Read off the source by path. The registry's imports say which module implements a verb,
    // and a contract table's keys say which module states it.
    const registry = join(SRC, "bus", "rules", "handlerRegistry.ts");
    const handlerOf = new Map(
      [...defaultHandlerSpecifiersOf(moduleAt(registry))].map(([tool, specifier]) => [
        tool,
        specifier === null ? null : join(dirname(registry), specifier.replace(/\.js$/, ".ts")),
      ]),
    );
    const contractsOf = new Map<string, string[]>();

    for (const file of files.filter((module) => basename(dirname(module)) === "contracts")) {
      for (const tool of declaredToolsOf(moduleAt(file))) {
        contractsOf.set(tool, [...(contractsOf.get(tool) ?? []), file]);
      }
    }

    const topicOf = (file: string): string => relative(SRC, file).split(sep)[0] ?? "";
    const pathOf = (file: string): string => relative(SRC, file).split(sep).join("/");

    const apart = [...contractsOf].flatMap(([tool, contracts]) => {
      const handler = handlerOf.get(tool);

      return handler == null
        ? []
        : contracts
            .filter((contract) => topicOf(contract) !== topicOf(handler))
            .map(
              (contract) => `${tool}: stated in ${pathOf(contract)}, done in ${pathOf(handler)}`,
            );
    });

    expect(
      apart.sort(),
      "Move each entry into a contracts module of its handler's topic, named for the verb's " +
        "namespace, with the schemas only it reads, and spread that module's table in " +
        "bus/contracts/studioTools.ts.",
    ).toEqual([]);

    // Every verb is judged: one this rule cannot place is one it would pass in silence. A
    // contract with no default handler has no topic to be held to, and neither has a handler
    // the registry writes in place.
    expect(
      [...contractsOf.keys()].filter((tool) => handlerOf.get(tool) == null).sort(),
      "these contracts have no default handler imported from a module of its own",
    ).toEqual([]);
    expect(
      [...handlerOf.keys()].filter((tool) => !contractsOf.has(tool)).sort(),
      "these default handlers answer a verb no contracts module declares",
    ).toEqual([]);

    // The controls on the walk: a reader that resolved nothing reports a clean tree.
    expect(contractsOf.size).toBeGreaterThan(200);
    expect(pathOf(handlerOf.get("studio.alert.dismiss") ?? "")).toBe("chrome/handlers/alert.ts");
    expect((contractsOf.get("studio.alert.dismiss") ?? []).map(pathOf)).toEqual([
      "chrome/contracts/alert.ts",
    ]);
    expect(topicOf(join(SRC, "segments", "contracts", "segment.ts"))).toBe("segments");

    // And the planted ones, each reader on the forms the tree writes and on the ones it skips.
    expect(
      declaredToolsOf(
        probe(
          [
            'import { otherToolContracts } from "./other.js";',
            'const shared = { "studio.not.a.table": {} };',
            'export const firstToolContracts = { "studio.first.open": {}, "studio.first.close": {} } as const;',
            "export const assembledToolContracts = { ...firstToolContracts, ...otherToolContracts } as const;",
          ].join("\n"),
        ),
      ),
    ).toEqual(["studio.first.open", "studio.first.close"]);
    expect([
      ...defaultHandlerSpecifiersOf(
        probe(
          [
            'import { openFirst, close as closeFirst } from "../../first/handlers/first.js";',
            "const inPlace = () => ({ ok: true });",
            "export const createStudioHandlers = () => ({",
            '  "studio.first.close": closeFirst,',
            '  "studio.first.open": openFirst,',
            '  "studio.first.toggle": inPlace,',
            '  "studio.first.reset": () => ({ ok: true }),',
            "});",
          ].join("\n"),
        ),
      ),
    ]).toEqual([
      ["studio.first.close", "../../first/handlers/first.js"],
      ["studio.first.open", "../../first/handlers/first.js"],
      ["studio.first.toggle", null],
      ["studio.first.reset", null],
    ]);
  });

  it("declares the helpers of a type probe once, in the suites' shared harness", () => {
    // A conditional-type probe is written with `holds`, `refuted` and `Same`. Each suite that
    // declares its own states the rule of a probe again, and two copies of `Same` that differ
    // by one bracket are two probes that pass on different facts.
    //
    // Read through the parser: a declaration at a suite's top level, never a docblock or a
    // title that spells one of the names.
    const PROBE_HELPERS = ["holds", "refuted", "Same"];
    const declaresAHelper = ({ source }: ModuleRead): boolean =>
      source.statements.some(
        (statement) =>
          (ts.isTypeAliasDeclaration(statement) && PROBE_HELPERS.includes(statement.name.text)) ||
          (ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(
              (declaration) =>
                ts.isIdentifier(declaration.name) && PROBE_HELPERS.includes(declaration.name.text),
            )),
      );

    const declaring = testFiles
      .filter((file) => declaresAHelper(moduleAt(file)))
      .map((file) => relative(SRC, file).split(sep).join("/"));

    expect(
      declaring,
      'Import the helper from "test/typeProbes.js" in place of declaring it.',
    ).toEqual([]);

    // The controls: the harness declares all three, and the reader tells a declaration from a
    // use and from prose.
    const harness = join(ROOT, "test", "typeProbes.ts");
    expect(declaresAHelper(moduleAt(harness))).toBe(true);
    expect(
      declaresAHelper(probe("const holds = <T extends boolean>(expected: T): T => expected;")),
    ).toBe(true);
    expect(declaresAHelper(probe("type Same<A, B> = [A] extends [B] ? true : false;"))).toBe(true);
    expect(
      declaresAHelper(
        probe(
          [
            'import { holds, type Same } from "../../../test/typeProbes.js";',
            "/** holds asserts a type-level fact. */",
            "expect(holds<Same<1, 1>>(true)).toBe(true);",
          ].join("\n"),
        ),
      ),
    ).toBe(false);
  });

  it("states what a topic answers under its contracts, with no schema read from a handler", () => {
    // A contract states a verb's `input` and its `output`, and a port lists a topic's
    // `contracts/` to learn both. A schema declared beside a handler and imported from there is
    // one that listing misses: the reader follows an import into `handlers/`, where the modules
    // are the ones a port rewrites and the schemas the ones it must keep. It also puts a handler
    // module, with everything it imports, on the path of every entry that reaches the contract.
    //
    // By path, as the rule above is: the kind is the directory, so a specifier that climbs into
    // a `handlers` directory names a handler module whichever topic it is in.
    const readsAHandler = (specifier: string): boolean =>
      specifier.startsWith(".") && specifier.split("/").includes("handlers");

    const contracts = files.filter((file) => basename(dirname(file)) === "contracts");
    const offenders = contracts.flatMap((file) =>
      specifiersOf(moduleAt(file))
        .filter(readsAHandler)
        .map((specifier) => `${relative(SRC, file).split(sep).join("/")} reads ${specifier}`),
    );

    expect(
      offenders.sort(),
      "Move the schema into a module of the topic's contracts/ and import it from there.",
    ).toEqual([]);

    // The controls: the walk reads contract modules, and the predicate tells the two spellings a
    // handler module is reached by from a sibling kind and from a module of its own name.
    expect(contracts.length).toBeGreaterThan(20);
    expect(readsAHandler("../handlers/snapshot.js")).toBe(true);
    expect(readsAHandler("../../layers/handlers/restLayers.js")).toBe(true);
    expect(readsAHandler("./handlers.js")).toBe(false);
    expect(readsAHandler("../../bus/rules/handlerRegistry.js")).toBe(false);
    expect(readsAHandler("@mountaya/studio/handlers")).toBe(false);
  });

  it("keeps the collection contract clear of its topic's rules", () => {
    // The tool contracts sit in the chunk the `./handlers`, `./testing` and `./agent` entries
    // share. A contract that reads its topic's rules module brings the role sets, the edit
    // predicates and the form schema into that chunk for the bounds alone, so the bounds are
    // read where they are declared, in the rules every topic shares.
    const contract = join(SRC, "collections", "contracts", "collection.ts");
    const specifiers = specifiersOf(moduleAt(contract));
    const readsItsTopicRules = (specifier: string): boolean => specifier.startsWith("../rules/");

    expect(specifiers).toContain("../../edit/rules/draftMetadata.js");
    expect(
      specifiers.filter(readsItsTopicRules),
      "Read the bound from edit/rules/draftMetadata.ts, where it is declared.",
    ).toEqual([]);

    // The controls: the walk reads the contract as a module, comments apart, and the predicate
    // tells the topic's own rules from another topic's.
    expect(files).toContain(contract);
    expect(readsItsTopicRules("../rules/collections.js")).toBe(true);
    expect(readsItsTopicRules("../../edit/rules/draftMetadata.js")).toBe(false);
    expect(
      specifiersOf(
        readModule(
          "collection.ts",
          [
            '// A sentence that quotes one: import { bound } from "../rules/collections.js";',
            'import { displayNameSchema } from "../../edit/rules/draftMetadata.js";',
          ].join("\n"),
        ),
      ).filter(readsItsTopicRules),
    ).toEqual([]);
  });

  describe("the built artifact", () => {
    // One build serves every assertion below. The source rules above and the bundle rules here
    // can diverge through a misconfigured `external` or entry list, which is why the artifact is
    // built and read rather than assumed.
    beforeAll(() => {
      // The task graph has `build` run before `test`, so this is here for a developer running the
      // suite on its own. It is CONDITIONAL because the build cleans before it writes: an
      // unconditional rebuild empties this package's `dist` for the length of the build, and
      // every task scheduled against that directory reads the empty version.
      if (!existsSync(join(ROOT, "dist", "index.js"))) {
        execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
      }
    }, 120_000);

    /** The entry points this package publishes, derived from `exports` rather than listed. */
    const ENTRIES = Object.keys(packageJson.exports)
      .filter((subpath) => !subpath.endsWith(".json"))
      .map((subpath) => (subpath === "." ? "" : subpath.slice(2)));

    it("publishes the entries the manifest promises", () => {
      // The derivation's own control: a filter that over-matched would empty every loop below and
      // turn each of those assertions green in one line.
      expect(ENTRIES.length).toBeGreaterThan(4);
      for (const entry of ENTRIES) {
        expect(existsSync(join(ROOT, "dist", entry, "index.js")), entry).toBe(true);
      }
    });

    it.each(ENTRIES)("ships an entry for %s that reaches no renderer and no React", (entry) => {
      // The promise as a property of the tarball. The source scan above can be satisfied by a
      // module that is never bundled, and it can be defeated by an `external` list that lets a
      // transitive import through: only the built graph answers what a consumer resolves.
      const graph = new Set<string>();
      const reached = new Set<string>();

      const walk = (file: string): void => {
        if (graph.has(file) || !existsSync(file)) {
          return;
        }
        graph.add(file);

        // Through the parser: the bundler keeps a member's doc comment in a chunk, and an
        // `@example` there that writes an import names nothing the chunk resolves.
        for (const specifier of specifiersOf(moduleAt(file))) {
          if (specifier.startsWith(".")) {
            walk(join(file, "..", specifier));
            continue;
          }
          reached.add(specifier);
        }
      };

      const entryFile = join(ROOT, "dist", entry, "index.js");
      walk(entryFile);

      // A positive control: an entry that resolved to nothing would pass every assertion below.
      // Stated as "the walk followed what the entry re-exports" rather than as a module count,
      // because a leaf entry legitimately compiles to one file (`./time` is one function and one
      // import), and a floor of two would fail it for being small rather than for being unwalked.
      const reExports = existsSync(entryFile)
        ? moduleAt(entryFile).statements.filter(({ specifier }) => specifier.startsWith("."))
        : [];
      expect(graph.size).toBeGreaterThan(reExports.length > 0 ? 1 : 0);

      // Any `@mountaya/elements` specifier the renderer-free list does not name, rather than a
      // spelled-out list of the renderer-bound entries. A spelled-out form reads as complete and is
      // not: one naming `./editor`, `./draw` and `./video` says nothing about the package ROOT,
      // which is the entry that constructs the map.
      //
      // Derived from the neighbour's manifest, so the answer moves when its entry points do: a
      // renderer-bearing entry added there is forbidden here the day it exists, and a
      // renderer-free one is allowed without anyone editing this line.
      const forbidden = [...reached].filter(
        (specifier) =>
          specifier === "react" ||
          specifier === "react-dom" ||
          specifier === "maplibre-gl" ||
          specifier.startsWith("@mantine/") ||
          (specifier.startsWith("@mountaya/elements") &&
            !RENDERER_FREE_ELEMENTS.includes(specifier)) ||
          /-react$/.test(specifier),
      );

      expect(forbidden, `${entry || "."} reaches a renderer or a framework`).toEqual([]);
    });
  });

  it("throws only the elements error family", () => {
    // The rule `@mountaya/elements` and `@mountaya/elements-react` keep, held here too, so an
    // application's `catch (e) { if (e instanceof MountayaElementsError) }` covers every misuse
    // of this package rather than a half nobody decided.
    //
    // The family is the ELEMENTS' rather than a studio one of its own: a consumer narrows on ONE
    // family across the whole stack, and a second class hierarchy would mean two. The classes
    // this package's own rules raise (`RevisionConflictError`, `SegmentDeleteNotEdgeError`)
    // extend it, which keeps that true while still letting a caller name the specific failure.
    //
    // A bare `throw err` rethrow carries someone else's error through unchanged and is
    // deliberately not matched: it is the correct thing to do with a caught error.
    //
    // The family is the two classes `@mountaya/elements/errors` publishes and every class of the
    // shipped source that extends one of them, however far down. Derived from the `extends`
    // clauses, so a class a rule declares for its own refusal is in the family the day it is
    // written and a class that extends `Error` is refused the same day.
    const roots = new Set(["MountayaElementsError", "MountayaElementsNotFoundError"]);
    const baseOf = new Map<string, string>();

    for (const file of files) {
      for (const [name, base] of extendedClassesOf(moduleAt(file))) {
        baseOf.set(name, base);
      }
    }

    const inFamily = (name: string, seen = new Set<string>()): boolean => {
      if (roots.has(name)) {
        return true;
      }

      const base = baseOf.get(name);
      if (base === undefined || seen.has(name)) {
        return false;
      }

      return inFamily(base, seen.add(name));
    };

    const thrown: string[] = [];

    for (const file of files) {
      for (const name of thrownClassesOf(moduleAt(file))) {
        thrown.push(name);
        expect(inFamily(name), `${file}: throw new ${name}`).toBe(true);
      }
    }

    // Positive controls: a walk that found no throw at all would pass vacuously, the package's
    // own classes are read as members, and a platform class is not one.
    expect(thrown.length).toBeGreaterThan(0);
    expect(baseOf.get("StudioPluginError")).toBe("MountayaElementsError");
    expect(inFamily("StudioPluginError")).toBe(true);
    expect(inFamily("RevisionConflictError")).toBe(true);
    expect(inFamily("Error")).toBe(false);
    expect(inFamily("TypeError")).toBe(false);
    expect([
      ...extendedClassesOf(probe("class Mine extends Error {}\nexport { Mine };\n")),
    ]).toEqual([["Mine", "Error"]]);
  });

  it("reaches the browser and the outside world only from seams/", () => {
    // One rule, and the same reason behind every reach it covers: each is an answer a HOST may
    // need to give differently, and a reach written inline is one a consumer cannot rebind.
    // `localStorage` is refused outright by a private-mode browser and absent in a worker; a
    // third-party origin is blocked in some markets and wrong for a white-labelled deployment;
    // a permission prompt is the host's to raise; and where a produced file goes is a disk in a
    // browser, a share sheet on a phone and nowhere at all in a server render. Each has a seam
    // (`StudioStorage`, `StudioLinks`, `GeolocationSeam`, `StudioSaveFile`) and a defined
    // absence.
    //
    // The PATTERN is the DOM-global set `@mountaya/client`'s own rule uses, rather than a list of
    // named reaches, because a list of named reaches is how a download anchor gets in:
    // `document.createElement("a")` is not `localStorage`, is not `navigator.geolocation` and is
    // not `google.com`, so a package whose README opens by saying it renders nothing could build
    // DOM nodes in a handler with nothing noticing.
    //
    // The second set is not about the DOM (a worker has `crypto` and Node has `Blob`): `crypto`,
    // `Blob`, `Date.now` and `Math.random` are about DETERMINISM, which is the property that makes
    // a rule reproducible in a second language and pinnable in a fixture. A studio rendered into a
    // video frame twice must produce the same ids twice, and it cannot while a handler draws them
    // from the platform.
    //
    // The seams are `ids` for a minted handle and `clock` for a moment; `Blob` has no seam
    // because it has no business here at all: `StudioSaveFile` carries bytes, and the host that
    // knows it is in a browser is the one that makes a platform object out of them.
    //
    // Comments stripped first: the seams themselves explain what they wrap, in these words.
    // A member access rather than the bare word: `code()` strips comments but not STRING
    // literals, and a tool's own description ends a sentence with "the next document.", which
    // `\bdocument\.` matches and `\bdocument\.\w` does not. `crypto` is matched bare, because
    // `typeof crypto !== "undefined"` is exactly the guard an inline mint is written with.
    const browser =
      /\b(?:document|navigator|window)\.\w|\b(?:localStorage|sessionStorage|crypto)\b|\bnew Blob\b|\bDate\.now\b|\bMath\.random\b|google\.com/;
    const reaching = files
      .filter((file) => !file.startsWith(join(SRC, "seams")))
      .filter((file) => browser.test(reachCode(file)))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(50);
    expect(
      reaching,
      "Read it through a seam on `@mountaya/studio/seams` instead: storage, links, geolocation, " +
        "saveFile, clock, ids.",
    ).toEqual([]);

    // Controls for the pattern, which a tightening would otherwise silently disable. The first
    // two are the spellings a narrower rule lets through.
    expect('localStorage.getItem("k")').toMatch(browser);
    expect('document.createElement("a")').toMatch(browser);
    expect("const documented = DOCUMENTED_RULES;").not.toMatch(browser);
    expect('"…lingers into the next document."').not.toMatch(browser);

    // And controls for the determinism set, each written the way a handler would write it.
    expect("segmentId: crypto.randomUUID()").toMatch(browser);
    expect('typeof crypto !== "undefined"').toMatch(browser);
    expect("new Blob([result.bytes])").toMatch(browser);
    // The `${}` below is the subject rather than a mistake: this is a source line quoted
    // verbatim so the pattern above can be held to matching it, and interpolating it would
    // test a different string than the one the source actually contains.
    // oxlint-disable-next-line no-template-curly-in-string -- quoted source, not an interpolation.
    expect("`wp-${Date.now()}`").toMatch(browser);
    expect("Math.floor(Math.random() * 1_000_000)").toMatch(browser);

    // The narrowness that keeps the widening from firing on prose and on names. A seam METHOD
    // named after what it wraps is the studio reading a seam, which is the thing being asked
    // for rather than the thing being banned.
    expect("clock.now()").not.toMatch(browser);
    expect("const cryptographic = false;").not.toMatch(browser);
    expect("ids.next()").not.toMatch(browser);

    // A reach written on a line that holds a URL, read the way a shipped module is read: a `//`
    // inside a string opens no comment, so the rest of the line is still code.
    expect(
      probe(
        "export const placeAt = (lat: number, lng: number): string =>\n" +
          // oxlint-disable-next-line no-template-curly-in-string -- quoted source, not an interpolation.
          "  `https://www.google.com/maps/@${lat},${lng},17z`;\n",
      ).code,
    ).toMatch(browser);
    expect(
      probe('export const stamp = (): string => "http://a.test/" + Date.now();\n').code,
    ).toMatch(browser);
    // And prose that names a reach is none.
    expect(
      probe(
        "/** Kept in `localStorage` by the seam. */\n// document.title is the host's\nexport {};\n",
      ).code,
    ).not.toMatch(browser);
  });

  it("constructs every Intl formatter through the elements' bounded cache", () => {
    // The rule `@mountaya/elements` keeps over its own tree, from this side of the boundary.
    // A formatter built here is one the shared memo cannot see, and this package's rules run
    // inside a dispatch a surface is waiting on.
    const constructing = files
      .filter((file) => constructsIntl(moduleAt(file)))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(50);
    expect(
      constructing,
      "Reach for numberFormat / dateTimeFormat / relativeTimeFormat / displayNames in @mountaya/elements/profile.",
    ).toEqual([]);

    // The controls: a construction is one, and prose that names one is not.
    expect(constructsIntl(probe("export const f = new Intl.NumberFormat();\n"))).toBe(true);
    expect(
      constructsIntl(
        probe(
          "/** Built by the cache, never by `new Intl.NumberFormat` here. */\nexport const f = 1;\n",
        ),
      ),
    ).toBe(false);
  });
});
