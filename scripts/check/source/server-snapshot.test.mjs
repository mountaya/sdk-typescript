import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * Every `useSyncExternalStore` call in shipped source passes a server snapshot.
 *
 * React's server renderer reads an external store through the third argument, the server
 * snapshot, and through nothing else: a call that passes two arguments throws "Missing
 * getServerSnapshot" the moment a server renders it. A module marked `"use client"` is still
 * rendered on the server first, so such a hook fails the page's server render outright, or turns
 * the nearest Suspense boundary into a client render with an error logged. Nothing on the client
 * shows it. The call works in every browser, every component test and every story, and fails only
 * where a server renders the page, which is the one place a package suite does not render unless
 * it asks to.
 *
 * ## What passes
 *
 * A call to `useSyncExternalStore`, bare, through a namespace (`React.useSyncExternalStore`, or
 * `React["useSyncExternalStore"]` with the name as a literal) or under the name a module imported
 * it as, whose third argument is an expression other than `undefined`, `null` or a `void`
 * expression. What that argument returns is the binding's own suite's to prove: a snapshot of
 * constant identity, the engine's idle snapshot or the store's state, rendered with
 * `renderToString` beside the binding's other cases. This gate proves only that the argument is
 * there, which is the half a render in a browser can never catch.
 *
 * A reference the walk cannot judge fails as well: a call whose arguments are spread from an
 * array, and the function held in a variable, handed on as a value or exported, where the call
 * that finally runs it is out of sight. An export fails whatever name it gives the hook: a module
 * that imports an alias calls it without writing the hook's name, the walk parses only a module
 * that does, and shipped source has no reason to hand React's own hook on. An import and a
 * type-only export bind a name and hand nothing on.
 *
 * ## No exemptions
 *
 * Every call in the tree passes a server snapshot, so the rule keeps no list: a call without one
 * fails with its path and line, and the change that adds such a call is the change that fixes it.
 *
 * ## What it walks
 *
 * Every `.ts` and `.tsx` under `packages/<name>/src`, except a `*.test.*` (a suite may read a
 * store however it likes) and a `*.gen.ts`. Syntax only, parsed with `ts.createSourceFile`: the
 * callee and its arguments are written in the source.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGES = join(ROOT, "packages");

/** The React hook this gate judges, by its exported name. */
const HOOK = "useSyncExternalStore";

/** A repository-relative, slash-separated path. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Parses one module, as TSX when its extension says so. */
const parse = (path, text) =>
  ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.ESNext,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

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

/**
 * Every shipped source file in the repository, one `src` per package. A package directory with no
 * `src` ships nothing to walk, and any other failure to read one fails the walk.
 */
const shippedSources = () =>
  readdirSync(PACKAGES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(PACKAGES, entry.name, "src"))
    .filter((src) => existsSync(src))
    .flatMap(sourcesIn);

/** The local names a module imported the hook under, the plain spelling included. */
const localNamesOf = (source) => {
  const names = new Set([HOOK]);

  for (const statement of source.statements) {
    const bindings = ts.isImportDeclaration(statement)
      ? statement.importClause?.namedBindings
      : undefined;

    if (bindings === undefined || !ts.isNamedImports(bindings)) {
      continue;
    }

    for (const element of bindings.elements) {
      if ((element.propertyName ?? element.name).text === HOOK) {
        names.add(element.name.text);
      }
    }
  }

  return names;
};

/** Whether an argument stands for no server snapshot at all. */
const isAbsent = (argument) => {
  let node = argument;
  while (ts.isParenthesizedExpression(node)) {
    node = node.expression;
  }

  return (
    (ts.isIdentifier(node) && node.text === "undefined") ||
    node.kind === ts.SyntaxKind.NullKeyword ||
    ts.isVoidExpression(node)
  );
};

/**
 * Whether an identifier reads no value: a name in an import declaration, which binds rather than
 * reads, a name in an export declaration, which {@link exportsHook} judges at its specifier, or a
 * name inside a type, which the compiler erases.
 */
const readsNoValue = (identifier) => {
  for (let node = identifier.parent; node !== undefined; node = node.parent) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node)) {
      return true;
    }
  }

  return false;
};

/**
 * Whether an export specifier hands the hook on, as `export { useSyncExternalStore as useStore }`
 * does with or without a `from`.
 *
 * The name it exports FROM is what is compared. Under a `from` it names the other module's
 * export, so only the hook's own name matches; without one it names a local binding, so an alias
 * the module imported the hook as matches too. A type-only specifier or declaration is erased and
 * hands nothing on.
 */
const exportsHook = (specifier, names) => {
  const declaration = specifier.parent.parent;

  if (specifier.isTypeOnly || declaration.isTypeOnly) {
    return false;
  }

  const exported = (specifier.propertyName ?? specifier.name).text;

  return declaration.moduleSpecifier === undefined ? names.has(exported) : exported === HOOK;
};

/** Whether a node is the expression a call expression calls. */
const isCallee = (node) => ts.isCallExpression(node.parent) && node.parent.expression === node;

/**
 * Judges one module: every call of the hook, and every reference to it that is not a call the walk
 * can read.
 *
 * Returns `{ calls, violations }`, where each call is `{ line, passes }` and each violation is
 * `{ line, reason }`, one-based lines.
 */
const judge = (path, text) => {
  const calls = [];
  const violations = [];

  // Nothing to parse in a module that never spells the name: every way of reaching the hook writes
  // it somewhere in the file, an alias at its import and a namespace member at its access. A module
  // that calls an alias another module exported writes no name, and that export fails instead.
  if (!text.includes(HOOK)) {
    return { calls, violations };
  }

  const source = parse(path, text);
  const names = localNamesOf(source);
  const lineOf = (node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;

  /**
   * Whether a node reads the hook as a value: one of its local names, or a namespace's member of
   * that name, by a property access or by an element access whose key is the name as a literal.
   * The member's own name inside such an access is part of the access, not a second reference.
   */
  const readsHook = (node) =>
    (ts.isIdentifier(node) &&
      names.has(node.text) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
      !readsNoValue(node)) ||
    (ts.isPropertyAccessExpression(node) && node.name.text === HOOK) ||
    (ts.isElementAccessExpression(node) &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      node.argumentExpression.text === HOOK);

  const visit = (node) => {
    if (ts.isExportSpecifier(node) && exportsHook(node, names)) {
      // Exported: the module that runs it may call it by a name the walk never parses.
      violations.push({
        line: lineOf(node),
        reason: "it is exported, so the call that runs it cannot be judged",
      });
    } else if (readsHook(node)) {
      const line = lineOf(node);

      if (!isCallee(node)) {
        // Held in a variable or handed on as a value: the call that finally runs it is not here.
        violations.push({
          line,
          reason: "it is referenced as a value, so the call that runs it cannot be judged",
        });
      } else if (node.parent.arguments.some(ts.isSpreadElement)) {
        calls.push({ line, passes: false });
        violations.push({
          line,
          reason: "its arguments are spread, so the server snapshot cannot be read",
        });
      } else {
        const server = node.parent.arguments[2];
        const passes = server !== undefined && !isAbsent(server);

        calls.push({ line, passes });
        if (!passes) {
          violations.push({ line, reason: "it passes no server snapshot" });
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return { calls, violations };
};

/** Walks every shipped source file and judges each. */
const scanTree = () => {
  const files = shippedSources().map((file) => ({ file, path: keyOf(file) }));
  const calls = [];
  const violations = [];

  for (const { file, path } of files) {
    const judged = judge(path, readFileSync(file, "utf8"));

    for (const call of judged.calls) {
      calls.push({ ...call, path });
    }

    for (const violation of judged.violations) {
      violations.push({ ...violation, path });
    }
  }

  return { calls, files: files.map(({ path }) => path), violations };
};

/**
 * How long a walk over the tree may take. It reads every shipped source file and parses only the
 * ones that spell the hook, which takes well under a second alone; the ceiling catches a walk that
 * never terminates, not one running slowly beside a concurrent build.
 */
const SERVER_SNAPSHOT_SCAN_TIMEOUT_MS = 60_000;

describe("the reader", () => {
  const HOOK_MODULE = "packages/probe/src/probe/hooks/useProbe.ts";

  it("reports a call that passes no server snapshot, however the hook is reached", () => {
    for (const text of [
      'import { useSyncExternalStore } from "react";\nuseSyncExternalStore(subscribe, read);\n',
      'import * as React from "react";\nReact.useSyncExternalStore(subscribe, read);\n',
      'import React from "react";\nReact.useSyncExternalStore(subscribe, read);\n',
      'import { useSyncExternalStore as useStore } from "react";\nuseStore(subscribe, read);\n',
      'import { useSyncExternalStore } from "react";\nuseSyncExternalStore(subscribe, read, undefined);\n',
      'import { useSyncExternalStore } from "react";\nuseSyncExternalStore(subscribe, read, void 0);\n',
      'import { useSyncExternalStore } from "react";\nuseSyncExternalStore(subscribe, read, null);\n',
      'import { useSyncExternalStore } from "react";\nuseSyncExternalStore(...store);\n',
      'import { useSyncExternalStore } from "react";\nconst read = <T,>(s: () => T) => useSyncExternalStore<T>(sub, s);\n',
      'import * as React from "react";\nReact["useSyncExternalStore"](subscribe, read);\n',
      'import * as React from "react";\nReact[`useSyncExternalStore`](subscribe, read);\n',
    ]) {
      const judged = judge(HOOK_MODULE, text);

      expect(
        judged.violations.map(({ line }) => line),
        text,
      ).toEqual([2]);
      expect(judged.calls, text).toEqual([{ line: 2, passes: false }]);
    }
  });

  it("reports the hook handed on as a value, where no call can be judged", () => {
    for (const text of [
      'import { useSyncExternalStore } from "react";\nconst useStore = useSyncExternalStore;\n',
      'import * as React from "react";\nconst useStore = React.useSyncExternalStore;\n',
      'import { useSyncExternalStore } from "react";\nwrap(useSyncExternalStore);\n',
      'import * as React from "react";\nconst useStore = React["useSyncExternalStore"];\n',
    ]) {
      const judged = judge(HOOK_MODULE, text);

      expect(
        judged.violations.map(({ line }) => line),
        text,
      ).toEqual([2]);
      expect(judged.calls, text).toEqual([]);
    }
  });

  it("reports the hook exported, since the module that calls it may never spell it", () => {
    // A module that imports an alias and calls it with two arguments names no hook, so the walk
    // never parses it: the export is the last place the hook is written.
    for (const text of [
      'export * from "./probe.js";\nexport { useSyncExternalStore as useExternal } from "react";\n',
      'import { useSyncExternalStore } from "react";\nexport { useSyncExternalStore as useExternal };\n',
      'import { useSyncExternalStore as useStore } from "react";\nexport { useStore as useExternal };\n',
      'import { useSyncExternalStore } from "react";\nexport { useSyncExternalStore };\n',
    ]) {
      const judged = judge(HOOK_MODULE, text);

      expect(
        judged.violations.map(({ line }) => line),
        text,
      ).toEqual([2]);
      expect(judged.calls, text).toEqual([]);
    }
  });

  it("passes a call with a server snapshot, and reads nothing that is not a call", () => {
    for (const text of [
      'import { useSyncExternalStore } from "react";\nuseSyncExternalStore(subscribe, read, read);\n',
      'import * as React from "react";\nReact.useSyncExternalStore(subscribe, read, () => IDLE);\n',
      'import { useSyncExternalStore as useStore } from "react";\nuseStore(subscribe, read, read);\n',
      'import * as React from "react";\nReact["useSyncExternalStore"](subscribe, read, read);\n',
    ]) {
      const judged = judge(HOOK_MODULE, text);

      expect(judged.violations, text).toEqual([]);
      expect(judged.calls, text).toEqual([{ line: 2, passes: true }]);
    }

    // A comment, a string and a type spell the hook and are neither a call nor a reference, and
    // neither is an import or a type-only export, which bind a name rather than hand one on.
    for (const text of [
      "// useSyncExternalStore(subscribe, read) throws on a server.\nexport const x = 1;\n",
      'export const example = "useSyncExternalStore(subscribe, read)";\n',
      "/** `useSyncExternalStore(registry.subscribe, registry.at)` */\nexport const y = 2;\n",
      'import { useSyncExternalStore } from "react";\nexport type Store = typeof useSyncExternalStore;\n',
      'import type { useSyncExternalStore } from "react";\nexport type { useSyncExternalStore };\n',
      'import { type useSyncExternalStore } from "react";\nexport { type useSyncExternalStore };\n',
    ]) {
      expect(judge(HOOK_MODULE, text), text).toEqual({ calls: [], violations: [] });
    }
  });
});

describe("every useSyncExternalStore call in shipped source passes a server snapshot", () => {
  it(
    "passes a server snapshot",
    () => {
      const { calls, files, violations } = scanTree();

      // Positive controls: a walk that read almost nothing reports a clean tree in a clean tree's
      // words. The studio's store binding is the call every studio surface reads through, so a
      // walk that misses it is reading some other tree.
      expect(files.length, "the walk found almost no shipped source files").toBeGreaterThan(500);
      expect(calls.length, "the walk found almost no calls to judge").toBeGreaterThan(8);
      expect(
        calls.map(({ path }) => path),
        "the walk missed the studio's store binding, so it may be reading nothing",
      ).toContain("packages/studio-react/src/headless/hooks/useStudioStore.ts");

      // Printed before the assertions, so the count a run judged is something a reader SEES on a
      // red run as well as a green one.
      console.log(`server-snapshot: ${calls.length} checked, 0 exempt`);

      expect(
        violations.map(({ line, path, reason }) => `${path}:${line} ${reason}`),
        "these calls fail a server render with 'Missing getServerSnapshot'. Pass a third " +
          "argument returning a snapshot of constant identity: the engine's idle snapshot or " +
          "the store's state, usually the same function as the second",
      ).toEqual([]);
    },
    SERVER_SNAPSHOT_SCAN_TIMEOUT_MS,
  );
});
