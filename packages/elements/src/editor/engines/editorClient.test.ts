import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, test } from "vite-plus/test";

/**
 * The view client's import graph, held as a rule.
 *
 * `MapLibreViewClient` exists so that a host which shows a map and never edits one installs no
 * drawing library. That is a claim about a graph, and a graph changes one import at a time: an
 * engine named again from `viewClient.ts`, or from any module it reaches, keeps every suite green
 * and puts `terra-draw` back in the bundle of every fly-through. So the graph is walked from the
 * entry that publishes the class, over the source, and the packages are refused by name.
 *
 * The walk follows what a bundler follows: every `import` and every `export ... from` that is
 * not type-only, and every `import()` of a string literal. A type-only statement is erased
 * before a bundler reads the module, so it is no edge.
 */

const SRC = join(import.meta.dirname, "..", "..");

/** The packages the edit engines stand on, which a host that never edits must not install. */
const EDIT_ENGINE_PACKAGES = [
  "@maplibre/maplibre-gl-directions",
  "terra-draw",
  "terra-draw-maplibre-gl-adapter",
];

/** One module's edges: the specifier of every statement and call a bundler follows from it. */
const edgesOf = (file: string): string[] => {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext);
  const edges: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.importClause?.isTypeOnly !== true
    ) {
      edges.push(node.moduleSpecifier.text);
    }

    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      !node.isTypeOnly
    ) {
      edges.push(node.moduleSpecifier.text);
    }

    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteral(argument)) {
        edges.push(argument.text);
      }
    }

    ts.forEachChild(node, visit);
  };
  visit(source);

  return edges;
};

/** A source graph: the modules of this package it holds and the packages it names. */
interface SourceGraph {
  /** Every module reached, as a path under `src` written with forward slashes. */
  readonly modules: ReadonlySet<string>;
  /** Every package named, with the module that names it first. */
  readonly packages: ReadonlyMap<string, string>;
}

/** graphFrom walks the source graph a bundler builds from one module of this package. */
const graphFrom = (entry: string): SourceGraph => {
  const modules = new Set<string>();
  const packages = new Map<string, string>();

  const walk = (file: string): void => {
    const name = relative(SRC, file).split(sep).join("/");
    if (modules.has(name)) {
      return;
    }
    modules.add(name);

    for (const specifier of edgesOf(file)) {
      if (!specifier.startsWith(".")) {
        if (!packages.has(specifier)) {
          packages.set(specifier, name);
        }

        continue;
      }

      // A relative specifier names the emitted `.js`, and the source beside it is what is read.
      const base = join(dirname(file), specifier).replace(/\.js$/, "");
      const resolved = [`${base}.ts`, `${base}.tsx`].find((candidate) => existsSync(candidate));
      // A specifier that resolves to no source would end the walk there and report the rest of
      // that module's graph clean.
      expect(resolved, `${name} imports ${specifier}, which resolves to no source`).toBeDefined();
      if (resolved !== undefined) {
        walk(resolved);
      }
    }
  };
  walk(join(SRC, entry));

  return { modules, packages };
};

/** The module a barrel re-exports a name from, as the barrel writes it, or `null`. */
const publishedFrom = (barrel: string, exported: string): string | null => {
  const file = join(SRC, barrel);
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext);

  for (const statement of source.statements) {
    if (
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause) &&
      statement.exportClause.elements.some((element) => element.name.text === exported)
    ) {
      return statement.moduleSpecifier.text;
    }
  }

  return null;
};

describe("the map client's import graph", () => {
  test.each([
    ["./view", "view/index.ts"],
    ["./video", "video/index.ts"],
  ])(
    "%s publishes MapLibreViewClient, and the entry's graph reaches no package an edit engine stands on",
    (subpath, barrel) => {
      expect(publishedFrom(barrel, "MapLibreViewClient")).not.toBeNull();

      const graph = graphFrom(barrel);

      // The walk went through the class itself, so what follows is a statement about its graph
      // and not about a barrel that stopped naming it.
      expect(graph.modules).toContain("editor/engines/viewClient.ts");
      for (const name of EDIT_ENGINE_PACKAGES) {
        expect(graph.packages.get(name), `${name} is reached from ${subpath}`).toBeUndefined();
      }
    },
  );

  test("./editor leaves MapLibreViewClient to ./view, since the editor's entry loads every engine", () => {
    // A runtime that loads an entry unbundled (a server render, a test runner) loads every module
    // the entry names, so a view client taken from the editor's entry would load the
    // packages it exists to leave out. Its one home is the entry whose graph reaches none of them.
    expect(publishedFrom("editor/index.ts", "MapLibreViewClient")).toBeNull();
    expect(graphFrom("editor/index.ts").packages.get("terra-draw")).toEqual(expect.any(String));
  });

  test("the module that declares the view client reaches no package an edit engine stands on", () => {
    const graph = graphFrom("editor/engines/viewClient.ts");

    for (const name of EDIT_ENGINE_PACKAGES) {
      expect(graph.packages.get(name), `${name} is reached from viewClient.ts`).toBeUndefined();
    }
    expect(graph.modules).not.toContain("editor/engines/editorClient.ts");
  });

  test("./editor publishes MapLibreClient from the module that reaches all three, so the walk means something", () => {
    // The control for the two cases above. Each of their assertions is an absence, and a walk
    // that followed no edge, or a package renamed, would turn all of them green at once.
    expect(publishedFrom("editor/index.ts", "MapLibreClient")).toBe("./engines/editorClient.js");

    const graph = graphFrom("editor/engines/editorClient.ts");

    expect(graph.modules).toContain("editor/engines/viewClient.ts");
    for (const name of EDIT_ENGINE_PACKAGES) {
      expect(graph.packages.get(name), `${name} is not reached from the editor's client`).toEqual(
        expect.any(String),
      );
    }
  });
});

/**
 * The published clients' declarations, held to the published surface.
 *
 * A member a consumer can see (public or protected) prints its types into the entry's
 * declaration file. A type the member names that no entry point publishes is then declared in an
 * internal chunk of `dist`, where a consumer can read it and never import it, and a subclass that
 * overrides the member has no name to write its signature with. So every type a visible member of
 * `MapLibreViewClient` and `MapLibreClient` names is held to the set of names some entry point of
 * this package publishes.
 */
describe("the published clients' declarations", () => {
  /** The program over every entry point the manifest names, read from the source. */
  const programOverEntries = (): {
    checker: ts.TypeChecker;
    program: ts.Program;
    entries: string[];
  } => {
    const manifest: { exports: Record<string, unknown> } = JSON.parse(
      readFileSync(join(SRC, "..", "package.json"), "utf8"),
    );
    const entries = Object.values(manifest.exports)
      .map((target) =>
        typeof target === "object" && target !== null && "@mountaya/source" in target
          ? target["@mountaya/source"]
          : null,
      )
      .filter((target): target is string => typeof target === "string")
      .map((target) => join(SRC, "..", target));
    const program = ts.createProgram({
      options: {
        module: ts.ModuleKind.NodeNext,
        moduleResolution: ts.ModuleResolutionKind.NodeNext,
        noEmit: true,
        skipLibCheck: true,
        target: ts.ScriptTarget.ES2023,
      },
      rootNames: entries,
    });

    return { checker: program.getTypeChecker(), entries, program };
  };

  test("every type a visible member of either client names is published by an entry point", () => {
    const { checker, entries, program } = programOverEntries();

    const published = new Set<string>();
    for (const entry of entries) {
      const file = program.getSourceFile(entry);
      const module = file === undefined ? undefined : checker.getSymbolAtLocation(file);
      for (const symbol of module === undefined ? [] : checker.getExportsOfModule(module)) {
        published.add(symbol.name);
      }
    }
    expect(published).toContain("MapLibreClient");

    const unpublished: string[] = [];
    const judge = (file: string, className: string): void => {
      const source = program.getSourceFile(join(SRC, file));
      expect(source, `${file} is in the program`).toBeDefined();
      const declaration = source?.statements.find(
        (statement): statement is ts.ClassDeclaration =>
          ts.isClassDeclaration(statement) && statement.name?.text === className,
      );
      expect(declaration, `${file} declares ${className}`).toBeDefined();

      for (const member of declaration?.members ?? []) {
        const hidden =
          (member.name !== undefined && ts.isPrivateIdentifier(member.name)) ||
          (ts.canHaveModifiers(member) &&
            (ts.getModifiers(member) ?? []).some(
              (modifier) => modifier.kind === ts.SyntaxKind.PrivateKeyword,
            ));
        if (hidden) {
          continue;
        }

        const visit = (node: ts.Node): void => {
          if (ts.isTypeReferenceNode(node)) {
            const named = checker.getSymbolAtLocation(node.typeName);
            const symbol =
              named !== undefined && (named.flags & ts.SymbolFlags.Alias) !== 0
                ? checker.getAliasedSymbol(named)
                : named;
            const home = symbol?.declarations?.[0]?.getSourceFile().fileName;
            if (symbol !== undefined && home?.startsWith(SRC) && !published.has(symbol.name)) {
              const memberName =
                member.name === undefined ? "constructor" : member.name.getText(source);
              unpublished.push(`${className}.${memberName} names ${symbol.name}`);
            }
          }
          ts.forEachChild(node, visit);
        };
        // The signature is what a declaration file prints: a body is not, and a type a body
        // names for its own locals reaches no consumer.
        const signature: ts.Node[] = [];
        if (ts.isPropertyDeclaration(member) && member.type !== undefined) {
          signature.push(member.type);
        }
        if (
          ts.isMethodDeclaration(member) ||
          ts.isConstructorDeclaration(member) ||
          ts.isGetAccessorDeclaration(member) ||
          ts.isSetAccessorDeclaration(member)
        ) {
          signature.push(...member.parameters, ...(member.typeParameters ?? []));
          if (member.type !== undefined) {
            signature.push(member.type);
          }
        }
        for (const node of signature) {
          visit(node);
        }
      }
    };
    judge("editor/engines/viewClient.ts", "MapLibreViewClient");
    judge("editor/engines/editorClient.ts", "MapLibreClient");

    expect(unpublished).toEqual([]);
  });
});
