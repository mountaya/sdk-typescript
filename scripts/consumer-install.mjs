#!/usr/bin/env node
/**
 * The packages, installed the way a consumer installs them, then built and type-checked there.
 *
 * Every other gate in this repository reads the packages from inside the workspace, where npm
 * links each one to its neighbour, hoists every peer any of them names, and compiles with
 * `skipLibCheck` on. A consumer has none of that. They type the install line a README gives,
 * npm fetches what the manifests declare and nothing else, and their bundler and their compiler
 * meet the published build. A peer the workspace hoists and a manifest forgets, a declaration
 * that names a package nobody installed, an optional member a strict project cannot forward: each
 * is green here and red there.
 *
 * ## What a leg is
 *
 * A leg is one consumer. It starts from a scaffold under `tests/install/`, which is the
 * application before the SDK is installed: the manifest and the compiler configuration a
 * bundler's own scaffold writes, and a manifest that holds no `@mountaya/*` name. The Next
 * scaffold also holds one route of its own, which mounts a fly-through from
 * `@mountaya/elements/video`, so both Next legs build the video entry with the muxer and the
 * editor's peers absent. The runner copies the scaffold into a clean directory under the system's
 * temporary directory, outside every workspace, then:
 *
 * 1. **Packs** the packages with `npm pack`, from the build the tree holds. A pack runs no
 *    `prepublishOnly`, so `npm run test:install` builds first.
 * 2. **Installs** with one `npm install` whose arguments are the names on a package README's
 *    install line, read from the README and never retyped, each `@mountaya/*` name replaced by
 *    its tarball. Nothing `@mountaya/*` is installed from the registry, and the lockfile is read
 *    to prove it. A leg may add the optional peers its application imports (`extras`).
 * 3. **Builds** the application, which is an example copied at run time or a source the scaffold
 *    holds, with the consumer's own configuration: no `@mountaya/source` condition, so the
 *    bundler resolves the published build.
 * 4. **Type-checks** it with `skipLibCheck: false` and `exactOptionalPropertyTypes: true`,
 *    together with the probes of `tests/consumer/exact/`, which pass `undefined` to the optional
 *    members a consumer forwards. The optional-members gate compiles those probes against
 *    source, and a leg compiles them against the declarations a tarball ships. The configuration
 *    is the scaffold's, member for member: a build that wrote another member into it fails
 *    the leg before the check.
 *
 * A leg that installs maplibre-gl also holds it to the version the elements' published worker
 * was built from (the step `renderer`): the install line names the renderer at that version, and
 * `scripts/release-preflight.mjs` refuses a line that names another, so a leg that installs
 * another is a line or a registry that moved. A leg that names `bundleLacks` reads the
 * source maps of its build (the step `bundle`) and fails a module that comes from one of them.
 *
 * A Node leg adds one more step. It imports every entry it is given, once with `import` and once
 * with `require`, with no framework and no renderer installed, and type-checks each entry in a
 * program of its own. That is the install-level proof that a framework-free package needs
 * neither: an import scan reads specifiers, and only an install shows what resolves. A name two
 * entries of one package both publish is one object under either module system, and a copy
 * under `require` fails the package unless `COMMONJS_COPIES` states it.
 *
 * A leg that names `inferred` entry points adds another. For each, it writes the module a
 * library over the client writes, every bound method's answer handed on with no return type,
 * from the client the leg installed, and compiles it under `declaration: true`. A declaration
 * file names a type through a name an entry point publishes directly, and the build lays the
 * types out in files of its own naming, so only the tarball's declarations show whether each
 * answer has one. `tests/consumer/client/inferredAnswers.ts` writes the module, and the suite
 * beside it compiles the same text against source.
 *
 * A `strict` leg is laid out as a strict installer lays an application out, which is pnpm's
 * default: the root of `node_modules` holds the packages the application's manifest names and no
 * other, and each package's own dependencies stand beside it in a store. npm writes that layout
 * itself under `--install-strategy=linked`, so the leg types the same line with one flag more
 * and fetches no second installer. Under npm's default every dependency of every package is
 * hoisted to the root, where the application's compiler and its runtime resolve it as if the
 * application had named it. So a declaration that needs a type of a package's own dependency
 * (TS2883 on an inferred answer), and an import of a package no manifest declares, pass every
 * other leg and fail here. The step `layout` holds the install to the rule, since a flag npm
 * stopped answering would leave a hoisted leg under a strict name.
 *
 * ## The lists
 *
 * - `DECLARATION_NEEDS`: an entry whose declarations name something its own package does not
 *   bring. Held both ways: a need the list does not state fails, and a stated need the compiler
 *   does not report fails as stale.
 * - `THIRD_PARTY_DIAGNOSTICS`: a diagnostic inside another project's declarations, which the
 *   two compiler options surface and no change here repairs. A diagnostic in the application or
 *   in a `@mountaya/*` declaration is never on this list.
 * - `ABSENT_PEER_REFUSALS`: a build that refuses an optional peer the install line does not
 *   bring. The leg proves the refusal, installs the peer, and proves the build passes with it,
 *   so everything behind the refusal is still built.
 * - `COMMONJS_COPIES`: a package whose CommonJS entries each carry their own copy of what they
 *   share. A stated copy that the Node legs find shared fails as stale.
 *
 * Every entry is valued by a sentence, and an entry that describes nothing fails the run that
 * could have observed it.
 *
 * ## Where it runs
 *
 * `npm run test:install`, and a step of `npm run ci` after the examples are built, on the
 * ceiling Node. It is outside `verify` because it asks the npm registry for the third-party
 * packages a README names, on every run.
 * Those are installed at the version the registry serves, as a consumer's are, so a leg can
 * turn red on a release this repository did not make. That is the question the matrix asks.
 *
 * `scripts/consumer-install.test.mjs` is the offline half: it holds the legs' coverage in the
 * root suite, where no install runs.
 *
 * ## Options
 *
 *     node scripts/consumer-install.mjs [--leg <name>]... [--keep]
 *
 * `--leg` runs the named legs alone. An entry of `THIRD_PARTY_DIAGNOSTICS` is then never judged
 * stale, since the leg that observes it may be one the filter left out. An entry of the other
 * lists is observed by a leg it names or by a Node leg that checks its entry, and is judged
 * there under a filter as well. `--keep` leaves the directory in place after a run that passes.
 * A run that fails always keeps it and prints where it is.
 */

import { spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import process, { argv, env, execPath } from "node:process";
import { pathToFileURL } from "node:url";
import { stripVTControlCharacters } from "node:util";

import ts from "@typescript/typescript6";

import { isDirectRun } from "./lib/directRun.mjs";
import { isModuleSubpath } from "./lib/moduleSubpaths.mjs";

const ROOT = join(import.meta.dirname, "..");

/** The scope every package of this repository is published under. */
const SCOPE = "@mountaya/";

/** The scaffolds, from the repository root: one directory per application before the SDK. */
export const SCAFFOLDS = join("tests", "install");

/** The probes a leg compiles under the flag, from the repository root. */
export const PROBES = join("tests", "consumer", "exact");

/** The module that writes a library's unannotated answers, from the repository root. */
const INFERRED_ANSWERS = join("tests", "consumer", "client", "inferredAnswers.ts");

/** The client's admin unit, whose methods a leg's inferred answers hand on beside the client's. */
const ADMIN_UNIT = "@mountaya/client/admin";

/** The gate that holds which entries of `@mountaya/elements` draw, from the repository root. */
const DECLARATION_GRAPH = join("scripts", "declaration-graph.test.mjs");

/** The package that brings the renderer, and whose optional peers define it. */
const ELEMENTS = "@mountaya/elements";

/** What an entry's declarations can name beyond the package that ships them. */
export const CLIENT = "@mountaya/client";
export const DOM = "the DOM library";
export const GEOJSON = "the ambient GeoJSON namespace";

/**
 * The optional peers the editor's map client draws through. A leg that names them `absent`
 * builds an application that edits nothing, and proves it needs none of them.
 */
const EDITOR_PEERS = [
  "terra-draw",
  "terra-draw-maplibre-gl-adapter",
  "@maplibre/maplibre-gl-directions",
];

/** A leg, with every member a definition may leave out. */
const leg = (definition) => ({
  absent: [],
  allEntries: false,
  alone: [],
  bundleLacks: [],
  commands: [],
  entries: [],
  example: null,
  extras: [],
  inferred: [],
  lacks: [],
  probes: [],
  readmes: [],
  rendererFree: false,
  strict: false,
  ...definition,
});

/**
 * The matrix: one consumer per leg.
 *
 * - `scaffold` is the directory under `tests/install/` the leg starts from.
 * - `readmes` are the packages whose README install lines the leg types, and `alone` the packages
 *   it installs by tarball with no line, where the question is what one package needs.
 * - `extras` are the optional peers the application imports, which a README's table of optional
 *   peers gives and its install line leaves out.
 * - `example` is the directory under `examples/` the application is copied from, or null where
 *   the scaffold holds its source.
 * - `probes` are the modules of `tests/consumer/exact/` compiled with it.
 * - `allEntries` adds a module that imports every entry of every package the leg installs, so the
 *   compiler checks each one's declarations where every peer is present.
 * - `entries` are the packages whose entries a Node leg imports one by one, and `lacks` what that
 *   leg's programs have nothing to resolve against.
 * - `inferred` are the entry points that publish the client's class, whose every bound method the
 *   leg hands on with no return type in a module compiled under `declaration: true`.
 * - `absent` are the packages the install must not bring, and `rendererFree` adds every renderer
 *   package to them.
 * - `strict` lays the install out as a strict installer does: the root of `node_modules` holds
 *   what the application's manifest names, and a package's own dependencies stand beside it.
 * - `commands` build or run the application. `node` is this process's own binary, and any other
 *   name is a binary the leg installed.
 * - `bundleLacks` are the installed packages no module of the built application comes from,
 *   read off the source maps the build writes beside its output.
 * - `proves` is the claim a run prints above the leg. A leg `ABSENT_PEER_REFUSALS` names says so
 *   there, since its build passes only with the peers that entry installs, and the claim takes
 *   its stronger form back when the entry is deleted.
 */
export const LEGS = [
  leg({
    absent: ["react", "react-dom"],
    commands: [["node", "src/main.ts"]],
    entries: ["@mountaya/client", "@mountaya/elements", "@mountaya/studio"],
    example: "studio-node",
    inferred: ["@mountaya/client", "@mountaya/client/browser"],
    lacks: [DOM],
    name: "node",
    probes: ["client.ts", "client.generated.ts", "studio.ts"],
    proves:
      "A Node program takes the client, the studio and the renderer-free entries of the " +
      "elements with no framework and no renderer installed: each entry loads under import and " +
      "under require, and its declarations check. A module that hands on every answer of the " +
      "client with no return type emits its declarations.",
    readmes: ["@mountaya/client", "@mountaya/studio"],
    rendererFree: true,
    scaffold: "node",
  }),
  leg({
    absent: ["react", "react-dom"],
    commands: [["node", "src/main.ts"]],
    entries: ["@mountaya/client", "@mountaya/elements", "@mountaya/studio"],
    example: "studio-node",
    inferred: ["@mountaya/client", "@mountaya/client/browser"],
    lacks: [DOM],
    name: "node-strict",
    probes: ["client.ts", "client.generated.ts", "studio.ts"],
    proves:
      "The Node program again, laid out as a strict installer lays it: a package's own " +
      "dependencies stand beside it and never at the application's root. Each entry loads and " +
      "checks with nothing a manifest left undeclared, and every answer of the client handed on " +
      "with no return type has a name an entry point of the client publishes.",
    readmes: ["@mountaya/client", "@mountaya/studio"],
    rendererFree: true,
    scaffold: "node",
    strict: true,
  }),
  leg({
    absent: ["react", "react-dom", CLIENT],
    alone: [ELEMENTS],
    entries: [ELEMENTS],
    lacks: [CLIENT, DOM, GEOJSON],
    name: "node-elements",
    proves:
      "What the declarations of each renderer-free entry of the elements name beyond their own " +
      "package, with neither the client nor the DOM library installed to resolve it.",
    rendererFree: true,
    scaffold: "node",
  }),
  leg({
    absent: ["@googlemaps/js-api-loader"],
    commands: [["vite", "build"]],
    example: "elements-react-map",
    name: "vite-map",
    probes: ["clientReact.tsx", "elementsReact.tsx"],
    proves:
      "The map most consumers mount builds under Vite from the install lines of the bindings " +
      "it mounts, with the Street View loader absent.",
    readmes: ["@mountaya/elements-react", "@mountaya/client-react"],
    scaffold: "vite-react",
  }),
  leg({
    absent: ["react", "react-dom"],
    example: "client-node",
    name: "node-client",
    proves:
      "The client's own Node program type-checks against the client the README's install line " +
      "brings, with no bundler, no framework and no renderer installed.",
    readmes: ["@mountaya/client"],
    rendererFree: true,
    scaffold: "node",
  }),
  leg({
    commands: [["node", "src/sharedProvider.cjs"]],
    name: "node-commonjs",
    proves:
      "A CommonJS program requires the provider from one entry of the React elements and an " +
      "element from another, and the element renders in the language the provider states: " +
      "under require, two entries of one package share one copy of every module they reach.",
    readmes: ["@mountaya/elements-react"],
    scaffold: "commonjs",
  }),
  leg({
    allEntries: true,
    commands: [["vite", "build"]],
    example: "studio-vite",
    name: "vite-studio",
    probes: ["studioReact.tsx"],
    proves:
      "The assembled studio builds under Vite with its stylesheets, and the declarations " +
      "of every entry of every package check where every peer is installed.",
    readmes: ["@mountaya/studio-react"],
    scaffold: "vite-react",
  }),
  leg({
    commands: [["vite", "build"]],
    example: "studio-vite",
    name: "vite-studio-strict",
    probes: ["studioReact.tsx"],
    proves:
      "The assembled studio builds under Vite from its README's install line laid out as a " +
      "strict installer lays it, where the editor's peers stand beside the elements that " +
      "peer-depend on them and never at the application's root.",
    readmes: ["@mountaya/studio-react"],
    scaffold: "vite-react",
    strict: true,
  }),
  leg({
    bundleLacks: ["@mantine/", "maplibre-gl/"],
    commands: [["vite", "build", "--sourcemap"]],
    example: "studio-headless",
    name: "vite-headless",
    proves:
      "A segment list over the studio's headless entry builds under Vite from the studio's " +
      "install line, and no module of its bundle comes from Mantine or from the renderer.",
    readmes: ["@mountaya/studio-react"],
    scaffold: "vite-react",
  }),
  leg({
    absent: EDITOR_PEERS,
    commands: [["vite", "build"]],
    example: "elements-video",
    extras: ["mediabunny"],
    name: "vite-video",
    probes: ["elements.ts"],
    proves:
      "A fly-through builds under Vite outside the workspace from the install line and the " +
      "muxer, with the editor's peers absent.",
    readmes: [ELEMENTS],
    scaffold: "vite",
  }),
  leg({
    absent: ["@googlemaps/js-api-loader", "mediabunny", ...EDITOR_PEERS],
    commands: [["next", "build", "--webpack"]],
    example: "next-app",
    name: "next-webpack",
    probes: ["clientReact.tsx", "elementsReact.tsx"],
    proves:
      "A server component prefetches through the directive-free query entry and a client " +
      "component mounts the map, under Next.js with webpack, with the Street View loader absent. " +
      "The scaffold's own route mounts a fly-through from the video entry, with the muxer and " +
      "the editor's peers absent.",
    readmes: ["@mountaya/client-react", "@mountaya/elements-react"],
    scaffold: "next",
  }),
  leg({
    absent: ["@googlemaps/js-api-loader", "mediabunny", ...EDITOR_PEERS],
    commands: [["next", "build", "--turbopack"]],
    example: "next-app",
    name: "next-turbopack",
    probes: ["clientReact.tsx", "elementsReact.tsx"],
    proves:
      "A server component prefetches through the directive-free query entry and a client " +
      "component mounts the map, under Next.js with Turbopack, with the Street View loader " +
      "absent. The scaffold's own route mounts a fly-through from the video entry, with the " +
      "muxer and the editor's peers absent.",
    readmes: ["@mountaya/client-react", "@mountaya/elements-react"],
    scaffold: "next",
  }),
  leg({
    commands: [["node", "build.mjs"]],
    name: "esbuild",
    probes: ["elements.ts"],
    proves:
      "A bundler that resolves no asset builds a map by the README's remedy: the published " +
      "worker file served from the application's own address.",
    readmes: [ELEMENTS],
    scaffold: "esbuild",
  }),
];

/** Why most entries of the elements name the client: its types are the wire's. */
const takesWireTypes = (what) =>
  `Its declarations take ${what} from @mountaya/client, an optional peer of this package, so ` +
  "a consumer who checks them installs the client.";

/** Why an entry names the DOM library: one member of one interface. */
const REACHES_MARKER_OPTIONS =
  "Its declarations reach the map's shared types in @mountaya/elements, where the render member " +
  "of MarkerOptions returns HTMLElement, so a consumer who checks them names the DOM library.";

/**
 * The entries whose declarations name something their own package does not bring, keyed
 * `"<package> <subpath>"`.
 *
 * `needs` is what the compiler reports missing when the entry is checked alone: `CLIENT` where
 * `@mountaya/client` is not installed, `DOM` where the program names no DOM library, `GEOJSON`
 * where nothing in the program imports `geojson`, so the namespace `@types/geojson` declares
 * globally is not in scope. A leg observes the needs it `lacks` and no other.
 *
 * An entry leaves the list when its declarations take the type from a home the package itself
 * brings, and a need no leg observes fails as stale. The `CLIENT` needs are by design: the wire
 * types live in the client, an optional peer of the elements. The `DOM` needs follow the studio's
 * tool context to `MarkerOptions.render`, which returns an `HTMLElement`.
 */
export const DECLARATION_NEEDS = [
  {
    entry: "@mountaya/elements ./agent",
    needs: [CLIENT],
    reason: takesWireTypes("the agent's events, its transport and its tool manifest"),
  },
  {
    entry: "@mountaya/elements ./camera",
    needs: [CLIENT],
    reason: takesWireTypes("the itinerary and the route profile a camera plan reads"),
  },
  {
    entry: "@mountaya/elements ./collab",
    needs: [CLIENT],
    reason: takesWireTypes("the transport and the collaboration frames"),
  },
  {
    entry: "@mountaya/elements ./data",
    needs: [CLIENT],
    reason: takesWireTypes("the schema an itinerary is held in"),
  },
  {
    entry: "@mountaya/elements ./geo",
    needs: [CLIENT],
    reason: takesWireTypes("the boundaries a geometry is summarized into"),
  },
  {
    entry: "@mountaya/elements ./i18n",
    needs: [CLIENT],
    reason: takesWireTypes("the locales a name is localized from"),
  },
  {
    entry: "@mountaya/elements ./i18n/fr",
    needs: [CLIENT],
    reason: takesWireTypes("the map languages the copy it annotates is keyed by"),
  },
  {
    entry: "@mountaya/elements ./layers",
    needs: [CLIENT],
    reason: takesWireTypes("the zone and the point of interest a layer draws"),
  },
  {
    entry: "@mountaya/elements ./map-client",
    needs: [CLIENT, DOM],
    reason:
      `${takesWireTypes("the tile and Data API shapes a map client is commanded with")} ` +
      REACHES_MARKER_OPTIONS,
  },
  {
    entry: "@mountaya/elements ./navigation",
    needs: [CLIENT],
    reason: takesWireTypes("the maneuver and the steps of each surface a route is read from"),
  },
  {
    entry: "@mountaya/elements ./profile",
    needs: [CLIENT],
    reason: takesWireTypes("the surface, way and difficulty types a profile is colored by"),
  },
  {
    entry: "@mountaya/elements ./seams",
    needs: [CLIENT],
    reason: takesWireTypes("the surface, way and difficulty types a segment route carries"),
  },
  {
    entry: "@mountaya/elements ./search",
    needs: [CLIENT],
    reason: takesWireTypes("the Data API's search shapes"),
  },
  {
    entry: "@mountaya/elements ./units",
    needs: [CLIENT],
    reason:
      "Its preference choices name the label languages and the words a picker shows, whose " +
      "declarations `./i18n` publishes, and the format options `./camera` publishes, and both take " +
      "the Data API's vocabulary from @mountaya/client, an optional peer of this package, so a " +
      "consumer who checks them installs the client.",
  },
  {
    entry: "@mountaya/studio .",
    needs: [DOM],
    reason: REACHES_MARKER_OPTIONS,
  },
  {
    entry: "@mountaya/studio ./agent",
    needs: [DOM],
    reason: REACHES_MARKER_OPTIONS,
  },
  {
    entry: "@mountaya/studio ./engines",
    needs: [DOM],
    reason: REACHES_MARKER_OPTIONS,
  },
  {
    entry: "@mountaya/studio ./handlers",
    needs: [DOM],
    reason: REACHES_MARKER_OPTIONS,
  },
  {
    entry: "@mountaya/studio ./plugins",
    needs: [DOM],
    reason: REACHES_MARKER_OPTIONS,
  },
  {
    entry: "@mountaya/studio ./testing",
    needs: [DOM],
    reason: REACHES_MARKER_OPTIONS,
  },
];

/**
 * The diagnostics inside another project's declarations that a leg's type-check reports, keyed
 * by the package and the compiler's code.
 *
 * Each is upstream's to repair, and none is in a declaration this repository ships. A consumer
 * who compiles with `skipLibCheck` on, which a bundler's own scaffold writes, sees none of them.
 */
export const THIRD_PARTY_DIAGNOSTICS = [
  {
    code: "TS2834",
    package: "@maplibre/geojson-vt",
    reason:
      "Its declarations import their siblings with no file extension, which Node's own " +
      "resolution refuses in an ECMAScript module. The CommonJS leg resolves maplibre-gl's " +
      "types under nodenext through the declarations of the React elements, and meets it.",
  },
  {
    code: "TS2834",
    package: "@maplibre/vt-pbf",
    reason:
      "Its declarations import their siblings with no file extension, which Node's own " +
      "resolution refuses in an ECMAScript module. The CommonJS leg resolves maplibre-gl's " +
      "types under nodenext through the declarations of the React elements, and meets it.",
  },
  {
    code: "TS2307",
    package: "@maplibre/vt-pbf",
    reason:
      "Its declarations import @maplibre/geojson-vt, which its manifest does not declare. A " +
      "strict installer stands only declared dependencies beside it, so the strict studio leg, " +
      "which reaches maplibre-gl's types through the editor, cannot resolve that import.",
  },
  {
    code: "TS2320",
    package: "@mantine/core",
    reason:
      "Several Mantine components extend two interfaces that state the optional member " +
      "disabled with and without undefined, which exactOptionalPropertyTypes reads as two " +
      "types. Mantine is a dependency of @mountaya/studio-react, so the studio leg meets it.",
  },
  {
    code: "TS2552",
    package: "@mantine/hooks",
    reason:
      "Mantine's set hook names ReadonlySetLike, which the ES2025 collection library declares " +
      "and the ES2023 library every Vite scaffold here compiles with does not.",
  },
];

/**
 * The builds that refuse an optional peer the leg's install does not bring, keyed by the leg.
 *
 * The leg first proves the refusal: the command fails, and its output names one of `peers`.
 * Then it installs them and the command passes, so the rest of the application is still built.
 * An entry whose command passes without the peers fails as stale.
 */
export const ABSENT_PEER_REFUSALS = [];

/** Every list, by the name a count line and a failure report it under. */
const listSizes = () => ({
  ABSENT_PEER_REFUSALS: ABSENT_PEER_REFUSALS.length,
  DECLARATION_NEEDS: DECLARATION_NEEDS.length,
  THIRD_PARTY_DIAGNOSTICS: THIRD_PARTY_DIAGNOSTICS.length,
});

/** The house count line: what was checked, and how many list entries excuse something. */
export const countLine = (checked) => {
  const sizes = listSizes();
  const exempt = Object.values(sizes).reduce((total, size) => total + size, 0);
  const byList = Object.entries(sizes)
    .map(([name, size]) => `${name} ${size}`)
    .join(", ");

  return `consumer-install: ${checked} checked, ${exempt} exempt (${byList})`;
};

/**
 * Every workspace package of the repository at `root`, by published name, read from disk so a
 * new directory joins without an edit here.
 */
export const workspacePackages = (root = ROOT) =>
  new Map(
    readdirSync(join(root, "packages"), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() && existsSync(join(root, "packages", entry.name, "package.json")),
      )
      .map((entry) => {
        const directory = join(root, "packages", entry.name);
        const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
        const readme = join(directory, "README.md");

        return [
          manifest.name,
          { directory, manifest, readme: existsSync(readme) ? readFileSync(readme, "utf8") : "" },
        ];
      })
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );

/**
 * The words on a README's install line, each as typed, or undefined where it has none.
 *
 * The line is the FIRST fenced shell block that holds an `npm install`, which is the one a reader
 * runs: every README in the repository has exactly one, and a second would be a different
 * question (a variant, an optional extra) that no rule should average over. Its continuations
 * are joined first, since a long line is wrapped and a line-by-line read would orphan every
 * argument after the first, and every word that is not a flag is kept.
 *
 * `scripts/readme-install.test.mjs` holds each line to its manifest through this same function,
 * so what that gate proves about a line is true of what a leg types. That gate reads each word
 * as the package it names ({@link packageNamedBy}), and a leg hands npm the word whole, the
 * version a line gives it included.
 */
export const installLine = (markdown) => {
  const fences = [...markdown.matchAll(/```(?:bash|sh|shell)\n([\s\S]*?)```/g)].map(
    (match) => match[1] ?? "",
  );
  const block = fences.find((fence) => /^npm install /m.test(fence));

  if (block === undefined) {
    return undefined;
  }

  return block
    .replace(/\\\n/g, " ")
    .split("\n")
    .filter((line) => line.startsWith("npm install "))
    .flatMap((line) => line.slice("npm install ".length).trim().split(/\s+/))
    .filter((word) => word.length > 0 && !word.startsWith("-"));
};

/**
 * The package a word of an install line names: the word itself, or the part before the `@` that
 * opens a version (`maplibre-gl@6.14.0` names `maplibre-gl`). A scope's own `@` opens no version.
 */
export const packageNamedBy = (word) => {
  const at = word.indexOf("@", 1);

  return at === -1 ? word : word.slice(0, at);
};

/**
 * The words one leg's `npm install` is given, in the order it types them and each package once:
 * every word on the install line of each README it reads, then the packages it installs alone,
 * then its extras. A word keeps the version a line gives it, since npm is handed it whole; what
 * is compared with a manifest, a scaffold, a lockfile or a peer list is
 * {@link installedPackages}.
 *
 * @throws {Error} When a leg reads the README of a package that does not exist, or of one whose
 * README holds no install line, or when two words it reads name one package differently
 * (`maplibre-gl@6.14.0` on one line and a bare `maplibre-gl` on another).
 */
export const installNames = (definition, packages = workspacePackages()) => {
  const words = new Map();

  for (const word of installWords(definition, packages)) {
    const name = packageNamedBy(word);
    const earlier = words.get(name);

    if (earlier === undefined) {
      words.set(name, word);
    } else if (earlier !== word) {
      throw new Error(
        `consumer-install: the ${definition.name} leg reads ${name} as ${earlier} and as ` +
          `${word}. Write one word for it on every install line the leg reads`,
      );
    }
  }

  return [...words.values()];
};

/**
 * The packages one leg installs, in the order it types them: {@link installNames} with each word
 * read as the package it names.
 */
export const installedPackages = (definition, packages = workspacePackages()) =>
  installNames(definition, packages).map(packageNamedBy);

/** Every word a leg types, in order and with repeats. */
const installWords = (definition, packages) => {
  const fromReadmes = definition.readmes.flatMap((name) => {
    const names = installLine(packages.get(name)?.readme ?? "");

    if (names === undefined || names.length === 0) {
      throw new Error(
        `consumer-install: the ${definition.name} leg installs by the README of ${name}, which ` +
          "holds no fenced npm install line",
      );
    }

    return names;
  });

  return [...fromReadmes, ...definition.alone, ...definition.extras];
};

/**
 * The keys of two lists `scripts/declaration-graph.test.mjs` holds, read from its source: the
 * entries that draw, and the entries that are renderer-free at runtime and name the renderer's
 * types.
 *
 * Read by syntax, since a suite cannot be imported outside the runner that collects it. Keeping
 * a second copy here would be a list that goes stale in silence, and the gate that owns these
 * two already holds each entry to reaching the renderer.
 *
 * @throws {Error} When either list is missing or empty, which is a renamed list and never a
 * tree with no renderer.
 */
export const rendererLists = (root = ROOT) => {
  const path = join(root, DECLARATION_GRAPH);
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    false,
  );

  const keysOf = (name) => {
    const declaration = source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => [...statement.declarationList.declarations])
      .find((candidate) => ts.isIdentifier(candidate.name) && candidate.name.text === name);
    const initializer = declaration?.initializer;
    const keys =
      initializer !== undefined && ts.isObjectLiteralExpression(initializer)
        ? initializer.properties
            .map((property) => property.name)
            .filter((key) => key !== undefined && ts.isStringLiteral(key))
            .map((key) => key.text)
        : [];

    if (keys.length === 0) {
      throw new Error(
        `consumer-install: ${DECLARATION_GRAPH} declares no ${name} list this runner can read, ` +
          "so it cannot tell which entries of the elements draw",
      );
    }

    return new Set(keys);
  };

  return { draws: keysOf("DRAWS"), namesRendererTypes: keysOf("NAMES_RENDERER_TYPES") };
};

/** The package name a bare specifier resolves under, keeping the scope when there is one. */
const packageNameOf = (specifier) => {
  const segments = specifier.split("/");

  return specifier.startsWith("@") ? segments.slice(0, 2).join("/") : (segments[0] ?? specifier);
};

/**
 * The renderer: every optional peer of `@mountaya/elements` that is not one of ours, as
 * `scripts/declaration-graph.test.mjs` derives it.
 */
export const rendererPackages = (packages = workspacePackages()) =>
  Object.entries(packages.get(ELEMENTS)?.manifest.peerDependenciesMeta ?? {})
    .filter(([name, meta]) => meta.optional === true && !name.startsWith(SCOPE))
    .map(([name]) => name)
    .sort();

/** Every package a manifest depends on or peers with, optional peers included. */
const declaredBy = (manifest) => [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];

/**
 * The module entries of one package, each with what a Node leg may do with it.
 *
 * `loads` is false for an entry that draws, which needs the renderer to load at all. `typed` is
 * false for that entry and for one whose declarations name the renderer's types, since neither
 * checks where no renderer is installed.
 */
const entriesOfPackage = (name, packages, lists) =>
  Object.keys(packages.get(name)?.manifest.exports ?? {})
    .filter(isModuleSubpath)
    .map((subpath) => {
      const key = `${name} ${subpath}`;
      const loads = !lists.draws.has(key);

      return {
        key,
        loads,
        name,
        specifier: subpath === "." ? name : `${name}/${subpath.slice(2)}`,
        typed: loads && !lists.namesRendererTypes.has(key),
      };
    });

/** Every entry one Node leg is given, across the packages it names. */
export const entriesOf = (definition, packages = workspacePackages(), lists = rendererLists()) =>
  definition.entries.flatMap((name) => entriesOfPackage(name, packages, lists));

/**
 * The entries a leg must import for the promise to be held at install level: every module entry
 * of a package whose manifest names no framework and no renderer, and every entry of
 * `@mountaya/elements` that does not draw.
 */
export const frameworkFreeEntries = (packages = workspacePackages(), lists = rendererLists()) => {
  const renderer = new Set(rendererPackages(packages));
  const needsMore = (manifest) =>
    declaredBy(manifest).some(
      (name) => name === "react" || renderer.has(name) || name.startsWith("@maplibre/"),
    );

  return [...packages]
    .filter(([name, { manifest }]) => name === ELEMENTS || !needsMore(manifest))
    .flatMap(([name]) => entriesOfPackage(name, packages, lists))
    .filter(({ loads }) => loads)
    .map(({ key }) => key)
    .sort();
};

/** The framework-free entries no leg imports, by key. */
export const unimportedEntries = (
  legs = LEGS,
  packages = workspacePackages(),
  lists = rendererLists(),
) => {
  const imported = new Set(
    legs.flatMap((definition) =>
      entriesOf(definition, packages, lists)
        .filter(({ loads }) => loads)
        .map(({ key }) => key),
    ),
  );

  return frameworkFreeEntries(packages, lists).filter((key) => !imported.has(key));
};

/** The probes on disk, by file name. */
export const probeNames = (root = ROOT) =>
  readdirSync(join(root, PROBES))
    .filter((name) => /\.tsx?$/.test(name))
    .sort();

/** The probes no leg compiles, by file name. */
export const uncompiledProbes = (legs = LEGS, probes = probeNames()) => {
  const compiled = new Set(legs.flatMap((definition) => definition.probes));

  return probes.filter((name) => !compiled.has(name));
};

/**
 * The files of an example a leg leaves behind: what a run writes, and what binds the example to
 * this workspace. The scaffold supplies its own manifest and configuration in their place.
 */
const WORKSPACE_BOUND = [
  ".next",
  ".turbo",
  "dist",
  "next-env.d.ts",
  "node_modules",
  "package-lock.json",
  "package.json",
  "turbo.json",
  "vite.config.ts",
];

/** Whether a path inside an example, from the example's root, is one a leg leaves behind. */
export const isWorkspaceBound = (path) => {
  const [first = ""] = path.split(sep);

  return WORKSPACE_BOUND.includes(first) || /^tsconfig(?:\.[\w-]+)?\.json$/.test(first);
};

/**
 * The flags of every install: no script of a dependency runs, and npm reports the install alone.
 *
 * None puts the cache first. npm asks the registry which version a bare name resolves to, as it
 * does on a consumer's machine, and reads its cache for what it already holds. Under
 * `--prefer-offline` a warm cache would answer with the newest version it had seen, and a leg
 * would install a release the registry had since replaced.
 */
const NPM_FLAGS = ["--ignore-scripts", "--no-audit", "--no-fund", "--no-update-notifier"];

/** How much of a failed command's output a failure quotes, in lines. */
const OUTPUT_TAIL_LINES = 40;

/** What an unreachable registry prints, in npm's own words. */
const networkPattern = /ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EAI_AGAIN|ENOTCACHED/;

/** One line of the compiler's plain output: an optional position, a code and a message. */
const diagnosticPattern = /^(?:(.+?)\((\d+),(\d+)\): )?error (TS\d+): (.*)$/;

/** A global name the DOM library declares, at the start of a line of that library. */
const domDeclarationPattern =
  /^(?:interface|declare var|declare function|declare namespace|type)\s+([A-Za-z_$][\w$]*)/gm;

/**
 * The environment of every child process.
 *
 * Next.js is told to send no telemetry, here rather than by a file in the application, so no
 * leg can start it without the variable. Colour is off because output is captured and matched.
 */
const childEnvironment = () => {
  const { FORCE_COLOR: _forced, ...inherited } = env;

  return { ...inherited, NEXT_TELEMETRY_DISABLED: "1", NO_COLOR: "1" };
};

/** A captured output without the escape sequences a tool writes when it ignores `NO_COLOR`. */
const plain = (text) => stripVTControlCharacters(text);

/** The last lines of a command's output, indented under the failure that quotes them. */
const tailOf = (output) =>
  plain(output)
    .trimEnd()
    .split("\n")
    .slice(-OUTPUT_TAIL_LINES)
    .map((line) => `      ${line}`)
    .join("\n");

/** Runs one command to its end and resolves with its exit code and everything it printed. */
const run = (command, args, cwd) =>
  new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      env: childEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let output = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", (error) => {
      resolve({ code: 1, output: `${output}${error.message}`, stdout });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, output, stdout });
    });
  });

/** Runs one of a leg's commands: `node` is this process's binary, any other the leg's own. */
const runCommand = ([binary = "", ...args], directory) =>
  run(
    binary === "node" ? execPath : join(directory, "node_modules", ".bin", binary),
    args,
    directory,
  );

/** Maps every item through an asynchronous task, at most `limit` at a time, in order. */
const pooled = async (items, limit, task) => {
  const results = new Array(items.length);
  let next = 0;

  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await task(items[index], index);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));

  return results;
};

/** Every `exports` target that names a file, flattened out of the condition tree. */
const exportTargets = (node, into = []) => {
  if (typeof node === "string") {
    if (node.startsWith("./")) {
      into.push(node.slice(2));
    }

    return into;
  }

  for (const value of Object.values(node ?? {})) {
    exportTargets(value, into);
  }

  return into;
};

/**
 * Packs every package into `destination` and resolves with each tarball's path by package name.
 *
 * @throws {Error} When npm refuses, or when a tarball lacks a file its manifest's `exports`
 * names, which is a package nobody built.
 */
const pack = async (packages, destination) => {
  mkdirSync(destination, { recursive: true });

  const { code, output, stdout } = await run(
    "npm",
    [
      "pack",
      "--json",
      "--pack-destination",
      destination,
      ...[...packages.keys()].map((name) => `--workspace=${name}`),
    ],
    ROOT,
  );

  if (code !== 0) {
    throw new Error(`consumer-install: npm pack failed\n${tailOf(output)}`);
  }

  const tarballs = new Map();
  for (const packed of JSON.parse(stdout)) {
    const files = new Set(packed.files.map((file) => file.path));
    const missing = exportTargets(packages.get(packed.name)?.manifest.exports).filter(
      (target) => !files.has(target),
    );

    if (missing.length > 0) {
      throw new Error(
        `consumer-install: the tarball of ${packed.name} lacks ${missing.slice(0, 3).join(", ")}` +
          `${missing.length > 3 ? " and more" : ""}, which its exports name. A pack reads the ` +
          "build the tree holds: run `npm run build` first, or `npm run test:install`, which does",
      );
    }

    tarballs.set(packed.name, join(destination, packed.filename));
  }

  return tarballs;
};

/**
 * Lays one leg's application out in a clean directory: the example's sources, then the scaffold
 * over them, then the probes.
 */
const prepare = (definition, directory) => {
  const failures = [];
  mkdirSync(directory, { recursive: true });

  if (definition.example !== null) {
    const example = join(ROOT, "examples", definition.example);
    const sources = existsSync(example)
      ? readdirSync(example).filter((name) => !isWorkspaceBound(name) && name !== "README.md")
      : [];

    if (sources.length === 0) {
      failures.push(
        `examples/${definition.example} holds no source, so the leg has no application to build`,
      );
    } else {
      cpSync(example, directory, {
        filter: (source) => !isWorkspaceBound(relative(example, source)),
        recursive: true,
      });
    }
  }

  cpSync(join(ROOT, SCAFFOLDS, definition.scaffold), directory, { recursive: true });

  for (const probe of definition.probes) {
    mkdirSync(join(directory, "probes"), { recursive: true });
    cpSync(join(ROOT, PROBES, probe), join(directory, "probes", probe));
  }

  return failures;
};

/**
 * The flag that makes npm lay an install out strictly: each package in a store under
 * `node_modules/.store`, linked beside the packages that declare it, and the root holding the
 * application's own dependencies alone.
 */
const STRICT_LAYOUT_FLAG = "--install-strategy=linked";

/**
 * Installs one leg by its README lines, each `@mountaya/*` name replaced by its tarball. A
 * strict leg types the same line under {@link STRICT_LAYOUT_FLAG}.
 */
const install = async (definition, words, directory, tarballs) => {
  const { code, output } = await run(
    "npm",
    [
      "install",
      ...NPM_FLAGS,
      ...(definition.strict ? [STRICT_LAYOUT_FLAG] : []),
      ...words.map((word) => tarballs.get(word) ?? word),
    ],
    directory,
  );

  if (code === 0) {
    return [];
  }

  const unreachable = networkPattern.test(output)
    ? "\n      The npm registry did not answer and the cache does not hold every package. The " +
      "matrix installs the third-party packages a README names from the registry."
    : "";

  return [`npm install ${words.join(" ")} failed${unreachable}\n${tailOf(output)}`];
};

/**
 * A module that imports every module entry of the given packages, for the compiler alone: nothing
 * imports it, so no bundler reads it.
 */
const allEntriesModule = (names, packages, lists) => {
  const specifiers = names
    .filter((name) => packages.has(name))
    .flatMap((name) => entriesOfPackage(name, packages, lists))
    .map(({ specifier }) => specifier);

  return [
    ...specifiers.map((specifier, index) => `import * as entry${index} from "${specifier}";`),
    "",
    "/** Every entry, held as a value so each import stays in the program. */",
    `export const entries = [${specifiers.map((_, index) => `entry${index}`).join(", ")}];`,
    "",
  ].join("\n");
};

/** Every package a leg's lockfile records, with where npm resolved it from. */
const lockedPackages = (directory) => {
  const marker = "node_modules/";
  const lock = JSON.parse(readFileSync(join(directory, "package-lock.json"), "utf8"));

  return Object.entries(lock.packages ?? {})
    .filter(([path]) => path !== "")
    .map(([path, entry]) => ({
      name: path.slice(path.lastIndexOf(marker) + marker.length),
      resolved: entry.resolved ?? "",
      version: entry.version ?? "",
    }));
};

/**
 * Holds what an install landed to what the leg typed: every `@mountaya/*` package from a tarball,
 * exactly the ones on the line, and none of the packages the leg proves it needs nothing of.
 */
const checkInstalled = (definition, names, locked, packages) => {
  const failures = [];
  const ours = locked.filter(({ name }) => name.startsWith(SCOPE));

  const fromRegistry = ours.filter(({ resolved }) => !resolved.startsWith("file:"));
  if (fromRegistry.length > 0) {
    failures.push(
      `${fromRegistry.map(({ name }) => name).join(", ")} did not come from a tarball of this ` +
        "tree. A required peer the install line omits is fetched from the registry, so the leg " +
        "would be proving another build",
    );
  }

  const typed = names.filter((name) => name.startsWith(SCOPE)).sort();
  const landed = [...new Set(ours.map(({ name }) => name))].sort();
  if (typed.join() !== landed.join()) {
    failures.push(
      `the install line names ${typed.join(", ")} and npm installed ${landed.join(", ")}`,
    );
  }

  const refused = [
    ...definition.absent,
    ...(definition.rendererFree ? rendererPackages(packages) : []),
  ];
  const present = refused.filter((name) => locked.some((entry) => entry.name === name));
  if (present.length > 0) {
    failures.push(
      `${present.join(", ")} is installed, and the leg proves the packages on its line need ` +
        "none of it. A manifest declares it as a dependency or a required peer",
    );
  }

  return failures;
};

/** The module of `@mountaya/elements` that names the maplibre-gl its worker was built from. */
export const WORKER_VERSION_MODULE = join(
  "src",
  "compose",
  "rules",
  "maplibreWorkerVersion.gen.ts",
);

/** The version a worker version module states, or undefined where it states none. */
export const workerVersionOf = (source) =>
  /MAPLIBRE_WORKER_VERSION\s*=\s*"([^"]+)"/.exec(source)?.[1];

/**
 * Holds the maplibre-gl a leg installed to the one the elements' published worker was built
 * from, as failures.
 *
 * The README's install line names the renderer at the worker's version, and the elements compare
 * the renderer a consumer resolved with their worker on every first map and warn where the two
 * differ. Another version installed is a line that names another, or a peer of another package
 * that asked for one. An install that brings no maplibre-gl has nothing to compare.
 */
export const workerVersionFailures = (workerVersion, locked) =>
  [...new Set(locked.filter(({ name }) => name === "maplibre-gl").map(({ version }) => version))]
    .filter((version) => version !== workerVersion)
    .map(
      (version) =>
        `maplibre-gl ${version} is installed and ${ELEMENTS} publishes a worker built from ` +
        `${workerVersion}, so every first map warns that the two differ. Name ` +
        `maplibre-gl@${workerVersion} on the install line, or move the workspace's maplibre-gl ` +
        `to ${version}, build the worker again and name that version on every install line`,
    );

/** Every source map under a directory, at any depth. */
const sourceMapsUnder = (directory) =>
  existsSync(directory)
    ? readdirSync(directory, { recursive: true })
        .filter((path) => path.endsWith(".map"))
        .map((path) => join(directory, path))
    : [];

/**
 * The installed packages of `lacks` that a module of a bundle comes from, read off the `sources`
 * of its source maps, each with a module it brought. A list of maps with no source in it answers
 * as a failure of its own, since every package would then be absent from a bundle nobody read.
 */
export const bundledFrom = (sources, lacks) => {
  const marked = sources.map((source) => source.split(sep).join("/"));

  return lacks
    .map((name) => ({
      module: marked.find((source) => source.includes(`node_modules/${name}`)),
      name,
    }))
    .filter(({ module }) => module !== undefined);
};

/** The failures of the `bundle` step: what the built application's modules come from. */
const checkBundle = (definition, directory) => {
  const maps = sourceMapsUnder(join(directory, "dist"));
  const sources = maps.flatMap((path) => JSON.parse(readFileSync(path, "utf8")).sources ?? []);

  if (sources.length === 0) {
    return ["the build wrote no source map under dist, so nothing tells what its modules are"];
  }

  return bundledFrom(sources, definition.bundleLacks).map(
    ({ module, name }) => `the bundle holds a module of ${name}: ${module}`,
  );
};

/** The failures of the `renderer` step: the worker the leg installed against its maplibre-gl. */
const checkWorkerVersion = (directory, locked) => {
  const installed = createRequire(join(directory, "package.json"));
  let source;

  try {
    const root = join(installed.resolve(`${ELEMENTS}/package.json`), "..");
    source = readFileSync(join(root, WORKER_VERSION_MODULE), "utf8");
  } catch {
    return [
      `the leg installs maplibre-gl and its application resolves no ${WORKER_VERSION_MODULE} of ` +
        `${ELEMENTS}, so nothing tells the worker's version`,
    ];
  }

  const workerVersion = workerVersionOf(source);

  return workerVersion === undefined
    ? [`${WORKER_VERSION_MODULE} of ${ELEMENTS} states no MAPLIBRE_WORKER_VERSION`]
    : workerVersionFailures(workerVersion, locked);
};

/** The versions npm resolved for the third-party packages a leg installs, as one line. */
const resolvedVersions = (names, locked) =>
  names
    .filter((name) => !name.startsWith(SCOPE))
    .map((name) => `${name} ${locked.find((entry) => entry.name === name)?.version ?? "absent"}`)
    .join(", ");

/**
 * The packages that stand at the root of an application's `node_modules`, a scoped one by its
 * whole name. A name that starts with a full stop is a directory a tool keeps for itself (the
 * store, the linked binaries, npm's hidden lockfile) and is no package.
 */
const rootPackages = (directory) => {
  const root = join(directory, "node_modules");
  const visible = (path) => readdirSync(path).filter((name) => !name.startsWith("."));

  return visible(root)
    .flatMap((name) =>
      name.startsWith("@")
        ? visible(join(root, name)).map((scoped) => `${name}/${scoped}`)
        : [name],
    )
    .sort();
};

/**
 * The failures of a strict leg's `layout` step: what its install laid out, held to the rule a
 * strict installer follows.
 *
 * `declared` are the names the application's manifest holds once the install has written it,
 * `atRoot` the packages at the root of its `node_modules`, and `locked` every package the lock
 * records. A package at the root the manifest does not name fails it: that is a hoisted
 * dependency, which the application's compiler resolves as its own, and it is what the leg
 * exists to rule out. So does a lock that records nothing but what the manifest names: an
 * install with no dependency to place, where a strict layout and a hoisted one are the same
 * tree and the leg shows nothing.
 */
export const strictLayoutFailures = (declared, atRoot, locked) => {
  const failures = [];
  const hoisted = atRoot.filter((name) => !declared.includes(name));
  if (hoisted.length > 0) {
    // A hoisted install lists several, so the sentence is worded for a list and the names end it.
    failures.push(
      "these stand at the root of node_modules and the application's manifest names none of " +
        "them, so the install is hoisted and the leg proves what every other leg does. npm lays " +
        `a strict install out under ${STRICT_LAYOUT_FLAG}: read whether this npm still answers ` +
        `the flag. The packages: ${hoisted.join(", ")}`,
    );
  }

  if (locked.every((name) => declared.includes(name))) {
    failures.push(
      "every package the lock records is one the application's manifest names, so no package " +
        "of the leg has a dependency a strict layout would place beside it. Give the leg a " +
        "package that declares one",
    );
  }

  return failures;
};

/** The `layout` step of a strict leg, read from the directory its install wrote. */
const checkStrictLayout = (directory, locked) => {
  const manifest = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));

  return strictLayoutFailures(
    [...declaredBy(manifest), ...Object.keys(manifest.devDependencies ?? {})],
    rootPackages(directory),
    locked.map(({ name }) => name),
  );
};

/**
 * The module a Node leg runs: every entry that loads, imported and required, and every entry
 * that draws, asked for and expected to refuse. It prints one JSON document.
 */
const entriesModule = (entries) => {
  const loading = entries.filter(({ loads }) => loads);
  const drawing = entries.filter(({ loads }) => !loads);

  return [
    'import { createRequire } from "node:module";',
    "",
    ...loading.map(({ specifier }, index) => `import * as entry${index} from "${specifier}";`),
    "",
    "const require = createRequire(import.meta.url);",
    `const specifiers = ${JSON.stringify(loading.map(({ specifier }) => specifier))};`,
    `const imported = [${loading.map((_, index) => `entry${index}`).join(", ")}];`,
    "const required = specifiers.map((specifier) => require(specifier));",
    "",
    "const namesOf = (namespace) =>",
    '  Object.keys(namespace).filter((name) => name !== "default").sort();',
    "const isShared = (value) =>",
    '  value !== null && (typeof value === "function" || typeof value === "object");',
    "",
    "const refusals = {};",
    `for (const specifier of ${JSON.stringify(drawing.map(({ specifier }) => specifier))}) {`,
    "  refusals[specifier] = await import(specifier).then(",
    "    () => null,",
    "    (error) => String(error.message),",
    "  );",
    "}",
    "",
    "const pairs = [];",
    "for (let a = 0; a < specifiers.length; a += 1) {",
    "  for (let b = a + 1; b < specifiers.length; b += 1) {",
    "    const shared = namesOf(imported[a]).filter(",
    "      (name) => name in imported[b] && isShared(imported[a][name]),",
    "    );",
    "    const one = shared.filter((name) => imported[a][name] === imported[b][name]);",
    "    if (one.length > 0) {",
    "      pairs.push({",
    "        a: specifiers[a],",
    "        b: specifiers[b],",
    "        oneUnderImport: one.length,",
    "        twoUnderRequire: one.filter((name) => required[a][name] !== required[b][name]).length,",
    "      });",
    "    }",
    "  }",
    "}",
    "",
    "console.log(",
    "  JSON.stringify({",
    '    dom: ["window", "document"].filter((name) => name in globalThis),',
    "    names: specifiers.map((specifier, index) => ({",
    "      imported: namesOf(imported[index]),",
    "      required: namesOf(required[index]),",
    "      specifier,",
    "    })),",
    "    pairs,",
    "    refusals,",
    "  }),",
    ");",
    "",
  ].join("\n");
};

/**
 * The packages whose CommonJS entries each carry a copy of what they share, each valued by the
 * sentence that says why. An entry for a package whose entries share every object fails as
 * stale.
 */
export const COMMONJS_COPIES = {
  [CLIENT]:
    "Its build leaves the CommonJS half unsplit (packages/client/tsup.config.ts states it), so " +
    "under require the root and ./browser each carry their own error classes, and an error a " +
    "client of one entry throws is no instanceof the class the other publishes.",
};

/**
 * Judges the names two entries of one package both publish, from the pairs a Node leg's process
 * reports: how many names of each pair are one object under `import`, where the build splits
 * the shared code into a chunk, and how many of those are two under `require`.
 *
 * A name two entries share is one object under either module system, since a consumer who
 * requires both and finds two holds two of everything behind it: a provider one entry publishes
 * is not the context a component of the other reads, and a class one entry throws is no
 * `instanceof` the class the other publishes. A copy fails the package, unless
 * {@link COMMONJS_COPIES} states it, where it is a note. A leg that loads no pair of the
 * elements' entries with a name in common holds nothing here, and fails as well.
 */
export const checkSharedNames = (names, pairs, copies = COMMONJS_COPIES) => {
  const failures = [];
  const notes = [];
  const countsOf = (name) => {
    const own = pairs.filter(({ a, b }) => packageNameOf(a) === name && packageNameOf(b) === name);

    return {
      one: own.reduce((total, pair) => total + pair.oneUnderImport, 0),
      two: own.reduce((total, pair) => total + pair.twoUnderRequire, 0),
    };
  };

  for (const name of names) {
    const { one, two } = countsOf(name);
    const stated = name in copies;

    if (one === 0) {
      continue;
    }

    const counted = `${two} of ${one} names two entries of ${name} share are two objects under require`;

    if (two === 0 && stated) {
      failures.push(
        `two CommonJS entries of ${name} share every object they both publish, and ` +
          "COMMONJS_COPIES says each carries a copy. Delete the entry",
      );
    } else if (two > 0 && stated) {
      notes.push(counted);
    } else if (two > 0) {
      failures.push(
        `${counted}, so a consumer who requires both holds two of each. Split the CommonJS ` +
          "half of its build (`splitting: true` in its tsup.config.ts)",
      );
    }
  }

  if (names.includes(ELEMENTS) && countsOf(ELEMENTS).one === 0) {
    failures.push(
      `no two entries of ${ELEMENTS} this leg loads publish one name, so nothing here holds ` +
        "what a second CommonJS entry carries",
    );
  }

  return { failures, notes };
};

/**
 * Runs a Node leg's entries and holds what they report.
 *
 * - Every entry that loads does so under `import` and under `require`, and publishes the same
 *   names under both. A static import that resolves to nothing ends the process, and that output
 *   is the failure.
 * - Every entry that draws refuses to load and names a renderer package, which is the control:
 *   the leg can tell a package that is absent.
 * - A name two entries of one package both publish is counted under each module system, and
 *   `checkSharedNames` fails a package whose CommonJS entries carry a copy each, unless
 *   `COMMONJS_COPIES` states it.
 */
const runEntries = async (definition, directory, entries, packages, notes) => {
  const failures = [];
  mkdirSync(join(directory, "entries"), { recursive: true });
  writeFileSync(join(directory, "entries", "run.mjs"), entriesModule(entries));

  const { code, output, stdout } = await run(execPath, ["entries/run.mjs"], directory);
  if (code !== 0) {
    return [
      "an entry does not load with what the leg installed, under import or under require\n" +
        tailOf(output),
    ];
  }

  const report = JSON.parse(stdout);

  if (report.dom.length > 0) {
    failures.push(`the process defines ${report.dom.join(" and ")}, so this is not a Node leg`);
  }

  for (const { imported, required, specifier } of report.names) {
    if (imported.join() !== required.join()) {
      const only = (from, other) => from.filter((name) => !other.includes(name)).join(", ");
      failures.push(
        `${specifier} publishes different names to the two module systems: under import alone ` +
          `[${only(imported, required)}], under require alone [${only(required, imported)}]`,
      );
    }
  }

  const renderer = rendererPackages(packages);
  for (const [specifier, message] of Object.entries(report.refusals)) {
    if (message === null) {
      failures.push(
        `${specifier} loads with no renderer installed, and ${DECLARATION_GRAPH} lists it as an ` +
          "entry that draws. It belongs under the promise: take it off that list",
      );
    } else if (!renderer.some((name) => message.includes(name))) {
      failures.push(
        `${specifier} refuses to load for a reason other than the renderer: ${message}`,
      );
    }
  }

  const shared = checkSharedNames(definition.entries, report.pairs);
  notes.push(...shared.notes);

  return [...failures, ...shared.failures];
};

/** The compiler's diagnostics, parsed out of its plain output. */
const diagnosticsOf = (output) =>
  plain(output)
    .split("\n")
    .map((line) => diagnosticPattern.exec(line))
    .filter((match) => match !== null)
    .map(([, file, line, , code = "", message = ""]) => ({ code, file, line, message }));

/** Who a diagnostic belongs to: the application, one of this repository's packages, or another's. */
const ownerOf = (file) => {
  const marker = "node_modules/";
  const at = file === undefined ? -1 : file.lastIndexOf(marker);

  if (file === undefined || at === -1) {
    return { name: "the application", ours: true };
  }

  const name = packageNameOf(file.slice(at + marker.length));

  return { name, ours: name.startsWith(SCOPE) };
};

/** One diagnostic as a line of a failure. */
const lineOf = ({ code, file, line, message }) =>
  `      ${file === undefined ? "" : `${file}(${line}): `}${code}: ${message}`;

/**
 * Type-checks a leg's application with the compiler the leg installed, and judges each
 * diagnostic by where it is.
 *
 * One in the application or in a `@mountaya/*` declaration fails the leg. One in another
 * project's declarations fails it too unless `THIRD_PARTY_DIAGNOSTICS` names the package and the
 * code, and every entry that matched is recorded in `observed`.
 */
const typecheck = async (directory, observed) => {
  const { code, output } = await runCommand(
    ["tsc", "--noEmit", "--pretty", "false", "--project", "tsconfig.json"],
    directory,
  );
  const diagnostics = diagnosticsOf(output);

  if (code !== 0 && diagnostics.length === 0) {
    return [`the compiler failed without a diagnostic\n${tailOf(output)}`];
  }

  const failures = [];
  const ours = diagnostics.filter(({ file }) => ownerOf(file).ours);
  if (ours.length > 0) {
    failures.push(
      "the application does not type-check against the published declarations, under " +
        `skipLibCheck: false and exactOptionalPropertyTypes: true\n${ours.map(lineOf).join("\n")}`,
    );
  }

  const unlisted = [];
  for (const diagnostic of diagnostics.filter(({ file }) => !ownerOf(file).ours)) {
    const { name } = ownerOf(diagnostic.file);
    const listed = THIRD_PARTY_DIAGNOSTICS.find(
      (entry) => entry.package === name && entry.code === diagnostic.code,
    );

    if (listed === undefined) {
      unlisted.push(diagnostic);
    } else {
      observed.add(listed);
    }
  }

  if (unlisted.length > 0) {
    failures.push(
      "another project's declarations fail under the two options, and THIRD_PARTY_DIAGNOSTICS " +
        "names neither the package nor the code. Read whether a release of theirs or a " +
        `declaration of ours caused it\n${unlisted.slice(0, 10).map(lineOf).join("\n")}`,
    );
  }

  return failures;
};

/** The library names a scaffold's compiler configuration states. */
const librariesOf = (directory) => {
  const { config } = ts.readConfigFile(join(directory, "tsconfig.json"), ts.sys.readFile);

  return config?.compilerOptions?.lib ?? [];
};

/** Whether a library name is one of the DOM's. */
const isDomLibrary = (name) => /^dom(?:\.|$)/i.test(name);

/** What one diagnostic of an entry's own program says the entry needs, or null. */
const needOf = ({ code, message }, domNames) => {
  if ((code === "TS2307" || code === "TS2882") && message.includes(`'${CLIENT}`)) {
    return CLIENT;
  }

  const name = /^Cannot find name '([^']+)'/.exec(message)?.[1];
  if (name !== undefined && domNames.has(name)) {
    return DOM;
  }

  if (code === "TS2503" && message.includes("'GeoJSON'")) {
    return GEOJSON;
  }

  return null;
};

/**
 * Type-checks each entry of a Node leg in a program of its own, with no DOM library, and holds
 * what the compiler reports missing to `DECLARATION_NEEDS`.
 *
 * Each entry is read through both `types` targets its `exports` names: a module that imports it
 * and one that requires it. An entry on the list is expected to need exactly what the list
 * states and the leg lacks, and an entry off it to need nothing.
 */
const checkDeclarations = async (definition, directory, entries) => {
  const failures = [];
  const typed = entries.filter((entry) => entry.typed);
  const lib = librariesOf(directory).filter((name) => !isDomLibrary(name));
  // The DOM library's names come from the compiler API's own library files: TypeScript 7, which
  // the leg installs, carries its libraries inside the native compiler rather than beside it.
  const domNames = new Set(
    [
      ...readFileSync(join(dirname(ts.getDefaultLibFilePath({})), "lib.dom.d.ts"), "utf8").matchAll(
        domDeclarationPattern,
      ),
    ].map((match) => match[1]),
  );

  mkdirSync(join(directory, "entries"), { recursive: true });
  typed.forEach(({ specifier }, index) => {
    writeFileSync(
      join(directory, "entries", `entry${index}.ts`),
      `import * as entry from "${specifier}";\n\nexport { entry };\n`,
    );
    writeFileSync(
      join(directory, "entries", `entry${index}.cts`),
      `import entry = require("${specifier}");\n\nexport = entry;\n`,
    );
    writeFileSync(
      join(directory, "entries", `tsconfig.entry${index}.json`),
      JSON.stringify({
        compilerOptions: { lib },
        extends: "../tsconfig.json",
        files: [`entry${index}.ts`, `entry${index}.cts`],
        include: [],
      }),
    );
  });

  const results = await pooled(typed, Math.max(1, availableParallelism() - 1), (_, index) =>
    runCommand(
      ["tsc", "--noEmit", "--pretty", "false", "--project", `entries/tsconfig.entry${index}.json`],
      directory,
    ),
  );

  typed.forEach(({ key }, index) => {
    const { code, output } = results[index];
    const diagnostics = diagnosticsOf(output);
    const stated = DECLARATION_NEEDS.find((entry) => entry.entry === key)?.needs ?? [];
    const expected = stated.filter((need) => definition.lacks.includes(need)).sort();
    const observed = [...new Set(diagnostics.map((diagnostic) => needOf(diagnostic, domNames)))]
      .filter((need) => need !== null)
      .sort();
    const unexplained = diagnostics.filter((diagnostic) => needOf(diagnostic, domNames) === null);

    if (code !== 0 && diagnostics.length === 0) {
      failures.push(`${key}: the compiler failed without a diagnostic\n${tailOf(output)}`);
    }

    if (unexplained.length > 0) {
      failures.push(
        `${key}: its declarations do not check alone\n${unexplained.slice(0, 6).map(lineOf).join("\n")}`,
      );
    }

    const unstated = observed.filter((need) => !expected.includes(need));
    if (unstated.length > 0) {
      failures.push(
        `${key}: its declarations name ${unstated.join(" and ")}, which the package does not ` +
          "bring and DECLARATION_NEEDS does not state. Take the type from a home the package " +
          "brings",
      );
    }

    const stale = expected.filter((need) => !observed.includes(need));
    if (stale.length > 0) {
      failures.push(
        `${key}: DECLARATION_NEEDS states ${stale.join(" and ")}, and its declarations check ` +
          "without. Delete the need, since nothing in the leg's install needs it",
      );
    }
  });

  // The scaffold names the DOM library for the application's sake, and only while an entry the
  // application's packages publish needs it.
  const needsDom = typed.some(
    ({ key, name }) =>
      definition.readmes.includes(name) &&
      (DECLARATION_NEEDS.find((entry) => entry.entry === key)?.needs ?? []).includes(DOM),
  );
  if (
    definition.readmes.length > 0 &&
    definition.lacks.includes(DOM) &&
    !needsDom &&
    librariesOf(directory).some(isDomLibrary)
  ) {
    failures.push(
      `${SCAFFOLDS}/${definition.scaffold}/tsconfig.json names the DOM library, and no entry of ` +
        `${definition.readmes.join(" or ")} needs it. Delete it from the scaffold`,
    );
  }

  return failures;
};

/**
 * Runs a leg's commands, each to exit zero.
 *
 * A leg `ABSENT_PEER_REFUSALS` names is expected to refuse first: its last command fails and
 * names a peer, the leg installs the peers, and the command then passes.
 */
const runCommands = async (definition, directory, used) => {
  const failures = [];
  const refusal = ABSENT_PEER_REFUSALS.find((entry) => entry.leg === definition.name);

  for (const [index, command] of definition.commands.entries()) {
    const spelled = command.join(" ");
    const refuses = refusal !== undefined && index === definition.commands.length - 1;
    const first = await runCommand(command, directory);

    if (!refuses) {
      if (first.code !== 0) {
        failures.push(`\`${spelled}\` failed\n${tailOf(first.output)}`);
      }

      continue;
    }

    used.add(refusal);

    if (first.code === 0) {
      failures.push(
        `\`${spelled}\` passes without ${refusal.peers.join(", ")}, and ABSENT_PEER_REFUSALS ` +
          "says the build refuses. Delete the entry",
      );

      continue;
    }

    if (!refusal.peers.some((peer) => plain(first.output).includes(peer))) {
      failures.push(
        `\`${spelled}\` failed, and for a reason other than ${refusal.peers.join(", ")}\n` +
          tailOf(first.output),
      );

      continue;
    }

    const added = await run("npm", ["install", ...NPM_FLAGS, ...refusal.peers], directory);
    if (added.code !== 0) {
      failures.push(`npm install ${refusal.peers.join(" ")} failed\n${tailOf(added.output)}`);

      continue;
    }

    const second = await runCommand(command, directory);
    if (second.code !== 0) {
      failures.push(
        `\`${spelled}\` still fails with ${refusal.peers.join(", ")} installed\n` +
          tailOf(second.output),
      );
    }
  }

  return failures;
};

/**
 * The members a rewritten compiler configuration states differently from the scaffold's, each by
 * its path, or null where the texts are equal. An empty list is a file a tool wrote again with
 * the same members in another layout.
 */
export const configurationDrift = (stated, rewritten) => {
  if (stated === rewritten) {
    return null;
  }

  const membersOf = (text) => {
    const { compilerOptions = {}, ...rest } =
      ts.parseConfigFileTextToJson("tsconfig.json", text).config ?? {};

    return new Map([
      ...Object.entries(rest).map(([key, value]) => [key, JSON.stringify(value)]),
      ...Object.entries(compilerOptions).map(([key, value]) => [
        `compilerOptions.${key}`,
        JSON.stringify(value),
      ]),
    ]);
  };
  const before = membersOf(stated);
  const after = membersOf(rewritten);

  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((key) => before.get(key) !== after.get(key))
    .sort();
};

/**
 * Holds the compiler configuration a leg type-checks under to the scaffold's, member for member.
 *
 * A build tool may rewrite the file it finds: Next.js adds each option it wants and a project
 * lacks. The type-check that follows would then run under a configuration no file of this
 * repository states, and the options a reader sees in the scaffold would not be the ones the
 * leg proved anything under. So a scaffold states what its tool adds, and a rewrite fails here
 * by the members that differ. A file written again with the scaffold's members in another
 * layout passes: the type-check reads the members.
 */
export const configurationFailures = (scaffold, stated, rewritten) => {
  const drift = configurationDrift(stated, rewritten) ?? [];

  if (drift.length === 0) {
    return [];
  }

  return [
    `a command rewrote tsconfig.json (${drift.join(", ")}), so the type-check runs under a ` +
      `configuration ${scaffold} does not state. State in the scaffold what the tool adds`,
  ];
};

/**
 * Hands on every bound method of the client a leg installed, with no return type, and compiles
 * the modules under `declaration: true`, in a program of their own beside the application.
 *
 * The methods are read off a client built from the installed package, loaded as `require` loads
 * it, so each module follows the tarball and never a list, and so are the methods the admin unit
 * binds to that client, handed on through `new MountayaAdmin(client)`. A diagnostic there is the
 * compiler finding no name a declaration file can write for an answer (TS2883), and each fails the
 * leg.
 */
const checkInferredAnswers = async (definition, directory) => {
  const { boundMethodPaths, inferredAnswersModule } = await import(
    pathToFileURL(join(ROOT, INFERRED_ANSWERS)).href
  );
  const installed = createRequire(join(directory, "package.json"));
  const { MountayaAdmin } = installed(ADMIN_UNIT);

  mkdirSync(join(directory, "inferred"), { recursive: true });
  const files = definition.inferred.map((specifier, index) => {
    const { Mountaya } = installed(specifier);
    const client = new Mountaya({ credential: { publishableKey: "pk_consumer_install" } });

    writeFileSync(
      join(directory, "inferred", `answers${index}.ts`),
      inferredAnswersModule(
        specifier,
        [...boundMethodPaths(client), ...boundMethodPaths({ admin: new MountayaAdmin(client) })],
        ADMIN_UNIT,
      ),
    );

    return `answers${index}.ts`;
  });
  writeFileSync(
    join(directory, "inferred", "tsconfig.json"),
    JSON.stringify({
      compilerOptions: { declaration: true },
      extends: "../tsconfig.json",
      files,
      include: [],
    }),
  );

  const { code, output } = await runCommand(
    ["tsc", "--noEmit", "--pretty", "false", "--project", "inferred/tsconfig.json"],
    directory,
  );
  const diagnostics = diagnosticsOf(output);

  if (code !== 0 && diagnostics.length === 0) {
    return [`the compiler failed without a diagnostic\n${tailOf(output)}`];
  }

  return diagnostics.length === 0
    ? []
    : [
        "a module that hands on the client's answers with no return type does not emit its " +
          "declarations: an answer is published under no name of its own. Export its type by " +
          `name from ${definition.inferred.join(" and ")}\n${diagnostics.map(lineOf).join("\n")}`,
      ];
};

/** The failures of the `configuration` step: a leg's compiler configuration after its build. */
const checkConfiguration = (definition, directory) => {
  const scaffold = join(SCAFFOLDS, definition.scaffold, "tsconfig.json");

  return configurationFailures(
    scaffold,
    readFileSync(join(ROOT, scaffold), "utf8"),
    readFileSync(join(directory, "tsconfig.json"), "utf8"),
  );
};

/** A duration `performance.now()` measured, in whole seconds. */
const durationOf = (milliseconds) => `${Math.round(milliseconds / 1000)} s`;

/** Runs one leg end to end and resolves with its failures, its notes and how long it took. */
const runLeg = async (definition, context) => {
  const started = performance.now();
  const directory = join(context.workspace, definition.name);
  const notes = [];
  const failures = prepare(definition, directory);
  const step = async (label, task) => {
    const before = failures.length;
    const at = performance.now();
    failures.push(...(await task()));
    console.log(
      `  ${definition.name}: ${label} ${failures.length === before ? "ok" : "FAILED"} ` +
        `(${durationOf(performance.now() - at)})`,
    );

    return failures.length === before;
  };

  const finish = () => ({
    definition,
    failures,
    milliseconds: performance.now() - started,
    notes,
  });

  if (failures.length > 0) {
    return finish();
  }

  const words = installNames(definition, context.packages);
  const names = words.map(packageNamedBy);
  if (!(await step("install", () => install(definition, words, directory, context.tarballs)))) {
    return finish();
  }

  const locked = lockedPackages(directory);
  const versions = resolvedVersions(names, locked);
  if (versions.length > 0) {
    notes.push(`resolved ${versions}`);
  }

  await step("installed", async () => checkInstalled(definition, names, locked, context.packages));

  if (definition.strict) {
    await step("layout", async () => checkStrictLayout(directory, locked));
  }

  if (locked.some(({ name }) => name === "maplibre-gl")) {
    await step("renderer", async () => checkWorkerVersion(directory, locked));
  }

  if (definition.entries.length > 0) {
    const entries = entriesOf(definition, context.packages, context.lists);
    await step("entries", () =>
      runEntries(definition, directory, entries, context.packages, notes),
    );
    await step("declarations", () => checkDeclarations(definition, directory, entries));
  }

  if (definition.inferred.length > 0) {
    await step("inferred answers", () => checkInferredAnswers(definition, directory));
  }

  if (definition.commands.length > 0) {
    await step("build", () => runCommands(definition, directory, context.refusals));
    await step("configuration", async () => checkConfiguration(definition, directory));
  }

  if (definition.bundleLacks.length > 0) {
    await step("bundle", async () => checkBundle(definition, directory));
  }

  if (definition.allEntries) {
    mkdirSync(join(directory, "probes"), { recursive: true });
    writeFileSync(
      join(directory, "probes", "entries.ts"),
      allEntriesModule(names, context.packages, context.lists),
    );
  }

  if (existsSync(join(directory, "src")) || existsSync(join(directory, "probes"))) {
    await step("type-check", () => typecheck(directory, context.thirdParty));
  }

  return finish();
};

/** The legs a command line asks for, and whether the directory stays. */
const optionsOf = (args) => {
  const names = [];
  let keep = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === "--keep") {
      keep = true;
    } else if (arg === "--leg") {
      index += 1;
      names.push(args[index] ?? "");
    } else {
      throw new Error(`consumer-install: ${arg} is not an option. See this file's header`);
    }
  }

  const unknown = names.filter((name) => !LEGS.some((definition) => definition.name === name));
  if (unknown.length > 0) {
    throw new Error(
      `consumer-install: no leg is named ${unknown.join(", ")}. The legs are ` +
        LEGS.map((definition) => definition.name).join(", "),
    );
  }

  return {
    filtered: names.length > 0,
    keep,
    legs: LEGS.filter((definition) => names.length === 0 || names.includes(definition.name)),
  };
};

/** Runs the matrix and resolves with the process's exit code. */
const main = async (args) => {
  const started = performance.now();
  const { filtered, keep, legs } = optionsOf(args);
  const packages = workspacePackages();
  const lists = rendererLists();
  const workspace = mkdtempSync(join(realpathSync(tmpdir()), "mountaya-consumer-install-"));

  // A pack that fails leaves nothing worth reading, so its directory goes with it.
  const tarballs = await pack(packages, join(workspace, "tarballs")).catch((error) => {
    rmSync(workspace, { force: true, recursive: true });
    throw error;
  });
  const context = {
    lists,
    packages,
    refusals: new Set(),
    tarballs,
    thirdParty: new Set(),
    workspace,
  };

  console.log(`consumer-install: ${context.tarballs.size} tarballs in ${workspace}`);

  const results = [];
  for (const definition of legs) {
    console.log(`${definition.name}: ${definition.proves}`);
    results.push(
      await runLeg(definition, context).catch((error) => ({
        definition,
        failures: [`the leg stopped: ${error instanceof Error ? error.message : error}`],
        milliseconds: 0,
        notes: [],
      })),
    );
  }

  // A list entry no leg observed describes nothing. Judged on a whole run whose legs all passed:
  // a filtered run may have left out the leg that observes it, and a failed leg may have stopped
  // before it could.
  const passed = results.every(({ failures }) => failures.length === 0);
  const stale =
    filtered || !passed
      ? []
      : THIRD_PARTY_DIAGNOSTICS.filter((entry) => !context.thirdParty.has(entry)).map(
          (entry) =>
            `THIRD_PARTY_DIAGNOSTICS: no leg reports ${entry.code} in ${entry.package}. Delete ` +
            "the entry",
        );

  console.log("");
  for (const { definition, failures, milliseconds, notes } of results) {
    console.log(
      `${failures.length === 0 ? "ok    " : "FAILED"} ${definition.name} ` +
        `(${durationOf(milliseconds)})${notes.map((note) => `\n       ${note}`).join("")}`,
    );
    for (const failure of failures) {
      console.log(`    - ${failure}`);
    }
  }

  for (const entry of stale) {
    console.log(`FAILED ${entry}`);
  }

  for (const entry of [...context.refusals, ...context.thirdParty]) {
    console.log(`exempt ${entry.leg ?? `${entry.package} ${entry.code}`}: ${entry.reason}`);
  }

  const failed = results.filter(({ failures }) => failures.length > 0).length + stale.length;
  const checked = `${legs.length} ${legs.length === 1 ? "leg" : "legs"}`;
  console.log(`\n${countLine(checked)} in ${durationOf(performance.now() - started)}`);

  if (failed > 0) {
    console.log(`consumer-install: ${failed} failed. The applications are in ${workspace}`);

    return 1;
  }

  if (keep) {
    console.log(`consumer-install: kept ${workspace}`);
  } else {
    rmSync(workspace, { force: true, recursive: true });
  }

  return 0;
};

if (isDirectRun(import.meta.url)) {
  process.exitCode = await main(argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);

    return 1;
  });
}
