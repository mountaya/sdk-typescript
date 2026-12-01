import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * The never-rules for @mountaya/client-react.
 *
 * This package is an adapter. It renders no map and constructs no HTTP request; both of
 * those belong to packages it does not depend on.
 */

const SRC = join(import.meta.dirname, ".");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });

const files = sourceFiles(SRC);

/** Strips comments only. String literals stay: a specifier in one is a real reference. */
const code = (path: string): string =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");

/**
 * Every bare specifier a file imports, i.e. every one that is not a relative path.
 *
 * Read out of src rather than dist deliberately: dist is whatever the last build left there,
 * and a fresh clone has none at all. src is also not merely an input in this package: it ships
 * in the tarball, and it is what the `@mountaya/source` export condition resolves a consumer
 * to.
 */
const bareImports = (path: string): string[] => {
  const matched = [...code(path).matchAll(/\b(?:from|import)\s*\(?\s*"([^"]+)"/g)];

  return matched
    .map(([, specifier]) => specifier ?? "")
    .filter((specifier) => specifier !== "" && !specifier.startsWith("."));
};

/** The package that installs a specifier: `@scope/name/deep` and `name/deep` both shorten. */
const installedBy = (specifier: string): string => {
  const [first = specifier, second = ""] = specifier.split("/");

  return first.startsWith("@") ? `${first}/${second}` : first;
};

/**
 * Specifiers whose runtime home is not the package name they spell.
 *
 * A types-only package is the case worth naming: `geojson` reads like a dependency and
 * nothing called `geojson` is ever installed, so what a manifest has to declare is the
 * @types package providing it. `react/jsx-runtime` needs no entry, because the subpath
 * already shortens to `react`.
 */
const providers: Record<string, string> = { geojson: "@types/geojson" };

/**
 * The manifest read through a shape that admits `dependencies`.
 *
 * This package declares none, which a test of this file asserts, so the imported JSON's type
 * carries no such key and reading it is a compile error rather than the absence a lookup wants.
 */
const manifest: {
  readonly dependencies?: Record<string, string>;
  readonly peerDependencies: Record<string, string>;
} = packageJson;

describe("@mountaya/client-react never-rules", () => {
  it("scans a non-trivial number of files", () => {
    expect(files.length).toBeGreaterThan(2);
  });

  it("ships no source that names a test runner or reaches into test/", () => {
    // Two spellings of one mistake: a module inside the tarball that only makes sense inside
    // the suite. Both are silent. A shipped `vite-plus/test` import is a specifier the manifest cannot
    // declare, so it fails at a CONSUMER's resolver rather than here; a shipped import of
    // `../test/…` points outside `files` entirely, so the tarball carries the importer and not
    // the imported, and npm reports neither.
    //
    // The control is the file-count assertion above: both patterns here are absence rules, and
    // a walk that found nothing would pass them by having nothing to check.
    for (const file of files) {
      expect(code(file), `${file} imports a test runner`).not.toMatch(
        /from "(?:vitest|vite-plus)(\/[^"]*)?"/,
      );
      expect(code(file), `${file} reaches into test/`).not.toMatch(/from "[^"]*\.\.\/test\//);
    }
  });

  it("never imports maplibre-gl", () => {
    // The rendering family is a different product. A headless React application that
    // installs this package must not acquire a map renderer through it.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/maplibre/);
    }
  });

  it("constructs no HTTP request of its own", () => {
    // The client is the only place a Mountaya request is built. A binding that reached
    // for fetch would bypass auth, the error taxonomy and retry in one line.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\bfetch\s*\(/);
      expect(code(file), file).not.toMatch(/XMLHttpRequest/);
    }
  });

  it("takes every heavy dependency as a peer, and declares no runtime dependency", () => {
    // Bundling React would give the consumer two renderers and hooks that throw;
    // bundling TanStack Query would give them two caches that never see each other.
    // `in` rather than a property access: with the manifest imported as JSON, the key's
    // absence is a fact about the TYPE, so reading it is a compile error rather than the
    // undefined this is asserting. That is the stronger guarantee, but only the `in` form
    // still fails loudly if the key is ever added.
    expect("dependencies" in packageJson).toBe(false);
    expect(Object.keys(packageJson.peerDependencies).sort()).toEqual([
      "@mountaya/client",
      "@tanstack/react-query",
      "react",
    ]);
  });

  it("speaks no other product's vocabulary", () => {
    // The other direction of the never-rules. Everything above stops a foreign concern from
    // reaching IN; this stops an adapter from reaching out, by naming in its own source a verb
    // that only one consumer answers to.
    //
    // The failure it is written against: a collaboration session that dispatches `studio.*` tool
    // names is a module whose whole job is reading a websocket, and it knows the studio's
    // registry by name. Nothing fails while the studio is the only caller, and that is the shape
    // of the failure. A host reconciling the same stream into their own store satisfies every
    // declared seam and watches frames dispatch tools they never registered, with no error
    // anywhere.
    //
    // Asserted on the STRING rather than on an import, because that is the whole problem: there
    // is no import to find. Prose is exempt (`code()` strips comments), deliberately so, since
    // the comment explaining why these names are not here has to be able to show one.
    //
    // `studio.` and nothing wider, because the question is whose REGISTRY a name belongs to.
    // This family's own `mountaya.`-prefixed strings are performance marks and cache keys,
    // which nothing dispatches and no consumer registers.
    const dispatchedElsewhere = /["'`]studio\.[a-z][\w.]*["'`]/g;

    const offenders = files.flatMap((file) =>
      [...code(file).matchAll(dispatchedElsewhere)].map((match) => `${file}: ${match[0]}`),
    );

    expect(
      offenders,
      "A tool name belongs to whoever registered it. Take it as a seam the caller fills.",
    ).toEqual([]);

    // Both halves of the pattern's control, because a rule narrowed to avoid a false positive is
    // one edit away from matching nothing at all.
    expect(
      [...'dispatch("studio.collab.presence.snapshot", input)'.matchAll(dispatchedElsewhere)]
        .length,
    ).toBe(1);
    expect(
      [...'performance.measure("mountaya.camera.resolveTrack")'.matchAll(dispatchedElsewhere)]
        .length,
    ).toBe(0);
  });

  it("throws only the client's error family", () => {
    // The rule the two elements packages and both studio packages keep. A thrown bare `Error`,
    // from `requireId` (the guard that refuses to build a request for a resource the caller has
    // not named) or anywhere else, would escape a consumer's
    // `catch (e) { if (e instanceof MountayaError) }`, which is meant to cover every failure
    // these hooks can produce, the one a loader is most likely to hit included.
    //
    // The family is `@mountaya/client`'s rather than one of this package's own, which is the
    // same answer both studio packages reached: a consumer narrows on ONE family across the
    // whole stack, and a second class hierarchy would mean two. This package has no failure of
    // its own to name, so it takes the base family's classes directly rather than declaring a
    // subclass that would say nothing extra.
    //
    // A bare `throw err` rethrow carries someone else's error through unchanged and is
    // deliberately not matched: it is the correct thing to do with a caught error.
    const family = new Set([
      "MountayaApiError",
      "MountayaConfigurationError",
      "MountayaDataError",
      "MountayaError",
    ]);
    const thrown: string[] = [];

    for (const file of files) {
      for (const match of code(file).matchAll(/\bthrow\s+new\s+([A-Za-z_$][\w$]*)/g)) {
        const name = match[1] ?? "";
        thrown.push(name);
        expect(family.has(name), `${file}: throw new ${name}`).toBe(true);
      }
    }

    // A positive control: a walk that found no throw at all would pass vacuously. If the last
    // throw ever goes, this fails and somebody decides whether the rule still has a subject.
    expect(thrown.length).toBeGreaterThan(0);
  });

  it("declares a runtime home for every package the shipped source imports", () => {
    // A package left in devDependencies resolves here, where everything is installed, and is
    // simply missing from a consumer's install. Neither publint nor attw catches that: they
    // read the manifest and the emitted types, and neither resolves a bare specifier back to
    // the entry that has to declare it. A public .d.ts that imports geojson types with
    // `@types/geojson` in devDependencies passes every gate, and fails the first application
    // that installs it.
    const homes = new Map<string, string>();
    for (const file of files) {
      for (const specifier of bareImports(file)) {
        // Builtins are declared by the engine, not the manifest. The prefixed spelling is
        // the only one this package writes, and the only one worth allowing.
        if (specifier.startsWith("node:")) {
          continue;
        }

        const name = installedBy(specifier);
        homes.set(providers[name] ?? name, `${file} imports "${specifier}"`);
      }
    }

    // A scan that matched nothing would pass everything under it.
    expect(homes.size).toBeGreaterThan(0);

    const declared = [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.peerDependencies),
    ];
    for (const [home, source] of homes) {
      expect(declared, source).toContain(home);
    }
  });
});

/** The package root, where `package.json` and `dist/` sit. */
const PACKAGE = join(SRC, "..");

/** The packages that load React when they load: React itself, its DOM renderer, TanStack's binding. */
const REACT_FAMILY = ["@tanstack/react-query", "react", "react-dom"];

/** Whether a bare specifier loads a package of {@link REACT_FAMILY}, a subpath included. */
const loadsReact = (specifier: string): boolean =>
  REACT_FAMILY.some((name) => specifier === name || specifier.startsWith(`${name}/`));

/** A path under `src/`, spelled with forward slashes on every platform. */
const fromSrc = (path: string): string => relative(SRC, path).split(sep).join("/");

/**
 * The specifier a statement loads at runtime, or null for one that loads nothing.
 *
 * A whole `import type` or `export type` statement erases. `import { type A }` does not: under
 * `verbatimModuleSyntax` it compiles to `import {} from`, which still evaluates the module, so it
 * loads what a value import would.
 */
const runtimeSpecifier = (statement: ts.Statement): string | null => {
  if (
    ts.isImportDeclaration(statement) &&
    statement.importClause?.isTypeOnly !== true &&
    ts.isStringLiteral(statement.moduleSpecifier)
  ) {
    return statement.moduleSpecifier.text;
  }

  if (
    ts.isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    statement.moduleSpecifier !== undefined &&
    ts.isStringLiteral(statement.moduleSpecifier)
  ) {
    return statement.moduleSpecifier.text;
  }

  return null;
};

/** The source file a relative `.js` specifier compiles from. A specifier that names none fails. */
const sourceFor = (importer: string, specifier: string): string => {
  const stem = join(dirname(importer), specifier).replace(/\.js$/, "");
  const found = [".ts", ".tsx"].map((extension) => `${stem}${extension}`).find(existsSync);

  if (found === undefined) {
    // A walk that stopped at a file it could not find would report that file's whole graph clean.
    throw new Error(`${fromSrc(importer)} imports "${specifier}", which resolves to no source`);
  }

  return found;
};

/**
 * The modules an entry's source loads at runtime, and the bare specifiers they load, each with the
 * module that names it.
 */
const runtimeGraph = (
  entry: string,
): { readonly bare: readonly (readonly [string, string])[]; readonly files: readonly string[] } => {
  const files = new Set<string>();
  const bare: (readonly [string, string])[] = [];

  const visit = (file: string): void => {
    if (files.has(file)) {
      return;
    }
    files.add(file);

    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.ESNext,
      true,
    );
    for (const statement of source.statements) {
      const specifier = runtimeSpecifier(statement);

      if (specifier === null) {
        continue;
      }

      if (specifier.startsWith(".")) {
        visit(sourceFor(file, specifier));
      } else {
        bare.push([fromSrc(file), specifier]);
      }
    }
  };

  visit(entry);

  return { bare, files: [...files].map(fromSrc) };
};

/** The `default` target an entry resolves to under each module system, as a path. */
interface BuiltEntry {
  readonly import: string;
  readonly require: string;
}

/** One module entry's conditions, as far as this file reads them. */
interface EntryConditions {
  readonly import: { readonly default: string };
  readonly require: { readonly default: string };
}

/** The manifest's `exports`, read through a shape that admits a subpath it may not declare. */
const exportsMap: Readonly<Record<string, EntryConditions | string>> = packageJson.exports;

/**
 * The built JavaScript a subpath resolves to, from the manifest rather than from a convention,
 * so the file under test is the one a consumer's resolver loads.
 */
const builtEntry = (subpath: string): BuiltEntry => {
  const entry = exportsMap[subpath];

  if (entry === undefined || typeof entry === "string") {
    throw new Error(
      `package.json publishes no ${subpath} module entry, so a Server Component has no ` +
        "directive-free import to prefetch with",
    );
  }

  return {
    import: join(PACKAGE, entry.import.default),
    require: join(PACKAGE, entry.require.default),
  };
};

/**
 * The directives a built file opens with: the string-literal statements before any other, which
 * is where a bundler reads `"use client"` from. A comment before them is not a statement.
 */
const directivesOf = (file: string): string[] => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    false,
    ts.ScriptKind.JS,
  );
  const directives: string[] = [];

  for (const statement of source.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) {
      break;
    }
    directives.push(statement.expression.text);
  }

  return directives;
};

/** Every specifier a built file loads: `import`, `export … from`, `import()` and `require()`. */
const builtSpecifiers = (file: string): string[] => {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.JS,
  );
  const found: string[] = [];

  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    }

    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteral(argument)) {
        found.push(argument.text);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** A built entry and every chunk it loads by a relative specifier, however deep. */
const builtGraph = (entry: string): string[] => {
  const files = new Set<string>();

  const visit = (file: string): void => {
    if (files.has(file)) {
      return;
    }
    if (!existsSync(file)) {
      throw new Error(`${relative(PACKAGE, file)} is loaded by the build and was not emitted`);
    }
    files.add(file);

    for (const specifier of builtSpecifiers(file)) {
      if (specifier.startsWith(".")) {
        visit(join(dirname(file), specifier));
      }
    }
  };

  visit(entry);

  return [...files];
};

/**
 * The source modules a built file was bundled from, as paths under `src/`, read off its
 * sourcemap. The map lists every module the bundler inlined, so it answers "which modules are
 * in this file" where the JavaScript, with its imports resolved away, cannot.
 */
const bundledSources = (file: string): string[] => {
  const map: unknown = JSON.parse(readFileSync(`${file}.map`, "utf8"));
  const sources =
    typeof map === "object" && map !== null && "sources" in map && Array.isArray(map.sources)
      ? map.sources.filter((source): source is string => typeof source === "string")
      : [];

  return sources.map((source) => fromSrc(join(dirname(file), source)));
};

describe("@mountaya/client-react/query never-rules", () => {
  it("reaches no hook, no provider and no React from its source", () => {
    // The entry exists so a Server Component can call what it publishes, and a module it loads
    // that imports React, or the provider's `createContext`, is a module no server bundle can
    // load. The source is where that is decided and where a reviewer reads it, so the rule is
    // stated here first and on the build below.
    //
    // The failure it is written against is a builder declared beside a hook: re-exporting
    // `itineraryQueryOptions` from the module that declares `useItinerary` loads the provider
    // with it.
    const { bare, files } = runtimeGraph(join(SRC, "query.ts"));

    // The control: an entry that reached no rule would satisfy every absence below.
    expect(files.filter((file) => file.startsWith("rules/")).length).toBeGreaterThan(0);

    expect(
      files.filter((file) => /^(?:hooks|providers)\//.test(file) || file.endsWith(".tsx")),
      "./query loads a hook, a provider or JSX. Move what it needs into a framework-free rules/ " +
        "module, and import it from there in both the entry and the hook",
    ).toEqual([]);
    expect(
      bare.filter(([, specifier]) => loadsReact(specifier)),
      "./query loads React at runtime. Import a React or TanStack type with `import type`",
    ).toEqual([]);
  });

  describe("as built", () => {
    beforeAll(() => {
      // Conditional, for the reason the sibling packages' artifact suites give: the build cleans
      // before it writes, so an unconditional rebuild empties `dist/` for the length of the build
      // and every task reading it meanwhile reads nothing. Keyed on every module entry the
      // manifest names, so an entry added since the last build is built rather than reported
      // missing.
      const targets = Object.keys(exportsMap)
        .filter((subpath) => typeof exportsMap[subpath] !== "string")
        .map(builtEntry)
        .flatMap((entry) => [entry.import, entry.require]);

      if (targets.some((target) => !existsSync(target))) {
        execFileSync("npm", ["run", "build"], { cwd: PACKAGE, stdio: "pipe" });
      }
    }, 180_000);

    it('ships ./query with no "use client" directive, reaching no chunk that carries one', () => {
      // The reason the entry exists. A Server Component importing a `"use client"` module
      // receives a reference to each export in place of the function, so a builder published
      // there is not callable on the server, and neither is one in a chunk such a module loads.
      const entry = builtEntry("./query");

      for (const file of [entry.import, entry.require]) {
        for (const chunk of builtGraph(file)) {
          const where = relative(PACKAGE, chunk);

          expect(directivesOf(chunk), `${where} is marked as client code`).not.toContain(
            "use client",
          );
          expect(
            builtSpecifiers(chunk).filter(loadsReact),
            `${where} loads React, which a server bundle of this entry cannot`,
          ).toEqual([]);
        }
      }
    });

    it("bundles no hook and no provider into ./query", () => {
      // The build inlines every module an entry reaches, so its JavaScript does not say where a
      // function came from. The sourcemaps do, one per chunk the entry loads, and a provider
      // inlined anywhere among them would be a `createContext` call a Server Component runs at
      // import.
      const entry = builtEntry("./query");

      for (const file of [entry.import, entry.require]) {
        const sources = builtGraph(file).flatMap(bundledSources);
        const where = relative(PACKAGE, file);

        // The control: maps this read as empty would pass the absence below.
        expect(
          sources.filter((source) => source.startsWith("rules/")).length,
          `the sourcemaps of ${where} name no rules/ module`,
        ).toBeGreaterThan(0);
        expect(
          sources.filter((source) => /^(?:hooks|providers)\//.test(source)),
          `${where} bundles a hook or a provider`,
        ).toEqual([]);
      }
    });

    it("keeps the directive and the provider on the root entry", () => {
      // The positive control for both rules above, read with the same helpers: an entry that
      // must carry the directive and does, and a map that names the provider because the root
      // bundles it. Readers that saw nothing would otherwise pass every absence above.
      const root = builtEntry(".");

      for (const file of [root.import, root.require]) {
        expect(directivesOf(file), relative(PACKAGE, file)).toContain("use client");
        expect(bundledSources(file), relative(PACKAGE, file)).toContain(
          "providers/MountayaProvider.tsx",
        );
      }
    });
  });
});
