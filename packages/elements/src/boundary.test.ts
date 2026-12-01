import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };

/**
 * The never-rules for @mountaya/elements.
 *
 * The rendering family never calls fetch. That is not a style preference: the renderer fetches
 * its own tiles, and a credential rides them as a header the renderer is configured to attach,
 * so this package's job is to configure the renderer that fetches, and a package that fetched
 * would be duplicating @mountaya/client badly.
 */

const SRC = join(import.meta.dirname, ".");
const ROOT = join(SRC, "..");

/**
 * The subpaths that are ALLOWED to bring the renderer, by name and one at a time.
 *
 * `./editor` is the imperative surface a tool bus drives against a live map: `MapLibreClient`,
 * the overlay renderer, the pick modes. It reaches the renderer by construction, and it reaches
 * terra-draw too, because an editor that edits an itinerary puts draggable handles on it.
 *
 * `./video` records a flight off a live map, `./view` is the map client with no edit engine that
 * draws on one, and `./testing` holds a map double built on the renderer's own classes (see
 * below).
 *
 * The entries are carved out by name rather than filtered structurally so that each is a
 * decision with a reason attached, and so that another entry cannot join by accident.
 *
 * Every name here is paired with a reciprocal assertion further down: an entry excused from
 * the renderer-free walk is checked to actually reach the renderer. Without that half this
 * list is a hole, and the way it fails is a subpath that WAS free quietly stopping to be.
 */
// `testing` is renderer-BOUND and that costs a consumer nothing: it carries a double of
// `MountayaMap` built on maplibre's own `LngLat` and `Marker`, and anyone in a position to want
// a map fixture is a consumer who draws maps and has therefore named the renderer on their
// install line. The renderer-free promise is about not paying for a canvas to do geometry; a
// test fixture is on nobody's production path.
const RENDERER_BOUND_ENTRIES = ["editor", "testing", "video", "view"];

/**
 * Every published entry point that promises to cost no renderer, derived from `exports`.
 *
 * The package root is excluded because it is the one that DOES bring maplibre-gl; the
 * manifest and the stylesheet are not module graphs. Everything else is held to the promise,
 * whether or not anyone remembered to add it here.
 */
const RENDERER_FREE_ENTRIES = Object.keys(packageJson.exports)
  .filter((subpath) => subpath.startsWith("./"))
  .map((subpath) => subpath.slice(2))
  .filter((entry) => !entry.includes("."))
  .filter((entry) => !RENDERER_BOUND_ENTRIES.includes(entry));

/**
 * Symbols that exist in `@mountaya/client`'s runtime and nowhere else.
 *
 * They are how the artifact rule below tells inlined client code from an erased type import,
 * and each one is checked to still exist over there: a probe naming something the client
 * renamed detects nothing, and reports that as a clean bundle.
 */
const CLIENT_RUNTIME_PROBES = ["MountayaConfigurationError", "Idempotency-Key"];

/**
 * The shipped source, which is every module a consumer's resolver can reach.
 *
 * `*.test.ts` is excluded because `files` leaves it out of the tarball. Nothing else is: the
 * suites' shared fixtures (contexts, seeded stores, spy clients) live in `test/`, a sibling of
 * `src` that `files` does not name, so they are outside this walk by their LOCATION rather than
 * by a carve-out on their name.
 *
 * A carve-out by name would be a classification this file makes and the tarball does not: a
 * fixture under `src/` ships to every consumer, `vitest` imports included, and the rule that
 * excused it from the never-rules would also be the rule that hid it. A directory the tarball
 * does not carry cannot be excused by accident, and it cannot be un-excused by a rename.
 */
const everyModule = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return everyModule(full);
    }

    return /\.tsx?$/.test(entry) ? [full] : [];
  });

const sourceFiles = (dir: string): string[] =>
  everyModule(dir).filter((file) => !/\.test\.tsx?$/.test(file));

const files = sourceFiles(SRC);

/**
 * The suites, which is exactly what `files` leaves out.
 *
 * Here for the rules whose POSITIVE CONTROL is a suite. "Nothing shipped reaches the fixtures"
 * is only a fact if something unshipped does; a walk that had stopped matching would report
 * both halves empty and read as a clean tree.
 */
const testFiles = everyModule(SRC).filter((file) => /\.test\.tsx?$/.test(file));

/** A statement that names another module: an `import`, or an `export` with a `from`. */
interface ModuleStatement {
  /** The module the statement names, as written between its quotes. */
  readonly specifier: string;
  /** The statement's own text, from its first token to its last. */
  readonly text: string;
}

/** One module read through the parser rather than as text. */
interface ModuleRead {
  /** The module's text with every comment taken out. A string literal stays as written. */
  readonly code: string;
  /** The specifier of every `import()` whose argument is a string literal. */
  readonly lazy: readonly string[];
  /** The parsed module, for a rule that reads a node rather than a word. */
  readonly source: ts.SourceFile;
  /** Every `import` and every `export ... from` of the module, in order. */
  readonly statements: readonly ModuleStatement[];
}

/**
 * readModule reads one module's text the way the rules below need it.
 *
 * Through the parser, because a doc comment is prose: an `@example` that writes an `import`, a
 * sentence that names a library and a `//` inside a URL are none of them code, and a pattern run
 * over the text reads each of them as code. `path` chooses the grammar by its extension.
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
      statements.push({ specifier: node.moduleSpecifier.text, text: node.getText(source) });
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

  return { code, lazy, source, statements };
};

/** Whether a module constructs an `Intl` formatter itself: a `new Intl.Something(...)`. */
const constructsIntl = (source: ts.SourceFile): boolean => {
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

/**
 * The packages a consumer's installer actually puts on disk for them. A devDependency is not
 * one of these: it is present in this checkout and absent in theirs.
 */
const runtimeHomes: string[] = [
  ...Object.keys(packageJson.dependencies),
  ...Object.keys(packageJson.peerDependencies),
];

/**
 * Specifiers whose runtime home is spelled differently from the import, because the package
 * providing them is a types-only one. `import type { Position } from "geojson"` resolves
 * through @types/geojson and through nothing else.
 */
const typesProviders: Record<string, string> = { geojson: "@types/geojson" };

/** packageNameOf drops a deep-import path, keeping the scope when there is one. */
const packageNameOf = (specifier: string): string => {
  const segments = specifier.split("/");

  return specifier.startsWith("@") ? segments.slice(0, 2).join("/") : (segments[0] ?? specifier);
};

/**
 * The entries a program with no DOM library compiles, and nothing ambient beside ECMAScript.
 *
 * `./i18n` is the words: the languages, the bundle and the fold a server renders an email with
 * and a headless agent answers with. Neither names the DOM library, so a module on this entry's
 * graph that names `HTMLElement`, or the `GeoJSON` namespace with no import, is a compile error
 * in a program that only wanted a label.
 *
 * It is a list of names because the rule is not the package's: `./camera` reads `AbortSignal`
 * and `./collab` a timer, and each is right to. The other names are the entries whose graphs
 * read nothing either, held here so that none starts to by reaching for a convenient type.
 */
const ECMASCRIPT_ONLY_ENTRIES = ["errors", "geo", "i18n", "icons", "timezone", "units"];

/**
 * The entries a program with no DOM library compiles once it declares a host's timers.
 *
 * `./layers`, `./navigation` and `./search` each schedule work: a listener round goes out on a
 * microtask, a navigation abandons a route request on a signal, and a search debounces on a timer
 * and aborts on a signal. Those names are a host's, which a server declares as much as a page, so
 * the program takes Node's declarations and nothing else. What the rule holds is the rest: none of
 * them names `HTMLElement`, a marker's options or the `GeoJSON` namespace, so a server that draws a
 * manifest, follows a route or ranks search rows compiles them.
 */
const HOST_TIMER_ENTRIES = ["layers", "navigation", "search"];

/**
 * ambientReadsOf compiles one module with ECMAScript's own library and no other, and answers
 * what the compiler reports in this package's modules, as `path: message`.
 *
 * `@mountaya/client` is resolved to its source, as every suite here resolves it. The client is
 * right to name `fetch`, so what the compiler says about its modules is left out.
 */
const ambientReadsOf = (
  root: string,
  types: readonly string[] = [],
): { readonly reads: string[]; readonly reached: string[] } => {
  const program = ts.createProgram({
    options: {
      customConditions: ["@mountaya/source"],
      lib: ["lib.es2023.d.ts"],
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      noEmit: true,
      noUncheckedIndexedAccess: true,
      skipLibCheck: true,
      strict: true,
      target: ts.ScriptTarget.ES2023,
      types: [...types],
      verbatimModuleSyntax: true,
    },
    rootNames: [root],
  });
  const own = program.getSourceFiles().filter((file) => file.fileName.startsWith(SRC + sep));

  return {
    reached: own.map((file) => relative(SRC, file.fileName)),
    reads: own.flatMap((file) =>
      program
        .getSemanticDiagnostics(file)
        .map(
          (diagnostic) =>
            `${relative(SRC, file.fileName)}: ` +
            ts.flattenDiagnosticMessageText(diagnostic.messageText, " "),
        ),
    ),
  };
};

describe("@mountaya/elements never-rules", () => {
  it("scans a non-trivial number of files", () => {
    expect(files.length).toBeGreaterThan(3);
  });

  it("reads a module through the parser, so a doc comment is neither a specifier nor code", () => {
    const read = readModule(
      "probe.ts",
      [
        "/**",
        " * Formats a distance the way terra-draw labels one.",
        " *",
        " * @example",
        ' * import { useMemo } from "react";',
        " * const format = new Intl.NumberFormat(locale);",
        " */",
        'import type { Position } from "geojson";',
        'export { distance } from "./distance.js";',
        'import "./effect.js";',
        'const lazy = () => import("./lazy.js");',
        "// fetch(url) is what this module never calls",
        'export const hint = "https://example.com/a"; // a trailing word',
        "export const pattern = /\\/\\*[^*]*\\*\\//;",
        "export type { Position };",
      ].join("\n"),
    );

    expect(read.statements.map(({ specifier }) => specifier)).toEqual([
      "geojson",
      "./distance.js",
      "./effect.js",
    ]);
    expect(read.statements[0]?.text).toBe('import type { Position } from "geojson";');
    expect(read.lazy).toEqual(["./lazy.js"]);

    // The comments are gone, and what a string or a pattern holds is not one.
    expect(read.code).not.toMatch(/react|Intl|fetch|terra-draw|trailing/);
    expect(read.code).toContain('"https://example.com/a";');
    expect(read.code).toContain("/\\/\\*[^*]*\\*\\//;");

    expect(constructsIntl(read.source)).toBe(false);
    expect(
      constructsIntl(readModule("probe.ts", "export const f = new Intl.NumberFormat();").source),
    ).toBe(true);
  });

  it("documents the same renderer-bound entries it enforces", () => {
    // The README makes the promise this suite proves, so the sentence it makes it in is held to
    // what the suite enforces: a stale entry in it sends a reader following the README to a
    // specifier that does not resolve, in the one document a consumer starts from.
    //
    // Stated as the COMPLEMENT for the same reason the derivation below is: the renderer-bound set
    // is a short list that a reader has to justify one by one, and it changes when a decision is
    // made rather than whenever an entry point is added.
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    const promised = [
      // `[\s\S]` rather than `.`, because the sentence wraps: a prose gate anchored to a single
      // line passes the day a reflow moves the list onto the next one.
      ...readme.matchAll(/every subpath except ([\s\S]*?) is renderer-free/g),
    ].flatMap((match) =>
      [...(match[1] ?? "").matchAll(/`\.\/([a-z]+)`/g)].map(([, entry]) => entry),
    );

    // A positive control: a sentence that stopped matching would leave an empty list agreeing with
    // nothing, which is the failure this rule exists to catch.
    expect(
      promised.length,
      "the README no longer states the promise in these words",
    ).toBeGreaterThan(0);
    expect(promised.sort()).toEqual([...RENDERER_BOUND_ENTRIES].sort());
  });

  it("never calls fetch or XMLHttpRequest", () => {
    // The rule the whole family split rests on.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\bfetch\s*\(/);
      expect(code(file), file).not.toMatch(/XMLHttpRequest/);
    }
  });

  it("imports @mountaya/client for TYPES ONLY", () => {
    // A value import would put client code in this bundle and make "never calls fetch" a
    // claim about intent rather than about the artifact.
    //
    // Read per STATEMENT rather than per line. A line-based scan is right about a one-line
    // import and wrong about every other kind: `import type {` over several lines ends in a
    // `} from "@mountaya/client";` that begins with a brace, so such a scan fails a type-only
    // import for being long, and the only way to satisfy it is a formatting constraint the
    // formatter itself does not know about.
    //
    // A name of the client handed on under the same rule is `export type { … } from`: it is
    // erased as a type import is, and the answers of a map's reads are published that way.
    const handedOn: string[] = [];
    for (const file of files) {
      for (const { specifier, text } of moduleAt(file).statements) {
        if (specifier === "@mountaya/client" || specifier.startsWith("@mountaya/client/")) {
          expect(text, `${file}: ${text.split("\n")[0]}`).toMatch(/^(?:import|export) type /);
          if (text.startsWith("export type ")) {
            handedOn.push(file);
          }
        }
      }
    }

    // The control of the second form: the one module that hands a name of the client on.
    expect(handedOn.map((file) => relative(SRC, file))).toEqual(["compose/rules/types.ts"]);
  });

  it("ships no source that names a test runner or reaches into test/", () => {
    // Two spellings of one mistake: a module inside the tarball that only makes sense inside
    // the suite. Both are silent. A shipped `vite-plus/test` import is a specifier the manifest cannot
    // declare, so it fails at a CONSUMER's resolver rather than here; a shipped import of
    // `../test/…` points outside `files` entirely, so the tarball carries the importer and not
    // the imported, and npm reports neither.
    //
    // Asserted over the shipped source rather than over the built graph on purpose. Either
    // would also surface in `dist`, but by then it has been bundled, and the failure there
    // reads as an unresolvable specifier: the symptom, named far from the import that caused it.
    for (const file of files) {
      const named = specifiersOf(file);

      expect(
        named.filter((specifier) => /^(?:vitest|vite-plus)(?:\/|$)/.test(specifier)),
        `${file} imports a test runner`,
      ).toEqual([]);
      expect(
        named.filter((specifier) => /\.\.\/test\//.test(specifier)),
        `${file} reaches into test/`,
      ).toEqual([]);
    }
  });

  it("does not depend on react", () => {
    // React bindings are @mountaya/elements-react. Keeping them out is what makes this core
    // usable from Vue, Svelte or vanilla JavaScript.
    expect(Object.keys(packageJson.peerDependencies)).not.toContain("react");
    for (const file of files) {
      expect(specifiersOf(file), file).not.toContain("react");
    }
  });

  it("declares only the runtime dependencies it can justify one by one", () => {
    // The rule here is "ship no code this package did not write". Every entry below is a
    // deliberate exception with its own reason, and the list is asserted exactly so that another
    // one cannot arrive as a side effect of an import: it has to be argued for here first.
    //
    // maplibre-gl is an OPTIONAL peer, which is the only arrangement that serves both halves of
    // what this package publishes. `./geo`, `./profile`, `./style`, `./data`, `./icons`,
    // `./search`, `./camera`, `./layers` and `./seams` are maths and constants a Node process or
    // a Flutter port reads with no canvas anywhere, and a required renderer would put a whole WebGL
    // library in front of every one of them. The packages that actually MOUNT a canvas
    // (`@mountaya/elements-react` and `@mountaya/studio-react`) declare it required themselves,
    // so the one-install promise holds exactly where a consumer is installing a map.
    //
    // @types/geojson is a DEPENDENCY rather than a peer: it carries no runtime code, but a
    // consumer type-checking against `GeoJSON.Feature` in the published types needs it
    // resolvable, and an optional peer is one npm does not fetch unasked. It is the one runtime
    // dependency: the rules a studio runs on, and the schema and store libraries they need, are
    // `@mountaya/studio`'s to declare.
    //
    // The bundled glyphs' path data comes from the contract's glyph table in the sibling schemas
    // checkout, inlined at generation time into lucideMarkers.gen.ts and lucideUi.gen.ts, so no
    // icon package is installed here or by a consumer.
    //
    // @maplibre/maplibre-gl-directions is the routing plugin the editor's segment engine drives
    // when a host wants turn-by-turn snapping. It is an OPTIONAL peer for the same reason
    // terra-draw is: an editor that draws freehand lines never loads a routing engine, and npm
    // must not install one for it. It reaches ./editor alone.
    //
    // mediabunny is the encoder ./video muxes through, and it is the strongest case for an
    // optional peer in the list: it is the single heaviest thing any entry here reaches, so a
    // consumer who never records never resolves it. It reaches ./video alone, and the application
    // that DOES record declares it itself.
    expect(Object.keys(packageJson.dependencies).sort()).toEqual(["@types/geojson"]);
    expect(Object.keys(packageJson.peerDependencies).sort()).toEqual([
      "@maplibre/maplibre-gl-directions",
      "@mountaya/client",
      "maplibre-gl",
      "mediabunny",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
    ]);
  });

  it("asks for the muxer inside a try block", () => {
    // webpack and Turbopack resolve the specifier of an `import()` as they build, and fail the
    // build where the package is absent. Both read an `import()` inside a `try` block as
    // optional: the build passes and the import rejects where the feature runs. A rejection
    // caught with `.catch()` is the same program at run time and a failed `next build` for an
    // application that imports ./video and hands the recorder its own encoder.
    //
    // `typeof import("…")` is a type and asks for nothing, so the lookbehind leaves it out.
    const asked = /(?<!typeof\s)import\(\s*["']mediabunny["']\s*\)/g;
    const guarded = /\btry\s*\{[^{}]*(?<!typeof\s)import\(\s*["']mediabunny["']\s*\)/g;
    let found = 0;

    for (const file of files) {
      const source = code(file);
      const imports = [...source.matchAll(asked)].length;

      expect([...source.matchAll(guarded)].length, file).toBe(imports);
      found += imports;
    }

    // The control: a spelling the first pattern stopped matching would compare nothing.
    expect(found).toBeGreaterThan(0);
  });

  it("makes every optional peer serve exactly one entry point", () => {
    // The rule terra-draw exists under, and the reason it is a peer at all rather than a
    // dependency: an application that never draws must not be asked to install a drawing
    // library, and npm must not install it for them. `peerDependenciesMeta` is what makes
    // that true of the install rather than only of the import graph.
    //
    // The one-entry-point half is what keeps it honest. An optional peer reached from a
    // second entry is not optional in practice: a consumer importing that entry gets
    // an unresolved module at runtime with nothing having warned them. So the scan below
    // asserts that every file naming a given peer sits under that peer's OWN entry, and that
    // the entry does name it (an optional peer nothing reaches is a declaration, not a seam).
    //
    // Written per peer rather than against one directory, because each optional peer serves its
    // own entry: a rule over `src/draw/` alone would have to excuse the routing plugin serving
    // ./editor, or relax to nothing.
    //
    // Scoped to the THIRD-PARTY optional peers, because `@mountaya/client` is optional for a
    // different reason and would fail this rule for the wrong one. It is optional because every
    // import of it is `import type` (the rule above asserts that), so it costs a consumer
    // nothing to omit and there is no runtime edge to confine to an entry point. A type is
    // reached from wherever a signature names it, and `./data` and `./editor` both do.
    //
    // And `maplibre-gl` is excluded for a third reason again, which is that it is the one peer
    // whose confinement runs the other way. Every other optional peer serves ONE entry, so
    // "which entry asks for it" is the whole rule. The renderer serves the root, `./editor`,
    // `./testing` and `./video` (it is what this package IS at those entries), so the rule
    // that keeps it honest is the inverse: no RENDERER-FREE entry may reach it. That is
    // asserted over the built graph in `optionalPeers.test.ts`, which is where it belongs,
    // because an entry leaking the renderer through a shared chunk is invisible in the source.
    const RENDERER = "maplibre-gl";
    const optional = Object.entries(packageJson.peerDependenciesMeta)
      .filter(([name, meta]) => meta.optional && !name.startsWith("@mountaya/"))
      .map(([name]) => name)
      .filter((name) => name !== RENDERER)
      .sort();

    expect(optional).toEqual([
      "@maplibre/maplibre-gl-directions",
      "mediabunny",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
    ]);

    // The exclusion is a classification, so it is proved rather than assumed: the renderer is
    // still declared optional, and it is still reached from more than one entry's tree.
    expect(packageJson.peerDependenciesMeta[RENDERER]?.optional).toBe(true);

    // And the sibling really is type-only, so the exclusion above is a classification rather
    // than a hole. A value import of it would make this package's "never calls fetch" claim a
    // statement about intent, and would need an entry point of its own like the rest.
    const siblingOptional = Object.entries(packageJson.peerDependenciesMeta)
      .filter(([name, meta]) => meta.optional && name.startsWith("@mountaya/"))
      .map(([name]) => name);

    expect(siblingOptional).toEqual(["@mountaya/client"]);

    // The source tree each optional peer is reached from, and only that one: the drawing engines
    // under `draw/` are built into the editor's client, so `./editor` is the entry that loads them.
    const entryFor: Record<string, string> = {
      "@maplibre/maplibre-gl-directions": "editor",
      mediabunny: "video",
      "terra-draw": "draw",
      "terra-draw-maplibre-gl-adapter": "draw",
    };

    expect(Object.keys(entryFor).sort()).toEqual(optional);

    for (const name of optional) {
      const reaching = files.filter((file) =>
        moduleAt(file).statements.some(({ specifier }) => specifier === name),
      );

      expect(
        reaching.length,
        `${name} is declared an optional peer but nothing imports it`,
      ).toBeGreaterThan(0);
      for (const file of reaching) {
        expect(file, `${file} reaches ${name} from outside ./${entryFor[name]}`).toContain(
          `${sep}${entryFor[name]}${sep}`,
        );
      }
    }
  });

  it("never reaches its own barrel from inside a module", () => {
    // A module importing its package's own barrel is a cycle: the barrel imports the module,
    // so at evaluation time the names the module wants are still undefined. TypeScript is
    // silent (the graph is legal), and TYPE imports genuinely are fine, because they erase.
    // A VALUE import is not, and it does not fail where it was written. It fails as
    // `Cannot read properties of undefined` on whatever schema was being built at import
    // time, in a consumer's test suite, pointing at a line that is not the bug.
    //
    // Asserted on the specifier rather than on the resolved graph because that is what an
    // author writes and what a reviewer reads. `./index.js` from within a subpath's own tree
    // is always wrong, whether the name is a type or not: writing the direct module import
    // costs nothing and removes the question.
    let scanned = 0;

    for (const file of files) {
      scanned += 1;
      for (const specifier of specifiersOf(file)) {
        if (/^(?:\.\.?\/)+index\.js$/.test(specifier)) {
          expect.fail(`${file} imports its own barrel (${specifier}): import the module instead`);
        }
      }
    }

    // A positive control: a walk that found no files would assert nothing.
    expect(scanned).toBeGreaterThan(50);
  });

  it("keeps geo free of the camera, so a port implements it before anything that frames", () => {
    // `geo` is ported straight after `units` and before anything that measures a route or frames
    // a shot: the Web Mercator sphere a box is padded on lives in `geo/rules/webMercator.ts` for
    // that reason. An import from `camera/` would hand a port the camera before the geometry it
    // stands on.
    const inGeo = files.filter((file) => relative(SRC, file).startsWith(`geo${sep}`));
    const reaching = inGeo
      .filter((file) => specifiersOf(file).some((specifier) => /\bcamera\//.test(specifier)))
      .map((file) => relative(SRC, file));

    expect(reaching, "Move what geo reads from the camera into geo.").toEqual([]);
    // A positive control: a walk that found no geo module would assert nothing.
    expect(inGeo.length).toBeGreaterThan(5);
  });

  it("takes maplibre-gl as an OPTIONAL peer, so a consumer resolves one copy and only if they draw", () => {
    // Two things are being bought here, and they are bought by two different fields.
    //
    // PEER buys the one copy. Two copies of maplibre-gl in a tree do not fail loudly: they fail
    // as a worker that never answers and an `instanceof` that returns false, symptoms that read
    // as this package's bug rather than as a duplicate install. An exact DEPENDENCY does not give
    // one copy, because not every constraint in the tree is this package's:
    // `terra-draw-maplibre-gl-adapter` peers `maplibre-gl: ">=4"`, npm resolves an unbounded
    // range to the newest major, and a consumer who installs the adapter in order to actually
    // draw on a map gets that major hoisted beside whatever this package nested, as a tsc error
    // where a `Map` from one copy is not assignable to the other. A tighter pin makes it strictly
    // worse rather than better, and the version moving on is exactly why the assertion below
    // reads the SHAPE of the range rather than its digits. A peer cannot split that way: npm has
    // to find ONE version satisfying every constraint or fail with ERESOLVE, which is the same
    // reason `react` is a peer everywhere.
    //
    // OPTIONAL buys everyone who never draws. `peerDependenciesMeta.optional` changes nothing
    // about resolution and everything about the install: it is the difference between npm
    // fetching a renderer unasked and npm fetching it because someone named it. A required peer
    // here would make `npm install @mountaya/studio` (a package whose README opens by saying it
    // renders nothing) install a whole WebGL library, because this package is a peer of it. The
    // README instructs the renderer consumer to name maplibre-gl on the install line, the only
    // place a consumer reads.
    //
    // Ranged rather than exact, which is the same decision rather than its opposite. An exact
    // peer conflicts with any consumer already on a later patch, and the one-copy guarantee does
    // not rest on the pin: it rests on peer resolution.
    expect(Object.keys(packageJson.dependencies)).not.toContain("maplibre-gl");
    expect(packageJson.peerDependencies["maplibre-gl"]).toMatch(/^\^\d+\.\d+\.\d+$/);
    expect(packageJson.peerDependenciesMeta["maplibre-gl"]?.optional).toBe(true);
  });

  it("declares a runtime home for every bare specifier the shipped source imports", () => {
    // The failure this catches is one neither publint nor attw can see. Both read the built
    // package rather than resolving what it imports, so a public .d.ts importing a type from
    // a package declared under devDependencies publishes clean and breaks in the consumer's
    // type-check, where nothing points back here.
    //
    // Scanned over src rather than over dist for two reasons. The suite runs before the build
    // in the release order, so dist is stale or absent as often as it is current. And src is
    // not a build input here: `files` ships it and the `@mountaya/source` condition resolves
    // straight into it, which makes every specifier below one a consumer's resolver follows.
    const seen = new Set<string>();

    for (const file of files) {
      for (const specifier of specifiersOf(file)) {
        if (specifier.startsWith(".") || specifier.startsWith("node:")) {
          continue;
        }

        const name = packageNameOf(specifier);
        seen.add(name);

        expect(runtimeHomes, `${file}: ${specifier}`).toContain(typesProviders[name] ?? name);
      }
    }

    // A positive control: a walk that matched nothing would satisfy every assertion above.
    expect(seen.size).toBeGreaterThan(1);
  });

  it("keeps maplibre-gl out of everything but the renderer-facing modules", () => {
    // The geometry, camera, layer and icon modules are pure data and arithmetic. Keeping
    // the renderer's types out of them is what lets them run in a worker or on a server,
    // and it is easy to lose by reaching for one convenient MapLibre type.
    //
    // `editing`, `draw` and `editor` are on the list for the same reason `compose` is: they
    // operate a live canvas. `editing` is the smallest admission and worth naming: most of it is
    // draft state and arithmetic, and what reaches the renderer is the cursor arbitration, the
    // draft marker and the layer-placement contract, all of which take a map because there is
    // nothing else for them to take. `editor` is the largest and the least surprising: it is
    // the imperative surface a tool bus drives against a map, so a renderer type is the whole
    // point of it rather than a convenience reached for. `video` holds the view client a shown
    // map is driven through (`viewClient.ts`) and the run that records a map (`videoRun.ts`, which
    // reads a LngLat off it to place the focus marker); everything else under that directory is
    // canvas arithmetic and takes a 2D context, which is why the profile overlay renders in React
    // beside the map as readily as it burns into a frame.
    //
    // `testing` is admitted for a reason no other directory has: what it holds is a DOUBLE of
    // `MountayaMap`, and a stand-in that could not name the renderer's own `LngLat` and `Marker`
    // would not satisfy the interface it stands in for. The admission is narrow by construction
    // rather than by promise: the only module under it that reaches the renderer is that double.
    const rendererFacing = /\/(style|auth|compose|editing|draw|editor|video|testing)\//;
    for (const file of files.filter((f) => !rendererFacing.test(f))) {
      expect(specifiersOf(file), file).not.toContain("maplibre-gl");
    }
  });

  it("stands up every layer through the one stacking registry", () => {
    // `beforeIdForRank` answers "on top" when it finds nothing ranked higher IN THE REGISTRY IT
    // WAS HANDED. A layer added straight to the map is therefore invisible to it, and the next
    // ranked insert (a POI overlay toggled on, an itinerary mounting) lands above the thing
    // the reader is currently dragging. The same map is the query scope for `featuresAt`, so an
    // unranked layer is unreachable by hit-testing too.
    //
    // Neither failure throws. A draft marker simply disappears under a hillshade, which reads as
    // a rendering bug in whatever arrived last rather than as a missing registration written
    // months earlier. So the rule is SCANNED: every layer this package stands up goes through
    // `LayerPlacement.addLayerOrdered` or the facade's own `addLayer`.
    const BYPASS = [/\bthis\.map\.addLayer\s*\(/, /\.raw\.addLayer\s*\(/, /\bmap\.addLayer\s*\(/];

    // The files that reach the map deliberately, each with the reason it is not a bypass. Named
    // rather than pattern-excluded, so another cannot join by accident: an exemption should
    // cost someone a sentence.
    //
    //   compose/engines/mountayaMap.ts  the facade, where `addLayer` is DEFINED
    //   testing/mountayaMap.ts          the facade's double, which stands where it stands
    //   style/rules/apply.ts            the tile-specification applier. It looks like the one real
    //                                   bypass and is not: the specification lists layers
    //                                   back-to-front and is added in sequence, and where a rank
    //                                   applies the caller passes `anchorFor`, which resolves the
    //                                   same `before` the registry would. The rank is honoured
    //                                   through an injected resolver rather than by calling the
    //                                   registry directly, because this module applies a STYLE
    //                                   and does not know the bands.
    //
    // The recording stand-in for the registry is NOT an owner: it lives at `test/placementFake.ts`,
    // which argues the right home in its own header. `src/` is not a build artefact here, so a
    // double placed there is a published module, and nothing this scan can see is a test fake.
    // `compose/rules/layerOrder.ts` and `editing/rules/placement.ts` are deliberately NOT here:
    // both are the registry, and neither touches a map. `layerOrder` computes the anchor and
    // `placement` records the rank; the insert itself happens on the facade. Listing them would
    // read as "the registry reaches the map", which is the opposite of the design.
    const OWNERS = [
      "compose/engines/mountayaMap.ts",
      "style/rules/apply.ts",
      "testing/mountayaMap.ts",
    ];

    const scanned = files.filter((file) => /\/(compose|edit|editor|draw|video|style)\//.test(file));

    // A scan that matched nothing would pass the rule below having proved none of it.
    expect(scanned.length).toBeGreaterThan(20);

    const offenders = scanned
      .filter((file) => !OWNERS.some((owner) => file.endsWith(owner)))
      .filter((file) => BYPASS.some((pattern) => pattern.test(code(file))))
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);

    // And the owners really are owners. An entry that no longer reaches the map reads as a
    // standing exception where there is none, which is how the next reader learns the wrong rule.
    for (const owner of OWNERS) {
      const file = files.find((candidate) => candidate.endsWith(owner));

      expect(file, `${owner} is named an owner but is not in the scan`).toBeDefined();
      expect(
        BYPASS.some((pattern) => pattern.test(code(file as string))),
        `${owner} does not reach the map directly: drop it`,
      ).toBe(true);
    }
  });

  it("keeps src/testing a leaf", () => {
    // `./testing` publishes fixtures: a MountayaMap double, a map-client stub and spy, catalog
    // stubs. They are an entry so a consumer's suite can stand on the same doubles this package's
    // own suites do, and the whole value of that is that a consumer who never writes such a test
    // never resolves a line of it.
    //
    // Which holds only while the arrow points one way. A fixture is the easiest thing in the
    // tree to reach for (it already builds the object the caller wants), and one shipped module
    // importing one of them puts the double on the runtime path of whatever entry reaches it.
    // Not as a failure: as a map that quietly mounts a fake, or a root barrel that grew a double
    // because a helper three modules down wanted a default.
    //
    // So the rule is about DIRECTION rather than weight: every other entry may be imported by
    // anything, and this one may be imported by suites alone. Scanned rather than trusted,
    // because the import that would break it is the one a reader least expects to be wrong.
    const importsFixtures = (file: string): boolean =>
      specifiersOf(file).some((specifier) => /\btesting\//.test(specifier));

    const offenders = files
      .filter((file) => !relative(SRC, file).startsWith(`testing${sep}`))
      .filter(importsFixtures)
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);

    // The control. The suites import the fixtures through the very specifier shape the rule
    // looks for, so an empty list above is a fact about the shipped source rather than a read
    // that stopped matching.
    const importers = testFiles.filter(importsFixtures);

    expect(
      importers.length,
      "no suite imports the fixtures: is the rule above reading anything?",
    ).toBeGreaterThan(0);
  });

  it("mounts no MapLibre control widget", () => {
    // Every control on a Mountaya map is this package's own, mechanized here so the published
    // package cannot drift from that rule. MapLibre's own controls carry their own visual language
    // and their own a11y decisions, and a map wearing both reads as two products. Attribution is
    // the exception and is still not a widget this package mounts: MapLibre builds its own from
    // the tile sources' `attribution` strings, and MountayaMap only hands it a `customAttribution`
    // default through the constructor options, which is why neither pattern below matches it.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/new\s+maplibregl\.\w*Control\b/);
      expect(code(file), file).not.toMatch(/\.addControl\s*\(/);
    }
  });

  it("never writes data-mtya-color-scheme, because the host application owns it", () => {
    // The attribute is an INPUT to the rendering family and never an output. An application
    // declares its scheme on whatever ancestor it likes and @mountaya/elements-react's
    // stylesheet selects on it; what may not happen is a package deciding the answer, because
    // an application that already has a scheme of its own would then have two sources for one
    // fact and the bug is the render where they disagree. Mountaya's own studio documents the
    // same ownership from the other side: it keys dark off its design system's attribute and
    // deliberately leaves this one unset.
    //
    // The rule belongs here more than next door, not less. This is the package that builds
    // the container and reaches for setAttribute against real elements, so it is the one
    // where writing a scheme onto the map's own root would look like a courtesy.
    const writes = [
      /\.(?:setAttribute|toggleAttribute)\(\s*["'`]data-mtya-color-scheme/,
      // A JSX attribute, distinguished from an attribute SELECTOR by the `[` that opens one.
      /(?<!\[)\bdata-mtya-color-scheme\s*=/,
      /\bdataset\.mtyaColorScheme\s*=/,
    ];

    for (const file of files) {
      for (const pattern of writes) {
        expect(code(file), file).not.toMatch(pattern);
      }
    }

    // A positive control on the patterns rather than on the walk. Nothing here writes the
    // attribute (that is the point), so the way this rule goes quiet is a pattern that
    // stopped matching the shape it names, and a walk over clean files can never report it.
    //
    // There is no stylesheet-side control to pair it with, the way there is next door: this
    // package has no source CSS at all, and the dist stylesheet it generates is a licence
    // banner over MapLibre's own. The attribute is a contract this package is bound by rather
    // than one it spells anywhere.
    for (const sample of [
      `root.setAttribute("data-mtya-color-scheme", scheme);`,
      `<div data-mtya-color-scheme={scheme} />`,
      `element.dataset.mtyaColorScheme = scheme;`,
    ]) {
      expect(
        writes.some((pattern) => pattern.test(sample)),
        sample,
      ).toBe(true);
    }
  });

  it("reads no design system's custom properties", () => {
    // These packages ship no design system, so a consumer who never installed Mantine has none
    // of its custom properties defined, and an undefined custom property does not fall back to
    // anything: it makes the whole declaration INVALID and the browser drops it. A background
    // becomes transparent, a padding becomes none, a colour becomes whatever it inherits.
    // Nothing throws and nothing logs. The seam this package reads is its own `--mtya-*`, which
    // every element root and `.mtya-studio` declare, so a consumer themes it without installing
    // anything.
    const pattern = /var\(\s*(--mantine-[\w-]+)/g;

    // The scan's own control: an expression that stopped matching would report an empty list
    // and read as compliance, so it must match a read with a fallback and one without.
    for (const sample of ["var(--mantine-color-blue-6, #228be6)", "var( --mantine-spacing-xs )"]) {
      expect([...sample.matchAll(pattern)], sample).toHaveLength(1);
    }

    const reads = files.flatMap((file) =>
      [...code(file).matchAll(pattern)].map(
        ([, name]) => `${file.slice(SRC.length + 1)} reads ${name}`,
      ),
    );

    expect(reads, "Read the package's own --mtya-* seam instead.").toEqual([]);
  });

  it("never references the licensed glyph data", () => {
    // The Nucleo Core family cannot be redistributed, so the studio's compiled path table
    // must never be reachable from here. Glyphs arrive through IconProvider or not at all.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/MARKER_ICON_MARKUP|MARKER_ICON_PATHS|iconPaths/);
    }
  });

  it("speaks no other product's vocabulary", () => {
    // The other direction of the never-rules. Everything above stops a FOREIGN concern from
    // reaching into this package; this stops this package from reaching out: naming, in its own
    // source, a verb that only one consumer answers to.
    //
    // A session that dispatched literals spelled `studio.collab.presence.snapshot` would know the
    // studio's tool registry by name, and nothing would fail while the studio was the only caller.
    // That is the shape of the failure: a host reconciling the same stream into their own store
    // satisfies every declared seam and watches the session dispatch tools they never registered,
    // with no error anywhere. A dropped frame is an edit that arrives for every screen but one.
    //
    // Asserted on the STRING rather than on an import, because such a name needs no import. The
    // names are {@link CollabTools}, supplied by the caller, and `@mountaya/studio` holds them in
    // `studioCollabTools`.
    //
    // Prose is exempt and deliberately so: the comment explaining why these names are not here
    // has to be able to show one.
    //
    // `studio.` and nothing wider, because the question is whose REGISTRY a name belongs to. This
    // package's own `mountaya.`-prefixed strings are User Timing labels on its own performance
    // marks (`mountaya.camera.resolveTrack`), which nothing dispatches and no consumer registers,
    // so matching those would report the package's own namespace as a foreign one.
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
    // A bare `new Error` hands a consumer nothing to narrow on: `instanceof` is the one
    // programmatic handle a thrown value offers, and it only works when every throw site
    // uses the family rooted in src/errors.ts. The walk reads `throw new <Name>` and holds the
    // name to the family; a bare `throw err` rethrow carries someone else's error through
    // unchanged and is deliberately not matched.
    //
    // The family is CLOSED over the source rather than listed, because a domain error is a
    // legitimate member of it: a lost-revision conflict is more specific than "something in
    // this package went wrong", and a consumer narrowing on it still catches
    // `MountayaElementsError` first. What must not happen is a class joining by extending
    // `Error` directly, which is the one shape this closure never admits.
    const family = new Set(["MountayaElementsError", "MountayaElementsNotFoundError"]);
    const declarations = files.flatMap((file) => [
      ...code(file).matchAll(/\bclass\s+([A-Za-z_$][\w$]*)\s+extends\s+([A-Za-z_$][\w$]*)/g),
    ]);

    // Iterated to a fixed point so a subclass of a subclass is reached whatever order the
    // walk read the files in.
    for (let pass = 0; pass < declarations.length; pass += 1) {
      const before = family.size;
      for (const [, name, base] of declarations) {
        if (base !== undefined && family.has(base) && name !== undefined) {
          family.add(name);
        }
      }

      if (family.size === before) {
        break;
      }
    }

    const thrown: string[] = [];

    for (const file of files) {
      for (const match of code(file).matchAll(/\bthrow\s+new\s+([A-Za-z_$][\w$]*)/g)) {
        const name = match[1] ?? "";
        thrown.push(name);
        expect(family.has(name), `${file}: throw new ${name}`).toBe(true);
      }
    }

    // Two positive controls. A walk that found no throw at all would pass vacuously, and a
    // closure that swallowed every class name would accept anything at all.
    expect(thrown.length).toBeGreaterThan(0);
    expect(family.has("Error")).toBe(false);
  });

  describe("the built artifact", () => {
    // One build serves every assertion below. The source rules above and the bundle rules
    // here can diverge through a misconfigured `external` or entry list, which is why the
    // artifact is built and read rather than assumed.
    beforeAll(() => {
      // The task graph has `build` run before `test`, so this is here for a developer running the
      // suite on its own. It is CONDITIONAL for a reason that only shows up under concurrency:
      // the build cleans before it writes, so an unconditional rebuild empties this package's
      // `dist` for the length of the build, and every task scheduled against that
      // directory reads the empty version. A dependent's declaration build fails as
      // `TS7016 implicitly has an 'any' type` on a package that plainly has declarations, and
      // this package's own `publint` fails as a list of missing files. Neither reads as a race.
      if (!existsSync(join(ROOT, "dist", "index.js"))) {
        execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
      }
    }, 120_000);

    it("derives its renderer-free entry list from what the package actually publishes", () => {
      // The derivation's own control. A filter that over-matched would empty the loop below
      // and turn every one of those assertions green in one line, and a filter that let the
      // root through would fail them all for the one entry that is supposed to bring the
      // renderer. Both failures look nothing like each other and neither looks like a bug.
      expect(RENDERER_FREE_ENTRIES).not.toContain("");
      expect(RENDERER_FREE_ENTRIES.length).toBeGreaterThan(1);
      expect([...RENDERER_FREE_ENTRIES, ...RENDERER_BOUND_ENTRIES].sort()).toEqual(
        Object.keys(packageJson.exports)
          // An entry naming a concrete file is an ASSET the package publishes (the stylesheet,
          // the manifest, the tile worker), not a module with a chunk graph to walk for a
          // renderer import. A module entry is extensionless, which is what lets the conditions
          // under it choose `.js`, `.cjs` or `.d.ts`, so the extension is the discriminator.
          .filter((subpath) => subpath !== "." && !/\.[a-z]+$/.test(subpath))
          .map((subpath) => subpath.slice(2))
          .sort(),
      );
      // The carve-out partitions rather than overlaps: an entry in both lists would be walked
      // for the promise it is excused from, and the two failures cancel out into a pass.
      for (const entry of RENDERER_BOUND_ENTRIES) {
        expect(RENDERER_FREE_ENTRIES).not.toContain(entry);
      }
    });

    // The rule that makes the edit peers an OPT-IN of `./editor` rather than a claim, held for
    // every other entry, the renderer-bound ones included: `./view` is the editor's client with
    // no edit engine, and reaching the drawing engine would make it the editor again.
    //
    // Scoping the source scan is the easy half; this is the half that matters. An optional
    // peer reached from a second entry point is not optional: a consumer who imports the root
    // to render a map, and never draws, gets an unresolved module from a package they were
    // told cost them nothing. The only way to know is to read what the build emitted, because
    // The bundler hoists what entries share into chunks and one sideways import into a shared helper
    // pulls that helper (and everything it imports) into the chunk both entries read.
    const notEditing = [...RENDERER_FREE_ENTRIES, ...RENDERER_BOUND_ENTRIES].filter(
      (name) => name !== "editor",
    );
    for (const entry of ["index", ...notEditing.map((name) => `${name}/index`)]) {
      it(`ships a ./${entry.replace(/\/?index$/, "")} entry whose graph never reaches terra-draw`, () => {
        const graph = new Set<string>();

        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const { specifier } of moduleAt(file).statements) {
            expect(specifier, file).not.toMatch(/terra-draw/);
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            }
          }
        };

        walk(join(ROOT, "dist", `${entry}.js`));

        // A positive control: an entry resolving to nothing would satisfy every assertion.
        expect(graph.size).toBeGreaterThan(0);
        for (const file of graph) {
          expect(code(file), file).not.toMatch(/terra-draw/);
        }
      });
    }

    it("ships a ./editor entry that does reach terra-draw, so the walk above means something", () => {
      // The positive control for the loop above, at artifact level. Every one of those
      // assertions is a `not.toMatch`, and a build that emitted the specifier under a name
      // this scan does not recognise (a bundled copy, a renamed external) would turn all of
      // them green at once while `./editor` shipped a library nobody could see.
      //
      // It WALKS rather than reading the entry file, and the difference is not cosmetic: esbuild
      // may hoist terra-draw into a chunk the entry imports, and a control that only reads the
      // entry point reports "the library is gone" when what changed is where the bundler put it.
      const graph = new Set<string>();
      let reaches = false;

      const walk = (file: string): void => {
        if (graph.has(file)) {
          return;
        }
        graph.add(file);

        for (const { specifier } of moduleAt(file).statements) {
          if (/terra-draw/.test(specifier)) {
            reaches = true;
          }
          if (specifier.startsWith(".")) {
            walk(join(dirname(file), specifier));
          }
        }
      };

      walk(join(ROOT, "dist", "editor", "index.js"));

      expect(reaches, "./editor no longer reaches terra-draw anywhere in its graph").toBe(true);
      expect(graph.size).toBeGreaterThan(1);
    });

    // The reciprocal of the carve-out, and the half that keeps it from being a hole. An entry
    // excused from the renderer-free walk has to be excused for the stated reason (that it
    // genuinely brings the renderer), and if one day it stops bringing one, that is not a
    // quiet improvement to leave in an exclusion list. It is a subpath that should move back
    // under the promise, which nothing else here would ever say.
    for (const entry of RENDERER_BOUND_ENTRIES) {
      it(`ships a ./${entry} entry that does reach the renderer, as its carve-out claims`, () => {
        const graph = new Set<string>();
        let renderer = false;

        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const { specifier } of moduleAt(file).statements) {
            if (/maplibre/.test(specifier)) {
              renderer = true;
            }
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            }
          }
        };

        walk(join(ROOT, "dist", entry, "index.js"));

        expect(graph.size).toBeGreaterThan(1);
        expect(renderer, `./${entry} is on the renderer-bound list but reaches no renderer`).toBe(
          true,
        );
      });
    }

    it("ships a root entry whose graph reaches no runtime dependency but maplibre-gl", () => {
      // The rule the root's narrow graph rests on, asserted where it is true: in the ARTIFACT.
      //
      // A root barrel that reached a heavy tree would put it in the graph of the entry a consumer
      // takes to draw a map, and would make that tree's libraries runtime dependencies of this
      // package for that reason alone. The barrel rule next door says the root re-exports nothing
      // under an opt-in prefix; this says what that BUYS, which is the part a barrel cannot promise:
      // an entry whose every bare import is the renderer.
      //
      // Walked over the built graph rather than the source, because it is the bundler that
      // decides. The build emits one file per entry over the whole reachable graph and hoists every
      // bare import to the top of it, so a module reachable from the root puts its dependencies
      // in the root's chunk whether or not a barrel names them.
      const graph = new Set<string>();
      const externals = new Set<string>();

      const walk = (file: string): void => {
        if (graph.has(file) || !existsSync(file)) {
          return;
        }

        graph.add(file);

        // Both quote styles. esbuild emits single quotes and the source this is modelled on
        // uses double, and a walk that only knew one of them would resolve a single file and
        // report the cleanest possible externals set.
        for (const { specifier } of moduleAt(file).statements) {
          if (specifier.startsWith(".")) {
            walk(join(dirname(file), specifier));
          } else {
            externals.add(packageNameOf(specifier));
          }
        }
      };

      walk(join(ROOT, "dist", "index.js"));

      // The walk's control. An entry that resolved to nothing would report an empty externals
      // set, which is the cleanest possible result and means nothing at all.
      expect(graph.size, "the root graph walk resolved nothing").toBeGreaterThan(5);

      expect([...externals].sort()).toEqual(["maplibre-gl"]);
    });

    it("ships ./agent declarations that name no DOM element", () => {
      // The entry drives a co-pilot run, and a worker, a server render or a Node service drives
      // one with no DOM library in its compile. `isPinnedToBottom` reads three scroll measurements,
      // and a parameter typed as a pick of `HTMLElement` would put the DOM's element types into
      // every consumer's compile of this entry for three numbers. The declarations are what a
      // consumer's compiler reads, so they are what this reads: the entry and every chunk it
      // imports, with the doc comments the build keeps stripped, since a sentence naming the DOM
      // costs a compile nothing.
      const graph = new Set<string>();

      const walk = (file: string): void => {
        if (graph.has(file) || !existsSync(file)) {
          return;
        }
        graph.add(file);

        for (const { specifier } of moduleAt(file).statements) {
          if (specifier.startsWith(".")) {
            walk(join(dirname(file), specifier.replace(/\.js$/, ".d.ts")));
          }
        }
      };

      walk(join(ROOT, "dist", "agent", "index.d.ts"));

      // The walk's control: an entry that resolved to nothing names nothing at all.
      expect(graph.size, "dist/agent/index.d.ts is missing: run the build first").toBeGreaterThan(
        0,
      );
      expect(
        [...graph]
          .filter((file) => /\bHTML[A-Za-z]*Element\b/.test(code(file)))
          .map((file) => relative(ROOT, file)),
        "these ./agent declaration files name a DOM element type; take a structural shape instead",
      ).toEqual([]);
    });

    it("ships a bundle containing no @mountaya/client code", () => {
      // The artifact-level counterpart to the type-only rule above. The specifier may appear
      // in an `import type`-erased position; what must NOT appear is inlined client runtime,
      // so the probes are symbols only the client's runtime defines.
      //
      // Read across the WHOLE artifact rather than out of `dist/index.js`. The build emits shared
      // code into chunks beside the entries, so a rule that opened the entry alone would read one
      // file and answer for all of them, and inlined runtime lands in a chunk precisely because it
      // is shared.
      const bundled = readdirSync(join(ROOT, "dist"))
        .filter((entry) => /\.c?js$/.test(entry))
        .map((entry) => code(join(ROOT, "dist", entry)));

      for (const probe of CLIENT_RUNTIME_PROBES) {
        expect(
          bundled.filter((source) => source.includes(probe)),
          `@mountaya/client runtime is inlined into this package's artifact (${probe})`,
        ).toEqual([]);
      }

      // The control. Every assertion above is an ABSENCE, so a probe the client no longer
      // defines (renamed, or moved behind a different header) makes the rule pass forever while
      // proving nothing. Each probe is looked for in every built file at the root of the client's
      // `dist`, since a probe can sit in a shared chunk rather than in `dist/index.js`.
      const clientDist = join(ROOT, "..", "client", "dist");
      const clientBundled = readdirSync(clientDist)
        .filter((entry) => /\.c?js$/.test(entry))
        .map((entry) => code(join(clientDist, entry)));

      for (const probe of CLIENT_RUNTIME_PROBES) {
        expect(
          clientBundled.some((source) => source.includes(probe)),
          `${probe} no longer appears in @mountaya/client, so it cannot detect its runtime here`,
        ).toBe(true);
      }
    });

    // The entire reason each of these exists as its own entry rather than as a second way
    // to spell the root import. A consumer takes one precisely BECAUSE it costs no
    // maplibre-gl: a worker, a server render, or a package whose barrel is on hundreds of
    // files that never draw a map. The moment something under one of these families imports
    // the renderer (directly, or through a module that does), that promise is gone, and it
    // is gone silently, because everything still builds and every test still passes.
    //
    // Derived from `exports` rather than listed, the way `barrelParity.test.ts` derives its
    // own subjects. A hand-kept list narrows in silence: an entry point added and forgotten
    // here ships entirely ungated while the loop goes on passing over the ones it still knows
    // about, which is the failure mode where less coverage looks exactly like more health.
    // `.` is the entry that DOES bring the renderer, `./package.json` is not code, and a
    // stylesheet has no graph to walk.
    for (const entry of RENDERER_FREE_ENTRIES) {
      it(`ships a ./${entry} entry whose graph never reaches the renderer`, () => {
        const graph = new Set<string>();

        // Walk the entry and every chunk it re-exports from, since the bundler hoists what the
        // entries share into chunks: reading the entry alone would assert almost nothing.
        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const { specifier } of moduleAt(file).statements) {
            expect(specifier).not.toMatch(/maplibre/);
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            }
          }
        };

        const entryFile = join(ROOT, "dist", entry, "index.js");
        walk(entryFile);

        // A positive control: an entry that resolved to nothing would pass every assertion
        // above. Stated as "the walk followed what the entry re-exports" rather than as a
        // module count, because a leaf entry legitimately compiles to one file (`./errors`
        // is a few classes and no imports), and a floor of two would fail it for being small
        // rather than for being unwalked.
        const reExports = moduleAt(entryFile).statements.filter(({ specifier }) =>
          specifier.startsWith("."),
        );
        expect(graph.size).toBeGreaterThan(reExports.length > 0 ? 1 : 0);
        for (const file of graph) {
          expect(code(file)).not.toMatch(/maplibre/);
        }
      });
    }
  });

  it("asks for a position only through the geolocation seam", () => {
    // `navigator.geolocation` is a PERMISSION prompt, and who raises one and when is a host's
    // decision: a map that asked on mount would spend a consumer's one chance at it on a
    // gesture the reader never made. `GeolocationSeam` is the ask, `inertGeolocation` is the
    // defined absence, and `seams/rules/geolocation.ts` is the only file that touches the
    // browser.
    //
    // `permissions` is covered alongside `geolocation`, and it is the half a narrower rule
    // misses entirely. The seam's second member exists because "would asking prompt?" is the
    // question a surface asks FIRST, and a surface asking the browser instead goes past a
    // consumer's override in the one place an override matters most.
    //
    // Optional chaining is matched too, and that is not a nicety: the one file this rule
    // allows writes `globalThis.navigator?.geolocation`, so `\bnavigator\.geolocation\b` never
    // matches it. A rule whose subject is invisible to it passes exactly as loudly as one whose
    // subject is absent, and an allowlist path that names a file no longer on disk goes stale
    // under the same silence. The one file this rule allows is `seams/rules/geolocation.ts`, and
    // the positive control below is what holds that path to something that exists.
    const seamed = /\bnavigator\s*\??\.\s*(?:geolocation|permissions)\b/;
    const reaching = files
      .filter((file) => file !== join(SRC, "seams", "rules", "geolocation.ts"))
      .filter((file) => seamed.test(code(file)))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(50);
    expect(reaching, "Read it through the map's `geolocation` seam instead.").toEqual([]);

    // Controls, including the optional-chaining spelling a pattern without `?` cannot see.
    expect("globalThis.navigator?.geolocation").toMatch(seamed);
    expect('navigator.permissions.query({ name: "geolocation" })').toMatch(seamed);
    expect("const navigatorless = true;").not.toMatch(seamed);

    // And the positive control the allowlist needs: a path that stopped existing would make
    // this rule assert over a file set that no longer contains its one legitimate reach.
    expect(files).toContain(join(SRC, "seams", "rules", "geolocation.ts"));
  });

  it("constructs every Intl formatter through the one bounded cache", () => {
    // An `Intl.*Format` is expensive to construct and these run on a scrub: once per readout,
    // per pointer move, once per row of a list re-rendering through a drag. `./profile`'s
    // `intl.ts` is where the memo lives, and the rule is not about speed alone: formatters each
    // package caches for itself are unbounded and keyed in ways that cannot always tell two
    // formatters apart, so the value of ONE cache is that "is this the same formatter?" has one
    // answer.
    const constructing = files
      .filter((file) => !file.endsWith(join("profile", "rules", "intl.ts")))
      .filter((file) => constructsIntl(moduleAt(file).source))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(50);
    expect(
      constructing,
      "Reach for numberFormat / dateTimeFormat / relativeTimeFormat / displayNames in ./profile.",
    ).toEqual([]);
  });

  it.each(ECMASCRIPT_ONLY_ENTRIES)(
    "compiles ./%s with no DOM library and no ambient namespace",
    (entry) => {
      const { reached, reads } = ambientReadsOf(join(SRC, entry, "index.ts"));

      expect(
        reads,
        `./${entry} reaches a module that names something ECMAScript does not declare. Take the ` +
          "type from a module that names none, or declare the shape the entry reads.",
      ).toEqual([]);
      // A positive control: a program that resolved nothing would report nothing.
      expect(reached).toContain(join(entry, "index.ts"));
      expect(reached.length).toBeGreaterThan(1);
    },
    60_000,
  );

  it.each(HOST_TIMER_ENTRIES)(
    "compiles ./%s with no DOM library beside a host's timers",
    (entry) => {
      const { reached, reads } = ambientReadsOf(join(SRC, entry, "index.ts"), ["node"]);

      expect(
        reads,
        `./${entry} reaches a module that names something neither ECMAScript nor a host's ` +
          "timers declare. Take the type from a module that names none, or declare the shape " +
          "the entry reads.",
      ).toEqual([]);
      // A positive control: a program that resolved nothing would report nothing.
      expect(reached).toContain(join(entry, "index.ts"));
      expect(reached.length).toBeGreaterThan(1);
    },
    60_000,
  );

  it("reads the DOM library off a module that names it, so the rule above can fail", () => {
    // The control for the compiler's options: a program that took the DOM library by default
    // would pass every entry above. `MarkerOptions.render` returns an element a host builds.
    const { reads } = ambientReadsOf(join(SRC, "compose", "rules", "types.ts"));

    expect(reads.some((read) => read.includes("HTMLElement"))).toBe(true);
  }, 60_000);

  it("reads the DOM library off a module that names it beside a host's timers", () => {
    // The same control under the second program's options: Node's declarations hold no element.
    const { reads } = ambientReadsOf(join(SRC, "compose", "rules", "types.ts"), ["node"]);

    expect(reads.some((read) => read.includes("HTMLElement"))).toBe(true);
  }, 60_000);

  it("holds only published entries to the rule, and never the renderer's", () => {
    for (const entry of [...ECMASCRIPT_ONLY_ENTRIES, ...HOST_TIMER_ENTRIES]) {
      expect(Object.keys(packageJson.exports), entry).toContain(`./${entry}`);
      expect(RENDERER_BOUND_ENTRIES, entry).not.toContain(entry);
    }
  });
});
