import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import { isModuleSubpath } from "../../lib/moduleSubpaths.mjs";

/**
 * The declarations a renderer-free entry point ships never reach the renderer.
 *
 * `maplibre-gl` is an optional peer of `@mountaya/elements`, and so are the drawing engine, the
 * routing plugin and the video muxer. Optional is what lets a worker, a server or
 * `@mountaya/studio` take the geometry and the rules without installing a WebGL renderer, and
 * `packages/elements/src/boundary.test.ts` holds the built JavaScript to that promise. The built
 * DECLARATIONS are a second graph, and nothing there walks it: a type import is erased from the
 * JavaScript, so an entry whose runtime reaches no renderer can still ship a `.d.ts` that imports
 * one. A consumer without `maplibre-gl` then gets TS2307 on the first compile with
 * `skipLibCheck: false`, and, with `skipLibCheck: true`, a silent `any` wherever the missing
 * type was named. This repository compiles with `skipLibCheck: true` and installs every peer, so
 * it sees neither.
 *
 * ## What it walks
 *
 * Every module entry of a package whose manifest names no renderer package among its
 * dependencies and peers (`@mountaya/client`, `@mountaya/client-react`, `@mountaya/studio`), and
 * every module entry of `@mountaya/elements`, the one package that brings the renderer and
 * publishes renderer-free entries beside it. `@mountaya/elements-react` and
 * `@mountaya/studio-react` draw a map in every entry and name the renderer as a peer, so they are
 * out of scope by that same test.
 *
 * An entry is read from both `types` targets its `exports` names, the `.d.ts` and the `.d.cts`,
 * because each module system resolves its own. From each file the walk follows every relative
 * `import` and `export ... from`, every `import("...")` type, and every `/// <reference>` to a
 * file or a types package, into the chunks the build splits the declarations into. A
 * `@mountaya/*` specifier is followed through that package's own `exports`, under the condition
 * the importing file was resolved under, so a studio entry importing `@mountaya/elements/editor`
 * is judged by everything that entry's declarations reach. Any other bare specifier ends the
 * path: it is a renderer package, which is a reach, or it is not, and the walk stops there.
 *
 * The renderer is DERIVED: every optional peer of `@mountaya/elements` that is not one of ours,
 * plus anything under the `@maplibre` scope. A renderer peer the manifest adds joins the rule
 * the day it is declared.
 *
 * A relative specifier that resolves to no file fails the walk rather than ending the path. A
 * walk that stopped at a file it could not find would report that file's whole graph clean.
 *
 * ## The lists
 *
 * An entry may reach the renderer only when a list names it, keyed `"<package> <subpath>"` and
 * valued by the sentence saying why.
 *
 * - `DRAWS` is permanent: the entries that construct or drive a map, whose declarations name the
 *   renderer because their values do. `@mountaya/elements ./editor` is the positive control the
 *   rule rests on, and every entry here is checked to reach the renderer, since an entry that
 *   stops reaching it belongs under the promise rather than beside it.
 * - `NAMES_RENDERER_TYPES` is permanent too: an entry renderer-free at runtime whose values are the
 *   renderer's own specification objects, as `@mountaya/elements ./style`'s builders return
 *   MapLibre's style specification.
 *
 * Every `@mountaya/studio` entry is under the promise: studio takes the map client's shapes from
 * `@mountaya/elements/map-client` and the label languages from `@mountaya/elements/i18n`, the
 * renderer-free entries that publish them.
 *
 * An entry that reaches the renderer and is on no list fails, with the path it took. A listed
 * entry that reaches nothing, or that names no entry a manifest publishes, fails as stale. Both
 * counts are printed on every run.
 *
 * ## What it does not check
 *
 * - The JavaScript, which `packages/elements/src/boundary.test.ts` and
 *   `packages/elements/src/optionalPeers.test.ts` walk.
 * - Reference directives in general, which `tarball.test.mjs` refuses in every shipped
 *   declaration. A `types` reference to a renderer package is a reach here as well.
 * - Anything inside a package this walk stops at, since a path ends at the first bare specifier
 *   that is not ours.
 *
 * Runs from the root suite, after the builds, because it reads `dist`: an entry whose declaration
 * file is missing fails as unbuilt rather than passing as empty.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGES = join(ROOT, "packages");

/** Every workspace package, by name, read from disk so a new directory is governed without an edit. */
const PACKAGES_BY_NAME = new Map(
  readdirSync(PACKAGES, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(join(PACKAGES, entry.name, "package.json")),
    )
    .map((entry) => {
      const dir = join(PACKAGES, entry.name);
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

      return [manifest.name, { dir, manifest }];
    }),
);

/** The package that brings the renderer, and whose optional peers define it. */
const ELEMENTS = "@mountaya/elements";

/** The package name a bare specifier resolves under, keeping the scope when there is one. */
const packageNameOf = (specifier) => {
  const segments = specifier.split("/");

  return specifier.startsWith("@") ? segments.slice(0, 2).join("/") : (segments[0] ?? specifier);
};

/** The renderer: every optional peer of `@mountaya/elements` that is not one of ours. */
const RENDERER_PACKAGES = new Set(
  Object.entries(PACKAGES_BY_NAME.get(ELEMENTS)?.manifest.peerDependenciesMeta ?? {})
    .filter(([name, meta]) => meta.optional === true && !name.startsWith("@mountaya/"))
    .map(([name]) => name),
);

/** Whether a bare specifier names the renderer. */
const namesRenderer = (specifier) =>
  RENDERER_PACKAGES.has(packageNameOf(specifier)) || specifier.startsWith("@maplibre/");

/**
 * The entries that construct or drive a map, keyed `"<package> <subpath>"` and valued by why.
 */
const DRAWS = {
  "@mountaya/elements .":
    "The root is the map: it constructs MountayaMap, publishes the maplibregl namespace and the " +
    "raw MapLibre instance behind it, so its declarations name the renderer by design.",
  "@mountaya/elements ./editor":
    "The editor's command surface against a live map: MapLibreClient takes and returns MapLibre " +
    "types, and its engines draw through terra-draw. It is the positive control this rule rests on.",
  "@mountaya/elements ./testing":
    "A double of MountayaMap built on MapLibre's own LngLat and Marker, which a stand-in has to " +
    "name to satisfy the interface it stands in for.",
  "@mountaya/elements ./video":
    "The recorder flies a live map and reads its camera, so its declarations name the renderer " +
    "the way the root's do.",
  "@mountaya/elements ./view":
    "The map client of a host that shows a map: MapLibreViewClient takes a MountayaMap and " +
    "drives it, so its declarations name the renderer the way the root's do.",
};

/**
 * The entries that are renderer-free at runtime and still name the renderer's types, keyed and
 * valued the same way. Permanent.
 */
const NAMES_RENDERER_TYPES = {
  "@mountaya/elements ./style":
    "The style builders return MapLibre's own specification objects (tileSourceSpec, " +
    "tileLayerSpec, the itinerary line family), and a structural copy of that specification " +
    "would be a second one to keep in step with the renderer's. The declarations of " +
    "@mountaya/studio name nothing from this entry: studio takes MapLanguage from " +
    "@mountaya/elements/i18n.",
};

/** The lists, by the name a failure reports them under. */
const LISTS = { DRAWS, NAMES_RENDERER_TYPES };

/** Whether a manifest names a renderer package among its dependencies or peers. */
const declaresRenderer = (manifest) =>
  [
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.peerDependencies ?? {}),
  ].some(namesRenderer);

/**
 * The entries the walk judges: every module entry of a package that declares no renderer, and
 * every module entry of `@mountaya/elements`.
 */
const walkedEntries = () =>
  [...PACKAGES_BY_NAME]
    .filter(([name, { manifest }]) => name === ELEMENTS || !declaresRenderer(manifest))
    .flatMap(([name, { manifest }]) =>
      Object.keys(manifest.exports ?? {})
        .filter(isModuleSubpath)
        .map((subpath) => ({ key: `${name} ${subpath}`, name, subpath })),
    )
    .sort((a, b) => (a.key < b.key ? -1 : 1));

/** Every `types` target under one export node, by the condition that leads to it. */
const typesTargets = (node) => {
  if (typeof node !== "object" || node === null) {
    return {};
  }

  const found = {};
  for (const condition of ["import", "require"]) {
    const branch = node[condition];
    if (typeof branch === "object" && branch !== null && typeof branch.types === "string") {
      found[condition] = branch.types;
    }
  }

  return found;
};

/** The condition a declaration file was resolved under: `require` for a `.d.cts`. */
const conditionOf = (file) => (file.endsWith(".d.cts") ? "require" : "import");

/**
 * The declaration file a `@mountaya/*` specifier resolves to, under one condition, or null when
 * no package or no entry answers to it.
 */
const resolvePackageSpecifier = (specifier, condition) => {
  const name = packageNameOf(specifier);
  const target = PACKAGES_BY_NAME.get(name);
  if (target === undefined) {
    return null;
  }

  const subpath = specifier === name ? "." : `./${specifier.slice(name.length + 1)}`;
  const types = typesTargets(target.manifest.exports?.[subpath])[condition];

  return types === undefined ? null : join(target.dir, types);
};

/** The declaration file a relative specifier names, or null when none exists. */
const resolveRelative = (from, specifier) => {
  const base = join(dirname(from), specifier);
  const candidates = [
    base.replace(/\.js$/, ".d.ts"),
    base.replace(/\.cjs$/, ".d.cts"),
    base.replace(/\.mjs$/, ".d.mts"),
    base,
    `${base}.d.ts`,
    join(base, "index.d.ts"),
  ];

  return (
    candidates.find((candidate) => /\.d\.[cm]?ts$/.test(candidate) && existsSync(candidate)) ?? null
  );
};

/**
 * Every specifier one declaration file reaches, in the order it states them: imports and
 * re-exports (a side-effect `import "x"` included), `import("x")` types, `import x = require("x")`,
 * and the file and types references at its top. Syntax only, so a specifier inside a comment or
 * a string is never read as an edge.
 */
const specifiersOf = (fileName, text) => {
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.ESNext, true);
  const found = [
    ...source.referencedFiles.map(({ fileName: path }) =>
      path.startsWith(".") ? path : `./${path}`,
    ),
    ...source.typeReferenceDirectives.map(({ fileName: name }) => name),
  ];

  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier.text);
    }

    if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal.text);
    }

    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      found.push(node.moduleReference.expression.text);
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/** A repository-relative, slash-separated path. */
const keyOf = (file) => relative(ROOT, file).split(sep).join("/");

/** Each declaration file's specifiers, parsed once for every walk that reads it. */
const parsed = new Map();
const edgesOf = (file) => {
  if (!parsed.has(file)) {
    parsed.set(file, specifiersOf(file, readFileSync(file, "utf8")));
  }

  return parsed.get(file);
};

/**
 * Walks the declaration graph from one file, breadth first, and answers the first path that
 * reaches the renderer (as the files it crossed, ending in the specifier that named it), the
 * specifiers no file answered to, and how many files it read.
 */
const walk = (start) => {
  const parent = new Map([[start, null]]);
  const queue = [start];
  const unresolved = [];
  const pathTo = (file) => {
    const path = [];
    for (let at = file; at !== null; at = parent.get(at) ?? null) {
      path.unshift(keyOf(at));
    }

    return path;
  };

  while (queue.length > 0) {
    const file = queue.shift();

    for (const specifier of edgesOf(file)) {
      if (specifier.startsWith(".")) {
        const next = resolveRelative(file, specifier);
        if (next === null) {
          unresolved.push(`${keyOf(file)} ${specifier}`);
        } else if (!parent.has(next)) {
          parent.set(next, file);
          queue.push(next);
        }

        continue;
      }

      if (namesRenderer(specifier)) {
        return { files: parent.size, reach: [...pathTo(file), specifier], unresolved };
      }

      if (specifier.startsWith("@mountaya/")) {
        const next = resolvePackageSpecifier(specifier, conditionOf(file));
        if (next === null || !existsSync(next)) {
          unresolved.push(`${keyOf(file)} ${specifier}`);
        } else if (!parent.has(next)) {
          parent.set(next, file);
          queue.push(next);
        }
      }
    }
  }

  return { files: parent.size, reach: null, unresolved };
};

/** One entry's verdict: the first reach over both of its declaration files, and what it read. */
const judge = ({ key, name, subpath }) => {
  const targets = typesTargets(PACKAGES_BY_NAME.get(name)?.manifest.exports?.[subpath]);
  const starts = Object.values(targets).map((types) => join(PACKAGES_BY_NAME.get(name).dir, types));
  const missing = starts.filter((file) => !existsSync(file)).map(keyOf);
  const walks = starts.filter((file) => existsSync(file)).map(walk);

  return {
    files: walks.reduce((total, { files }) => total + files, 0),
    key,
    missing,
    reach: walks.find(({ reach }) => reach !== null)?.reach ?? null,
    starts: starts.length,
    unresolved: walks.flatMap(({ unresolved }) => unresolved),
  };
};

/** The tree's verdicts, computed once: every test over the real build reads the same walk. */
let judged = null;
const verdicts = () => {
  if (judged === null) {
    judged = walkedEntries().map(judge);
  }

  return judged;
};

/** Whether a list names an entry. */
const listed = (key) => Object.values(LISTS).some((list) => key in list);

/**
 * How long the walk over every build may take. It parses each declaration file the builds wrote
 * once; the ceiling catches a walk that never terminates, not one running slowly under load.
 */
const WALK_TIMEOUT_MS = 60_000;

describe("the declaration reader", () => {
  it("reads every way a declaration file names another module", () => {
    const text = [
      '/// <reference path="./globals.d.ts" />',
      '/// <reference types="maplibre-gl" />',
      "import { A as B } from '../types-AbCd1234.js';",
      "import 'maplibre-gl';",
      "export { C } from './chunk-EfGh5678.js';",
      "export * from '@mountaya/elements/geo';",
      'export type Raw = import("maplibre-gl").Map;',
      'import legacy = require("terra-draw");',
      "export {};",
    ].join("\n");

    expect(specifiersOf("probe.d.ts", text)).toEqual([
      "./globals.d.ts",
      "maplibre-gl",
      "../types-AbCd1234.js",
      "maplibre-gl",
      "./chunk-EfGh5678.js",
      "@mountaya/elements/geo",
      "maplibre-gl",
      "terra-draw",
    ]);
  });

  it("reads nothing a comment or a string only mentions", () => {
    const text = [
      "/**",
      ' * Built from `import("maplibre-gl").Map`, the way `import "maplibre-gl"` would.',
      " */",
      "export declare const note = \"from 'maplibre-gl'\";",
      "// import 'terra-draw';",
      "export {};",
    ].join("\n");

    expect(specifiersOf("probe.d.ts", text)).toEqual([]);
  });

  it("derives the renderer from the optional peers of @mountaya/elements", () => {
    // The derivation's control: an empty set would make every walk clean.
    for (const name of ["maplibre-gl", "mediabunny", "terra-draw"]) {
      expect(RENDERER_PACKAGES.has(name), `${name} is a renderer package`).toBe(true);
    }

    expect(namesRenderer("@maplibre/maplibre-gl-style-spec")).toBe(true);
    expect(namesRenderer("maplibre-gl/dist/maplibre-gl-csp")).toBe(true);
    expect(namesRenderer("@mountaya/client")).toBe(false);
    expect(namesRenderer("geojson")).toBe(false);
  });

  it("resolves a @mountaya specifier through that package's exports, per module system", () => {
    expect(keyOf(resolvePackageSpecifier("@mountaya/elements/editor", "import"))).toBe(
      "packages/elements/dist/editor/index.d.ts",
    );
    expect(keyOf(resolvePackageSpecifier("@mountaya/elements/editor", "require"))).toBe(
      "packages/elements/dist/editor/index.d.cts",
    );
    expect(keyOf(resolvePackageSpecifier("@mountaya/client", "import"))).toBe(
      "packages/client/dist/index.d.ts",
    );
    // Assembled from parts, because `entry-point-names.test.mjs` holds every specifier this
    // repository writes down to one that resolves, and these two are written to resolve to none.
    const scope = "@mountaya/";
    expect(resolvePackageSpecifier(`${scope}elements/no-such-entry`, "import")).toBe(null);
    expect(resolvePackageSpecifier(`${scope}no-such-package`, "import")).toBe(null);
  });
});

describe("the renderer-free declarations", () => {
  it(
    "walks every entry it judges, from a build that exists",
    () => {
      const judgedEntries = verdicts();

      // Positive controls. A derivation that found nothing, or a walk that read nothing, reports a
      // clean tree in a clean tree's words.
      expect(judgedEntries.length, "the walk found almost no entries").toBeGreaterThan(20);
      expect(
        judgedEntries.map(({ key }) => key),
        "the walk misses the packages it exists for",
      ).toEqual(expect.arrayContaining([`${ELEMENTS} ./geo`, "@mountaya/studio ."]));
      expect(
        judgedEntries.reduce((total, { files }) => total + files, 0),
        "the walk read no file past the entries' own, so it followed no edge into a chunk",
      ).toBeGreaterThan(judgedEntries.reduce((total, { starts }) => total + starts, 0));

      expect(
        judgedEntries.filter(({ starts }) => starts === 0).map(({ key }) => key),
        "these entries publish no types target under import or require, so the walk has nothing " +
          "to read. Name the .d.ts and .d.cts each module system resolves",
      ).toEqual([]);
      expect(
        judgedEntries.flatMap(({ missing }) => missing),
        "these declaration files are missing: run the builds first, since the walk reads dist",
      ).toEqual([]);
      expect(
        judgedEntries.flatMap(({ unresolved }) => unresolved),
        "these specifiers resolve to no file, so the walk cannot see past them. A relative one " +
          "names a chunk the build did not write; a @mountaya one names an entry no manifest " +
          "publishes",
      ).toEqual([]);
    },
    WALK_TIMEOUT_MS,
  );

  it(
    "reaches the renderer only from an entry a list names",
    () => {
      const judgedEntries = verdicts();
      const reaching = judgedEntries.filter(({ reach }) => reach !== null);
      const counts = Object.entries(LISTS)
        .map(([name, list]) => `${name} ${reaching.filter(({ key }) => key in list).length}`)
        .join(", ");

      // Printed before the assertions, so a list that grows is something a reader SEES on a red
      // run as well as a green one.
      console.log(
        `declaration-graph: ${judgedEntries.length} checked, ` +
          `${reaching.filter(({ key }) => listed(key)).length} exempt (${counts})`,
      );

      expect(
        reaching
          .filter(({ key }) => !listed(key))
          .map(({ key, reach }) => `${key}: ${reach.join(" > ")}`),
        "these entries promise no renderer and their declarations reach one. Take the type from " +
          "a renderer-free home (a structural interface, or @mountaya/elements/map-client for " +
          "the map client's shapes) instead of from a module that imports the renderer",
      ).toEqual([]);
    },
    WALK_TIMEOUT_MS,
  );

  it(
    "keeps every list entry true: a real entry, reaching the renderer",
    () => {
      const judgedEntries = new Map(verdicts().map((verdict) => [verdict.key, verdict]));

      for (const [name, list] of Object.entries(LISTS)) {
        const stale = Object.keys(list)
          .filter((key) => judgedEntries.get(key)?.reach == null)
          .map(
            (key) => `${key} (${judgedEntries.has(key) ? "reaches no renderer" : "no such entry"})`,
          );

        expect(
          stale,
          `these ${name} entries describe no reach. An entry that stopped reaching the renderer ` +
            "belongs under the promise: delete it, and the list only shrinks",
        ).toEqual([]);
      }
    },
    WALK_TIMEOUT_MS,
  );
});

describe("the lists", () => {
  it("value every entry by a sentence of its own", () => {
    for (const [name, list] of Object.entries(LISTS)) {
      for (const [key, reason] of Object.entries(list)) {
        expect(key, `${name} ${key} is not keyed "<package> <subpath>"`).toMatch(
          /^@mountaya\/[a-z-]+ \.(?:\/[a-z-]+)*$/,
        );
        expect(
          reason.length,
          `${name} ${key} needs a reason, not a label: say why it reaches the renderer`,
        ).toBeGreaterThanOrEqual(30);
        expect(reason, `${name} ${key} is not a sentence`).toMatch(/\.$/);
      }
    }
  });

  it("give an entry one list", () => {
    const names = Object.values(LISTS).flatMap((list) => Object.keys(list));

    expect(
      names.filter((key, index) => names.indexOf(key) !== index),
      "an entry on two lists has two answers to why it reaches the renderer; keep the true one",
    ).toEqual([]);
  });
});
