import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * A kind directory is a promise about what its files hold, and this gate holds the files to it.
 *
 * `lint-file-structure.mjs` puts every source file in a kind directory, and it decides that from
 * the path alone. That is half of the promise. A directory named `rules/` tells a reviewer, a port
 * author and a boundary test what is inside before anyone opens a file: pure functions and data,
 * nothing a framework has to run. A directory named `hooks/` tells them where the React hooks are.
 * A port's first job is to find every rule and reimplement it, and its second is to leave every
 * hook behind, and both are a directory listing only while each file holds what its directory
 * says. The path cannot tell whether it does. The file can.
 *
 * ## A hook is declared in `hooks/` or `providers/`
 *
 * An exported binding named `use` and a capital is a React hook, by React's own convention, and
 * its home is the kind that says so. A hook in `components/` is one a listing of `hooks/` misses;
 * a hook in `rules/` puts React state into the directory that promises none. `providers/` is a
 * home too, because a provider module mounts a context and publishes the hook that reads it, and
 * the two are one thing. Only the declaring module is judged: a barrel re-exporting a hook, or a
 * module re-exporting one it imported, declares nothing.
 *
 * ## A `rules/` module in a `*-react` package names a framework
 *
 * It imports `react`, `react-dom`, `@mantine/*`, `@tanstack/react-query` or a `@mountaya/*-react`
 * package; or it renders JSX, which this repository compiles into a `react/jsx-runtime` import
 * whether or not a line of source writes one; or it references a browser global in value or type
 * position. A module that does none of these names nothing a worker or a server render lacks, and
 * `AGENTS.md`'s rule of thumb applies to it: if a Flutter port would need it, it must not live in
 * a `*-react` package. It belongs in `@mountaya/studio` when it decides what a studio does, and in
 * `@mountaya/elements` when it is renderer-free maths or a contract of that package's.
 *
 * A browser global is DERIVED rather than listed: every name `lib.dom.d.ts` declares at global
 * scope that `lib.webworker.d.ts` does not. That is the document's own vocabulary (`document`,
 * `window`, `HTMLElement` and every element type, `getComputedStyle`, `matchMedia`,
 * `ResizeObserver`), and the subtraction keeps out the web standards a worker shares with a page,
 * which Node implements too and which name no framework (`URL`, `setTimeout`, `AbortController`,
 * `fetch`). A short written supplement puts back the few a worker declares that still reach the
 * page itself.
 *
 * A module whose every runtime export is a hook holds no rule at all. The hook rule reports it,
 * and moving it into `hooks/` is the whole of its fix, so this rule passes over it rather than
 * naming a second destination for the same file.
 *
 * ## Why a gate of its own
 *
 * `lint-file-structure.mjs` is a declared twin of `frontend/scripts/check/lint-file-structure.mjs` in
 * `mountaya/platform`, recorded as such in `vendoring.test.mjs`, and it promises never to read a
 * file's contents. Both rules here read nothing else. Written into the twin they would break the
 * promise and the pairing at once, so the layout gate decides where a file is from its name, and
 * this one decides whether what the file holds matches where it is.
 *
 * ## The one list
 *
 * A module that breaks the `rules/` rule is written down or it fails. `DESIGN_SYSTEM` is the one
 * list, and it is permanent: each entry is keyed by its path and valued by the sentence saying
 * why the module stays in the package that renders it. A violation missing from it fails. An
 * entry whose module names a framework, or whose file does not exist, fails as stale, since it
 * has nothing left to exempt. Its size is printed on every run rather than left for somebody to
 * count.
 *
 * No module waits for a move: one that names no framework and carries no design system belongs
 * in `@mountaya/studio` or `@mountaya/elements`, and the failure says so. The hook rule holds no
 * list either, so a hook declared outside `hooks/` and `providers/` fails.
 *
 * ## What it walks
 *
 * Every `.ts` and `.tsx` under `packages/<name>/src`, except a `*.test.*` (a suite is imported by
 * nothing) and a `*.gen.ts` (its names are the contract's). `testing/` is walked like every other
 * kind directory. It is a published kind, and being a fixture does not change where a hook or a
 * rule belongs; no hook and no `rules/` directory sits under one today, so a carve-out there would
 * be a hole with no file to point at.
 *
 * Syntax only, for the reason `lint-naming.mjs` gives: every name either rule reads is in the
 * source, so each file is parsed with `ts.createSourceFile` and nothing stands up a program or a
 * checker. Every file here is a module, so a name that no declaration or import in the file binds
 * is a global.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGES = join(ROOT, "packages");

/**
 * The `rules/` modules a rendering package keeps for good, keyed by path and valued by the
 * sentence saying why.
 *
 * A rendering package brings more than its components: its tokens, sizes and stacking order, its
 * class names and the attributes its markup carries, the words and prop contracts its own surfaces
 * share, and the browser SDK one of its controls loads. Some of that sits in `rules/`, imports
 * nothing framework-shaped, and still means nothing outside the package that renders it. Moving it
 * down would hand a rendering decision to a package that renders nothing, which
 * `@mountaya/studio`'s own boundary test refuses from the other side (it names no stacking order,
 * for one).
 */
const DESIGN_SYSTEM = {
  "packages/client-react/src/rules/catalogQueryOptions.ts":
    "The catalog reads as the options TanStack Query takes, typed by the tagged key of " +
    "operationQueryOptions.ts. The query cache is this package's to bind, and a framework-free " +
    "package has no cache entry to shape.",
  "packages/elements-react/src/controls/rules/streetViewLoader.ts":
    "Google's Maps JS API bootstrap. Its optional peer and the google.maps ambient types belong " +
    "to the package whose Street View control loads them, and moving it would put both into the " +
    "package a headless consumer installs.",
  "packages/elements-react/src/controls/rules/streetViewCorridor.ts":
    "The band the Street View control draws on the map around the itinerary it bounds a drop to: " +
    "its layer, its width at the map's scale and the colour it accepts. It is that control's own " +
    "rendering, and a package that renders nothing has no band to draw.",
  "packages/elements-react/src/elements/rules/sameMembers.ts":
    "How an element reads a prop a host writes inline, by its members rather than its identity. " +
    "A question about a binding's props, which a framework-free package takes none of.",
  "packages/elements-react/src/primitives/rules/cx.ts":
    "The class-name joiner every element root uses. Class names are how this package's markup is " +
    "styled, and a package with no markup has none to join.",
  "packages/elements-react/src/rules/strings.ts":
    "The type names of the words this package renders, republished where a consumer of the React " +
    "elements looks for them. The table itself lives in @mountaya/elements/i18n.",
  "packages/elements-react/src/theme/rules/tokenStyle.ts":
    "Renders a token override as the inline style an element root takes. The --mtya-* tokens are " +
    "how a consumer restyles this package's surfaces.",
  "packages/elements-react/src/theme/rules/tokens.ts":
    "The --mtya-* custom properties this package's elements are drawn with, and their fallbacks: " +
    "the restyling contract of its own stylesheet.",
  "packages/studio-react/src/controls/rules/constants.ts":
    "The Mantine radius and spacing tokens and the pixel width the studio's boxed map controls " +
    "are drawn with. They are values of the design system this package brings, and mean nothing " +
    "to a package that draws no control.",
  "packages/studio-react/src/import/rules/routingGuidePictures.ts":
    "The pictures a host hands the import routing guide this package draws. A prop contract of " +
    "its own surface, kept apart from the guide's provider so ./headless publishes it with " +
    "nothing of Mantine on its graph.",
  "packages/studio-react/src/internal/rules/editorRoot.ts":
    "The data attribute a studio's markup carries on its root, where what floats over its map is " +
    "mounted: a fact about this package's own markup, which no framework-free package renders.",
  "packages/studio-react/src/internal/rules/missingSeam.ts":
    "The sentence a hook throws when its seam is not mounted, naming the component to mount above " +
    "it. It belongs to the package whose hooks and components it names.",
  "packages/studio-react/src/itinerary/rules/cursorReadoutData.ts":
    "The already-formatted strings the header cursor strip renders: a presentational contract " +
    "between two surfaces of this package, with no rule in it for a port to reimplement.",
  "packages/studio-react/src/itinerary/rules/profileCursor.ts":
    "A scheme-aware CSS colour read from Mantine's custom properties, the design system this " +
    "package brings. @mountaya/elements refuses to name one, so the profile bar's cursor tint " +
    "stays here.",
  "packages/studio-react/src/itinerary/rules/profileModel.ts":
    "What the docked elevation profile draws, assembled from @mountaya/elements/profile: the " +
    "colour each stretch of curve is painted in, a Mantine custom property of the design system " +
    "this package brings, beside the bands and the chain it lays out along the same axis.",
  "packages/studio-react/src/rules/sizing.ts":
    "The pixel sizes this package draws at, spent as Mantine component props. The design system " +
    "is this package's to bring, and the numbers mean nothing without it.",
  "packages/studio-react/src/theme/rules/passwordManager.ts":
    "The attributes the density themes put on every studio text field so password managers leave " +
    "it alone. They are part of how this package's Mantine inputs render.",
  "packages/studio-react/src/theme/rules/tokenStyle.ts":
    "Renders a studio token override as the inline style its root and every element it mounts " +
    "take. The tokens are this package's own restyling contract.",
  "packages/studio-react/src/theme/rules/zIndex.ts":
    "The stacking ladder set between Mantine's own defaults. @mountaya/studio's boundary test " +
    "refuses a stacking order, so it stays beside the theme that explains every rung.",
  "packages/studio-react/src/video/rules/changeTo.ts":
    "Reads the string a Mantine segmented control or radio group reports back as the member of " +
    "the list the video wizard built it from. A question about this package's own controls, " +
    "which a package that draws none never asks.",
};

/** The lists the `rules/` rule reads, by the name a failure reports each under. */
const RULE_LISTS = { DESIGN_SYSTEM };

/** An exported binding of this shape is a hook: `use` and a capital, React's own convention. */
const HOOK = /^use[A-Z]/;

/** The kinds a hook is declared in. */
const HOOK_HOMES = new Set(["hooks", "providers"]);

/**
 * The packages whose import names a framework, matched with their subpaths: `react/jsx-runtime`
 * is React, and `react-dom/client` is react-dom. `@mantine/` and the `@mountaya/*-react` family
 * are matched by prefix and by name below.
 */
const FRAMEWORK_PACKAGES = ["@tanstack/react-query", "react", "react-dom"];

/** Whether an import specifier names a framework. */
const namesFramework = (specifier) =>
  FRAMEWORK_PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`)) ||
  specifier.startsWith("@mantine/") ||
  /^@mountaya\/[a-z0-9-]+-react(?:\/|$)/.test(specifier);

/** The directory the compiler's own `lib.*.d.ts` files sit in. */
const LIB = dirname(ts.getDefaultLibFilePath({}));

/** Every name one of the compiler's lib files declares at global scope. */
const globalsDeclaredBy = (file) => {
  const source = ts.createSourceFile(
    file,
    readFileSync(join(LIB, file), "utf8"),
    ts.ScriptTarget.ESNext,
    false,
  );
  const names = new Set();

  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const { name } of statement.declarationList.declarations) {
        if (ts.isIdentifier(name)) {
          names.add(name.text);
        }
      }
    } else if (statement.name !== undefined && ts.isIdentifier(statement.name)) {
      names.add(statement.name.text);
    }
  }

  return names;
};

/**
 * The page globals a dedicated worker declares too, which the subtraction therefore drops.
 *
 * Each still reaches the page a module runs in rather than a web standard: `navigator` is the
 * user agent (its clipboard, its geolocation, its language), `location` is the page's own
 * address, and the animation-frame pair is the display's refresh. `@mountaya/studio`'s boundary
 * test refuses `navigator` outside its seams for the same reason. The test below holds every
 * member to being declared by both lib files, so an entry the subtraction keeps anyway, or one
 * that is no global at all, fails rather than sitting here doing nothing.
 */
const PAGE_GLOBALS_A_WORKER_SHARES = [
  "cancelAnimationFrame",
  "location",
  "navigator",
  "requestAnimationFrame",
];

/** Every browser global: the document's own names, plus the page globals a worker shares. */
const browserGlobals = () => {
  const worker = globalsDeclaredBy("lib.webworker.d.ts");

  return new Set([
    ...[...globalsDeclaredBy("lib.dom.d.ts")].filter((name) => !worker.has(name)),
    ...PAGE_GLOBALS_A_WORKER_SHARES,
  ]);
};

const BROWSER_GLOBALS = browserGlobals();

/** The names a browser global is read off as a member: `globalThis.document`, `self["x"]`. */
const GLOBAL_OBJECTS = new Set(["globalThis", "self", "window"]);

/** Parses one module, as TSX when its extension says so. */
const parse = (path, text) =>
  ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.ESNext,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** The declarations that bind a name in the scope they sit in. */
const BINDERS = [
  ts.isBindingElement,
  ts.isClassDeclaration,
  ts.isClassExpression,
  ts.isEnumDeclaration,
  ts.isFunctionDeclaration,
  ts.isFunctionExpression,
  ts.isImportClause,
  ts.isImportEqualsDeclaration,
  ts.isImportSpecifier,
  ts.isInterfaceDeclaration,
  ts.isModuleDeclaration,
  ts.isNamespaceImport,
  ts.isParameter,
  ts.isTypeAliasDeclaration,
  ts.isTypeParameterDeclaration,
  ts.isVariableDeclaration,
];

/**
 * Every name a module binds, in any scope.
 *
 * Scope-blind on purpose, and the direction of the error is the point: a name the module binds
 * anywhere is never read as a global, so the worst a shadowed name can do is hide a reach into the
 * page and report the module as naming no framework. That is a red run somebody reads, where the
 * opposite error would be a module excused in silence.
 */
const boundNames = (source) => {
  const bound = new Set();

  const visit = (node) => {
    if (
      BINDERS.some((binds) => binds(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name)
    ) {
      bound.add(node.name.text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return bound;
};

/**
 * Whether an identifier NAMES something rather than reading a binding: a declaration's own name,
 * a member after a dot, an object key, a label, a JSX tag or attribute, a type predicate's
 * parameter, or a qualifier inside an `import("x")` type.
 */
const isNameSlot = (identifier) => {
  const { parent } = identifier;

  // `{ document }` in an object literal READS the binding it is named after.
  if (ts.isShorthandPropertyAssignment(parent)) {
    return false;
  }

  if (ts.isQualifiedName(parent)) {
    if (parent.right === identifier) {
      return true;
    }

    // The left end of `import("x").A.B` is a member of the imported module, not a global.
    let chain = parent;
    while (ts.isQualifiedName(chain.parent)) {
      chain = chain.parent;
    }

    return ts.isImportTypeNode(chain.parent) && chain.parent.qualifier === chain;
  }

  return [
    parent.label,
    parent.name,
    parent.parameterName,
    parent.propertyName,
    parent.qualifier,
    parent.tagName,
  ].includes(identifier);
};

/**
 * The member a node reads off a global object, or null: `globalThis.navigator`,
 * `self["matchMedia"]`, `typeof globalThis.document` in a type, and the `"document" in globalThis`
 * feature test a page-aware module is written with.
 */
const memberOfGlobal = (node, bound) => {
  const read = (object, member) =>
    ts.isIdentifier(object) && GLOBAL_OBJECTS.has(object.text) && !bound.has(object.text)
      ? member
      : null;

  if (ts.isPropertyAccessExpression(node)) {
    return read(node.expression, node.name.text);
  }

  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
    return read(node.expression, node.argumentExpression.text);
  }

  if (ts.isQualifiedName(node)) {
    return read(node.left, node.right.text);
  }

  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.InKeyword &&
    ts.isStringLiteralLike(node.left)
  ) {
    return read(node.right, node.left.text);
  }

  return null;
};

/** The specifier a node imports, or null: a declaration, a type query or a dynamic import. */
const specifierOf = (node) => {
  if (
    (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
    node.moduleSpecifier !== undefined &&
    ts.isStringLiteral(node.moduleSpecifier)
  ) {
    return node.moduleSpecifier.text;
  }

  if (
    ts.isImportTypeNode(node) &&
    ts.isLiteralTypeNode(node.argument) &&
    ts.isStringLiteral(node.argument.literal)
  ) {
    return node.argument.literal.text;
  }

  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments[0] !== undefined &&
    ts.isStringLiteral(node.arguments[0])
  ) {
    return node.arguments[0].text;
  }

  return null;
};

/** What names a framework in one module, as the reasons a reader would give. Empty for none. */
const frameworkNamedBy = (source) => {
  const bound = boundNames(source);
  const reasons = new Set();

  const visit = (node) => {
    const specifier = specifierOf(node);
    if (specifier !== null && namesFramework(specifier)) {
      reasons.add(`imports ${specifier}`);
    }

    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node) || ts.isJsxFragment(node)) {
      reasons.add("renders JSX");
    }

    if (
      ts.isIdentifier(node) &&
      BROWSER_GLOBALS.has(node.text) &&
      !bound.has(node.text) &&
      !isNameSlot(node)
    ) {
      reasons.add(`references ${node.text}`);
    }

    const member = memberOfGlobal(node, bound);
    if (member !== null && BROWSER_GLOBALS.has(member)) {
      reasons.add(`references ${member}`);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return [...reasons].sort();
};

/** Whether a statement carries the `export` keyword. */
const isExported = (statement) =>
  ts.canHaveModifiers(statement) &&
  (ts.getModifiers(statement) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
  );

/** The names a binding introduces, through any destructuring pattern. */
const bindingNames = (name) =>
  ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : bindingNames(element.name),
      );

/** The value names one top-level statement declares. */
const valuesDeclaredBy = (statement) => {
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap(({ name }) => bindingNames(name));
  }

  if (
    (ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isEnumDeclaration(statement)) &&
    statement.name !== undefined
  ) {
    return [statement.name.text];
  }

  return [];
};

/**
 * The values a module DECLARES and exports, split into hooks and everything else.
 *
 * A re-export declares nothing, whether it names another module (`export { useX } from "./x.js"`,
 * which is what a barrel is) or a binding the module imported (`import { useX } from "./x.js"`
 * followed by `export { useX }`). A local export list does declare, when the binding it names is
 * declared in the same module.
 */
const exportedValues = (source) => {
  const declared = new Set(source.statements.flatMap(valuesDeclaredBy));
  const hooks = new Set();
  const others = new Set();
  const record = (name) => (HOOK.test(name) ? hooks : others).add(name);

  for (const statement of source.statements) {
    if (isExported(statement)) {
      for (const name of valuesDeclaredBy(statement)) {
        record(name);
      }
    }

    if (ts.isExportAssignment(statement)) {
      others.add("default");
    }

    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      !statement.isTypeOnly &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        if (!element.isTypeOnly && declared.has((element.propertyName ?? element.name).text)) {
          record(element.name.text);
        }
      }
    }
  }

  return { hooks: [...hooks], others: [...others] };
};

/** The kind directory a path sits in, which is its parent's name. */
const kindOf = (path) => path.split("/").at(-2);

/** Whether a path is a `rules/` module of a `*-react` package: the modules the second rule reads. */
const isReactRule = (path) => {
  const [root, name = ""] = path.split("/");

  return root === "packages" && name.endsWith("-react") && kindOf(path) === "rules";
};

/**
 * Both rules over one module, read from its text, so a synthetic module and a real one are judged
 * by the same code.
 *
 * `path` is repository-relative and slash-separated, the shape every key in the lists takes.
 */
const judge = (path, text) => {
  const source = parse(path, text);
  const { hooks, others } = exportedValues(source);
  const homed = HOOK_HOMES.has(kindOf(path));
  const found = hooks.map((name) => ({ homed, key: `${path} ${name}` }));

  if (!isReactRule(path)) {
    return { hooks: found, rule: null };
  }

  const reasons = frameworkNamedBy(source);
  const hookModule = hooks.length > 0 && others.length === 0;

  return {
    hooks: found,
    rule: { hookModule, path, reasons, violates: reasons.length === 0 && !hookModule },
  };
};

/** Every `.ts` and `.tsx` under a directory, except a suite and a generated module. */
const sourcesIn = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);

    if (entry.isDirectory()) {
      return sourcesIn(path);
    }

    return /\.tsx?$/.test(entry.name) &&
      !/\.test\.tsx?$/.test(entry.name) &&
      !entry.name.endsWith(".gen.ts")
      ? [path]
      : [];
  });

/** The packages with a source tree, derived from the workspace rather than listed. */
const packageNames = () =>
  readdirSync(PACKAGES).filter((name) => existsSync(join(PACKAGES, name, "src")));

/** A repository-relative, slash-separated path. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Both rules over every module the walk reaches. */
const scanTree = () => {
  const judged = packageNames()
    .flatMap((name) => sourcesIn(join(PACKAGES, name, "src")))
    .map((file) => {
      const path = keyOf(file);

      return { path, ...judge(path, readFileSync(file, "utf8")) };
    });

  return {
    files: judged.map(({ path }) => path),
    hooks: judged.flatMap(({ hooks }) => hooks),
    rules: judged.flatMap(({ rule }) => (rule === null ? [] : [rule])),
  };
};

/** The tree's result, computed once: every test over the real tree reads the same walk. */
let scanned = null;
const scan = () => {
  if (scanned === null) {
    scanned = scanTree();
  }

  return scanned;
};

/** The entries of a list that describe no current violation, each with what is true instead. */
const staleEntries = (list, violations) => {
  const live = new Set(violations);

  return Object.keys(list)
    .filter((key) => !live.has(key))
    .map((key) => {
      const [path] = key.split(" ");

      return `${key} (${existsSync(join(ROOT, path)) ? "keeps the rule" : "no such file"})`;
    })
    .sort();
};

/**
 * How long a walk over the tree may take.
 *
 * It parses every source file in every package, which takes about a second alone, and
 * `mountaya/platform`'s `make test` runs these suites concurrently with its own. The ceiling
 * catches a walk that never terminates, not one running slowly under load.
 */
const KIND_SCAN_TIMEOUT_MS = 60_000;

describe("the rules reader", () => {
  const RULE = "packages/studio-react/src/probe/rules/probe.ts";

  /** Whether a synthetic `rules/` module of a `*-react` package is reported. */
  const violates = (text, path = RULE) => judge(path, text).rule?.violates;

  it("passes a rules module that names a framework, however it names it", () => {
    for (const text of [
      'import { useMemo } from "react";\nexport const memo = useMemo;\n',
      'import type { ReactNode } from "react";\nexport type Slot = ReactNode;\n',
      'import { createRoot } from "react-dom/client";\nexport const mount = createRoot;\n',
      'import type { MantineSize } from "@mantine/core";\nexport type Size = MantineSize;\n',
      'import type { QueryKey } from "@tanstack/react-query";\nexport type Key = QueryKey;\n',
      'export { elementsTokens } from "@mountaya/elements-react";\n',
      'export type React = typeof import("react");\n',
      'export const load = () => import("react-dom");\n',
      "export const cursor = (element: HTMLElement): string => element.style.cursor;\n",
      'export const inPage = (): boolean => typeof document !== "undefined";\n',
      'export const still = (): boolean => matchMedia("(prefers-reduced-motion)").matches;\n',
      "export const frame = (run: () => void): number => requestAnimationFrame(run);\n",
      "export const agent = (): string => globalThis.navigator.userAgent;\n",
      'export const style = (): unknown => globalThis["getComputedStyle"];\n',
      "export type Page = typeof globalThis.document;\n",
      'export const hasPage = (): boolean => "document" in globalThis;\n',
    ]) {
      expect(violates(text), text).toBe(false);
    }

    expect(violates("export const mark = <span />;\n", RULE.replace(/\.ts$/, ".tsx"))).toBe(false);
  });

  it("reports a rules module that names none", () => {
    for (const text of [
      "export const double = (value: number): number => value * 2;\n",
      // The web standards a worker shares with a page, which Node implements too.
      "export const later = (run: () => void) => setTimeout(run, 0);\n",
      'export const at = (href: string): URL => new URL(href, "https://mountaya.com");\n',
      "export const abort = (): AbortController => new AbortController();\n",
      // A name the module binds is its own, whatever it is called.
      'const document = { title: "" };\nexport const title = (): string => document.title;\n',
      'import type { Node } from "./tree.js";\nexport const root = (node: Node): Node => node;\n',
      // A member and a key are named, not read.
      "export const owner = (options: { window: string }): string => options.window;\n",
      'export const keys = { document: "d", navigator: "n" };\n',
      // A @mountaya package that renders nothing is not a framework.
      'import { MountayaElementsError } from "@mountaya/elements/errors";\n' +
        'export const fail = (): Error => new MountayaElementsError("x");\n',
      // A type borrowed from a hooks/ module lends the borrower nothing: types restate.
      'import type { Dispatch } from "../hooks/useDispatch.js";\n' +
        "export const send = (dispatch: Dispatch): Dispatch => dispatch;\n",
    ]) {
      expect(violates(text), text).toBe(true);
    }
  });

  it("leaves a module whose every runtime export is a hook to the hook rule", () => {
    const hookModule =
      'import { useStudioContext } from "../../headless/providers/studio.js";\n' +
      "export interface Seams {\n  bus: unknown;\n}\n" +
      "export const useSeams = (): Seams => useStudioContext();\n";

    expect(violates(hookModule)).toBe(false);
    expect(judge(RULE, hookModule).hooks).toEqual([{ homed: false, key: `${RULE} useSeams` }]);

    // A rule beside the hook is still a rule, and the second rule reads it.
    expect(
      violates(`${hookModule}export const isOpen = (id: string | null): boolean => id !== null;\n`),
    ).toBe(true);
  });

  it("reads only the rules modules of a *-react package", () => {
    const pure = "export const double = (value: number): number => value * 2;\n";

    expect(judge("packages/studio/src/probe/rules/probe.ts", pure).rule).toBe(null);
    expect(judge("packages/studio-react/src/probe/handlers/probe.ts", pure).rule).toBe(null);
  });
});

describe("the hook reader", () => {
  const COMPONENT = "packages/studio-react/src/probe/components/Probe.tsx";
  const HOOK_SOURCE = "export const useProbe = (): number => 1;\n";

  /** The hooks a synthetic module declares, as `[key, homed]`. */
  const hooksOf = (path, text) => judge(path, text).hooks.map(({ homed, key }) => [key, homed]);

  it("homes a hook in hooks/ and providers/, and nowhere else", () => {
    for (const [path, homed] of [
      ["packages/studio-react/src/probe/hooks/useProbe.ts", true],
      ["packages/studio-react/src/probe/providers/probe.tsx", true],
      [COMPONENT, false],
      ["packages/studio-react/src/probe/rules/probe.ts", false],
      ["packages/studio-react/src/probe/testing/probe.ts", false],
    ]) {
      expect(hooksOf(path, HOOK_SOURCE), path).toEqual([[`${path} useProbe`, homed]]);
    }

    expect(hooksOf(COMPONENT, "export function useProbe(): number {\n  return 1;\n}\n")).toEqual([
      [`${COMPONENT} useProbe`, false],
    ]);
  });

  it("reads what a module declares, never what it re-exports", () => {
    expect(
      hooksOf(
        "packages/studio-react/src/index.ts",
        'export { useProbe } from "./p/hooks/useProbe.js";\n',
      ),
    ).toEqual([]);
    expect(
      hooksOf(
        COMPONENT,
        'import { useProbe } from "../hooks/useProbe.js";\nexport { useProbe };\n',
      ),
    ).toEqual([]);

    // A hook the module keeps to itself is a private helper, and publishes nothing to misplace.
    expect(
      hooksOf(COMPONENT, "const useLocal = (): number => 1;\nexport const Probe = useLocal;\n"),
    ).toEqual([]);

    // A local export list declares, under the name it exports.
    expect(
      hooksOf(COMPONENT, "const useLocal = (): number => 1;\nexport { useLocal as useProbe };\n"),
    ).toEqual([[`${COMPONENT} useProbe`, false]]);
    expect(hooksOf(COMPONENT, "export const { useLeft, useRight } = pair();\n")).toEqual([
      [`${COMPONENT} useLeft`, false],
      [`${COMPONENT} useRight`, false],
    ]);

    // Neither a type nor a word that merely starts with `use` is a hook.
    expect(
      hooksOf(COMPONENT, "export type useProbe = () => void;\nexport const user = 1;\n"),
    ).toEqual([]);
  });
});

describe("the browser globals", () => {
  it("are the document's own names, derived from the compiler's lib files", () => {
    expect(BROWSER_GLOBALS.size, "the lib derivation read almost nothing").toBeGreaterThan(500);

    for (const name of [
      "HTMLElement",
      "HTMLInputElement",
      "KeyboardEvent",
      "ResizeObserver",
      "document",
      "getComputedStyle",
      "localStorage",
      "matchMedia",
      "navigator",
      "requestAnimationFrame",
      "window",
    ]) {
      expect(BROWSER_GLOBALS.has(name), `${name} is a browser global`).toBe(true);
    }

    for (const name of [
      "AbortController",
      "Blob",
      "DOMException",
      "Event",
      "EventTarget",
      "URL",
      "console",
      "crypto",
      "fetch",
      "performance",
      "setTimeout",
      "structuredClone",
    ]) {
      expect(BROWSER_GLOBALS.has(name), `${name} is a web standard Node shares`).toBe(false);
    }
  });

  it("puts back only globals a worker and a page both declare", () => {
    const page = globalsDeclaredBy("lib.dom.d.ts");
    const worker = globalsDeclaredBy("lib.webworker.d.ts");

    for (const name of PAGE_GLOBALS_A_WORKER_SHARES) {
      expect(page.has(name) && worker.has(name), `${name} is not declared by both`).toBe(true);
    }
  });
});

describe("the tree keeps what its kind directories promise", () => {
  it(
    "walks the tree it judges",
    () => {
      const { files, hooks, rules } = scan();

      // Positive controls. Both rules are the kind that pass forever once their input goes
      // empty, and a walk that found nothing reports a clean tree in a clean tree's words.
      expect(files.length, "the walk found almost no source files").toBeGreaterThan(500);
      expect(hooks.length, "the walk found almost no exported hooks").toBeGreaterThan(150);
      expect(rules.length, "the walk found almost no rules/ modules to read").toBeGreaterThan(20);
      expect(packageNames()).toEqual(
        expect.arrayContaining(["client-react", "elements-react", "studio-react"]),
      );

      // And the skips are the ones the header names: no suite, no generated module, no build.
      expect(
        files.filter(
          (path) =>
            /\.test\.tsx?$/.test(path) || path.endsWith(".gen.ts") || path.includes("/dist/"),
        ),
      ).toEqual([]);
    },
    KIND_SCAN_TIMEOUT_MS,
  );

  it(
    "declares every hook in hooks/ or providers/",
    () => {
      const { hooks } = scan();
      const violations = hooks
        .filter(({ homed }) => !homed)
        .map(({ key }) => key)
        .sort();

      // Printed before the assertion, in the form every gate prints. The rule holds no list, so a
      // hook outside hooks/ and providers/ is a failure rather than an exemption.
      console.log(`kind-contents (hooks): ${hooks.length} checked, 0 exempt`);

      expect(
        violations,
        "these hooks are declared outside hooks/ and providers/, where a listing of hooks/ misses " +
          "them. Move each into the hooks/ directory of its domain, or providers/ beside the " +
          "context it reads",
      ).toEqual([]);
    },
    KIND_SCAN_TIMEOUT_MS,
  );

  it(
    "names a framework in every rules/ module of a *-react package, or lists the module",
    () => {
      const { rules } = scan();
      const violations = rules
        .filter(({ violates }) => violates)
        .map(({ path }) => path)
        .sort();
      const listed = (path) => Object.values(RULE_LISTS).some((list) => path in list);
      const counts = Object.entries(RULE_LISTS)
        .map(([name, list]) => `${name} ${violations.filter((path) => path in list).length}`)
        .join(", ");
      // The pass-over counted where it decides something: a hook module that names a framework
      // anyway would pass without it.
      const handedOver = rules.filter(
        ({ hookModule, reasons }) => hookModule && reasons.length === 0,
      ).length;

      console.log(
        `kind-contents (rules): ${rules.length} checked, ${violations.filter(listed).length} ` +
          `exempt (${counts}; ${handedOver} hook module(s) left to the hook rule)`,
      );

      expect(
        violations.filter((path) => !listed(path)),
        "these rules/ modules name no framework: no react, react-dom, @mantine, " +
          "@tanstack/react-query or @mountaya/*-react import, no JSX, no browser global. Move " +
          "each to @mountaya/studio (what a studio does) or @mountaya/elements (renderer-free " +
          "maths), or, when it carries the design system its package brings, add it to " +
          "DESIGN_SYSTEM with the sentence saying so",
      ).toEqual([]);

      for (const [name, list] of Object.entries(RULE_LISTS)) {
        expect(
          staleEntries(list, violations),
          `these ${name} entries describe no violation: the module names a framework, holds ` +
            "only hooks, or does not exist. Delete each; an entry with nothing to exempt is a " +
            "sentence nobody can check",
        ).toEqual([]);
      }
    },
    KIND_SCAN_TIMEOUT_MS,
  );
});

describe("the lists", () => {
  it("value every entry by a sentence of its own", () => {
    for (const [name, list] of Object.entries(RULE_LISTS)) {
      for (const [key, reason] of Object.entries(list)) {
        expect(typeof reason, `${name} ${key}`).toBe("string");
        expect(
          reason.length,
          `${name} ${key} needs a reason, not a label: say why the module stays where it is`,
        ).toBeGreaterThanOrEqual(30);
        expect(reason, `${name} ${key} is not a sentence`).toMatch(/\.$/);
      }
    }
  });
});
