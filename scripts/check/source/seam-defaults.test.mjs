import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * A seam's host-reading implementation is chosen in one place, and a seam nobody wired falls back
 * to its inert form.
 *
 * `@mountaya/studio` reaches the world around it only through seams: where a file goes, what time
 * it is, where an id or a device fix comes from, where a preference is kept, where a link leads.
 * Every seam ships the implementation that reads the host (`browserSaveFile`, `systemClock`,
 * `localStudioStorage`, `googleMapsLinks`) and a defined absence that does nothing and is still
 * total, and `seams/rules/seams.ts` assembles both sets: `createDefaultStudioSeams` for a page,
 * `createInertStudioSeams` for a host with no browser to ask. That module is the checklist a port
 * is written from, with the absence of each seam named beside it.
 *
 * `boundary.test.ts` keeps the browser's own globals inside `seams/`. It cannot see a module that
 * reaches the host THROUGH a seam implementation, because the reach is an import of a name: a
 * handler that falls back to `browserSaveFile` when the context names no seam saves through the
 * page's document in a Node or agent host, and no rule about globals sees it. The rules below
 * hold that shut.
 *
 * ## Only the assembly value-imports a host-reading implementation
 *
 * A host-reading implementation is an export of a seam module (`packages/studio/src/seams/rules/`,
 * or `@mountaya/elements/seams` for the device fix) whose name starts `browser`, `system` or
 * `local`, or a link provider other than the inert one. Choosing one is the host's decision, made
 * once, in `seams.ts`; an entry point's barrel publishes them by re-export, and a module that
 * declares one uses its own. Anywhere else, a value import of one is a choice made on the host's
 * behalf, an import in a barrel included, since a barrel that binds one can call it. A type-only
 * import names a shape and chooses nothing, so it is not read.
 *
 * An implementation may be composed from another seam's. `localStudioPersistence` keeps a
 * session's records through `localPersistenceDrawer`, and it lives with the persistence it
 * implements, outside `seams/`. Such a module is an implementation's own: an exported constant
 * of a declared type, named as a seam module names a host-reading one, may read the
 * implementation it is built from, as long as nothing else in its module does. The composed
 * implementation reads the host in its turn, so a value import of it is held to this same rule
 * everywhere else.
 *
 * ## Every seam defaults to its inert form
 *
 * A fallback for an absent seam (the right side of `??` or `||`, or the default of a parameter or
 * a destructured binding) that names a seam implementation names the one `createInertStudioSeams`
 * assembles for that seam. The implementation's seam is read off its declared type, and the inert
 * form off the assembly, so the gate and the checklist cannot disagree. A seam the assembly
 * answers with a working implementation (the clock still moves, the camera planner still
 * resolves) passes with that implementation, because the assembly says that IS its absence.
 *
 * ## What it walks
 *
 * Every `.ts` and `.tsx` under `packages/studio/src`, except a `*.test.*` (a suite may wire any
 * implementation it likes, which is what a test is for) and a `*.gen.ts`. Syntax only, parsed
 * with `ts.createSourceFile`: every name either rule reads is written in the source.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const STUDIO_SRC = join(ROOT, "packages", "studio", "src");

/** The seam modules whose exports are implementations, repository-relative. */
const SEAM_DIRECTORIES = ["packages/studio/src/seams/rules", "packages/elements/src/seams/rules"];

/** The module that assembles both sets, and the one that may choose. */
const ASSEMBLY = "packages/studio/src/seams/rules/seams.ts";

/** The barrel that publishes the implementations, which is not a choice of one. */
const SEAMS_BARREL = "packages/studio/src/seams/index.ts";

/**
 * Every barrel an entry point of `@mountaya/studio` is read from, repository-relative, off the
 * manifest's `exports`. A re-export in one publishes a name and calls nothing, so it chooses no
 * host; an import in one is held to the rule as any module's is.
 */
const ENTRY_BARRELS = new Set(
  Object.values(
    JSON.parse(readFileSync(join(ROOT, "packages", "studio", "package.json"), "utf8")).exports ??
      {},
  ).flatMap((entry) => {
    const source =
      typeof entry === "object" && entry !== null ? entry["@mountaya/source"] : undefined;

    return typeof source === "string" ? [`packages/studio/${source.replace(/^\.\//, "")}`] : [];
  }),
);

/** The specifiers a module reaches an elements seam implementation through. */
const ELEMENTS_SEAM_SPECIFIERS = new Set(["@mountaya/elements", "@mountaya/elements/seams"]);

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

/** Whether a statement carries the `export` keyword. */
const isExported = (statement) =>
  ts.canHaveModifiers(statement) &&
  (ts.getModifiers(statement) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
  );

/** The first type name a declared type names: `Clock` for `Clock & { advance }`, and so on. */
const typeNameOf = (type) => {
  if (type === undefined) {
    return null;
  }

  if (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    return type.typeName.text;
  }

  if (ts.isIntersectionTypeNode(type) || ts.isUnionTypeNode(type)) {
    for (const member of type.types) {
      const name = typeNameOf(member);
      if (name !== null) {
        return name;
      }
    }
  }

  return null;
};

/**
 * The implementations one seam module exports, each with the type it declares: the annotation
 * on the constant, or the return type of the arrow it holds.
 */
const implementationsIn = (path, text) => {
  const source = parse(path, text);
  const found = [];

  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !isExported(statement)) {
      continue;
    }

    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name)) {
        continue;
      }

      const initializer = declaration.initializer;
      const declared =
        typeNameOf(declaration.type) ??
        (initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
          ? typeNameOf(initializer.type)
          : null);

      if (declared !== null) {
        found.push({ module: path, name: declaration.name.text, type: declared });
      }
    }
  }

  return found;
};

/** The object literal a `createInertStudioSeams`-shaped arrow returns, or null. */
const returnedLiteral = (initializer) => {
  if (initializer === undefined || !ts.isArrowFunction(initializer)) {
    return null;
  }

  let body = initializer.body;
  while (ts.isParenthesizedExpression(body)) {
    body = body.expression;
  }

  return ts.isObjectLiteralExpression(body) ? body : null;
};

/** The implementation an expression names: an identifier, or the callee of a call. */
const implementationNamed = (expression) => {
  let node = expression;
  while (node !== undefined && ts.isParenthesizedExpression(node)) {
    node = node.expression;
  }

  if (node === undefined) {
    return null;
  }

  if (ts.isIdentifier(node)) {
    return node.text;
  }

  if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
    return node.expression.text;
  }

  return null;
};

/**
 * What the assembly module declares: each member of `StudioSeams` with its type, and the
 * implementation `createInertStudioSeams` answers each member with.
 */
const assemblyFacts = (text) => {
  const source = parse(ASSEMBLY, text);
  const memberByType = new Map();
  const inertByMember = new Map();

  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === "StudioSeams") {
      for (const member of statement.members) {
        if (ts.isPropertySignature(member) && ts.isIdentifier(member.name)) {
          const type = typeNameOf(member.type);
          if (type !== null) {
            memberByType.set(type, member.name.text);
          }
        }
      }
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (
          !ts.isIdentifier(declaration.name) ||
          declaration.name.text !== "createInertStudioSeams"
        ) {
          continue;
        }

        for (const property of returnedLiteral(declaration.initializer)?.properties ?? []) {
          if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) {
            const named = implementationNamed(property.initializer);
            if (named !== null) {
              inertByMember.set(property.name.text, named);
            }
          }
        }
      }
    }
  }

  return { inertByMember, memberByType };
};

/** Whether an implementation reads the host, by the naming the seam modules follow. */
const readsHost = ({ name, type }) =>
  /^(?:browser|system|local)[A-Z]/.test(name) || (type === "StudioLinks" && !/^inert/.test(name));

/**
 * The statements of a module that declare a host-reading implementation: an exported constant of
 * a declared type, named as a seam module names one.
 */
const hostReadingStatements = (source) =>
  source.statements.filter(
    (statement) =>
      ts.isVariableStatement(statement) &&
      isExported(statement) &&
      statement.declarationList.declarations.some((declaration) => {
        const initializer = declaration.initializer;
        const declared =
          typeNameOf(declaration.type) ??
          (initializer !== undefined &&
          (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
            ? typeNameOf(initializer.type)
            : null);

        return (
          ts.isIdentifier(declaration.name) &&
          declared !== null &&
          readsHost({ name: declaration.name.text, type: declared })
        );
      }),
  );

/** Whether a node is a reference to a binding by name, and no property or import of that name. */
const refersTo = (node, name) =>
  ts.isIdentifier(node) &&
  node.text === name &&
  !ts.isImportSpecifier(node.parent) &&
  !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node) &&
  !(ts.isPropertyAssignment(node.parent) && node.parent.name === node);

/**
 * The implementations a module outside the seam directories composes: each host-reading
 * implementation it declares whose own statement names one of `hostReading`.
 */
const composedIn = (path, text, hostReading) => {
  const source = parse(path, text);
  const composing = new Set();

  for (const statement of hostReadingStatements(source)) {
    const visit = (node) => {
      if (ts.isIdentifier(node) && hostReading.has(node.text) && refersTo(node, node.text)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name) && declaration.name.text !== node.text) {
            composing.add(declaration.name.text);
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(statement);
  }

  return implementationsIn(path, text).filter(({ name }) => composing.has(name));
};

/**
 * The facts both rules read, derived from the seam modules, the assembly and the studio's own
 * tree rather than listed, so a new implementation is governed the day it is exported.
 */
const deriveFacts = () => {
  const declared = SEAM_DIRECTORIES.flatMap((directory) =>
    sourcesIn(join(ROOT, directory))
      .map(keyOf)
      .filter((path) => path !== ASSEMBLY)
      .flatMap((path) => implementationsIn(path, readFileSync(join(ROOT, path), "utf8"))),
  );
  const seamModules = new Set(declared.map(({ module }) => module));
  const reading = new Set(declared.filter(readsHost).map(({ name }) => name));
  // An implementation composed from one of those, in a module of the studio outside `seams/`.
  const composed = sourcesIn(STUDIO_SRC)
    .map(keyOf)
    .filter((path) => path !== ASSEMBLY && !seamModules.has(path))
    .flatMap((path) => composedIn(path, readFileSync(join(ROOT, path), "utf8"), reading));
  const implementations = [...declared, ...composed];
  const { inertByMember, memberByType } = assemblyFacts(readFileSync(join(ROOT, ASSEMBLY), "utf8"));

  return {
    byName: new Map(implementations.map((implementation) => [implementation.name, implementation])),
    composed: new Set(composed.map(({ name }) => name)),
    hostReading: new Set(implementations.filter(readsHost).map(({ name }) => name)),
    implementationModules: new Set(implementations.map(({ module }) => module)),
    inertByMember,
    memberByType,
  };
};

const FACTS = deriveFacts();

/** Whether a relative specifier, read from `path`, lands in one of the seam directories. */
const isSeamModuleSpecifier = (path, specifier) => {
  if (ELEMENTS_SEAM_SPECIFIERS.has(specifier)) {
    return true;
  }

  if (!specifier.startsWith(".")) {
    return false;
  }

  const resolved = keyOf(join(ROOT, path, "..", specifier)).replace(/\.js$/, ".ts");

  return SEAM_DIRECTORIES.some((directory) => resolved.startsWith(`${directory}/`));
};

/**
 * Both rules over one module, read from its text, so a synthetic module and a real one are judged
 * by the same code. Returns the violations as list keys: `"path name"` for the first rule and
 * `"path seam"` for the second.
 */
const judge = (path, text, facts = FACTS) => {
  const source = parse(path, text);
  const imports = new Set();
  const defaults = new Set();
  // A re-export in an entry point's barrel publishes a name and binds none here, so it chooses
  // no host. An import in one binds a name the barrel can call, and is read like any module's.
  const publishes = (node) => ENTRY_BARRELS.has(path) && ts.isExportDeclaration(node);
  const own = hostReadingStatements(source);

  /**
   * Whether a binding is read by this module's own implementations and by nothing else in it:
   * every reference sits inside a statement that declares a host-reading implementation.
   */
  const composes = (binding) => {
    const uses = [];
    const collect = (node) => {
      if (refersTo(node, binding)) {
        uses.push(node);
      }
      ts.forEachChild(node, collect);
    };
    collect(source);

    return (
      uses.length > 0 &&
      uses.every((use) =>
        own.some((statement) => use.pos >= statement.pos && use.end <= statement.end),
      )
    );
  };

  /** Records a fallback that names an implementation other than its seam's inert form. */
  const checkFallback = (expression) => {
    const named = implementationNamed(expression);
    const implementation = named === null ? undefined : facts.byName.get(named);
    if (implementation === undefined) {
      return;
    }

    const member = facts.memberByType.get(implementation.type);
    const inert = member === undefined ? undefined : facts.inertByMember.get(member);
    if (inert !== undefined && inert !== implementation.name) {
      defaults.add(`${path} ${member}`);
    }
  };

  const visit = (node) => {
    if (
      !publishes(node) &&
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const declarationTypeOnly = ts.isImportDeclaration(node)
        ? node.importClause?.isTypeOnly === true
        : node.isTypeOnly;
      const bindings = ts.isImportDeclaration(node)
        ? node.importClause?.namedBindings
        : node.exportClause;

      if (!declarationTypeOnly && bindings !== undefined) {
        if (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) {
          for (const element of bindings.elements) {
            const imported = (element.propertyName ?? element.name).text;
            const composed = ts.isNamedImports(bindings) && composes(element.name.text);

            if (!element.isTypeOnly && facts.hostReading.has(imported) && !composed) {
              imports.add(`${path} ${imported}`);
            }
          }
        } else if (
          ts.isNamespaceImport(bindings) &&
          isSeamModuleSpecifier(path, node.moduleSpecifier.text)
        ) {
          imports.add(`${path} * as ${bindings.name.text}`);
        }
      }
    }

    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        node.operatorToken.kind === ts.SyntaxKind.BarBarToken)
    ) {
      checkFallback(node.right);
    }

    if ((ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer !== undefined) {
      checkFallback(node.initializer);
    }

    ts.forEachChild(node, visit);
  };

  // The assembly makes both choices on purpose, so neither rule reads it.
  if (path !== ASSEMBLY) {
    visit(source);
  }

  return { defaults: [...defaults], imports: [...imports] };
};

/** Both rules over every studio module. */
const scanTree = () => {
  const judged = sourcesIn(STUDIO_SRC).map((file) => {
    const path = keyOf(file);

    return { path, ...judge(path, readFileSync(file, "utf8")) };
  });

  return {
    defaults: judged.flatMap(({ defaults }) => defaults).sort(),
    files: judged.map(({ path }) => path),
    imports: judged.flatMap(({ imports }) => imports).sort(),
  };
};

/**
 * How long a walk over the tree may take. It parses every studio source file, which takes well
 * under a second alone; the ceiling catches a walk that never terminates, not one running slowly
 * under a concurrent `make test`.
 */
const SEAM_SCAN_TIMEOUT_MS = 60_000;

describe("the facts the rules read", () => {
  it("derives the host-reading implementations from the seam modules", () => {
    // Positive controls: every family the rule names, and none of the defined absences.
    for (const name of [
      "browserGeolocation",
      "browserSaveFile",
      "googleMapsLinks",
      "localPersistenceDrawer",
      "localStudioStorage",
      "openStreetMapLinks",
      "systemClock",
      "systemStudioIds",
    ]) {
      expect(FACTS.hostReading.has(name), name).toBe(true);
    }

    // And the one the studio composes outside `seams/`, read off the tree and off no list: it
    // reads the host through the drawer it is built from.
    expect([...FACTS.composed]).toEqual(["localStudioPersistence"]);
    expect(FACTS.hostReading.has("localStudioPersistence")).toBe(true);
    expect(FACTS.byName.get("localStudioPersistence")).toEqual({
      module: "packages/studio/src/data/rules/persistence.ts",
      name: "localStudioPersistence",
      type: "StudioPersistence",
    });

    for (const name of [
      "inertGeolocation",
      "inertStudioLinks",
      "inertStudioSaveFile",
      "memoryStudioStorage",
      "sequentialStudioIds",
      "manualClock",
    ]) {
      expect(FACTS.hostReading.has(name), name).toBe(false);
      expect(FACTS.byName.has(name), `${name} is an implementation`).toBe(true);
    }
  });

  it("reads every seam's inert form off createInertStudioSeams", () => {
    // Every member of StudioSeams is answered in the inert assembly, and every member's type is
    // known, so no fallback is judged against a seam the gate failed to read.
    expect([...FACTS.memberByType.values()].sort()).toEqual([...FACTS.inertByMember.keys()].sort());
    expect(FACTS.inertByMember.size).toBeGreaterThan(5);
    expect(FACTS.inertByMember.get("saveFile")).toBe("inertStudioSaveFile");
    expect(FACTS.inertByMember.get("geolocation")).toBe("inertGeolocation");
    expect(FACTS.inertByMember.get("clock")).toBe("systemClock");
  });
});

describe("the reader", () => {
  const HANDLER = "packages/studio/src/probe/handlers/probe.ts";

  it("reports a value import of a host-reading implementation, however it is spelled", () => {
    for (const text of [
      'import { browserSaveFile } from "../../seams/rules/saveFile.js";\n',
      'import { type StudioSaveFile, browserSaveFile } from "../../seams/rules/saveFile.js";\n',
      'import { browserSaveFile as save } from "../../seams/rules/saveFile.js";\n',
      'import { browserGeolocation } from "@mountaya/elements/seams";\n',
      'export { browserSaveFile } from "../../seams/rules/saveFile.js";\n',
    ]) {
      expect(judge(HANDLER, text).imports, text).toEqual(
        [`${HANDLER} browserSaveFile`].map((key) =>
          text.includes("browserGeolocation") ? `${HANDLER} browserGeolocation` : key,
        ),
      );
    }

    expect(
      judge(HANDLER, 'import * as saves from "../../seams/rules/saveFile.js";\n').imports,
    ).toEqual([`${HANDLER} * as saves`]);
  });

  it("passes a type-only import, an inert implementation, and the assembly's own choices", () => {
    for (const text of [
      'import type { StudioSaveFile } from "../../seams/rules/saveFile.js";\n',
      'import { type browserSaveFile } from "../../seams/rules/saveFile.js";\n',
      'import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";\n',
      'import * as camera from "@mountaya/elements/camera";\n',
    ]) {
      expect(judge(HANDLER, text).imports, text).toEqual([]);
    }

    const assembly = 'import { browserSaveFile } from "./saveFile.js";\n';
    expect(judge(ASSEMBLY, assembly).imports).toEqual([]);
    expect(
      judge(SEAMS_BARREL, 'export { browserSaveFile } from "./rules/saveFile.js";\n').imports,
    ).toEqual([]);

    // The same line anywhere else is the violation, which is what makes the two passes above a
    // statement about where they are rather than about the line.
    expect(judge(HANDLER, assembly).imports).toEqual([`${HANDLER} browserSaveFile`]);
  });

  it("passes an implementation composed from another seam's, and nothing else its module does", () => {
    const RULES = "packages/studio/src/probe/rules/persistence.ts";
    const drawer =
      'import { localPersistenceDrawer } from "../../seams/rules/persistenceDrawer.js";\n';
    const composed =
      "export const localStudioPersistence = (options: Options = {}): StudioPersistence =>\n" +
      "  createLocalPersistence(localPersistenceDrawer(options.namespace), options);\n";

    expect(judge(RULES, drawer + composed).imports).toEqual([]);
    // Under another name, and as a constant of a declared type.
    expect(
      judge(
        RULES,
        'import { localPersistenceDrawer as drawerOf } from "../../seams/rules/persistenceDrawer.js";\n' +
          "export const browserPersistence: StudioPersistence = createLocalPersistence(drawerOf());\n",
      ).imports,
    ).toEqual([]);

    // The positive control: the same import read by anything that is no implementation of the
    // module's own is the violation it always was.
    for (const rest of [
      // A function of another name.
      'export const openDrawer = () => localPersistenceDrawer("mtya");\n',
      // A host-reading name with no declared type, which declares no implementation.
      "export const localDrawerOf = (namespace) => localPersistenceDrawer(namespace);\n",
      // An implementation the module keeps to itself.
      "const localStudioPersistence = (): StudioPersistence => create(localPersistenceDrawer());\n",
      // The composed implementation, and one more reader beside it.
      `${composed}export const peek = () => localPersistenceDrawer("mtya").read();\n`,
      // An import nothing reads.
      "export const x = 1;\n",
    ]) {
      expect(judge(RULES, drawer + rest).imports, rest).toEqual([
        `${RULES} localPersistenceDrawer`,
      ]);
    }
  });

  it("holds a composed implementation to the rule in its turn, outside an entry point's barrel", () => {
    const reach = 'import { localStudioPersistence } from "../../data/rules/persistence.js";\n';

    expect(judge(HANDLER, reach).imports).toEqual([`${HANDLER} localStudioPersistence`]);
    expect(
      judge(
        "packages/studio/src/data/index.ts",
        'export { localStudioPersistence } from "./rules/persistence.js";\n',
      ).imports,
    ).toEqual(["packages/studio/src/data/index.ts localStudioPersistence"]);

    // An entry point's barrel publishes it, as the seams barrel publishes the rest.
    expect(ENTRY_BARRELS.has("packages/studio/src/index.ts")).toBe(true);
    expect(ENTRY_BARRELS.has(SEAMS_BARREL)).toBe(true);
    expect(
      judge(
        "packages/studio/src/index.ts",
        'export { localStudioPersistence } from "./data/rules/persistence.js";\n',
      ).imports,
    ).toEqual([]);
  });

  it("passes a re-export in an entry point's barrel, and holds an import there to the rule", () => {
    const barrel = "packages/studio/src/index.ts";
    const reexport = 'export { browserSaveFile } from "./seams/rules/saveFile.js";\n';
    const calling =
      'import { browserSaveFile } from "./seams/rules/saveFile.js";\n\n' +
      "export const save = (file, name) => browserSaveFile(file, name);\n";

    expect(ENTRY_BARRELS.has(barrel)).toBe(true);
    expect(judge(barrel, reexport).imports).toEqual([]);
    expect(judge(barrel, 'export * as saves from "./seams/rules/saveFile.js";\n').imports).toEqual(
      [],
    );

    // The positive control: a barrel that imports an implementation can call it, so the import
    // is the choice it is anywhere else, in every barrel and under every spelling.
    for (const path of ENTRY_BARRELS) {
      expect(judge(path, calling).imports, path).toEqual([`${path} browserSaveFile`]);
    }
    expect(
      judge(
        barrel,
        'import { browserSaveFile } from "./seams/rules/saveFile.js";\n\nexport { browserSaveFile };\n',
      ).imports,
    ).toEqual([`${barrel} browserSaveFile`]);
    expect(judge(barrel, 'import * as saves from "./seams/rules/saveFile.js";\n').imports).toEqual([
      `${barrel} * as saves`,
    ]);
    expect(
      judge(SEAMS_BARREL, 'import { browserSaveFile } from "./rules/saveFile.js";\n').imports,
    ).toEqual([`${SEAMS_BARREL} browserSaveFile`]);
  });

  it("reports a fallback that is not its seam's inert form", () => {
    for (const [text, seam] of [
      ["export const save = (ctx) => (ctx.saveFile ?? browserSaveFile)(file, name);\n", "saveFile"],
      ["export const save = (ctx) => (ctx.saveFile || browserSaveFile)(file, name);\n", "saveFile"],
      ["export const at = (ctx) => ctx.geolocation ?? browserGeolocation();\n", "geolocation"],
      ["export const mint = (ids = sequentialStudioIds()) => ids.next();\n", "ids"],
      ["export const make = ({ ids = sequentialStudioIds() } = {}) => ids.next();\n", "ids"],
      [
        "export const download = async (saveFile: StudioSaveFile = browserSaveFile) => {};\n",
        "saveFile",
      ],
    ]) {
      expect(judge(HANDLER, text).defaults, text).toEqual([`${HANDLER} ${seam}`]);
    }
  });

  it("passes a fallback to the inert form, and one that names no seam implementation", () => {
    for (const text of [
      "export const save = (ctx) => (ctx.saveFile ?? inertStudioSaveFile)(file, name);\n",
      "export const later = (ctx) => (ctx.clock ?? systemClock()).after(1, () => {});\n",
      "export const at = (ctx) => ctx.geolocation ?? inertGeolocation;\n",
      "export const mint = (ids = systemStudioIds) => ids.next();\n",
      "export const links = (options) => options.links ?? [];\n",
      "export const memo = (options) => options.hazardMemo ?? localHazardMemo();\n",
    ]) {
      expect(judge(HANDLER, text).defaults, text).toEqual([]);
    }
  });
});

describe("@mountaya/studio chooses its host in one place", () => {
  it(
    "value-imports a host-reading seam implementation only in seams.ts or to compose one",
    () => {
      const { defaults, files, imports } = scanTree();

      // Positive controls: a walk that read almost nothing reports a clean tree in a clean tree's
      // words, and the assembly the rule exempts is exactly the module that imports them.
      expect(files.length, "the walk found almost no studio source files").toBeGreaterThan(200);
      expect(files).toContain(ASSEMBLY);
      expect(
        judge(
          "packages/studio/src/probe/rules/probe.ts",
          readFileSync(join(ROOT, ASSEMBLY), "utf8"),
        ).imports.length,
        "seams.ts imports no host-reading implementation, so the reader may be reading nothing",
      ).toBeGreaterThan(3);

      console.log(`seam-defaults: ${files.length} checked, 0 exempt`);

      expect(
        imports,
        "these modules value-import a seam implementation that reads the host. Choosing one is " +
          "the host's decision, made in seams/rules/seams.ts: read the seam off the context, or " +
          "take it as a parameter with no default. A module that implements a seam through " +
          "another's exports that implementation under a host-reading name and a declared type, " +
          "and reads the import nowhere else",
      ).toEqual([]);

      expect(
        defaults,
        "these modules fall back to a seam implementation other than the one " +
          "createInertStudioSeams assembles for that seam. Fall back to the inert form, or make " +
          "the seam required where it is read",
      ).toEqual([]);
    },
    SEAM_SCAN_TIMEOUT_MS,
  );
});
