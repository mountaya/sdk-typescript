// Which symbols a package actually publishes, resolved to the file that DECLARES each one.
//
// `export` is two different statements wearing one keyword. On a barrel it publishes — the name
// crosses the package boundary and becomes a support obligation at the next major. On a module
// three directories down it does nothing of the kind: it makes the name importable by a
// sibling, and if no sibling imports it the keyword buys nothing at all while still reading, to
// every later reader, as "this is API".
//
// Nothing in this repository could previously tell those two apart. Biome's `noUnusedVariables`
// stops at the module boundary — an `export` on an otherwise-dead symbol is precisely what
// silences it — and `barrelParity.test.ts` asks the mirror-image question, whether a barrel
// agrees with its entry point, never whether a declaration deep in the tree is reachable from
// any barrel at all. So this walk starts where a consumer starts, at `package.json#exports`,
// and follows NAMED re-exports transitively to the declaration behind each one.
//
// Everything is keyed on `(file, name)` and never on the name alone. `makeWaypoint` and `SpyApi`
// are each declared in two different test-helper modules, and a name-keyed set would mark all
// four reachable the moment one of them was — the failure mode where a gate reports health it
// has not established.
//
// Parsed with the TypeScript compiler rather than matched with a regex, for the reason
// `lint-naming.mjs` gives: `export { A as B }`, `export type { C }`, a multi-line clause and a
// name inside a string literal are four different things to a parser and one thing to a regex.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import ts from "@typescript/typescript6";

import { isModuleSubpath } from "./moduleSubpaths.mjs";

/** Parsed files, cached: the whole-repo walk reaches a shared module once per importer. */
const sources = new Map();

/** The parsed form of one file, `setParentNodes` on so a declaration can find its modifiers. */
export const parse = (file) => {
  let source = sources.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
    sources.set(file, source);
  }

  return source;
};

/** The packages, derived from the workspace rather than listed — `lint-naming.mjs`'s rule. */
export const packageDirs = (root) =>
  readdirSync(join(root, "packages"))
    .map((name) => join(root, "packages", name))
    .filter((dir) => existsSync(join(dir, "package.json")) && existsSync(join(dir, "src")));

/**
 * Every entry point a package publishes, read off the `@mountaya/source` condition.
 *
 * That condition rather than a guess from the subpath, which is the convention
 * `generate-readme-exports.mjs` and `orphan-docblocks.test.mjs` already read: it is where every
 * package in this family points at its own source, so it answers "which file is this barrel"
 * without this module encoding a directory layout a future package would be free to break.
 *
 * A stylesheet has no barrel and `./package.json` is not code.
 *
 * An entry that names no source, or a source that is not on the disk, throws by name. Left out
 * of the answer it would publish nothing as far as a walk knows: every symbol behind it would
 * read as surplus, or the package would read as clean with one barrel fewer.
 */
export const entryPoints = (packageDir) => {
  const manifest = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));

  return Object.entries(manifest.exports ?? {})
    .filter(([subpath]) => isModuleSubpath(subpath))
    .map(([subpath, target]) => {
      const source = typeof target === "string" ? target : target?.["@mountaya/source"];
      if (typeof source !== "string") {
        throw new Error(
          `${manifest.name} ${subpath} names no module under \`@mountaya/source\`, so no walk ` +
            "can read what it publishes",
        );
      }

      const barrel = join(packageDir, source);
      if (!existsSync(barrel)) {
        throw new Error(`${manifest.name} ${subpath} names ${source}, which is not on the disk`);
      }

      return { barrel, subpath };
    });
};

/**
 * The file a specifier names, or null when nothing on disk answers to it.
 *
 * `.js` is stripped because `verbatimModuleSyntax` makes every relative specifier carry the
 * extension it will have after the build, not the one it has in the tree. A directory
 * specifier resolves to its `index`, which is how the subpath barrels import each other. A
 * specifier that names its module by a TypeScript extension names that file: a root suite
 * imports a harness that way, since nothing builds the module it reads. So does one that ends
 * in `.mjs`, which is how every module under `scripts/` is named and read: nothing builds
 * those either, so the specifier is the file.
 */
export const resolveSpecifier = (fromFile, specifier) => {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const named = join(dirname(fromFile), specifier);
  const base = join(dirname(fromFile), specifier.replace(/\.js$/, ""));
  const candidates = [
    ...(/\.(?:mjs|mts|tsx?)$/.test(specifier) ? [named] : []),
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];

  return (
    candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile()) ?? null
  );
};

/** The exported name of one `export`/`import` clause element, and the name it had upstream. */
const elementNames = (element) => ({
  local: element.name.text,
  original: element.propertyName?.text ?? element.name.text,
});

/**
 * Everything one module exports, split by HOW it exports it.
 *
 * `local` is a declaration carrying the keyword here. `reexported` is a name that belongs to
 * another module and merely passes through. `stars` are the specifiers this module republishes
 * wholesale — a name this walk cannot see, which is why `starTargets` exists to bound them.
 */
const readExports = (source) => {
  const local = new Map();
  const reexported = new Map();
  const stars = [];

  const isExported = (node) =>
    node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword) === true;

  for (const statement of source.statements) {
    if (ts.isExportDeclaration(statement)) {
      const specifier =
        statement.moduleSpecifier !== undefined && ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : null;
      const clause = statement.exportClause;

      if (clause === undefined) {
        // `export * from "./x.js"` — the wholesale form, which contributes every name.
        if (specifier !== null) {
          stars.push(specifier);
        }
        continue;
      }
      if (ts.isNamespaceExport(clause)) {
        // `export * as ns from "./x.js"` contributes ONE name to this barrel and reaches every
        // name in the target through it: a consumer writes `client.rest.getItinerary`, so the
        // target's exports are public even though no clause here lists them. Counted as a star
        // for reachability and as a local name for the barrel's own surface — both are true,
        // and treating it as neither is what made every generated operation look surplus.
        if (specifier !== null) {
          stars.push(specifier);
          local.set(clause.name.text, { kind: "value", node: statement });
        }
        continue;
      }
      if (!ts.isNamedExports(clause)) {
        continue;
      }

      for (const element of clause.elements) {
        const { local: exportedAs, original } = elementNames(element);
        const kind = statement.isTypeOnly || element.isTypeOnly ? "type" : "value";
        reexported.set(exportedAs, { kind, original, specifier });
      }
      continue;
    }

    if (!isExported(statement)) {
      continue;
    }

    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          local.set(declaration.name.text, { kind: "value", node: statement });
        }
      }
      continue;
    }

    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name !== undefined
    ) {
      const kind =
        ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)
          ? "type"
          : "value";
      local.set(statement.name.text, { kind, node: statement });
    }
  }

  return { local, reexported, stars };
};

/**
 * The reading above, taken from a file on disk — and memoized, which is not an optimisation.
 *
 * Every barrel's walk asks the same shared module what it exports, and the surplus pass asks
 * again for the count, so an uncached read re-walks the busiest files dozens of times. That
 * showed up somewhere more surprising than a slow suite: `conformance.test.mjs` carries
 * timing-sensitive retry cases, vitest runs the root suites in parallel, and a gate that pins a
 * core for several seconds is enough to make one of them flake. A gate should cost the suite
 * beside it nothing.
 */
const exportReads = new Map();

export const exportsOf = (file) => {
  let read = exportReads.get(file);
  if (read === undefined) {
    read = readExports(parse(file));
    exportReads.set(file, read);
  }

  return read;
};

/**
 * The same reading taken from a string, which is what lets the gate's predicate control fail.
 *
 * A matcher tested only against the tree it walks is a matcher nobody has tested: it reports
 * whatever it reports, and a reader has no way to tell a clean tree from a reader that stopped
 * recognising declarations. Feeding it source with a known answer is how
 * `one-declaration.test.mjs` draws the same line.
 */
export const exportsIn = (text) =>
  readExports(ts.createSourceFile("probe.ts", text, ts.ScriptTarget.ESNext, true));

/**
 * Every name a module imports, as `(resolvedFile, name)` pairs.
 *
 * This is the other half of "does anything need this export": a symbol reachable from no barrel
 * may still be a sibling's dependency, and de-exporting it would break that sibling's compile.
 * A bare specifier resolves to null and is dropped — an import of `react` says nothing about
 * whether a symbol in THIS tree needs its keyword.
 *
 * `import()` with a static string counts. `vi.mock` and `vi.importActual` name a MODULE and
 * never a symbol, so they are handled by the caller as a module-level fact rather than here.
 */
/**
 * The properties a namespace binding is read through, or null when the binding escapes.
 *
 * `ns.foo` names `foo` and nothing else, so a module imported wholesale still says precisely
 * which of its symbols are needed. The null case is the one that matters for honesty: once
 * `ns` is passed to a function or spread, what it will be read for is not a question a syntax
 * walk can answer, and claiming otherwise would de-export symbols a caller reaches at runtime.
 */
const namespaceUses = (root, binding) => {
  const touched = new Set();
  let escapes = false;

  const visit = (node) => {
    if (ts.isIdentifier(node) && node.text === binding) {
      const { parent } = node;
      if (
        parent !== undefined &&
        ts.isPropertyAccessExpression(parent) &&
        parent.expression === node
      ) {
        touched.add(parent.name.text);
      } else if (parent !== undefined && ts.isQualifiedName(parent) && parent.left === node) {
        // The type position of the same thing: `ns.Shape` in a type annotation.
        touched.add(parent.right.text);
      } else if (
        parent !== undefined &&
        !ts.isNamespaceImport(parent) &&
        // The statement that binds the name, `const ns = await import("./x.js")`, is where the
        // binding is made and no use of it.
        !(ts.isVariableDeclaration(parent) && parent.name === node)
      ) {
        escapes = true;
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(root);

  return escapes ? null : [...touched];
};

/**
 * The names a dynamic `import()` is read for, or null when that is not statically knowable.
 *
 * A code-split component is reached through exactly one shape in this tree —
 * `lazy(() => import("./X.js").then((module) => ({ default: module.X })))` — and the name IS at
 * the call site, on the module object. A walk that wrote dynamic imports off as "reaches
 * everything" would spare every symbol in the file; one that ignored them would report a
 * lazily-mounted component as surplus and delete the keyword its own `lazy` needs. Neither is
 * acceptable, so the three shapes that actually occur are read precisely and anything else
 * widens to the whole module.
 */
const dynamicImportUses = (call) => {
  const { parent } = call;
  if (parent === undefined) {
    return null;
  }

  // `import("./x.js").then((module) => … module.NAME …)`
  if (
    ts.isPropertyAccessExpression(parent) &&
    parent.name.text === "then" &&
    parent.parent !== undefined &&
    ts.isCallExpression(parent.parent)
  ) {
    const callback = parent.parent.arguments[0];
    if (
      callback !== undefined &&
      (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
      callback.parameters[0] !== undefined
    ) {
      const binding = callback.parameters[0].name;
      if (ts.isIdentifier(binding)) {
        return namespaceUses(callback.body, binding.text);
      }
      if (ts.isObjectBindingPattern(binding)) {
        return binding.elements.map((element) =>
          ts.isIdentifier(element.propertyName ?? element.name)
            ? (element.propertyName ?? element.name).text
            : "",
        );
      }
    }

    return null;
  }

  if (!ts.isAwaitExpression(parent) || parent.parent === undefined) {
    return null;
  }

  // `(await import("./x.js")).NAME`
  if (ts.isParenthesizedExpression(parent.parent) && parent.parent.parent !== undefined) {
    const outer = parent.parent.parent;

    return ts.isPropertyAccessExpression(outer) ? [outer.name.text] : null;
  }

  if (!ts.isVariableDeclaration(parent.parent)) {
    return null;
  }

  // `const { NAME } = await import("./x.js")` and `const module = await import("./x.js")`
  const { name } = parent.parent;
  if (ts.isObjectBindingPattern(name)) {
    return name.elements.map((element) =>
      ts.isIdentifier(element.propertyName ?? element.name)
        ? (element.propertyName ?? element.name).text
        : "",
    );
  }

  return ts.isIdentifier(name)
    ? namespaceUses(parse(call.getSourceFile().fileName), name.text)
    : null;
};

const importReads = new Map();

export const importsOf = (file) => {
  const cached = importReads.get(file);
  if (cached !== undefined) {
    return cached;
  }

  return readImports(file);
};

/** Memoized for the reason {@link exportsOf} is: the re-export walk re-asks the same modules. */
const readImports = (file) => {
  const source = parse(file);
  const used = [];

  const record = (specifier, original) => {
    const target = resolveSpecifier(file, specifier);
    if (target !== null) {
      used.push({ file: target, name: original });
    }
  };

  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.importClause !== undefined
    ) {
      const bindings = node.importClause.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          record(node.moduleSpecifier.text, elementNames(element).original);
        }
      }
      if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
        const target = resolveSpecifier(file, node.moduleSpecifier.text);
        if (target !== null) {
          // `import * as ns` is read PRECISELY where it can be: the properties actually
          // touched are the names actually needed, and widening the whole module to "used"
          // would spare every symbol in it. It widens only when the binding escapes — passed
          // as a value, spread, re-exported — because then the properties are not statically
          // knowable and under-reporting is the safe direction.
          const touched = namespaceUses(source, bindings.name.text);
          if (touched === null) {
            used.push({ file: target, name: "*" });
          } else {
            for (const property of touched) {
              used.push({ file: target, name: property });
            }
          }
        }
      }
      if (node.importClause.name !== undefined) {
        record(node.moduleSpecifier.text, "default");
      }
    }

    // A re-export names an upstream symbol too: `export { A } from "./x.js"` USES x's A.
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      node.exportClause !== undefined &&
      ts.isNamedExports(node.exportClause)
    ) {
      for (const element of node.exportClause.elements) {
        record(node.moduleSpecifier.text, elementNames(element).original);
      }
    }

    // `vi.mock("./x.js", …)` and `vi.importActual("./x.js")` name a MODULE and never a symbol:
    // the factory's keys are string properties of an object literal, and `importActual` hands
    // back the real namespace for a test to pick from. Neither is a question a syntax walk can
    // answer symbol by symbol, so the module widens and every export in it is spared. That is
    // the safe direction — the alternative de-exports what a mock's shape has to match.
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ["mock", "doMock", "importActual", "importMock", "unmock"].includes(
        node.expression.name.text,
      ) &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const target = resolveSpecifier(file, node.arguments[0].text);
      if (target !== null) {
        used.push({ file: target, name: "*" });
      }
    }

    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] !== undefined &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      const target = resolveSpecifier(file, node.arguments[0].text);
      if (target !== null) {
        const touched = dynamicImportUses(node);
        if (touched === null) {
          used.push({ file: target, name: "*" });
        } else {
          for (const property of touched) {
            used.push({ file: target, name: property });
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);
  importReads.set(file, used);

  return used;
};

/** The key every set here is built on: a declaring file and a name, never a name alone. */
export const keyOf = (file, name) => `${file}\u0000${name}`;

/**
 * Resolve one exported name to the file that DECLARES it, following re-export chains.
 *
 * Returns every `(file, name)` the chain passes through, not just its end. A name that a barrel
 * republishes is public AT the barrel as well as at its declaration: de-exporting the middle of
 * a chain breaks the chain, so every link is load-bearing and every link is reachable.
 *
 * Cycles terminate on `seen` — two barrels that re-export each other is a shape this tree does
 * not have, but a walk that assumed so would hang rather than fail.
 */
const resolveChain = (file, name, seen) => {
  const reached = [];
  let current = { file, name };

  while (current !== null) {
    const key = keyOf(current.file, current.name);
    if (seen.has(key)) {
      break;
    }
    seen.add(key);
    reached.push(current);

    const { local, reexported, stars } = exportsOf(current.file);
    if (local.has(current.name)) {
      break;
    }

    const hop = reexported.get(current.name);
    if (hop === undefined) {
      // Not declared here and not re-exported by name: it can only have arrived through a star,
      // which `starTargets` bounds to generated modules. Nothing further to follow.
      for (const star of stars) {
        const target = resolveSpecifier(current.file, star);
        if (target !== null && exportsOf(target).local.has(current.name)) {
          reached.push({ file: target, name: current.name });
          seen.add(keyOf(target, current.name));
        }
      }
      break;
    }

    if (hop.specifier === null) {
      // `export { X }` with no module — X is a local import, so follow it to its source.
      const origin = importsOf(current.file).find((entry) => entry.name === hop.original);
      current = origin === undefined ? null : { file: origin.file, name: hop.original };
      continue;
    }

    const target = resolveSpecifier(current.file, hop.specifier);
    current = target === null ? null : { file: target, name: hop.original };
  }

  return reached;
};

/**
 * Every `(file, name)` a package publishes, transitively.
 *
 * A star on a barrel republishes its target wholesale, so everything the target declares — and
 * everything IT re-exports — joins the surface. That branch exists for `@mountaya/client`'s two
 * root barrels and reaches only `*.gen.ts`; `starTargets` is what holds it to that.
 */
export const publicSurface = (packageDir) => {
  const surface = new Set();
  const seen = new Set();

  const absorb = (file) => {
    const { local, reexported, stars } = exportsOf(file);

    for (const name of local.keys()) {
      for (const link of resolveChain(file, name, seen)) {
        surface.add(keyOf(link.file, link.name));
      }
    }
    for (const name of reexported.keys()) {
      for (const link of resolveChain(file, name, seen)) {
        surface.add(keyOf(link.file, link.name));
      }
    }
    for (const star of stars) {
      const target = resolveSpecifier(file, star);
      if (target !== null && !surface.has(keyOf(target, "*"))) {
        surface.add(keyOf(target, "*"));
        absorb(target);
      }
    }
  };

  for (const { barrel } of entryPoints(packageDir)) {
    absorb(barrel);
  }

  return surface;
};

/** Every `.ts`/`.tsx` under a directory, tests and generated files included. */
export const sourceFiles = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      return sourceFiles(path);
    }

    return /\.tsx?$/.test(entry) ? [path] : [];
  });

/**
 * Every TypeScript file a package owns — `src`, and the `test` and `scripts` directories three
 * of them keep beside it.
 *
 * The wider list is what makes "nothing imports this" a true statement rather than a
 * near-miss. `packages/{elements,elements-react,studio}/test` holds fixtures and helpers that
 * import freely from `src`, so a walk scoped to `src` alone would find those imports nowhere
 * and report every symbol behind them as surplus — a gate that deletes the export a helper
 * needs, then fails to compile, which is worse than no gate.
 */
export const packageFiles = (packageDir) =>
  ["src", "test", "scripts"]
    .map((name) => join(packageDir, name))
    .filter((dir) => existsSync(dir) && statSync(dir).isDirectory())
    .flatMap(sourceFiles);

/**
 * Every `export *` in the tree, with the module it points at.
 *
 * The inventory behind this gate established that all of them live in `@mountaya/client`'s two
 * root barrels and every one targets a `*.gen.ts` — so no HAND-WRITTEN symbol is published via a
 * star, and the walk above is complete for everything the naming law governs. That is a
 * property of the tree today rather than a rule anyone wrote down, which is exactly the kind of
 * assumption that rots: a star added over a hand-written module would publish names this walk
 * cannot enumerate, and the gate would under-report instead of failing.
 */
export const starTargets = (root) =>
  packageDirs(root).flatMap((packageDir) =>
    sourceFiles(join(packageDir, "src")).flatMap((file) =>
      exportsOf(file).stars.flatMap((star) => {
        const target = resolveSpecifier(file, star);

        return target === null
          ? []
          : [{ from: relative(root, file), target: relative(root, target) }];
      }),
    ),
  );

/**
 * What a set of modules imports: `byName`, each `(file, name)` one of them names, and
 * `wholesale`, each module one of them reaches in a way that names no symbol.
 */
const importedBy = (files) => {
  const byName = new Set();
  const wholesale = new Set();

  for (const file of files) {
    for (const use of importsOf(file)) {
      if (use.name === "*") {
        wholesale.add(use.file);
      } else {
        byName.add(keyOf(use.file, use.name));
      }
    }
  }

  return { byName, wholesale };
};

/**
 * Every `export` keyword of a set of modules that stand behind no entry point and that no
 * module imports.
 *
 * A suite's helper, a harness and a fixture publish nothing: no `package.json#exports` names
 * them, so the first question {@link surplusExports} asks has no answer there and the others
 * decide alone. An export is spared when a module imports it by name, or reaches its module
 * wholesale. `judged` are the modules whose exports are asked, and `readers` the modules beside
 * them whose imports count as well: a root suite that imports a harness is a reader of it. Both
 * are absolute paths.
 *
 * A default export is no named export and is not judged: it is how a configuration file hands
 * itself to the tool that loads it.
 */
export const unreadExports = (root, judged, readers = []) => {
  const { byName, wholesale } = importedBy(new Set([...judged, ...readers]));
  const surplus = [];
  let checked = 0;

  for (const file of judged) {
    const { local, reexported } = exportsOf(file);

    checked += local.size + reexported.size;

    if (wholesale.has(file)) {
      continue;
    }

    for (const [names, shape] of [
      [local, "declaration"],
      [reexported, "re-export"],
    ]) {
      for (const name of names.keys()) {
        if (!byName.has(keyOf(file, name))) {
          surplus.push({ file: relative(root, file), name, shape });
        }
      }
    }
  }

  return { checked, surplus };
};

/**
 * Every `export` keyword in the tree that no consumer and no entry point needs.
 *
 * Three questions, and a symbol has to fail all three to be surplus. Is it reachable from a
 * barrel — then it is API. Does another module import it by name — then the keyword is what
 * makes that import legal. Is its module reached WHOLESALE, by a namespace import that escapes
 * or by `vi.mock` — then what the reach is for cannot be read off the syntax, and the symbol is
 * spared. Only what survives all three is a keyword that buys nothing.
 *
 * `*.gen.ts` is out of scope for the reason AGENTS.md gives for every other walk here: those
 * names are the contract's, reproduced without a rename table, and a defect in one is fixed in
 * `mountayaapp/schemas` rather than by editing the file. A generated barrel that publishes more
 * than the tree uses is the generator's business.
 *
 * Re-export STATEMENTS are included alongside declarations, and the two are told apart by the
 * shape of the entry. A barrel's own re-exports are skipped, because on a barrel that IS the
 * publication.
 */
export const surplusExports = (root) => {
  const dirs = packageDirs(root);
  const files = dirs.flatMap(packageFiles);
  const barrels = new Set(dirs.flatMap((dir) => entryPoints(dir).map(({ barrel }) => barrel)));

  const surface = new Set();
  for (const dir of dirs) {
    for (const key of publicSurface(dir)) {
      surface.add(key);
    }
  }

  const { byName, wholesale } = importedBy(files);

  const spared = (file, name) =>
    surface.has(keyOf(file, name)) ||
    surface.has(keyOf(file, "*")) ||
    byName.has(keyOf(file, name)) ||
    wholesale.has(file);

  const surplus = [];
  // The exports the three questions were put to: the walk's positive control, so a generated
  // module the rule skips and a barrel's own re-exports are in neither this nor the report.
  let checked = 0;
  for (const file of files) {
    if (file.endsWith(".gen.ts")) {
      continue;
    }
    const { local, reexported } = exportsOf(file);

    checked += local.size + (barrels.has(file) ? 0 : reexported.size);
    for (const [name, meta] of local) {
      if (!spared(file, name)) {
        surplus.push({ file: relative(root, file), kind: meta.kind, name, shape: "declaration" });
      }
    }
    if (barrels.has(file)) {
      continue;
    }
    for (const [name, meta] of reexported) {
      if (!spared(file, name)) {
        surplus.push({ file: relative(root, file), kind: meta.kind, name, shape: "re-export" });
      }
    }
  }

  return { checked, entryPoints: dirs.flatMap(entryPoints).length, surplus };
};
