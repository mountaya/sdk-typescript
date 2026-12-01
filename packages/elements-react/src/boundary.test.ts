import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import ts from "@typescript/typescript6";
import * as maplibre from "maplibre-gl";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { maplibregl } from "@mountaya/elements";
import { elementsStrings } from "@mountaya/elements/i18n";
import { WAYPOINT_AMENITIES } from "@mountaya/elements/icons";
import { defaultUnits, SLOPE_COLOR_STOPS } from "@mountaya/elements/profile";
import { preferenceChoices } from "@mountaya/elements/units";

import packageJson from "../package.json" with { type: "json" };
import {
  DEFAULT_PROFILE_SECTION_STATS,
  type ProfileSectionStatKey,
} from "./elements/components/ItineraryProfileSections.js";
import {
  DEFAULT_PROFILE_STATS,
  type ProfileStatKey,
} from "./elements/components/ItineraryProfileStats.js";
import {
  DEFAULT_PROFILE_TOOLTIP_STATS,
  type ProfileTooltipStatKey,
} from "./elements/components/ItineraryProfileTooltip.js";
import {
  DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS,
  type ItinerarySegmentTableColumnKey,
} from "./elements/rules/itinerarySegmentTableColumns.js";
import type { ItineraryWaypointTableColumnKey } from "./elements/rules/itineraryWaypointTableColumns.js";
import type { ElementsStrings } from "./rules/strings.js";

/**
 * The never-rules for @mountaya/elements-react.
 *
 * A binding, not a product: it renders what @mountaya/elements describes and fetches
 * nothing.
 */

const SRC = join(import.meta.dirname, ".");
const ROOT = join(SRC, "..");

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceFiles(full);
    }

    return /\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });

const files = sourceFiles(SRC);

/**
 * Every `.ts`/`.tsx` file under `src`, tests INCLUDED, which `files` deliberately is not.
 *
 * One rule needs the wider list. An edge to `@mountaya/studio`, which this suite bans, can
 * enter as a convenience import in a test, and an optional peer plus a devDependency then sit
 * in the manifest for it, so the tarball ships an advertised edge that no shipped file
 * reaches. A scan that skipped tests would stay green throughout, which makes the narrower list
 * the wrong instrument for this particular rule and the right one for every rule about what the
 * BUILD contains.
 */
const testAndSourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return testAndSourceFiles(full);
    }

    return /\.tsx?$/.test(entry) ? [full] : [];
  });

const everyFile = testAndSourceFiles(SRC);

/** A statement that names another module: an `import`, or an `export` with a `from`. */
interface ModuleStatement {
  /** The module the statement names, as written between its quotes. */
  readonly specifier: string;
  /** Whether the compiler erases the whole statement: an `import type` or an `export type`. */
  readonly typeOnly: boolean;
}

/** One module read through the parser rather than as text. */
interface ModuleRead {
  /** The module's text with every comment taken out. A string and JSX text stay as written. */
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
 * sentence that names a library and a `//` inside a URL or a JSX text node are none of them
 * code, and a pattern run over the text reads each of them as code. `path` chooses the grammar
 * by its extension, so a `.tsx` module is read as one.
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
        specifier: node.moduleSpecifier.text,
        typeOnly: ts.isImportDeclaration(node)
          ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword
          : node.isTypeOnly,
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
    // else, so taking the comments out of that stretch takes out every comment and no code. The
    // text of a JSX element is a token from its first character, white space included.
    const start = Math.max(
      tokenEnd,
      node.kind === ts.SyntaxKind.JsxText ? node.pos : node.getStart(source),
    );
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

/**
 * Whether a declaration file names the `google.maps` namespace: by a `/// <reference>` or by a
 * type written in its code.
 *
 * The parser files a directive under the attribute that carries it, `types`, `path` or `lib`,
 * and all three lists are read: a `path` into `@types/google.maps` pulls the namespace into a
 * consumer's program as surely as a `types` naming the package. The lists hold the directives
 * above a file's first token, which are the ones a compiler honours. The code is read with its
 * comments taken out, since a docblock may name the namespace in prose.
 */
const namesGoogleMaps = ({ code: written, source }: ModuleRead): boolean =>
  [
    ...source.typeReferenceDirectives,
    ...source.referencedFiles,
    ...source.libReferenceDirectives,
  ].some(({ fileName }) => /google\.maps/.test(fileName)) || /\bgoogle\.maps\b/.test(written);

/**
 * How long a read of whole trees through the parser may take, in milliseconds.
 *
 * Stated because the runner gives a case five seconds and a hook ten, and the read is
 * processor work in proportion to the trees: under coverage, on a machine that runs the other
 * suites beside this one, it takes many times what it takes alone.
 */
const TREE_READ_TIMEOUT_MS = 120_000;

/** The sources of `@mountaya/studio-react`, which renders sections of the strings contract. */
const STUDIO_REACT_SRC = join(SRC, "..", "..", "studio-react", "src");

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
 * recordEntries reads the object literals a module binds to a `const`, as written: each member's
 * key beside the string it holds, for every declaration `accepts` takes.
 *
 * Through the parser, so a record reads the same however it is laid out: on one line or many,
 * its keys quoted or bare, a comment beside a member, an `as const` or a `satisfies` behind it.
 * Throws on a declaration it accepts and cannot read, and when it accepts none: a vocabulary
 * that reads as empty would pass every rule built on it.
 */
const recordEntries = (
  source: ts.SourceFile,
  accepts: (declaration: ts.VariableDeclaration) => boolean,
): Array<[key: string, value: string]> => {
  const entries: Array<[key: string, value: string]> = [];
  let accepted = 0;

  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && accepts(node)) {
      let value = node.initializer;
      while (
        value !== undefined &&
        (ts.isAsExpression(value) ||
          ts.isSatisfiesExpression(value) ||
          ts.isParenthesizedExpression(value))
      ) {
        value = value.expression;
      }

      const name = node.name.getText(source);
      if (value === undefined || !ts.isObjectLiteralExpression(value)) {
        throw new Error(`${source.fileName}: ${name} is no record this rule can read`);
      }

      accepted += 1;
      for (const member of value.properties) {
        if (
          !ts.isPropertyAssignment(member) ||
          !(ts.isIdentifier(member.name) || ts.isStringLiteralLike(member.name)) ||
          !ts.isStringLiteralLike(member.initializer)
        ) {
          throw new Error(
            `${source.fileName}: ${name} holds a member that is not a string under a name: ` +
              member.getText(source),
          );
        }

        entries.push([member.name.text, member.initializer.text]);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  if (accepted === 0) {
    throw new Error(`${source.fileName}: no record of the kind this rule reads is declared`);
  }

  return entries;
};

/** Accepts the `const` declared under one name. */
const named =
  (name: string) =>
  (declaration: ts.VariableDeclaration): boolean =>
    ts.isIdentifier(declaration.name) && declaration.name.text === name;

/** Accepts a `const` whose type annotation names the segment menu's strings. */
const keyedBySegmentMenu = (declaration: ts.VariableDeclaration): boolean =>
  /\bStudioStrings\["segmentMenu"\]/.test(declaration.type?.getText() ?? "");

/**
 * A stylesheet's text with its comments taken out. A quoted string and an unquoted `url()` are
 * values a browser reads, so the markers of a comment inside one open none.
 */
const stylesheetCode = (text: string): string => {
  let code = "";
  let index = 0;

  while (index < text.length) {
    const char = text[index] ?? "";
    let end = index + 1;

    if (char === '"' || char === "'") {
      // A string ends at its quote, or at the line break CSS ends an unclosed one on.
      while (end < text.length && text[end] !== char && text[end] !== "\n") {
        end += text[end] === "\\" ? 2 : 1;
      }
      end = Math.min(text.length, end + 1);
    } else if (/^url\(\s*[^"'\s)]/i.test(text.slice(index, index + 8))) {
      const close = text.indexOf(")", index);
      end = close === -1 ? text.length : close + 1;
    } else if (text.startsWith("/*", index)) {
      const close = text.indexOf("*/", index + 2);
      index = close === -1 ? text.length : close + 2;
      continue;
    }

    code += text.slice(index, end);
    index = end;
  }

  return code;
};

/**
 * Packages whose declarations are published under a name of their own.
 *
 * Read from both ends: `installedAs` uses it to name the package behind an IMPORT specifier,
 * and the ambient-reference rule uses it to name the package behind a `/// <reference types>`.
 * One map, because they are one question (who does a consumer install so this resolves), and
 * two maps would be two places for an answer to go stale.
 */
const typePackages: Record<string, string> = {
  geojson: "@types/geojson",
  "google.maps": "@types/google.maps",
};

/**
 * The package a specifier installs from, which is neither the specifier nor its leading
 * segment in every case. The name is what a failure here has to report, because it is the one
 * a reader would add to the manifest.
 *
 * A subpath is not a package of its own: `react` is what a consumer declares for
 * `react/jsx-runtime`, which the JSX transform emits into every built file whether or not a
 * line of source ever writes it. And a DefinitelyTyped package is named for the package it
 * describes rather than for itself, so `geojson` is installed as `@types/geojson`.
 */
const installedAs = (specifier: string): string => {
  const name = specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

  return typePackages[name] ?? name;
};

/** Every barrel this package publishes, derived from `exports` so a new entry joins the rules. */
const BARRELS = Object.keys(packageJson.exports)
  .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
  .map((subpath) => ({
    barrel: join(SRC, subpath === "." ? "index.ts" : `${subpath.slice(2)}/index.ts`),
    subpath,
  }));

describe("@mountaya/elements-react never-rules", () => {
  // Every module the rules below read is read through the parser here, once, and inside no
  // case: this package's, its suites included, and the studio binding's. The read of two trees
  // is the suite's cost, and on a loaded machine it outlasts the time one case has.
  beforeAll(() => {
    for (const file of [...everyFile, ...sourceFiles(STUDIO_REACT_SRC)]) {
      moduleAt(file);
    }
  }, TREE_READ_TIMEOUT_MS);

  it("scans a non-trivial number of files", () => {
    expect(files.length).toBeGreaterThan(2);
  });

  it("reads a module through the parser, so a doc comment is neither a specifier nor code", () => {
    const read = readModule(
      "Probe.tsx",
      [
        "/**",
        " * Probe draws a distance the way a Mantine badge would.",
        " *",
        " * @example",
        ' * import { Badge } from "@mantine/core";',
        " * const format = new Intl.NumberFormat(locale);",
        " */",
        'import type { Position } from "geojson";',
        'export { distance } from "./distance.js";',
        'import "./effect.js";',
        'const lazy = () => import("./lazy.js");',
        "// fetch(url) is what this module never calls",
        'export const hint = "https://example.com/a"; // a trailing word',
        "export const Probe = () => (",
        "  <p>",
        "    {/* a note beside the markup */}",
        "    see https://example.com/b // and this is text",
        "  </p>",
        ");",
        "export type { Position };",
      ].join("\n"),
    );

    expect(read.statements).toEqual([
      { specifier: "geojson", typeOnly: true },
      { specifier: "./distance.js", typeOnly: false },
      { specifier: "./effect.js", typeOnly: false },
    ]);
    expect(read.lazy).toEqual(["./lazy.js"]);

    // The comments are gone, and what a string or the markup's text holds is not one.
    expect(read.code).not.toMatch(/mantine|Intl|fetch|trailing|beside the markup/);
    expect(read.code).toContain('"https://example.com/a";');
    expect(read.code).toContain("see https://example.com/b // and this is text");

    expect(constructsIntl(read.source)).toBe(false);
    expect(
      constructsIntl(readModule("probe.ts", "export const f = new Intl.NumberFormat();").source),
    ).toBe(true);

    // A reference directive names the namespace whichever attribute carries it, and a type in
    // the code does. A sentence quoting a directive is prose, in a doc comment or after `//`.
    const declaring = (...head: string[]): ModuleRead =>
      readModule("index.d.ts", [...head, "export declare const loaded: boolean;"].join("\n"));

    expect(namesGoogleMaps(declaring('/// <reference types="google.maps" />'))).toBe(true);
    expect(
      namesGoogleMaps(
        declaring('/// <reference path="../node_modules/@types/google.maps/index.d.ts" />'),
      ),
    ).toBe(true);
    expect(namesGoogleMaps(declaring('/// <reference lib="google.maps" />'))).toBe(true);
    expect(
      namesGoogleMaps(declaring("export declare const view: google.maps.StreetViewPanorama;")),
    ).toBe(true);
    expect(
      namesGoogleMaps(
        declaring(
          '/// <reference types="node" />',
          "/**",
          ' * Street View needs no `/// <reference types="google.maps" />` in a declaration.',
          " */",
          '// The loader alone writes `/// <reference path="google.maps.d.ts" />`.',
        ),
      ),
    ).toBe(false);
  });

  it("reads a record and a stylesheet as written, whatever a comment beside them says", () => {
    const source = ts.createSourceFile(
      "types.ts",
      [
        "const codes = {",
        '  "no-map": "no-map", // the map has not mounted',
        "  timeout: 'timeout',",
        '  internal: "internal"',
        "} as const satisfies Record<string, string>;",
        'export const hints: Record<Reason, keyof StudioStrings["segmentMenu"]> = {',
        '  head: "headHint", tail: "tailHint" };',
        'export const other = { head: "notAHint" };',
      ].join("\n"),
      ts.ScriptTarget.ESNext,
      true,
    );

    expect(recordEntries(source, named("codes"))).toEqual([
      ["no-map", "no-map"],
      ["timeout", "timeout"],
      ["internal", "internal"],
    ]);
    expect(recordEntries(source, keyedBySegmentMenu)).toEqual([
      ["head", "headHint"],
      ["tail", "tailHint"],
    ]);
    expect(() => recordEntries(source, named("absent"))).toThrow(/no record/);

    expect(
      stylesheetCode(
        '/* .mtya-ghost is painted by the host */\n.mtya-real::after { content: "/* kept */"; }\n',
      ),
    ).toBe('\n.mtya-real::after { content: "/* kept */"; }\n');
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

  it("never calls fetch", () => {
    // Data comes from @mountaya/client, through the application. A binding that fetched
    // would bypass auth, retry and the error taxonomy in one line.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/\bfetch\s*\(/);
      expect(code(file), file).not.toMatch(/XMLHttpRequest/);
    }
  });

  it("never imports @mountaya/client", () => {
    // Not even for types. The rendering family's React binding has no business naming the
    // data family at all; it receives what it renders.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/@mountaya\/client/);
    }
  });

  it("never imports @mountaya/studio", () => {
    // Not even for types, and not even from a test. The studio's rules are the package that
    // CONSUMES this one; an edge in this direction is the dependency inverted, and a convenience
    // import in a suite is enough to keep an optional peer alive in the manifest with nothing
    // shipped reaching it.
    //
    // `@mountaya/studio-react` is a different package and is named freely in prose above, so
    // the match is anchored to the specifier rather than to the bare name: a comment
    // mentioning the studio is documentation, and `from "@mountaya/studio"` is an edge.
    for (const file of everyFile) {
      expect(
        specifiersOf(file).filter((specifier) => /^@mountaya\/studio(?:\/|$)/.test(specifier)),
        file,
      ).toEqual([]);
    }
  });

  it("ships no runtime code of its own, and every optional peer serves one entry point", () => {
    // maplibre-gl is an OPTIONAL peer here, as it is on `@mountaya/elements`, and declared here
    // rather than inherited. Every entry that draws a map imports it, and `./elements` and
    // `./headless` import none of it: a consumer who renders an elevation profile in a dashboard
    // installs no WebGL. A consumer who mounts a map installs it, as the README's install line
    // says, and a root import without it fails at build with the package named.
    //
    // The one-copy guarantee turns on both declarations being PEERS at the same range, which
    // optional keeps: npm must find one version satisfying every constraint in the tree or fail
    // with ERESOLVE, and two peers cannot be satisfied by two installs. The assertion below holds
    // this range to the neighbour's for exactly that reason. What would break the guarantee is a
    // DEPENDENCY on either side, and neither has one.
    //
    // The Maps JS API loader is optional because it serves exactly one control. An application
    // that never mounts Street View must not be asked to install Google's SDK, and npm must
    // not warn it that it is missing one.
    //
    // The drawing engine, its adapter and the directions plugin are optional on the same terms,
    // and they serve `./editor`: the client `<EditorMapView>` builds reaches each of them
    // statically, so a consumer who mounts an editor needs them installed and one who mounts a map
    // does not. They are declared together or not at all: an entry that reaches a peer statically
    // states it, and a manifest naming some of them tells an editor's installer part of the truth.
    // They are peers on both sides, so there is no edge at all: the consumer installs them, and
    // the only way the requirement is visible to someone who installed THIS package is for this
    // manifest to state it.
    //
    // Mantine is not here at all, in any field. It serves the studio surfaces, which are
    // `@mountaya/studio-react`'s, and that is a stronger arrangement than an optional peer here,
    // because an install boundary is a thing npm enforces where an `exports` subpath is only a
    // thing a bundler reads.
    //
    // `dependencies` carries declarations and nothing else. It has no runtime half to duplicate,
    // being `.d.ts` files erased before anything runs, so the reasoning above does not apply to
    // it, and the rule that does is the one below.
    //
    // `@types/google.maps` is an OPTIONAL peer rather than a dependency, because no declaration
    // this package ships names the `google` namespace: `loadStreetViewLibrary` resolves with no
    // value, and the built-artifact rule below holds the declarations to that. What still names
    // it is the shipped source, which a consumer compiles only under the `@mountaya/source`
    // condition, so the types are theirs to install for that and nobody else's. As a dependency
    // they would put a global `google` namespace into every consumer's program through automatic
    // type inclusion, Street View or not.
    //
    // `@mountaya/studio` is in no field at all, which is the state a manifest should hold for a
    // package the source does not name: an optional peer that nothing imports is not a cheap
    // declaration, it is an advertised edge with nothing behind it. A reader comparing the two
    // families would conclude the renderer's binding reaches the studio's rules, and a consumer
    // reading `peerDependenciesMeta` would conclude there is something they may opt into. Neither
    // is true, and the never-rule above is what keeps them untrue.
    expect(Object.keys(packageJson.dependencies)).toEqual(["@types/geojson"]);
    expect(Object.keys(packageJson.peerDependencies).sort()).toEqual([
      "@googlemaps/js-api-loader",
      "@maplibre/maplibre-gl-directions",
      "@mountaya/elements",
      "@types/google.maps",
      "maplibre-gl",
      "react",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
    ]);
    expect(packageJson.peerDependenciesMeta).toEqual({
      "@googlemaps/js-api-loader": { optional: true },
      "@maplibre/maplibre-gl-directions": { optional: true },
      "@types/google.maps": { optional: true },
      "maplibre-gl": { optional: true },
      "terra-draw": { optional: true },
      "terra-draw-maplibre-gl-adapter": { optional: true },
    });

    // The optional peers are declared at the range their one edge declares, which is what
    // stops a consumer satisfying two peers with two installs. An engine registered against one
    // copy never answers a command issued through the other, and that reads as a drag that does
    // nothing rather than as a duplicate install.
    const elements = JSON.parse(
      readFileSync(join(ROOT, "..", "elements", "package.json"), "utf8"),
    ) as typeof packageJson;

    // maplibre-gl joins that list rather than sitting beside it: the range is the one thing
    // holding the two declarations to one install, so a drift here is the duplicate-copy
    // failure arriving by the only route peer resolution leaves open.
    for (const name of [
      "@maplibre/maplibre-gl-directions",
      "maplibre-gl",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
    ] as const) {
      expect(packageJson.peerDependencies[name], name).toBe(elements.peerDependencies[name]);
    }

    // Every optional peer of the neighbour is accounted for: an entry here reaches it through
    // `@mountaya/elements` and this manifest states it as optional, or the sentence beside it
    // says which entry takes it. An engine added there fails here until it is one or the other.
    const optionalHereToo = [
      "@maplibre/maplibre-gl-directions",
      "maplibre-gl",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
    ] as const;
    const takenElsewhere = {
      "@mountaya/client": "read for its types alone, and never imported here",
      mediabunny: "asked for by `@mountaya/elements/video`, which no entry here imports",
    };

    expect(Object.keys(elements.peerDependenciesMeta).sort()).toEqual(
      [...optionalHereToo, ...Object.keys(takenElsewhere)].sort(),
    );
    for (const name of optionalHereToo) {
      expect(packageJson.peerDependenciesMeta[name], name).toEqual({ optional: true });
    }

    // The peers that are NOT optional are the ones every entry point needs. Stated as its own
    // assertion because the list above would still pass if a peer arrived required by accident:
    // `peerDependenciesMeta` is easy to forget and silent when forgotten.
    const required = Object.keys(packageJson.peerDependencies).filter(
      (name) => !(name in packageJson.peerDependenciesMeta),
    );
    expect(required.sort()).toEqual(["@mountaya/elements", "react"]);
  });

  it("resolves one maplibre-gl, and it is the one @mountaya/elements resolved", () => {
    // The rule above says the MANIFEST declares a single edge to the renderer. This says the
    // resolver honoured it, which is a different fact and the one that rots. Sharing one
    // workspace makes it likely rather than certain: npm hoists a single maplibre-gl while the
    // two packages agree on a version, and nests a second one under either of them the moment
    // they do not: two instances of a library that only behaves as one while it IS one.
    // vitest.config.ts dedupes for the same reason, and a dedupe list that stops matching what
    // the tree installs fails nothing by itself.
    //
    // Two copies do not throw. A LngLatBounds built by one is not `instanceof` the other's, and
    // a worker registered against one never answers a request made through the other: symptoms
    // that read as our bug rather than as a duplicate install, which is why they are worth a
    // gate rather than a comment.
    //
    // Comparing the namespace the facade re-exports against the one imported here fails on two
    // copies however they arrived: a dedupe entry lost, a version that stopped matching, a
    // nested install underneath either side.
    expect(maplibregl).toBe(maplibre);
  });

  it("declares a runtime home for every package it names", () => {
    // The graph read from the other end. The rule above says what the manifest DECLARES; this
    // says that what the source IMPORTS is declared, the direction that decays, because a
    // devDependency resolves perfectly here and only fails in someone else's tree.
    //
    // @types/geojson is the case this test exists for. `StreetViewBounds` names `LineString`
    // in public props, so `import { LineString } from 'geojson'` reaches dist/index.d.ts, and
    // a consumer on `skipLibCheck: false` cannot resolve a types package we never asked npm
    // to install. Nothing here fails: our own build is green, the tarball is well-formed, and
    // the error surfaces in a stranger's `tsc` run.
    //
    // Scanned over src rather than dist for two reasons. The suite runs before the build, so a
    // rule reading dist would be a rule reading a stale one, or none at all on a fresh clone.
    // And src is not a build artefact here: it ships in the tarball and resolves under the
    // `@mountaya/source` condition, so its imports are a consumer's imports.
    //
    // publint and attw do not cover this and are not meant to. Both ask how the TARBALL's own
    // entry points resolve, and they ask it in a tree where the devDependency is installed,
    // which is exactly the tree where the bug is invisible.
    const declared = new Set(
      // The two blocks npm installs into a consumer's tree. A devDependency is neither.
      Object.keys({ ...packageJson.dependencies, ...packageJson.peerDependencies }),
    );

    const used = [...new Set(files.flatMap(specifiersOf))]
      // Relative specifiers resolve within the tarball, and `node:` names the runtime itself.
      .filter((specifier) => !specifier.startsWith(".") && !specifier.startsWith("node:"))
      .map(installedAs);

    // The honesty half: the filter below passes trivially if the scan finds nothing at all.
    expect(new Set(used).size).toBeGreaterThan(2);
    expect(used.filter((name) => !declared.has(name)).sort()).toEqual([]);

    // And the same question for AMBIENT types, which the import scan above cannot see.
    //
    // `/// <reference types="google.maps" />` names a package the way an import does, and it
    // reaches a consumer the same way: the Street View loader's source carries one, and a
    // consumer compiling the shipped source under the `@mountaya/source` condition resolves it
    // out of their own node_modules. But it is not an import, so nothing above it looks at it,
    // and it is not a value, so no build fails when it is missing. It fails in a stranger's
    // `tsc`, silently, exactly like the `@types/geojson` case above.
    //
    // The reference name and the package name differ (`google.maps` is published as
    // `@types/google.maps`), so the mapping is stated rather than derived. A reference this map
    // does not know is a failure rather than a skip: the point is that adding one forces the
    // question "who installs this for the consumer" to be answered here.
    //
    // The build's config is scanned alongside the source because a `dts.banner` there is the one
    // way a reference reaches every emitted declaration: a reference written in a module is
    // dropped from them. A module's references are the ones the parser reports, which is what
    // tells a directive from a sentence quoting one. A banner is a string, so the config is read
    // as text with its comments taken out.
    const ambient = [
      ...files.flatMap((file) =>
        moduleAt(file).source.typeReferenceDirectives.map(({ fileName }) => fileName),
      ),
      ...[
        ...code(join(ROOT, "vite.config.ts")).matchAll(/\/\/\/\s*<reference\s+types="([^"]+)"/g),
      ].flatMap(([, name]) => (name === undefined ? [] : [name])),
    ];

    // The scan's control. A module's references are the parser's and the pattern reads the
    // config alone: a list both left empty would have the loop below assert nothing.
    expect(new Set(ambient), "no ambient type reference found").not.toEqual(new Set());

    for (const name of new Set(ambient)) {
      const provider = typePackages[name];

      expect(provider, `no known package provides the ambient types "${name}"`).toBeDefined();
      expect([...declared], `${provider} provides "${name}" and is not declared`).toContain(
        provider,
      );
    }
  });

  it("reaches the Maps JS API loader only through a dynamic import", () => {
    // An optional peer that is imported statically is not optional in practice: a bundler
    // resolves every static import in the graph, so a consumer holding no Maps key would
    // either fail to build or ship Google's SDK for a control they never mount.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/from\s*["']@googlemaps\/js-api-loader["']/);
      expect(code(file), file).not.toMatch(/require\(\s*["']@googlemaps\/js-api-loader["']/);
    }

    // And the honesty half: the rule above passes trivially if nothing reaches the loader at
    // all, so the dynamic form has to be found somewhere.
    //
    // A floor rather than an exact count. The Street View control reaches it, and a second
    // surface wanting Google imagery is a design question, not a boundary breach: pinning the
    // number would fail on it while saying nothing about what this rule is for. What must not
    // drop to zero is the dynamic form itself.
    const dynamic = files.filter((file) =>
      moduleAt(file).lazy.includes("@googlemaps/js-api-loader"),
    );
    expect(dynamic.length).toBeGreaterThan(0);
  });

  it("asks for the Maps JS API loader inside a try block", () => {
    // webpack and Turbopack resolve the specifier of an `import()` as they build, and fail the
    // build where the package is absent. Both read an `import()` inside a `try` block as
    // optional: the build passes and the import rejects where the feature runs. A rejection
    // caught with `.catch()` is the same program at run time and a failed `next build` for an
    // application that never opens Street View.
    //
    // `typeof import("…")` is a type and asks for nothing, so the lookbehind leaves it out.
    const asked = /(?<!typeof\s)import\(\s*["']@googlemaps\/js-api-loader["']\s*\)/g;
    const guarded =
      /\btry\s*\{[^{}]*(?<!typeof\s)import\(\s*["']@googlemaps\/js-api-loader["']\s*\)/g;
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

  it("builds style state only through @mountaya/elements", () => {
    // The tile-overlay contract and the layer ranks live in @mountaya/elements, and one rank
    // registry is the whole point: two callers ordering against two registries each place
    // correctly within their own set and wrongly against the other's, which renders as a
    // wrong-looking map rather than as an error.
    //
    // `addLayer` is offered by the facade for exactly this, so it is the RANK that separates
    // the sanctioned call from reaching past into MapLibre's unranked one.
    for (const file of files) {
      const source = code(file);

      expect(source, file).not.toMatch(/\.addSource\(/);
      expect(source, file).not.toMatch(/\.raw\.(addLayer|addSource|setStyle|removeLayer)\(/);

      if (/\.addLayer\(/.test(source)) {
        expect(source, file).toMatch(/LayerRank\./);
      }
    }
  });

  it("mounts no MapLibre control widget", () => {
    // Every control on a Mountaya map is ours. MapLibre's own carry their own visual
    // language, their own focus rings and their own a11y decisions, and a map wearing both
    // reads as two products bolted together.
    //
    // Attribution is the one exception and is not a widget we mount: MapLibre renders it by
    // default from the tile sources' own `attribution` strings, and there is no option in
    // this package to turn it off.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/new\s+maplibregl\.\w*Control\b/);
      expect(code(file), file).not.toMatch(/\.addControl\s*\(/);
    }
  });

  it("ships no UI framework, no i18n runtime and no licensed glyph data", () => {
    // The three seams that let one implementation serve both this package and Mountaya's
    // own studio, asserted rather than intended.
    //
    // A component library would land in the bundle of every application that renders a zoom
    // button and impose its theme on a map that has to sit inside someone else's design
    // system. An i18n runtime would make a translation engine a hard dependency of drawing
    // a button. And the Nucleo families cannot be redistributed at all: control glyphs
    // arrive through the provider's `controlIcons` or not at all, exactly like the marker glyphs.
    //
    // **All three are whole-package, with no exemption.** A carve-out for a drop-in studio
    // entry would be the obvious one and there is none to make: the assembled surfaces are
    // `@mountaya/studio-react`'s, so this package carries no design system at all,
    // `@mantine/*` is not a peer of it in any form, and the rule needs no exception to state.
    // No directory predicate exists that could quietly widen it.
    //
    // A second translation engine costs a tree that already has one, and `useMountayaStrings`
    // costs nothing to use instead; the Nucleo licence forbids redistribution outright ("You
    // can't sublicense, resell, share, or redistribute the icons or modified versions"), so no
    // entry point may carry that path data under any opt-in.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/@mantine\//);
      expect(code(file), file).not.toMatch(/["']i18next|react-i18next/);
      expect(code(file), file).not.toMatch(/nucleo-ui|nucleo-core|MARKER_ICON_MARKUP/);
    }
  });

  it("names no design system in its manifest either", () => {
    // The source scan above is satisfied by a package that declares Mantine and never imports
    // it, which is not the property this package claims: `@mountaya/elements-react` is
    // Mantine-free, and a peer entry left behind would still put the install decision in front
    // of every consumer of a zoom button. `peerDependenciesMeta.optional` suppresses the
    // warning, not the documentation.
    const manifest = JSON.parse(
      readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
    ) as Record<string, Record<string, unknown> | undefined>;

    for (const field of [
      "dependencies",
      "peerDependencies",
      "peerDependenciesMeta",
      "devDependencies",
    ]) {
      expect(
        Object.keys(manifest[field] ?? {}).filter((name) => name.startsWith("@mantine/")),
        field,
      ).toEqual([]);
    }
  });

  it("reads no design system's custom property", () => {
    // This package ships no design system, so a consumer who never installed Mantine has none of
    // its custom properties defined, and an undefined custom property does not fall back to
    // anything: it makes the whole declaration INVALID and the browser drops it. Its own colours
    // are the `--mtya-*` tokens, which the provider and each root state.
    const read = files.flatMap((file) =>
      [...code(file).matchAll(/var\(\s*(--mantine-[\w-]+)/g)].map(
        ([, name]) => `${file.slice(SRC.length + 1)} reads ${name}`,
      ),
    );

    expect(read, "Read a --mtya-* token instead.").toEqual([]);
  });

  it("never injects markup", () => {
    // Glyphs are parsed into elements by @mountaya/elements' allowlisting parser. An innerHTML
    // write here would hand an XSS hole to any application that builds a provider from a
    // source it does not fully control: a theme download, a CMS field, an upload.
    for (const file of files) {
      expect(code(file), file).not.toMatch(/dangerouslySetInnerHTML|\.innerHTML\s*=/);
    }
  });

  it("never writes data-mtya-color-scheme, because the host application owns it", () => {
    // The attribute is an INPUT to this package and never an output. An application declares
    // its scheme on whatever ancestor it likes, and styles.css selects on it; what may not
    // happen is this package deciding the answer, because an application that already has a
    // scheme of its own would then have two sources for one fact and the bug is the render
    // where they disagree. Mountaya's own studio documents the same ownership from the other
    // side: it keys dark off its design system's attribute and deliberately leaves this one
    // unset, so our dark rules simply never match, which is correct, because our palette is
    // not the one being asked for.
    //
    // Selecting on it is the sanctioned half, which is why the walk reads source and the
    // stylesheet is asserted the other way round below.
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
    // attribute, and that is the point, so the way this rule goes quiet is a pattern that
    // stopped matching the shape it names, and a walk over clean files can never report it.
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

    // And the sanctioned half, read from the stylesheet: this package SELECTS on the
    // attribute. Without that, the rule above would be a ban on a string the package has
    // never heard of, which passes for the wrong reason.
    expect(stylesheetCode(readFileSync(join(SRC, "styles.css"), "utf8"))).toMatch(
      /\[data-mtya-color-scheme=/,
    );
  });

  it("throws only the elements error family", () => {
    // The errors this binding throws are programming errors (a hook outside its provider, a
    // missing optional peer), and they use the classes @mountaya/elements publishes, so an
    // application narrows on ONE family for the whole elements stack rather than on one per
    // package. The walk reads `throw new <Name>` and holds the name to the family; a bare
    // `throw err` rethrow carries someone else's error through unchanged and is deliberately
    // not matched.
    const family = new Set(["MountayaElementsError", "MountayaElementsNotFoundError"]);
    const thrown: string[] = [];

    for (const file of files) {
      for (const match of code(file).matchAll(/\bthrow\s+new\s+([A-Za-z_$][\w$]*)/g)) {
        const name = match[1] ?? "";
        thrown.push(name);
        expect(family.has(name), `${file}: throw new ${name}`).toBe(true);
      }
    }

    // A positive control: a walk that found no throw at all would pass vacuously.
    expect(thrown.length).toBeGreaterThan(0);
  });

  it("paints every class it renders", () => {
    // A class name with no rule behind it renders, as an unstyled element in the middle of a
    // styled one, so nothing here fails and nothing in review looks wrong: a compass rose naming
    // fill classes the stylesheet never declares draws as a bare needle over a transparent disc
    // on both schemes.
    // Read PACKAGE-WIDE, against the one stylesheet this package ships. Pairing each entry
    // point with its own sheet would be the shape if this package shipped more than one, and it
    // does not: the assembled studio surfaces are `@mountaya/studio-react`'s, which ships its
    // own sheet and runs this same rule over it.
    const sheet = stylesheetCode(readFileSync(join(SRC, "styles.css"), "utf8"));

    // Read off the two forms a class list is written in, and no others. A bare `"mtya-…"`
    // literal elsewhere is not a class: the layers panel names its radio groups
    // `mtya-terrain` and `mtya-overlay`, which are form names and have nothing to paint.
    //
    // The second form carries most of this package's roots. Every element merges the caller's
    // `className` onto its own through `cx`, so its base list sits in a call argument rather
    // than in an attribute, and a reader that knew only the attribute form would quietly
    // stop checking the outermost element of nearly everything here.
    //
    // EVERY string argument of a `cx(…)` call counts, not just the first. A conditional class
    // is the second argument by construction
    // (`cx("card", locked ? "card-locked" : undefined)`), so reading only the head checks the
    // class that is always on and skips exactly the ones that appear in a state a reviewer is
    // least likely to have opened.
    const classesIn = (file: string): string[] => {
      const source = code(file);
      const fromCx = [...source.matchAll(/\bcx\(([^)]*)\)/gs)].flatMap(([, args]) =>
        [...(args ?? "").matchAll(/"([^"]*)"/g)].map(([, list]) => list ?? ""),
      );

      return [
        ...[...source.matchAll(/className="([^"{}]+)"/g)].map(([, list]) => list ?? ""),
        ...fromCx,
      ].flatMap((list) => list.split(/\s+/).filter((name) => name !== ""));
    };

    // Matched as a WHOLE selector token, not as a substring. `.foo` is not painted by a rule
    // for `.foo-bar`, and a substring test says it is, which turns a rename in the stylesheet
    // into a silent pass for every class whose name is a prefix of the new one.
    const paints = (sheet: string, name: string): boolean =>
      new RegExp(`\\.${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(sheet);

    const rendered = new Set(files.flatMap(classesIn));
    const unpainted = files
      .flatMap((file) => classesIn(file).filter((name) => !paints(sheet, name)))
      .sort();

    expect(rendered.size).toBeGreaterThan(5);
    expect([...new Set(unpainted)]).toEqual([]);
  });

  it("selects no class that nothing renders", () => {
    // The rule above read the other way. A selector for a class no module writes is a rule
    // that paints nothing: it is what a rename leaves behind, and it reads as a state the
    // component can be in.
    //
    // A class counts as written when its whole name stands anywhere in the code of a module:
    // in a `className`, a `cx(…)` argument, or a constant a module passes on.
    const sheet = stylesheetCode(readFileSync(join(SRC, "styles.css"), "utf8"));
    const selected = [
      ...new Set([...sheet.matchAll(/\.(mtya-[\w-]+)/g)].map(([, name]) => name ?? "")),
    ];
    const written = files.map((file) => code(file)).join("\n");
    const unwritten = selected.filter(
      (name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(written),
    );

    expect(selected.length).toBeGreaterThan(100);
    expect(unwritten.sort()).toEqual([]);
  });

  it("styles an option row as what it is, a label over an input", () => {
    // `OptionRow` renders a `<label>` that wraps a visually hidden input, and states the choice
    // on `data-checked`. A label is never `:disabled` and carries neither `aria-pressed` nor
    // `aria-checked`, so a rule keyed on any of those matches no row: a disabled row then
    // keeps its pointer cursor and its hover fill, and reads as live.
    const sheet = stylesheetCode(readFileSync(join(SRC, "styles.css"), "utf8"));
    const selectors = [...sheet.matchAll(/([^{}]+)\{/g)]
      .map(([, selector]) => (selector ?? "").trim())
      .filter((selector) => selector.includes(".mtya-option"));

    expect(selectors.length).toBeGreaterThan(3);
    expect(
      selectors.filter((selector) =>
        /\.mtya-option(?![\w-])[^,{]*?(?<!\()(?::disabled|\[aria-)/.test(selector),
      ),
    ).toEqual([]);
    // The disabled state is read off the input the label wraps.
    expect(selectors.some((selector) => selector.includes(".mtya-option:has(:disabled)"))).toBe(
      true,
    );
  });

  it("draws a focus ring wherever it removes the browser's", () => {
    // `outline: none` on a focusable element leaves a keyboard reader with no sign of where
    // focus is, unless another rule draws the ring: on the element, or on the box around it.
    const sheet = stylesheetCode(readFileSync(join(SRC, "styles.css"), "utf8"));
    const rules = [...sheet.matchAll(/([^{}]+)\{([^}]*)\}/g)].map(
      ([, selector, declarations]) => [(selector ?? "").trim(), declarations ?? ""] as const,
    );
    const removed = rules
      .filter(([, declarations]) => /outline:\s*(?:none|0)\b/.test(declarations))
      .flatMap(([selector]) =>
        [...selector.matchAll(/\.(mtya-[\w-]+)/g)].map(([, name]) => name ?? ""),
      );
    const unringed = removed.filter(
      (name) =>
        !rules.some(
          ([selector, declarations]) =>
            new RegExp(`\\.${name}:focus(?:-visible|-within)?`).test(selector) &&
            /outline:\s*\d/.test(declarations),
        ),
    );

    expect(removed).toContain("mtya-search-input");
    expect(unringed).toEqual([]);
  });

  it("publishes no hook whose name claims a studio", () => {
    // The name is the boundary, said in the one place a consumer reads first.
    //
    // Every hook here binds a MAP: a tile manifest, a language, the camera, a layer's hover. The
    // ones that bind a STUDIO (that read a tool bus and dispatch through it) are
    // `@mountaya/studio-react`'s, and a package boundary already tells the two apart, so the
    // prefix is worse than redundant: a `useStudioX` published from here sends a reader looking
    // for a bus this package never touches, and it is the first symptom of a studio hook drifting
    // back across the line.
    //
    // Asserted on the BARRELS rather than on the directory, because an internal name is a
    // detail and a published one is a contract. `useStudioEditEngine` may keep its name inside
    // the other package; what may not happen is this package offering one.
    const published = BARRELS.flatMap(({ barrel }) =>
      [...code(barrel).matchAll(/\b(useStudio[A-Z]\w*)/g)].flatMap((match) => match[1] ?? []),
    );

    // The scan's control: it must be reading real export lists, or a glob that stopped matching
    // would report an empty set and read as compliance.
    expect(BARRELS.length).toBeGreaterThan(2);
    expect(
      published.sort(),
      "A hook that reads a tool bus belongs in @mountaya/studio-react, not here.",
    ).toEqual([]);
  });

  it("holds no copy of a value @mountaya/elements publishes", () => {
    // A rule that names no framework belongs one level down, where a second binding reads it
    // too. A module here that declares a value under a name the elements publish is a second
    // copy of that rule: the two agree on the day one is written from the other, and a fix to
    // either leaves the other behind.
    //
    // Read off the elements' own barrels, through the parser: every name an entry point of
    // `@mountaya/elements` exports as a value. A type is outside the rule.
    const elementsRoot = join(ROOT, "..", "elements");
    const elementsExports = (
      JSON.parse(readFileSync(join(elementsRoot, "package.json"), "utf8")) as {
        readonly exports: Readonly<Record<string, unknown>>;
      }
    ).exports;
    const elementsBarrels = Object.values(elementsExports).flatMap((target) => {
      const source =
        typeof target === "object" && target !== null && "@mountaya/source" in target
          ? target["@mountaya/source"]
          : undefined;

      return typeof source === "string" ? [join(elementsRoot, source)] : [];
    });

    const published = new Set<string>();
    for (const barrel of elementsBarrels) {
      for (const statement of moduleAt(barrel).source.statements) {
        if (
          ts.isExportDeclaration(statement) &&
          !statement.isTypeOnly &&
          statement.exportClause !== undefined &&
          ts.isNamedExports(statement.exportClause)
        ) {
          for (const specifier of statement.exportClause.elements) {
            if (!specifier.isTypeOnly) {
              published.add(specifier.name.text);
            }
          }
        }
      }
    }

    // The value a module of this package exports, by the name it declares it under.
    const exportedValues = (file: string): string[] =>
      moduleAt(file).source.statements.flatMap((statement) => {
        const exported =
          ts.canHaveModifiers(statement) &&
          (ts.getModifiers(statement) ?? []).some(
            (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
          );
        if (!exported) {
          return [];
        }
        if (ts.isVariableStatement(statement)) {
          return statement.declarationList.declarations.flatMap((declaration) =>
            ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
          );
        }

        return (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
          statement.name !== undefined
          ? [statement.name.text]
          : [];
      });

    const barrels = new Set(BARRELS.map(({ barrel }) => barrel));
    const copies = files
      .filter((file) => !barrels.has(file))
      .flatMap((file) =>
        exportedValues(file)
          .filter((name) => published.has(name))
          .map((name) => `${relative(SRC, file)} ${name}`),
      );

    // The walk's controls: it reads the elements' real export lists, and it reads this
    // package's own declarations. Either one empty would pass the rule for nothing.
    expect(elementsBarrels.length).toBeGreaterThan(2);
    expect(published.has("amenityName")).toBe(true);
    expect(exportedValues(join(SRC, "hooks", "useWaypointCard.ts"))).toContain("useWaypointCard");
    expect(
      copies,
      "Import the value from the narrowest entry of @mountaya/elements that publishes it.",
    ).toEqual([]);
  });

  it("puts every string behind the strings contract", () => {
    // A control that hardcoded English would be unreachable for an application that
    // translates the rest of its chrome, and the failure is invisible in review, because
    // the default IS English.
    const exempt = /\/(strings|boundary)\.tsx?$/;
    for (const file of files.filter((f) => !exempt.test(f))) {
      // aria-label and the tooltip props are the ones that matter; a literal reaching them
      // is copy that no override can replace.
      expect(code(file), file).not.toMatch(/(aria-label|label|title|description)=\{?"[A-Z]/);
    }
  });

  describe("the built artifact", () => {
    // One build serves every assertion below. The source rules above and the bundle rules here
    // can diverge through a misconfigured `external` or entry list, which is why the artifact
    // is built and read rather than assumed.
    beforeAll(() => {
      // The task graph has `build` run before `test`, so this is here for a developer running the
      // suite on its own. It is CONDITIONAL for a reason that only shows up under concurrency:
      // the build cleans before it writes, so an unconditional rebuild empties this package's
      // `dist` for the length of the build, and every task scheduled against that
      // directory reads the empty version. A dependent's declaration build fails as
      // `TS7016 implicitly has an 'any' type` on a package that plainly has declarations, and
      // this package's own `publint` fails as dozens of missing files. Neither reads as a race.
      if (!existsSync(join(ROOT, "dist", "index.js"))) {
        execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "pipe" });
      }
    }, 180_000);

    // The rule that makes each entry an OPT-IN rather than a claim.
    //
    // The source ban is the easy half. This is the half that matters: a consumer importing the
    // root or `./headless` must not pay for Mantine, and the only way to know that is to read
    // what the build actually emitted. The bundler hoists what entries share into chunks, so reading an
    // entry file alone would assert almost nothing: the walk follows every relative re-export.
    //
    // The failure this prevents is silent. One import reaching sideways into a shared
    // helper is enough to pull that helper, and everything it imports, into the chunk both
    // entries read, and nothing about the source would look wrong.
    /** The entries whose built graph must not reach Mantine: every entry this package publishes. */
    const MANTINE_FREE_ENTRIES = ["index", "editor/index", "elements/index", "headless/index"];

    for (const entry of MANTINE_FREE_ENTRIES) {
      it(`ships a ./${entry.replace("/index", "")} entry whose graph never reaches Mantine`, () => {
        const graph = new Set<string>();

        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const { specifier } of moduleAt(file).statements) {
            expect(specifier, file).not.toMatch(/@mantine\//);
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            }
          }
        };

        walk(join(ROOT, "dist", `${entry}.js`));

        // A positive control: an entry resolving to nothing would satisfy every assertion.
        expect(graph.size).toBeGreaterThan(0);
        for (const file of graph) {
          expect(code(file), file).not.toMatch(/@mantine\//);
        }
      });
    }

    // The same walk, asking the other question: does the entry reach the RENDERER?
    //
    // `.` and `./editor` are not in this loop and never will be: both mount a map, so
    // maplibre-gl is what they are for. The others are the entries a consumer takes
    // precisely because they do not draw one: a chart in a report, a provider beside
    // somebody else's canvas, a print view, a test. maplibre-gl is ~800 KB, and it arrives
    // through a chunk rather than through an import anyone would read.
    //
    // The check is on the SPECIFIER rather than on the word "maplibre" in the file, because
    // `@mountaya/elements` is external here: the renderer is never inlined, it is REFERRED to,
    // and a bundle that names the root entry has taken the whole package. So the root is
    // refused and its render-free subpaths are allowed by name. A subpath added to that package
    // fails here until someone decides which half of the line it falls on, which is the
    // right default, since the alternative is a new renderer-bearing entry passing in silence.
    //
    // What each of those subpaths costs is proven where it can be: `@mountaya/elements`' own
    // boundary test walks the built graph of every one of them for the renderer. This asserts
    // which doors are used; that one asserts where each door leads.
    // Derived from that package's own `exports`, not listed here. A list of one package's
    // entry points maintained inside a different package rots in the direction that looks
    // healthy: a subpath added there and forgotten here fails this rule, someone adds the
    // name, and nothing ever asks whether it was render-free. Reading the manifest makes the
    // addition automatic and the RENDERER-BOUND exception the only thing anyone has to decide.
    //
    // Readable at all because the packages share a repository.
    // Read out of the sibling's own boundary test rather than restated, because it is the same
    // fact: a list kept here as well would be a second answer to which of its entries draw, and
    // an entry such as `./elements` could then import a renderer-bound subpath and pass a walk
    // whose entire purpose is to refuse that. The arithmetic control below could not see it
    // either: the partition holds for any wrong list.
    //
    // Parsed from the source rather than imported: a test that imported another test's module
    // would run that suite as a side effect.
    const RENDERER_BOUND_ELEMENTS = ((): string[] => {
      const sibling = moduleAt(join(ROOT, "..", "elements", "src", "boundary.test.ts")).source;
      const names: string[] = [];

      const visit = (node: ts.Node): void => {
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          node.name.text === "RENDERER_BOUND_ENTRIES" &&
          node.initializer !== undefined &&
          ts.isArrayLiteralExpression(node.initializer)
        ) {
          for (const element of node.initializer.elements) {
            if (ts.isStringLiteralLike(element)) {
              names.push(element.text);
            }
          }
        }

        ts.forEachChild(node, visit);
      };

      visit(sibling);

      if (names.length === 0) {
        throw new Error("RENDERER_BOUND_ENTRIES was not readable from @mountaya/elements");
      }

      return names;
    })();

    const ELEMENTS_SUBPATHS = Object.keys(
      (
        JSON.parse(
          readFileSync(join(ROOT, "..", "elements", "package.json"), "utf8"),
        ) as typeof packageJson
      ).exports,
    )
      .filter((subpath) => subpath.startsWith("./") && !subpath.endsWith(".css"))
      .map((subpath) => subpath.slice(2))
      .filter((entry) => entry !== "package.json");

    const renderFreeElements = new Set(
      ELEMENTS_SUBPATHS.filter((entry) => !RENDERER_BOUND_ELEMENTS.includes(entry)).map(
        (entry) => `@mountaya/elements/${entry}`,
      ),
    );

    /**
     * The entries whose built graph must not reach the renderer: every one but `.` and
     * `./editor`, which mount a map.
     *
     * `./elements` is what an elevation profile in a report or an itinerary table in a
     * dashboard imports, and the cheapest way for it to stop being render-free is a shared
     * helper (a formatter, a placement, a lookup) that reaches the root barrel for one
     * function and brings the renderer in behind it.
     *
     * `./headless` is the provider and the lifecycle primitives, and it is here because
     * `@mountaya/studio-react/headless` takes its provider from it. That entry promises a studio
     * with no markup of any kind, and reaching this package's ROOT to mount a provider would make
     * an icon table cost a WebGL renderer, one package below where anybody looks. The provider
     * names `MountayaMap` in its props, which is a type and erases, and the day somebody reaches
     * for the value behind it this fails rather than the consumer's build.
     */
    const RENDERER_FREE_ENTRIES = ["elements/index", "headless/index"];

    for (const entry of RENDERER_FREE_ENTRIES) {
      it(`ships a ./${entry.replace("/index", "")} entry whose graph never reaches the renderer`, () => {
        const graph = new Set<string>();

        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const { specifier } of moduleAt(file).statements) {
            expect(specifier, file).not.toMatch(/maplibre/);
            if (specifier.startsWith("@mountaya/elements")) {
              expect(renderFreeElements.has(specifier), `${file} → ${specifier}`).toBe(true);
            }
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            }
          }
        };

        walk(join(ROOT, "dist", `${entry}.js`));

        expect(graph.size).toBeGreaterThan(0);
        for (const file of graph) {
          expect(code(file), file).not.toMatch(/maplibre/);
        }
      });
    }

    it("keeps no drawing engine in a bundle that mounts the viewer alone", async () => {
      // `<ViewerMapView>` and `<EditorMapView>` share the `./editor` entry, and what keeps the
      // viewer's bytes free of `terra-draw` and the directions plugin is that its client comes
      // from `@mountaya/elements/view`: a bundler drops the editor's client, and every module
      // behind it, from a bundle that imports the viewer alone. It still resolves them first,
      // so the peers are installed for the viewer too, as the README's Troubleshooting says.
      // Read off a real bundle of the entry as a consumer's bundler tree-shakes it, with the
      // renderer and React left out. The packages' source is what is bundled, under the
      // condition that names it, so the case reads the tree as it stands rather than the last
      // build.
      const { build } = await import("esbuild");
      const result = await build({
        bundle: true,
        conditions: ["@mountaya/source"],
        external: ["maplibre-gl", "react", "react-dom", "react/jsx-runtime"],
        format: "esm",
        logLevel: "silent",
        metafile: true,
        platform: "browser",
        stdin: {
          contents: 'export { ViewerMapView } from "@mountaya/elements-react/editor";',
          resolveDir: ROOT,
        },
        write: false,
      });
      const kept = Object.values(result.metafile.outputs).flatMap((output) =>
        Object.entries(output.inputs).flatMap(([input, { bytesInOutput }]) =>
          bytesInOutput > 0 ? [input] : [],
        ),
      );

      // The walk's control: the bundle holds the viewer and the client it builds.
      expect(kept.some((input) => input.endsWith("ViewerMapView.tsx"))).toBe(true);
      expect(kept.some((input) => input.endsWith("viewClient.ts"))).toBe(true);
      expect(kept.filter((input) => /terra-draw|maplibre-gl-directions/.test(input))).toEqual([]);
    });

    it("ships declarations that name the google namespace neither by reference nor by type", () => {
      // A consumer's compiler honours every `/// <reference types>` in a declaration it reads, so
      // one naming `google.maps` puts a global `google` namespace into the program of anyone who
      // imports this package, whether or not they mount Street View; and a type naming the
      // namespace fails to resolve for the consumer who has not installed its types. Neither is
      // needed: `loadStreetViewLibrary` resolves with no value, the caller takes the library from
      // `importLibrary("streetView")`, and `@types/google.maps` is an optional peer that only the
      // shipped source, read under the `@mountaya/source` condition, names.
      //
      // Every declaration file is read, chunks included, because the bundler hoists what entries
      // share into chunks and a reference stamped on one reaches every entry that imports it.
      const declarations = (dir: string): string[] =>
        readdirSync(dir).flatMap((entry) => {
          const full = join(dir, entry);

          if (statSync(full).isDirectory()) {
            return declarations(full);
          }

          return /\.d\.[cm]?ts$/.test(entry) ? [full] : [];
        });
      const shipped = declarations(join(ROOT, "dist"));

      // The walk's control: each entry's own declaration pair is among what it read.
      for (const entry of ["index", "editor/index", "elements/index", "headless/index"]) {
        expect(shipped).toContain(join(ROOT, "dist", `${entry}.d.ts`));
        expect(shipped).toContain(join(ROOT, "dist", `${entry}.d.cts`));
      }

      const naming = shipped.filter((file) => namesGoogleMaps(moduleAt(file)));

      expect(naming.map((file) => relative(ROOT, file))).toEqual([]);
    });

    it("names only @mountaya/elements subpaths that its own package publishes", () => {
      // The derivation's control, in both directions. A manifest read that produced nothing
      // would make `renderFreeElements` empty, and an empty set turns the rule above into
      // "no entry may name @mountaya/elements at all", which passes nothing and would be
      // noticed, but the reverse would not: an exception naming a subpath that no longer
      // exists silently excuses a name nobody publishes.
      expect(ELEMENTS_SUBPATHS.length).toBeGreaterThan(4);
      expect(ELEMENTS_SUBPATHS).toEqual(expect.arrayContaining(RENDERER_BOUND_ELEMENTS));
      expect(renderFreeElements.size).toBe(
        ELEMENTS_SUBPATHS.length - RENDERER_BOUND_ELEMENTS.length,
      );
    });

    it("keeps ./elements off any @mountaya/elements entry that carries a runtime dependency", () => {
      // The renderer is not the only thing an entry can cost. `@mountaya/studio` is
      // renderer-free and reaches `zod` and `zustand` and the modules behind them, so the walk
      // above waves it through, and an element importing it for one guard-clause error takes all
      // of it in. ESM tree-shaking drops that; a `require`, a server render and a bundler-free dev
      // server evaluate all of it, which is the cost the canvas-free elements have their own entry
      // to remove, reappearing one package over.
      //
      // Asked of the dependency's BUILT graph rather than of a name, so it survives a rename:
      // whatever `./elements` reaches, that entry must itself bring no third-party runtime.
      const elementsDist = join(ROOT, "..", "elements", "dist");
      const reached = new Set<string>();

      for (const { specifier } of moduleAt(join(ROOT, "dist", "elements", "index.js")).statements) {
        if (specifier.startsWith("@mountaya/elements/")) {
          reached.add(specifier.slice("@mountaya/elements/".length));
        }
      }

      const costly = [...reached].filter((subpath) => {
        const graph = new Set<string>();
        const externals = new Set<string>();

        const walk = (file: string): void => {
          if (graph.has(file)) {
            return;
          }
          graph.add(file);

          for (const { specifier } of moduleAt(file).statements) {
            if (specifier.startsWith(".")) {
              walk(join(dirname(file), specifier));
            } else {
              externals.add(specifier.split("/")[0] ?? specifier);
            }
          }
        };

        walk(join(elementsDist, subpath, "index.js"));

        return [...externals].some((name) => name !== "react" && !name.startsWith("@mountaya"));
      });

      expect(
        costly.sort(),
        "./elements reaches an @mountaya/elements entry that brings a third-party runtime with it",
      ).toEqual([]);

      // The control: a walk that read no specifiers would find nothing costly.
      expect(reached.size).toBeGreaterThan(0);
    });

    it("classifies every entry point it publishes", () => {
      // The two walks above are a PARTITION, and nothing so far says so. An entry point added
      // to `exports` and to neither loop ships with no built-graph rule at all, while both
      // loops go on passing over the entries they still name: the same silent narrowing the
      // barrel derivation is written to prevent, one file over.
      //
      // The renderer-bearing half is `.` and `./editor`, and the Mantine-bearing one is a
      // different package, so those two are absent from exactly one loop. Every other entry
      // belongs to both.
      const published = Object.keys(packageJson.exports)
        .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
        .map((subpath) => (subpath === "." ? "index" : `${subpath.slice(2)}/index`));

      expect([...new Set([...MANTINE_FREE_ENTRIES, ...RENDERER_FREE_ENTRIES])].sort()).toEqual(
        published.sort(),
      );
      expect(published.length).toBeGreaterThan(2);
    });

    // The elements, and the parts they are composed of, taken from the DIRECTORY rather than
    // named one at a time.
    //
    // The map is what the root entry is FOR, so the walks above cannot ask this: `.` names
    // `@mountaya/elements` and always will. But an element needs no canvas (that is the whole
    // reason "elements" is plural), and a module that reaches the root barrel for maths
    // `/profile`, `/style`, `/geo` or `/icons` already publishes leaves a consumer wanting
    // one beside somebody else's map depending on their bundler pruning ~800 KB of renderer,
    // rather than on never being handed it.
    //
    // `src/elements/` IS the criterion, so a second element is covered the day it is written
    // and a part is covered on the same terms as the element it belongs to: a part reaching
    // the renderer costs exactly what an element reaching it does. A walk that names one file
    // covers one file, and the name it does not carry is the one nobody notices is missing.
    // The elements themselves, which sit one kind-directory down: `elements/components/`. The
    // rule is about what each ELEMENT's graph reaches, and the rules and the barrel beside them
    // are not elements, so this names the components directory rather than the domain.
    const ELEMENT_MODULES = files
      .filter((file) => dirname(file) === join(SRC, "elements", "components"))
      .filter((file) => !file.endsWith(".test.tsx") && !file.endsWith(".test.ts"))
      .sort();

    /** Resolves a relative specifier to the source file it names, or null when it names none. */
    const resolveRelative = (from: string, specifier: string): string | null => {
      const base = join(dirname(from), specifier.replace(/\.js$/, ""));
      for (const candidate of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
        const full = `${base}${candidate}`;
        if (files.includes(full)) {
          return full;
        }
      }

      return null;
    };

    /**
     * Walks a module's relative graph, collecting the files reached and the root imports found.
     *
     * Scanned on SOURCE, deliberately. The built root chunk hoists what its entries share, so
     * reading `dist` would show an element beside the map whatever the imports said. What is
     * asserted is a property of how these modules are WRITTEN.
     */
    const walkFrom = (entry: string): { graph: Set<string>; offenders: string[] } => {
      const graph = new Set<string>();
      const offenders: string[] = [];

      const walk = (file: string): void => {
        if (graph.has(file)) {
          return;
        }
        graph.add(file);

        for (const { specifier, typeOnly } of moduleAt(file).statements) {
          if (specifier.startsWith(".")) {
            const resolved = resolveRelative(file, specifier);
            if (resolved !== null) {
              walk(resolved);
            }

            continue;
          }

          // `import type { … }` erases; a bare `import { … }` does not.
          if (specifier === "@mountaya/elements" && !typeOnly) {
            offenders.push(`${file.replace(`${SRC}/`, "")} → ${specifier}`);
          }
        }
      };

      walk(entry);

      return { graph, offenders };
    };

    it("derives the element modules it holds to the rule", () => {
      // The derivation's own control. Every walk below asserts an EMPTY offenders list, which a
      // seed list that found nothing satisfies perfectly.
      const named = ELEMENT_MODULES.map((file) =>
        file.replace(`${join(SRC, "elements", "components")}/`, ""),
      );

      expect(named).toContain("ItineraryProfile.tsx");
      expect(named).toContain("ItinerarySegmentTable.tsx");
      expect(named.length).toBeGreaterThanOrEqual(2);
    });

    for (const entry of ELEMENT_MODULES) {
      const name = entry.replace(`${join(SRC, "elements", "components")}/`, "");

      it(`keeps ${name}'s own graph off the renderer-bearing root`, () => {
        // A type-only import of the root is fine and is the one that remains: the provider's
        // module, `MountayaElementsProvider.tsx`, names `MountayaMap` to type the map a consumer
        // may pass, and `verbatimModuleSyntax` erases it.
        const { offenders } = walkFrom(entry);

        expect(
          offenders.sort(),
          "Import the name from the subpath that publishes it (/profile, /style, /studio or " +
            "/icons), so the element does not carry the renderer.",
        ).toEqual([]);
      });
    }

    it("followed the element graphs it walked", () => {
      // The two positive controls, over the union of every seed's graph. The walk has to have
      // followed relative imports rather than stopping at each entry, and it has to have seen
      // the subpaths it is steering imports towards: an empty offenders list above means
      // nothing if neither is true.
      const reached = new Set(ELEMENT_MODULES.flatMap((entry) => [...walkFrom(entry).graph]));

      expect(reached.size).toBeGreaterThan(8);
      expect(
        [...reached].some((file) =>
          [...renderFreeElements].some((subpath) => code(file).includes(subpath)),
        ),
      ).toBe(true);
    });
  });
  it(
    "renders every string it declares, or names it as reserved",
    () => {
      // The inverse of the rule below, and the one that actually decays. `strings.ts` is the
      // vocabulary an application translates, and a key with nothing rendering it is copy a
      // translator paid for and a reader will never see, which no test catches from the other
      // direction, because the leaf IS declared and the default IS English.
      //
      // Two idioms count as a render path. A component holding the whole contract writes the
      // dotted path (`tooltips.streetView.title`); a panel handed one section as a prop writes
      // it against that prop (`strings.terrain`), which is the same leaf reached one level in.
      //
      // **Both packages are scanned.** `ElementsStrings` is the contract of the PROVIDER, and the
      // provider is here, but the rows, menus and pickers that render its
      // `segmentMenu`, `segments`, `segmentSeam` and `waypoints` sections are
      // `@mountaya/studio-react`'s, and so are the map hooks that render `editing`. A gate reading
      // only this package would declare those whole sections unrendered, and "fixing" that by
      // deleting them would delete the copy the studio renders. Read as TEXT rather than through
      // an import, deliberately: this package must not depend on the one that depends on it, and
      // the build order says so.
      const leaves = (value: object, prefix: string): string[] =>
        Object.entries(value).flatMap(([key, entry]) =>
          typeof entry === "string"
            ? [`${prefix}${key}`]
            : leaves(entry as object, `${prefix}${key}.`),
        );

      const studioFiles = sourceFiles(STUDIO_REACT_SRC);
      const sources = [...files, ...studioFiles].map(code).join("\n");

      // The positive control for the half of the scan that reaches out of this package. A path
      // that stopped resolving would report every studio string as unrendered, and the shape of
      // that failure (whole sections at once) reads like a decision rather than a broken walk.
      expect(studioFiles.length).toBeGreaterThan(20);

      // Matched from a segment boundary rather than as a substring, which is the difference
      // between this test working and merely passing. `layers.title` is CONTAINED in
      // `tooltips.layers.title`, and `controls.pois` in `strings.pois.title`, so a plain
      // `includes` reports keys as rendered that nothing renders, which is the exact failure this
      // test exists to catch, hidden by the check for it.
      //
      // `strings.` is the one prefix allowed ahead of a path, because that is how a component
      // holding the whole contract writes it. Any other leading segment means a DIFFERENT key
      // that merely ends the same way.
      const occurs = (needle: string): boolean =>
        new RegExp(
          String.raw`(?<![\w.])(?:strings\.)?${needle.replace(/\./g, String.raw`\.`)}\b`,
        ).test(sources);

      const rendered = (path: string): boolean => {
        const [, ...rest] = path.split(".");

        return occurs(path) || occurs(`strings.${rest.join(".")}`);
      };

      // The stat cells are looked up by key (`strings.profile[cell.key]`), so their leaves never
      // appear written out. The indirection is pinned rather than waved through: the record is
      // exhaustive over the union, so a stat added to the type fails to compile here until it is
      // named, and the strings walk then demands the leaf that goes with it.
      const statKeys: Record<ProfileStatKey, true> = {
        ascent: true,
        descent: true,
        difficulty: true,
        distance: true,
        duration: true,
        elevation: true,
        grade: true,
      };

      // The section chips, the hover card's cells and the table's column headings are the same
      // indirection, each read as `strings.<section>[key]`. Every record is exhaustive over its
      // union, so a key added to any of them fails to compile here until it is named, and the
      // strings walk then demands the leaf that goes with it.
      const sectionKeys: Record<ProfileSectionStatKey, true> = {
        ascent: true,
        descent: true,
        distance: true,
        grade: true,
      };
      const tooltipKeys: Record<ProfileTooltipStatKey, true> = {
        ascent: true,
        descent: true,
        distance: true,
        elevation: true,
      };
      const columnKeys: Record<ItinerarySegmentTableColumnKey, true> = {
        altitude: true,
        difficulty: true,
        distance: true,
        duration: true,
        elevation: true,
        profile: true,
        segment: true,
      };
      // The arrows in a measuring cell name their direction and are read as
      // `strings.table[direction]`, so their leaves never appear written out either. Keyed off the
      // strings contract, so renaming either half fails here rather than silently un-labelling an
      // arrow that is the only thing telling a gain from a loss.
      // The waypoint table's own columns, read through the same `strings.table[key]` indirection
      // and typed the same way, so a column added to the key union fails to compile here until
      // it is named, rather than rendering an untranslated heading.
      const waypointColumnKeys: Record<ItineraryWaypointTableColumnKey, true> = {
        altitude: true,
        amenities: true,
        cutoff: true,
        distance: true,
        elevation: true,
        profile: true,
        properties: true,
        waypoint: true,
      };
      const climbKeys: Record<
        Extract<keyof ElementsStrings["table"], "ascent" | "descent">,
        true
      > = {
        ascent: true,
        descent: true,
      };
      // The computed slope ramp carries a `key` rather than a word, because the maths entry point
      // ships no strings runtime; the words are resolved through this table.
      const slopeKeys: Record<keyof ElementsStrings["profile"]["slope"], true> = {
        ascent: true,
        descent: true,
        flat: true,
        steepAscent: true,
        steepDescent: true,
      };
      expect(DEFAULT_PROFILE_SECTION_STATS.filter((key) => sectionKeys[key] !== true)).toEqual([]);
      expect(DEFAULT_PROFILE_TOOLTIP_STATS.filter((key) => tooltipKeys[key] !== true)).toEqual([]);
      expect(
        DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS.filter(
          (spec) => typeof spec !== "string" || columnKeys[spec] !== true,
        ),
      ).toEqual([]);
      expect(DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS.length).toBeGreaterThan(0);
      expect(SLOPE_COLOR_STOPS.filter((stop) => slopeKeys[stop.key as "flat"] !== true)).toEqual(
        [],
      );
      // Every default is a real key. The reverse does not hold, and should not: `grade` is a
      // cell a caller opts into, not one the strip carries by default.
      expect(DEFAULT_PROFILE_STATS.filter((key) => statKeys[key] !== true)).toEqual([]);
      expect(DEFAULT_PROFILE_STATS.length).toBeGreaterThan(0);

      // The refusal vocabulary is `@mountaya/studio`'s, and this side reads its MEMBERS out of
      // the source rather than importing them: the same trade the segment-menu hints below
      // make, for the same reason. A type-only convenience here is not worth an edge from this
      // package to one it neither depends on nor renders for.
      //
      // Scoped to the `toolErrorCodes` record the schema is built from before the members are
      // matched, so a second record arriving elsewhere in that file cannot leak into this one. Each
      // member is a key holding its own name, quoted or bare. `recordEntries` throws when it reads
      // no record, and the count assertion holds a record that lost its members: without them
      // every sentence would leave `dynamic` and be reported as unrendered.
      const toolErrorCodes = recordEntries(
        moduleAt(join(SRC, "..", "..", "studio", "src", "bus", "rules", "types.ts")).source,
        named("toolErrorCodes"),
      ).map(([code, value]) => {
        expect(value, `toolErrorCodes.${code} is keyed by another name than its own`).toBe(code);

        return code;
      });

      expect(toolErrorCodes.length).toBeGreaterThan(15);

      const dynamic = new Set([
        ...Object.keys(statKeys).map((key) => `profile.${key}`),
        ...Object.keys(sectionKeys).map((key) => `profile.${key}`),
        ...Object.keys(tooltipKeys).map((key) => `profile.${key}`),
        ...Object.keys(slopeKeys).map((key) => `profile.slope.${key}`),
        ...Object.keys(columnKeys).map((key) => `table.${key}`),
        ...Object.keys(climbKeys).map((key) => `table.${key}`),
        ...Object.keys(waypointColumnKeys).map((key) => `table.${key}`),
        // Every amenity name, read through `strings.amenities[amenity]` by the badge layer and
        // the tables' filter chips. Derived from the SDK's own tuple rather than mirrored, so
        // this stays exhaustive by construction, the weak spot `statKeys` has.
        ...WAYPOINT_AMENITIES.map((amenity) => `amenities.${amenity}`),
        // Every refusal sentence, read through `strings.failure[code]` by the studio's surfaces in
        // `@mountaya/studio-react`. Derived from the code vocabulary for the same reason the
        // amenities are: a code added to the taxonomy is covered the day it exists, and a
        // sentence left behind by one that was removed is reported rather than excused.
        ...toolErrorCodes.map((code) => `failure.${code}`),
        // The map's readout reads an aspect's word by the eighth of the compass `readoutRows`
        // names, and a zone level's by the level the tile states, each through its record.
        ...Object.keys(elementsStrings.en.readout.aspects).map((key) => `readout.aspects.${key}`),
        ...Object.keys(elementsStrings.en.readout.zoneLevels).map(
          (key) => `readout.zoneLevels.${key}`,
        ),
      ]);

      // The row menu's disabled hints are the same indirection: two records typed
      // `Record<Reason, keyof SegmentMenuStrings>`, so a new refusal reason fails to compile
      // until it names a key and a stale key fails to compile too. That exhaustiveness is real
      // and it holds where both records are declared; this side reads their VALUES out of the
      // source rather than importing them, because a type-only convenience here is not worth an
      // edge from this package to one it does not depend on.
      //
      // `recordEntries` throws when it reads no record, and the count assertion holds a record
      // that lost its members: without them every hint would leave `dynamic` and be reported as
      // unrendered.
      const hints = recordEntries(
        moduleAt(join(SRC, "..", "..", "studio", "src", "strings", "rules", "segmentChainVerbs.ts"))
          .source,
        keyedBySegmentMenu,
      ).map(([, key]) => key);

      expect(hints.length).toBeGreaterThan(5);

      for (const key of hints) {
        dynamic.add(`segmentMenu.${key}`);
      }

      // Reserved by decision: the vocabulary ships ahead of the control that will render it, so
      // a translator's work is done once rather than twice. Each one names its consumer.
      const reserved = [
        // The "no overlay" row, pending a visual decision on the layers panel: the picker clears
        // an overlay by re-pressing its own row.
        "layers.none",
        // The panorama's own compass, which is Google's surface rather than one of ours.
        "streetView.resetNorth",
      ];

      // `editing` and `failure` take no carve-out. The transient copy an in-progress edit puts on
      // its cursor is read by the studio's map hooks, which the scan reads, and the `failure`
      // leaves are reached by code rather than by path, so they join `dynamic` above.
      const pendingSections: readonly (keyof ElementsStrings)[] = [];

      // `videoOverlay` is drawn by a THIRD package's entry, `@mountaya/elements/video`, whose
      // designs burn a readout into each recorded frame, so nothing in the two scanned above
      // renders it, and it is not reserved either: those words go on screen in every export.
      //
      // It is carved out WITH its proof rather than excused. The designs resolve the section once
      // into a local `labels` and then write `labels.altitude`, an idiom the dotted-path scan
      // cannot see and should not learn, because `labels.` ahead of a leaf is exactly the loose
      // prefix the `(?<![\w.])` guard above exists to refuse. So the section is skipped here and
      // asserted over there, key by key, against the same contract.
      //
      // `waypointCard` is the same idiom on both sides of one element: the row assemblers in
      // `@mountaya/elements/profile` and the element that draws them here each resolve the section
      // once into a local `words` and then write `words.cutoff`. So it is skipped here and
      // asserted below against BOTH modules, key by key, against the same contract.
      const drawnElsewhere: readonly (keyof ElementsStrings)[] = ["videoOverlay", "waypointCard"];
      const overlaySources = sourceFiles(join(SRC, "..", "..", "elements", "src", "video"))
        .map(code)
        .join("\n");

      for (const key of Object.keys(elementsStrings.en.videoOverlay)) {
        expect(
          new RegExp(String.raw`\blabels\.${key}\b`).test(overlaySources),
          `videoOverlay.${key} is declared and nothing in ./video draws it`,
        ).toBe(true);
      }

      // Both halves of the card, because the section is split across them on purpose: the labelled
      // rows are assembled by a portable rule a Flutter port reimplements, and the section
      // headings belong to the markup. A key that lost its consumer on either side fails here.
      const cardSources = [
        join(SRC, "..", "..", "elements", "src", "profile", "rules", "waypointCard.ts"),
        join(SRC, "elements", "components", "WaypointCard.tsx"),
      ]
        .map(code)
        .join("\n");

      for (const [key, value] of Object.entries(elementsStrings.en.waypointCard)) {
        // `summary` is a record of FORMATTERS rather than a leaf, and `leaves` does not descend
        // into one, so it is not in the walk above and has nothing to answer for here.
        if (typeof value !== "string") {
          continue;
        }

        expect(
          new RegExp(String.raw`\bwords\.${key}\b`).test(cardSources),
          `waypointCard.${key} is declared and neither half of the card draws it`,
        ).toBe(true);
      }

      // `preferences` is the third instance of the same idiom, and the one a collision forces
      // rather than a choice. `<PreferencesPanel>` publishes a `preferences` PROP (the
      // noun-symmetric pair with `onPreferencesChange`), so the section cannot be destructured
      // under its own name without shadowing the value it renders. It resolves to a local
      // `words`, which the panel reads by key: each choice's heading by the field
      // `preferenceChoices` names (`words[field]`) and each unit option by its word
      // (`words[label.word]`). So the keys it reaches are derived from that rule, as the amenities
      // are from theirs, and every key of the section has to be one of them.
      const panelSource = code(join(SRC, "panels", "components", "PreferencesPanel.tsx"));
      const reachedByThePanel = new Set<string>(
        preferenceChoices(defaultUnits).flatMap(({ field, options }) => [
          field,
          ...options.flatMap(({ label }) => ("word" in label ? [label.word] : [])),
        ]),
      );

      expect(panelSource).toMatch(/\bwords\[field\]/);
      expect(panelSource).toMatch(/\bwords\[label\.word\]/);
      expect(
        Object.keys(elementsStrings.en.preferences).filter((key) => !reachedByThePanel.has(key)),
        "preferences words declared and the panel does not draw",
      ).toEqual([]);

      const resolvedLocally: readonly (keyof ElementsStrings)[] = ["preferences"];

      const unrendered = leaves(elementsStrings.en, "")
        .filter((path) => !dynamic.has(path) && !rendered(path))
        .filter((path) =>
          [...pendingSections, ...drawnElsewhere, ...resolvedLocally].every(
            (section) => !path.startsWith(`${section}.`),
          ),
        )
        .sort();

      expect(unrendered).toEqual(reserved);
      // The comparison runs a pattern for each leaf over the text of both packages, which is
      // processor work too, so the case states the bound the hook above states.
    },
    TREE_READ_TIMEOUT_MS,
  );

  it("asks the browser for a capability only through a seam", () => {
    // The rule `@mountaya/elements` and both studio packages keep, held here too. The map a
    // control is mounted on publishes a `GeolocationSeam` whose `permission()` member answers
    // what `navigator.permissions.query` would, so a direct read in `GeolocateControl` is a
    // consumer's override silently not applying to the one control it exists for.
    //
    // Storage is in the same pattern for the same reason rather than for a defect: this package
    // has no storage seam, so `localStorage` here would be a preference a consumer could not
    // redirect and a mount that throws in a private-mode browser. Absence is easier to keep than
    // to restore.
    //
    // Optional chaining is matched: `globalThis.navigator?.geolocation` is a read like any
    // other.
    const seamed =
      /\blocalStorage\b|\bsessionStorage\b|\bnavigator\s*\??\.\s*(?:geolocation|permissions)\b/;
    const reaching = files
      .filter((file) => seamed.test(code(file)))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(20);
    expect(
      reaching,
      "Read it through the map's `geolocation` seam: `useMountayaMap()?.geolocation`.",
    ).toEqual([]);

    expect("globalThis.navigator?.permissions").toMatch(seamed);
    expect('localStorage.getItem("k")').toMatch(seamed);
    expect("const navigating = true;").not.toMatch(seamed);
  });

  it("constructs every Intl formatter through the elements' bounded cache", () => {
    // The rule `@mountaya/elements` keeps over its own tree, from this side of the boundary.
    // A formatter built here is one the shared memo cannot see, so two surfaces rendering the
    // same reading construct two, and this package renders on a scrub.
    const constructing = files
      .filter((file) => constructsIntl(moduleAt(file).source))
      .map((file) => file.slice(SRC.length));

    expect(files.length).toBeGreaterThan(20);
    expect(
      constructing,
      "Reach for numberFormat / dateTimeFormat / relativeTimeFormat / displayNames in @mountaya/elements/profile.",
    ).toEqual([]);
  });
});
