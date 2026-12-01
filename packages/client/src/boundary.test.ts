import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * The never-rules for @mountaya/client.
 *
 * These are source scans rather than assertions about behaviour, for the same reason the
 * run-lock is a seam rather than a convention: a rule that holds only where someone remembered
 * it does not survive six months of edits by people who never read the argument for it.
 * Scanning is what makes it a boundary.
 */

const SRC = join(import.meta.dirname, ".");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return entry.endsWith(".ts") && !entry.endsWith(".test.ts") ? [full] : [];
  });

const files = sourceFiles(SRC);

/** A statement that names another module: an `import`, or an `export` with a `from`. */
interface ModuleStatement {
  /** Whether the statement is an `export ... from`, and so publishes what it names. */
  readonly exports: boolean;
  /** The module the statement names, as written between its quotes. */
  readonly specifier: string;
}

/** One module read through the parser rather than as text. */
interface ModuleRead {
  /** The module's text with every comment taken out. A string literal stays as written. */
  readonly code: string;
  /** The specifier of every `import()` whose argument is a string literal. */
  readonly lazy: readonly string[];
  /** Every `import` and every `export ... from` of the module, in order. */
  readonly statements: readonly ModuleStatement[];
}

/**
 * readModule reads one module's text the way the rules below need it.
 *
 * Through the parser, because a doc comment is prose: an `@example` that writes an `import`, a
 * sentence that names a library and a `//` inside a URL are none of them code, and a pattern run
 * over the text reads each of them as code. A rule that read prose would fail the day a comment
 * was reworded, and one whose comment-stripping pattern ate the rest of a line after a URL would
 * pass over the code written there.
 *
 * String literals are deliberately kept. `"window" in globalThis` is a genuine reference to the
 * browser global, expressed as a string because that is how you ask whether it exists without
 * throwing: with literals taken out, the scan matches nothing while reporting that the rule held.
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
      statements.push({
        exports: ts.isExportDeclaration(node),
        specifier: node.moduleSpecifier.text,
      });
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments;
      if (argument !== undefined && ts.isStringLiteralLike(argument)) {
        lazy.push(argument.text);
      }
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

  return { code, lazy, statements };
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

/** Every module a file names, through a statement or through an `import()`. */
const specifiersOf = (path: string): string[] => {
  const { lazy, statements } = moduleAt(path);

  return [...statements.map(({ specifier }) => specifier), ...lazy];
};

describe("@mountaya/client never-rules", () => {
  it("scans a non-trivial number of files", () => {
    // A source scan that silently matched nothing would pass every rule below while
    // proving none of them. This is the positive control.
    expect(files.length).toBeGreaterThan(5);
  });

  it("reads code and never prose", () => {
    // The control on the reader every rule below goes through. Each line of this module is a
    // trap of one kind: prose that spells what the rules refuse as code, a URL whose `//` a
    // pattern reads as a comment, and code after it that such a pattern would pass over.
    const trapped = readModule(
      "trapped.ts",
      [
        "/**",
        ' * Reads from "react" and from "maplibre-gl", import("vitest"), fetch(url), localStorage.',
        " * @example",
        " * ```ts",
        ' * import { Mountaya } from "@mountaya/client";',
        ' * throw new Error("x"); "studio.trap.tool"; window.document.title; SecretCredential',
        " * ```",
        " */",
        '// from "react"; import("vitest"); globalThis.fetch(url); navigator.onLine',
        'import type { Feature } from "geojson";',
        'export { paginate } from "./paginate.js";',
        'export const url = "https://example.test/a"; export const lazy = () => import("./late.js");',
        "/* sessionStorage */ export const kept = `a // b`;",
      ].join("\n"),
    );

    expect(trapped.statements).toEqual([
      { exports: false, specifier: "geojson" },
      { exports: true, specifier: "./paginate.js" },
    ]);
    expect(trapped.lazy).toEqual(["./late.js"]);
    // Every word of the prose is gone, and every token of the code is there, the two string
    // literals whole.
    expect(trapped.code).not.toMatch(
      /react|maplibre|vitest|fetch|Storage|studio\.|window|navigator|SecretCredential|throw/,
    );
    expect(trapped.code).toContain('export const url = "https://example.test/a";');
    expect(trapped.code).toContain('export const lazy = () => import("./late.js");');
    expect(trapped.code).toContain("export const kept = `a // b`;");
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
      const specifiers = specifiersOf(file);

      expect(
        specifiers.filter((specifier) => /^(?:vitest|vite-plus)(\/|$)/.test(specifier)),
        `${file} imports a test runner`,
      ).toEqual([]);
      expect(
        specifiers.filter((specifier) => specifier.includes("../test/")),
        `${file} reaches into test/`,
      ).toEqual([]);
    }
  });

  it("declares no runtime dependency beyond types", () => {
    // @types/geojson is types-only: it contributes nothing at runtime, and the
    // alternative is emitting a structural GeoJSON type that no consumer's existing
    // GeoJSON code would be assignable to.
    expect(Object.keys(packageJson.dependencies)).toEqual(["@types/geojson"]);
  });

  it("declares a runtime home for every package the sources import", () => {
    // The inverse of the rule above, and the one that catches the real defect: a type-only
    // package left in devDependencies resolves fine here, ships a `.d.ts` that names it, and
    // breaks in the consumer's tree instead of ours. Neither publint nor attw sees it: both
    // check the tarball's own resolution in a tree where the devDependency IS installed, so the
    // gap is invisible until someone else installs the package.
    //
    // The scan reads src rather than dist because src itself ships and is what the
    // `@mountaya/source` export condition resolves to.
    const typesOnly: Record<string, string> = { geojson: "@types/geojson" };

    const declared = new Set([
      ...Object.keys(packageJson.dependencies),
      ...Object.keys(
        (packageJson as { peerDependencies?: Record<string, string> }).peerDependencies ?? {},
      ),
    ]);

    const imported = new Set(
      files
        .flatMap((file) => specifiersOf(file))
        .filter((specifier) => !specifier.startsWith(".") && !specifier.startsWith("/"))
        .filter((specifier) => !specifier.startsWith("node:"))
        .map((specifier) => {
          const parts = specifier.split("/");
          const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? "");

          return typesOnly[name] ?? name;
        }),
    );

    // A walk that named nothing would satisfy the assertion below while proving nothing.
    // The package imports geojson types, so the set is never empty.
    expect(imported.size).toBeGreaterThan(0);
    expect([...imported].filter((name) => !declared.has(name))).toEqual([]);
  });

  it("never imports maplibre-gl or react", () => {
    // The rendering family is a peer of this package, never a dependency of it. An
    // import here would invert the boundary and drag a renderer into a server client.
    //
    // Read off the modules each file names, a statement or an `import()` alike, and by package
    // name, so a subpath (`react/jsx-runtime`, `maplibre-gl/dist/...`) is the same import.
    const refused = ["maplibre-gl", "react", "react-dom"];

    for (const file of files) {
      expect(
        specifiersOf(file).filter((specifier) =>
          refused.some((name) => specifier === name || specifier.startsWith(`${name}/`)),
        ),
        file,
      ).toEqual([]);
    }
  });

  it("touches no DOM-only global", () => {
    // `lib: ["ES2023", "DOM"]` is set for the WHATWG fetch types, which Node implements
    // too. It is not a licence to reach for document, localStorage or history: those
    // would make the package browser-only without saying so.
    for (const file of files) {
      const source = code(file);
      expect(source, file).not.toMatch(/\bdocument\./);
      expect(source, file).not.toMatch(/\blocalStorage\b/);
      expect(source, file).not.toMatch(/\bsessionStorage\b/);
      expect(source, file).not.toMatch(/\bnavigator\./);
    }
  });

  it("reads `window` only to refuse a secret key", () => {
    // The one permitted browser check. It exists to throw, never to branch behaviour, so
    // any other file mentioning window has crossed the line.
    //
    // A member the contract names `window` is no read of the global: the webhook health report
    // takes a `window` query parameter, which the generated types declare as `window?:`, and a
    // member access reads an object's own field. So a name written as a member's key, or after a
    // dot, is passed over, and the global spelled as a word or as a string is still found.
    const global = /(?<![.\w$])window(?![\w$]|\??\s*:)/;
    const readers = files.filter((file) => global.test(code(file)));

    expect(readers).not.toHaveLength(0);
    expect(readers.map((f) => f.replace(SRC, ""))).toEqual(["/core/rules/auth.ts"]);

    // Both halves of the pattern's control: the reads it exists to find, and the members it
    // passes over.
    for (const read of ['"window" in globalThis', "typeof window", "window.document"]) {
      expect(global.test(read), read).toBe(true);
    }
    for (const member of ["window?: Window;", "window: query.window", '{ window: "24h" }']) {
      expect(global.test(member), member).toBe(false);
    }
  });

  it("reads `location` only to send a relative base URL to the page's own origin", () => {
    // The transport reads the page's address to make a request under a path absolute, and
    // nothing else does: a second reader is a module that behaves one way on a page and another
    // off it. The document's base URL is never read, since a `<base>` element moves it.
    const readers = files.filter((file) => /\.location\b|\blocation\./.test(code(file)));

    expect(readers.map((f) => f.replace(SRC, ""))).toEqual(["/core/rules/transport.ts"]);
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\bbaseURI\b/);
    }
  });

  it("names the fetch type in exactly two modules", () => {
    // The counterpart to @mountaya/elements's "never calls fetch". Concentrating it is what
    // makes auth, retry and the error taxonomy impossible to bypass by accident.
    //
    // The scan is for the word `fetch` rather than for a call, because the call site is
    // `this.doFetch(...)`: the transport holds a bound reference. A regex for `fetch(`
    // matches nothing here and would pass while proving nothing.
    //
    // The stream opener is the second, and it is excused rather than overlooked: a stream is
    // a fetch the CALLER owns (see MountayaTransport.applyAuth), so it takes one as a parameter and
    // is the one place in this package that both can and must. The assertion below is what
    // makes that excuse checkable: it may name the type, it may not reach the global.
    const callers = files.filter((file) => /\bfetch\b/.test(code(file)));

    expect(callers).not.toHaveLength(0);
    expect(callers.map((f) => f.replace(SRC, "")).sort()).toEqual([
      "/core/rules/transport.ts",
      "/events/rules/openSseStream.ts",
    ]);
  });

  it("reaches the GLOBAL fetch in exactly one module", () => {
    // The half that actually holds the line, and it is stricter than the scan above rather
    // than a relaxation of it. Naming `typeof fetch` is a signature; reaching `globalThis` is
    // the bypass. A stream opener that resolved its own fetch would slip the credential
    // ladder, the "Illegal invocation" binding fix, and every test double at once.
    const globals = files.filter((file) => /globalThis\.fetch/.test(code(file)));

    expect(globals.map((f) => f.replace(SRC, ""))).toEqual(["/core/rules/transport.ts"]);
  });

  it("keeps the secret-key credential out of the browser entry point", () => {
    // The first of the two defences. The runtime guard in core/auth.ts is the second,
    // and secretKey.test.ts covers it.
    //
    // Asserted on the entry's code: its doc comment may name the credential it withholds.
    expect(code(join(SRC, "browser.ts"))).not.toMatch(/\bSecretCredential\b/);
    // The control: the root entry does publish it, so the word is one this scan can find.
    expect(code(join(SRC, "index.ts"))).toMatch(/\bSecretCredential\b/);
  });

  it("narrows the credential in the browser entry point and nothing else", () => {
    // The browser build is the same contract with one thing taken away, and the module doc
    // says so. Drift here is silent in the worst way: an operation such as
    // `data.directions(input, { select })` stays callable from the browser entry after the types
    // naming `select` stop being exported from it, so the operation works and only the annotation
    // is unreachable. Nothing fails, and no consumer can report it as anything but their own
    // mistake.
    //
    // The comparison is over re-exported MODULE SPECIFIERS rather than names: a wildcard
    // (`export type * from "./rest/resources.gen.js"`) has no names to enumerate, and it is
    // exactly the shape that carries the most.
    const reexported = (path: string): Set<string> =>
      new Set(
        moduleAt(path)
          .statements.filter((statement) => statement.exports)
          .map(({ specifier }) => specifier)
          .filter((specifier) => specifier.startsWith(".")),
      );

    const root = reexported(join(SRC, "index.ts"));
    const browser = reexported(join(SRC, "browser.ts"));

    // core/auth.js IS re-exported by both. The browser omits two names from it (`Credential`,
    // `SecretCredential`), which is the narrowing itself.
    expect(root.size).toBeGreaterThan(8);
    expect([...root].filter((module) => !browser.has(module))).toEqual([]);
  });

  it("speaks no other product's vocabulary", () => {
    // The other direction of the never-rules. Everything above stops a foreign concern from
    // reaching IN; this stops a transport from reaching out: naming, in its own source, a verb that
    // only one consumer answers to.
    //
    // A collaboration session that dispatches `studio.*` tool names is a module whose whole job is
    // reading a stream knowing the studio's registry by name. Nothing fails while the studio is the
    // only caller, and that is the shape of the failure: a host reconciling the same stream into
    // their own store satisfies every declared seam and watches frames dispatch tools they never
    // registered, with no error anywhere.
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

  it("throws only its own error family", () => {
    // The rule every other package in the family keeps, held on the package that DEFINES the
    // family. `MountayaError` is documented as the one catch a consumer writes to separate a
    // platform failure from a bug in their own program, and the promise is only as good as the
    // narrowest throw in the tree.
    //
    // `SseBufferOverflowError` is the case it holds: a stream torn down by a malformed producer is
    // squarely a platform failure, and a class extending `Error` rather than `MountayaError` would
    // fall out of the clause that catches every other one, so an application classifying failures
    // correctly would report it as its own crash.
    //
    // The names are DERIVED from what the error modules declare rather than listed, so a class
    // joins this rule by existing. A hand-kept list is the one shape this gate cannot afford: it
    // narrows silently, and the class it stops covering is always the newest one.
    // `errors.test.ts` holds the other half (that every published class reports its own name)
    // from the barrel, for the same reason.
    const family = new Set(
      [
        join(SRC, "core", "rules", "errors.ts"),
        join(SRC, "core", "rules", "selection.ts"),
        join(SRC, "events", "rules", "sse.ts"),
        join(SRC, "webhooks", "rules", "constructWebhookEvent.ts"),
      ].flatMap((file) =>
        [...code(file).matchAll(/^export class ([A-Za-z_$][\w$]*)\s+extends\b/gm)].map(
          ([, name]) => name as string,
        ),
      ),
    );

    // The derivation's control: a regex that stopped matching would allow every throw below.
    expect(family.size).toBeGreaterThan(12);
    expect(family.has("MountayaConfigurationError")).toBe(true);

    // Every one of them has to REACH the base, or the set is a list of unrelated classes that
    // happen to be declared in the same files. Checked on the source rather than by
    // construction, because three of these take argument lists the others do not.
    for (const file of [
      join(SRC, "core", "rules", "selection.ts"),
      join(SRC, "events", "rules", "sse.ts"),
      join(SRC, "webhooks", "rules", "constructWebhookEvent.ts"),
    ]) {
      for (const [, , base] of code(file).matchAll(
        /^export class ([A-Za-z_$][\w$]*)\s+extends\s+([A-Za-z_$][\w$]*)/gm,
      )) {
        expect(family.has(base as string), `${relative(SRC, file)}: extends ${base}`).toBe(true);
      }
    }

    const thrown: string[] = [];
    for (const file of files) {
      for (const match of code(file).matchAll(/\bthrow\s+new\s+([A-Za-z_$][\w$]*)/g)) {
        const name = match[1] ?? "";
        thrown.push(name);
        expect(family.has(name), `${relative(SRC, file)}: throw new ${name}`).toBe(true);
      }
    }

    // A positive control: a walk that found no throw at all would pass vacuously.
    expect(thrown.length).toBeGreaterThan(10);
  });

  it("never reaches the package root from the browser entry point", () => {
    // What the rule above asserts about the SOURCE, this one asserts about the GRAPH.
    // index.ts imports the secret-key credential, so a single re-export from it puts the
    // root in the browser entry's module graph and leaves the guarantee resting on a
    // bundler eliminating what it can prove unused. SCHEMA_VERSION reached for the root
    // exactly that way; core/version.ts exists so it does not have to.
    expect(specifiersOf(join(SRC, "browser.ts"))).not.toContain("./index.js");
    // The control: the entry does name modules, the transport's among them.
    expect(specifiersOf(join(SRC, "browser.ts"))).toContain("./core/rules/transport.js");
  });

  it("never reaches the admin unit from a core entry point", () => {
    // The contract ships the client as two units, and an application that draws a map, edits an
    // itinerary or reads the Data API links the core alone. Asserted on the GRAPH, through every
    // chain of relative imports a core entry starts: none ends in the admin unit's own modules,
    // which are its entry and rules, webhook receiving, and the two lists that name its
    // operations and its schemas. The generated operation and schema modules hold both units
    // whole, and each unit's list re-exports from them.
    for (const entry of ["index.ts", "browser.ts", join("events", "index.ts")]) {
      expect(reachedFrom(entry).filter(isAdminModule), entry).toEqual([]);
    }

    // The control: the admin entry reaches each kind of them, so the predicate finds something.
    expect(reachedFrom(join("admin", "index.ts")).filter(isAdminModule)).toEqual([
      "admin/index.ts",
      "admin/rules/mountayaAdmin.ts",
      "rest/adminOperations.gen.ts",
      "rest/adminResources.gen.ts",
      "webhooks/rules/constructWebhookEvent.ts",
      "webhooks/rules/webhookEvent.ts",
      "webhooks/rules/webhookEvents.gen.ts",
    ]);
  });

  it("never reaches either core entry from the admin unit", () => {
    // The admin unit takes a client and calls through its transport, so it needs the core's
    // modules and never its entry points. A browser bundle imports the unit beside the browser
    // entry, and an import of the default entry would put the module that publishes the
    // secret-key credential in that bundle's graph, which `browser.ts` is kept out of above.
    const reached = reachedFrom(join("admin", "index.ts"));

    expect(reached).not.toContain("index.ts");
    expect(reached).not.toContain("browser.ts");
    // The control: the walk follows the unit into the core, the transport's module among it.
    expect(reached).toContain("core/rules/transport.ts");
  });
});

/** Whether a module, relative to `src/`, is the admin unit's own rather than the core's. */
const isAdminModule = (module: string): boolean =>
  module.startsWith("admin/") ||
  module.startsWith("webhooks/") ||
  /^rest\/admin\w*\.gen\.ts$/.test(module);

/**
 * reachedFrom answers every module an entry point's graph holds, relative to `src/` and sorted,
 * the entry included: each module a relative specifier names, followed transitively. A type-only
 * import counts, since its module is one the declarations a consumer reads name.
 */
const reachedFrom = (entry: string): string[] => {
  const seen = new Set<string>();
  const visit = (path: string): void => {
    if (seen.has(path)) {
      return;
    }

    seen.add(path);
    for (const specifier of specifiersOf(path)) {
      if (specifier.startsWith(".")) {
        visit(join(path, "..", specifier.replace(/\.js$/, ".ts")));
      }
    }
  };

  visit(join(SRC, entry));

  return [...seen].map((path) => relative(SRC, path).split("\\").join("/")).sort();
};
