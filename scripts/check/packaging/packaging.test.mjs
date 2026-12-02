import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it, test } from "vite-plus/test";

import { LICENCE_FILES, LICENSE_FIELD } from "../../lib/licenceFiles.mjs";
import { moduleSubpathsOf } from "../../lib/moduleSubpaths.mjs";
import {
  composedSheets,
  expectedNoticeOf,
  NOTICE_FILE,
  noticeWriters,
  sheetMismatchOf,
  worksOf,
} from "../../pack/compose-styles.mjs";
import { PROGRAMS, TYPECHECK_SCRIPT, typecheckFaultOf } from "../../pack/typecheck.mjs";
import { ciTaskNodesOf, nodeFloorOf, nodePinOf } from "../ci.mjs";

/**
 * The packaging rules every published package here keeps, asserted once for all of them.
 *
 * `publint` and `are-the-types-wrong` cover this ground far more thoroughly and both run in the
 * release path. What is held here is the subset a formatter, a rename or a copy-paste can
 * silently break between releases: a key-sorting pass that reorders a package's export
 * conditions fails nothing until attw is run.
 *
 * It is ONE file rather than one per package for the reason `vendoring.test.mjs` states about
 * scripts: a rule shared by name across packages is either one file or a recorded decision. A
 * rule vendored into each package's `src` is one `vendoring.test.mjs` cannot see, since it walks
 * each package's own `scripts` directory, and it fails the way a vendored rule fails: not by
 * diverging, but by not being copied into the one package that needed it.
 *
 * Everything below is DERIVED from each manifest, so a new package is governed on the day its
 * directory exists rather than on the day somebody remembers. What cannot be derived (the
 * client having no peers at all, the elements redistributing a third party's stylesheet) stays
 * in that package's own `src/packaging.test.ts`, which holds only its exceptions.
 *
 * `boundary.test.ts` holds the shape of the dependency graph, which peers exist and which of
 * them are optional. What is held here is how the tarball RESOLVES.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * SOURCE_CONDITION resolves a package to its own `src`, and its scope is the decision.
 *
 * A workspace consuming these through a file: link would otherwise rebuild dist on every edit
 * before it could see one: the loop where a change appears not to have landed. That is worth an
 * export condition, and it must not be spelled `development`, the obvious name and the wrong
 * one. Vite carries `development|production` in its default conditions for BOTH graphs and
 * webpack keys the same pair off `mode`, so that spelling has every consumer's dev server
 * resolving raw TypeScript out of their own node_modules, with the build output bypassed and
 * dev running different bytes from their production build. A scoped condition nobody else sets
 * is the only one that stays ours to mean.
 */
const SOURCE_CONDITION = "@mountaya/source";

/**
 * The root manifest and the root licence texts: the one place the repository states its terms.
 *
 * Every package mirrors both, and the mirror is asserted rather than trusted (see the licence
 * rule below). `scripts/release/release.mjs` refuses a publish the root's terms cannot stand
 * behind; this is what stops the packages' copies from drifting away from them.
 */
const rootManifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const rootLicences = LICENCE_FILES.map((file) => ({
  file,
  text: readFileSync(join(ROOT, file), "utf8"),
}));

/** Every workspace package, read from disk so a new directory is governed without an edit here. */
const packages = readdirSync(join(ROOT, "packages"))
  .filter((name) => statSync(join(ROOT, "packages", name)).isDirectory())
  .map((name) => {
    const dir = join(ROOT, "packages", name);

    return { dir, manifest: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) };
  })
  .sort((a, b) => (a.manifest.name < b.manifest.name ? -1 : 1));

/** Every TypeScript source file under a directory, so a manifest claim can be read against it. */
const tsFilesUnder = (root) => {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    return [];
  }

  return readdirSync(root, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? tsFilesUnder(join(root, entry.name))
      : /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)
        ? [join(root, entry.name)]
        : [],
  );
};

test("the walk found the packages it is about to make claims over", () => {
  // Every describe below is generated from this list, so an empty or truncated walk would
  // produce a suite that passes by asserting nothing: the one failure a packaging gate cannot
  // afford, since its whole job is to be the thing that noticed.
  expect(packages.length).toBeGreaterThan(4);

  for (const { manifest } of packages) {
    expect(manifest.name).toMatch(/^@mountaya\//);
    expect(manifest.private, `${manifest.name} is private and would never be published`).toBe(
      undefined,
    );
  }
});

/**
 * noticeGapsOf lists what a package is missing of the notice its stylesheets owe, as sentences.
 *
 * A composed sheet that holds another project's rules redistributes them, and both licences in
 * play ask a redistribution to reproduce the project's notice. The sheet's banner points at
 * `THIRD-PARTY-NOTICES.txt`, so the package has the file, ships it, and keeps it current: the file
 * `scripts/pack/compose-styles.mjs --notice` writes states the installed version of each project,
 * and a bumped dependency is what makes a committed copy stale. A package whose notice another
 * script writes is held to naming each installed package instead, since that file covers more
 * than a stylesheet.
 *
 * It answers nothing for a package whose sheets hold this repository's rules alone.
 */
const noticeGapsOf = ({ dir, manifest }, table = composedSheets) => {
  const held = Object.keys(table[manifest.name] ?? {}).flatMap((sheet) =>
    worksOf(table, manifest.name, sheet),
  );

  if (held.length === 0) {
    return [];
  }

  const gaps = [];
  const file = join(dir, NOTICE_FILE);

  if (!(manifest.files ?? []).includes(NOTICE_FILE)) {
    gaps.push(`\`files\` does not name ${NOTICE_FILE}`);
  }

  if (!existsSync(file)) {
    return [...gaps, `no ${NOTICE_FILE} stands at the package's root`];
  }

  const notice = readFileSync(file, "utf8");

  if (manifest.name in noticeWriters) {
    const unnamed = [...new Set(held.flatMap(({ packages }) => packages))].filter(
      (installed) => !notice.includes(installed),
    );

    return unnamed.length === 0
      ? gaps
      : [...gaps, `${NOTICE_FILE} does not name ${unnamed.join(", ")}`];
  }

  return notice === expectedNoticeOf(dir, manifest.name, table)
    ? gaps
    : [
        ...gaps,
        `${NOTICE_FILE} is not what the sheets hold: write it with ` +
          "`node ../../scripts/pack/compose-styles.mjs --notice` in the package",
      ];
};

test("the notice rule reads a missing file, a missing `files` entry and a stale file", () => {
  // The rule's own controls, on the package whose notice another script writes and on its copies:
  // a rule that answered nothing for every package would pass over every package that owes one.
  const shipping = packages.find(({ manifest }) => manifest.name in noticeWriters);
  const composing = packages.find(({ manifest }) => manifest.name === "@mountaya/elements-react");
  const plain = packages.find(({ manifest }) => !(manifest.name in composedSheets));

  expect(noticeGapsOf(shipping)).toEqual([]);
  expect(noticeGapsOf(plain)).toEqual([]);
  expect(
    noticeGapsOf({ dir: shipping.dir, manifest: { ...shipping.manifest, files: ["dist"] } }),
  ).toEqual([`\`files\` does not name ${NOTICE_FILE}`]);
  // A directory with no notice in it, under the name of a package that owes one.
  expect(noticeGapsOf({ dir: plain.dir, manifest: shipping.manifest })).toEqual([
    `no ${NOTICE_FILE} stands at the package's root`,
  ]);
  // The notice of another package, where the script's own text is expected: the versions it
  // states may be right, and the title and the sheets it names are not.
  expect(
    noticeGapsOf({
      dir: shipping.dir,
      manifest: { ...composing.manifest, files: [NOTICE_FILE] },
    }),
  ).toEqual([
    `${NOTICE_FILE} is not what the sheets hold: write it with ` +
      "`node ../../scripts/pack/compose-styles.mjs --notice` in the package",
  ]);

  // A notice another script writes is read for each installed package the sheets hold.
  const silent = mkdtempSync(join(tmpdir(), "packaging-notice-"));

  try {
    writeFileSync(join(silent, NOTICE_FILE), "Third-party licences bundled here\n");

    expect(noticeGapsOf({ dir: silent, manifest: shipping.manifest })).toEqual([
      `${NOTICE_FILE} does not name maplibre-gl`,
    ]);
  } finally {
    rmSync(silent, { force: true, recursive: true });
  }
});

/** The formats one build configuration writes. */
const formatsOf = ({ format }) => [format].flat();

/** Whether one build configuration writes JavaScript, and not the declarations alone. */
const writesModules = ({ dts }) => dts?.emitDtsOnly !== true;

/** The JS entry points of one manifest: every subpath but `./package.json` and the stylesheets. */
const entryPointsOf = (manifest) => moduleSubpathsOf(manifest);

/**
 * entryFaultsOf lists what is wrong with the entries one build configuration states, as
 * sentences, or nothing.
 *
 * **A map and never a list.** A list is matched as globs, and what a glob answers is in the order
 * its directory reads finish, which is another order on every run. A bundler orders the modules
 * inside a shared chunk by its entry points, so two builds of one tree would hold the same modules
 * in two orders, and a compressor weighs an order: they would weigh differently at an entry, by more
 * than a budget clears that entry by. A map is handed to the bundler as it is written, and every
 * build of it is byte for byte the same.
 *
 * **Each key is the path the build writes.** A map names every output itself, where a list has
 * the bundler derive it, so a key is held to its source's path from `src` without the extension:
 * the file `exports` already names under `dist`.
 *
 * **The sources are the modules `exports` names.** An entry point published and never built is
 * a specifier that resolves to no file, and one built and never published is a file no
 * specifier reaches. `publint` reports the first after a build. This reports both before one.
 */
const entryFaultsOf = (entry, manifest) => {
  if (Array.isArray(entry) || typeof entry !== "object" || entry === null) {
    return [
      'the build\'s `entry` is not a map: write { "<path from src, no extension>": "<source>" }, ' +
        "since a list is globbed into another order on every run",
    ];
  }

  const faults = Object.entries(entry)
    .filter(([key, source]) => `src/${key}` !== String(source).replace(/\.tsx?$/, ""))
    .map(([key, source]) => `the entry "${key}" is not the path of ${source} from src`);

  const published = new Set(
    entryPointsOf(manifest).flatMap((subpath) =>
      leaves(manifest.exports[subpath])
        .filter(({ chain }) => chain.includes(SOURCE_CONDITION))
        .map(({ target }) => target.replace(/^\.\//, "")),
    ),
  );
  const built = new Set(Object.values(entry));

  return [
    ...faults,
    ...[...published]
      .filter((source) => !built.has(source))
      .map((source) => `${source} is published by \`exports\` and built by no entry`),
    ...[...built]
      .filter((source) => !published.has(source))
      .map((source) => `${source} is built and published by no entry of \`exports\``),
  ];
};

test("the entry rule reads a list, a key that is not its source's path, and an entry on one side alone", () => {
  const manifest = {
    exports: {
      ".": { [SOURCE_CONDITION]: "./src/index.ts", import: { default: "./dist/index.js" } },
      "./map": {
        [SOURCE_CONDITION]: "./src/map/index.tsx",
        import: { default: "./dist/map/index.js" },
      },
      "./package.json": "./package.json",
      "./styles.css": "./dist/styles.css",
    },
  };

  expect(
    entryFaultsOf({ index: "src/index.ts", "map/index": "src/map/index.tsx" }, manifest),
  ).toEqual([]);
  expect(entryFaultsOf(["src/index.ts", "src/map/index.tsx"], manifest)).toEqual([
    expect.stringContaining("is not a map"),
  ]);
  expect(entryFaultsOf(undefined, manifest)).toEqual([expect.stringContaining("is not a map")]);
  expect(entryFaultsOf({ index: "src/index.ts", map: "src/map/index.tsx" }, manifest)).toEqual([
    'the entry "map" is not the path of src/map/index.tsx from src',
  ]);
  expect(entryFaultsOf({ index: "src/index.ts" }, manifest)).toEqual([
    "src/map/index.tsx is published by `exports` and built by no entry",
  ]);
  expect(
    entryFaultsOf(
      {
        index: "src/index.ts",
        "map/index": "src/map/index.tsx",
        "video/index": "src/video/index.ts",
      },
      manifest,
    ),
  ).toEqual(["src/video/index.ts is built and published by no entry of `exports`"]);
});

/** The stylesheet subpaths of one manifest. */
const stylesheetsOf = (manifest) =>
  Object.keys(manifest.exports).filter((subpath) => subpath.endsWith(".css"));

/**
 * leaves lists every (condition chain, target) pair an exports map can resolve to.
 *
 * An `exports` value is a string or a nest of condition objects, so "which conditions reach this
 * file" is a path through a tree rather than a key lookup. Walking it is what lets a rule be
 * stated about ALL of them, including a subpath added later under conditions nobody enumerated.
 */
const leaves = (entry, chain = []) => {
  if (typeof entry === "string") {
    return [{ chain, target: entry }];
  }

  if (entry === null || typeof entry !== "object") {
    return [];
  }

  return Object.entries(entry).flatMap(([name, value]) => leaves(value, [...chain, name]));
};

/**
 * The runtime dependencies that must stay a RANGE, each with the reason it is not pinned.
 *
 * Everything a package resolves for itself is pinned exact, for the reasons the rule below
 * gives. These are the exceptions, and they share one property: the consumer almost certainly
 * has the same package installed, and the library reads a React context out of it. Two copies
 * of such a package do not fail loudly: a component renders against ITS copy's context and
 * silently falls back to the default theme, beside the consumer's provider that it never saw.
 *
 * A range is what lets npm dedupe the two into one. Pinning `@mantine/core` exact would mean a
 * consumer one patch release ahead gets a second Mantine nested under this package, and their
 * `MantineProvider` would stop reaching the rows they mounted, with nothing thrown anywhere.
 *
 * A React context is the commonest shape of that failure and not the only one. The map and
 * media engines below hold a registry instead (of codecs, of drawing modes, of the layers a
 * plugin owns on a map), and a second registry fails the same way: the half that registers
 * and the half that reads are different modules, so a container the encoder supports reads as
 * unsupported and a mode the engine knows reads as unknown.
 *
 * Those engines are also the class this package exists at the far end of. Each is an OPTIONAL
 * peer of `@mountaya/elements`, where it serves one entry and a consumer who imports none of
 * them installs none of them. `@mountaya/studio-react` publishes the ASSEMBLED studio, which
 * draws, snaps and records, so it reaches every one of those entries and declares each of them
 * outright. Optional there, required here, and `elements/src/optionalPeers.test.ts` holds which
 * entries make them required so the list cannot drift.
 *
 * An entry here is a decision. A caret in a `dependencies` block that is NOT listed here is a
 * mistake, and the rule below is what turns that into a failure rather than a shrug.
 */
const RANGED_DEPENDENCIES = {
  "@mantine/core":
    "The design system this package brings. It is a dependency rather than a peer " +
    "because `npm install @mantine/core` is not a step a consumer of an assembled studio " +
    "takes, and a RANGE rather than a pin because it carries MantineContext, so a second " +
    "copy would leave every published row reading a theme the consumer never configured.",
  "@mantine/hooks":
    "Installed and versioned in lockstep with @mantine/core, which imports it. Pinning one " +
    "and ranging the other is how a consumer ends up with a @mantine/core resolving a " +
    "@mantine/hooks from a different release line.",
  "@mantine/dates":
    "The calendar behind the studio's one date field, and ranged for the reason @mantine/core " +
    "is and then some: it READS Mantine's own theme context, so a pin that resolved a second " +
    "copy would resolve a second React with it, and `use(MantineThemeContext)` on a React " +
    "that never rendered the tree answers null, which throws inside the picker.",
  dayjs:
    "The date library @mantine/dates is built on, ranged in lockstep with it for the reason " +
    "@mantine/hooks is ranged with @mantine/core: pinning one and ranging the other is how a " +
    "consumer ends up with two release lines under one name.",
  "@mantine/dropzone":
    "The file drop the import surface is built on, and ranged for the reason @mantine/dates is: " +
    "it reads Mantine's own theme context, so a pin that resolved a second copy would resolve a " +
    "second React with it. Its stylesheet is the consumer's import, which is the contract " +
    "Mantine states for each of its extras.",
  "react-markdown":
    "The renderer behind the co-pilot's replies, which arrive as markdown. A dependency for " +
    "the reason Mantine is (a consumer of an assembled studio does not install the parser " +
    "its conversation is drawn with) and RANGED because it is an ordinary rendering library " +
    "a consumer may already have, where a pin would nest a second copy beside theirs.",
  "remark-gfm":
    "The GFM plugin, ranged in lockstep with react-markdown. Pinning the plugin and ranging " +
    "the renderer is how the plugin ends up registered on a processor nothing renders " +
    "through: tables and strikethrough come out as literal pipes and tildes, silently.",
  "@mantine/code-highlight":
    "The highlighter behind the embed wizard's snippet, ranged for the reason @mantine/dates " +
    "is: its provider reads Mantine's own theme context, so a pin that resolved a second copy " +
    "would resolve a second React with it and `useState` throws inside the provider. Its " +
    "stylesheet is the consumer's import, like every other Mantine extra here.",
  shiki:
    "The grammar engine @mantine/code-highlight drives, ranged in lockstep with it for the " +
    "reason remark-gfm is ranged with react-markdown: two copies are two grammar registries, " +
    "so the adapter registers `html` on one highlighter while the block renders through the " +
    "other and the snippet comes out unstyled, silently. Only its `core` entry is reached, " +
    "which is the whole point of the two entries below: the package root statically references " +
    "every grammar it ships, so importing it bundles a syntax definition for every language " +
    "shiki knows in order to colour one HTML fragment. It sits behind a dynamic import, so a " +
    "studio whose consumer never opens the wizard downloads none of it.",
  "@shikijs/engine-javascript":
    "The regex engine `createHighlighterCore` is handed, ranged in lockstep with shiki because " +
    "it is published from the same release train and an engine built against one core version " +
    "is handed to whichever core the graph resolved. The JavaScript engine rather than the " +
    "Oniguruma one, which fetches a WASM binary before it can tokenize anything.",
  "@shikijs/langs":
    "The grammars themselves, named one subpath at a time so a bundler can see that the rest " +
    "are unreachable, and ranged in lockstep with shiki for the reason the engine is: a " +
    "grammar registration is a value one core version accepts, and two release lines under " +
    "one name is how a registration lands on a registry that never reads it.",
  "@googlemaps/js-api-loader":
    "The Street View loader, ranged because it installs `google.maps.importLibrary` onto the " +
    "one `window`: two copies race to define it and the loser's probe answers against a " +
    "namespace it never configured. A dependency rather than the optional peer " +
    "@mountaya/elements-react has it as, because there Street View is one control among many " +
    "and here the two surfaces that name it ARE Street View. `@mountaya/elements-react` carries " +
    "the same range as a devDependency for its own suite, so the workspace resolves ONE copy " +
    "rather than a pinned one beside a ranged one, which is the failure this entry describes.",
  "terra-draw":
    "The drawing engine behind the segment editor. `@mountaya/elements` constructs one with " +
    "MODE INSTANCES (`new TerraDraw({ adapter, modes })`), so two copies put a mode built by " +
    "one module into an engine that keeps its registry in the other, and the editor comes up " +
    "with a drawing tool it refuses to enter. RANGED for that, and because the adapter beside " +
    "it must resolve the same copy to bind either of them to a map." +
    " The sibling that lists it as a devDependency for its own suite carries the SAME range, so " +
    "the workspace resolves one copy rather than a pinned one beside a ranged one, which is the " +
    "failure this entry describes.",
  "terra-draw-maplibre-gl-adapter":
    "What binds that engine to a MapLibre canvas, ranged in lockstep with it for the reason " +
    "remark-gfm is ranged with react-markdown, and then one of its own. It peers " +
    '`maplibre-gl: ">=4"`, so a pin here is how a consumer ends up with a second maplibre-gl ' +
    "beside the one the map draws through; `make acceptance-sdks` installs it deliberately and " +
    "counts the copies, which is the regression test for exactly that.",
  "@maplibre/maplibre-gl-directions":
    "The routing plugin the segment engine snaps a drawn line through. It is constructed " +
    "against the ONE maplibre-gl the studio draws with and registers its own sources and " +
    "layers on that instance, so a pinned copy that dragged a second maplibre-gl in would " +
    "leave the plugin managing layers on a map nobody is looking at." +
    " The sibling that lists it as a devDependency for its own suite carries the SAME range, so " +
    "the workspace resolves one copy rather than a pinned one beside a ranged one, which is the " +
    "failure this entry describes.",
  mediabunny:
    "The encoder the video wizard muxes through. It is an OPTIONAL peer of `@mountaya/elements`, " +
    "where it serves `./video` alone so a consumer drawing a route never resolves it, and a " +
    "real dependency HERE, because this package publishes the recorder, so a studio that omitted " +
    "it would not build at all. RANGED because it registers codec support per module instance: " +
    "two copies are two registries, so the recorder muxes through one while the format probe " +
    "answers from the other, and a container the encoder genuinely supports reads as unsupported.",
  zod:
    "The schema library every tool contract of `@mountaya/studio` is written in, and the one a " +
    "plugin writes its own tools' schemas in, with the consumer's copy. Ranged so an application " +
    "on a compatible zod 4 release installs one copy, which the studio then validates and " +
    "describes a plugin's tools with: a pin that missed the application's version would nest a " +
    "second copy beside theirs and ship zod twice.",
};

/**
 * The types packages a package takes as an OPTIONAL peer, each with the sentence saying why.
 *
 * A types package a published declaration names is a dependency, because the consumer's compiler
 * reads it whether or not they asked. One no declaration names while the shipped source still
 * does is the consumer's to install: only a program compiling that source under the
 * `@mountaya/source` condition reads it. So it is a peer, optional because nothing at runtime
 * reaches a types package, ranged like every third-party peer, and devDepended on exact for the
 * package's own suite, at a version inside that range.
 */
const OPTIONAL_TYPES_PEERS = {
  "@types/google.maps":
    "The Maps JavaScript API's global namespace, which the Street View loader's source names and " +
    "no emitted declaration does. The range starts at the first release carrying " +
    "StreetViewLibrary, which is @googlemaps/js-api-loader 2.x's own range, so the types that " +
    "loader brings satisfy it.",
};

/**
 * Whether an exact version lies inside a caret range, read as npm reads `^M.m.p` for a major above
 * zero: the same major, at or above the range's floor. Any other spelling answers false.
 */
const withinCaret = (version, range) => {
  const exact = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const caret = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range);

  if (exact === null || caret === null || caret[1] === "0") {
    return false;
  }

  const [at, floor] = [exact, caret].map((match) => match.slice(1).map(Number));

  return at[0] === floor[0] && (at[1] > floor[1] || (at[1] === floor[1] && at[2] >= floor[2]));
};

/** Matches the compound extension of a test file, `.test.tsx` and any sibling spelling. */
const TEST_SUFFIX = /(\.test\.[^.]+)$/;

/** Every `.test.<ext>` suffix a package's suite actually uses, read rather than listed. */
const testSuffixes = (dir) => {
  const found = new Set();

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      for (const suffix of testSuffixes(full)) {
        found.add(suffix);
      }

      continue;
    }

    const suffix = TEST_SUFFIX.exec(entry)?.[1];
    if (suffix !== undefined) {
      found.add(suffix);
    }
  }

  return found;
};

/**
 * The declaration file a legacy resolver must be pointed at for one entry point.
 *
 * Derived from where the entry's source lives rather than from the subpath's spelling, because
 * the two do not agree: `./browser` is one file (`src/browser.ts` → `dist/browser.d.ts`) and
 * `./events` is a directory (`src/events/index.ts` → `dist/events/index.d.ts`). A rule written
 * on the subpath alone gets one of those two wrong, and gets it wrong silently.
 */
const legacyTypesFor = (manifest, subpath) => {
  const source = manifest.exports[subpath][SOURCE_CONDITION];

  return source.replace(/^\.\/src\//, "./dist/").replace(/\.tsx?$/, ".d.ts");
};

/**
 * The Node floor `npm run ci` runs the suite on: the release the root manifest's `engines.node`
 * names, read by the same function `scripts/check/ci.mjs` reads it with, so the floor a run refuses
 * another Node by and the floor these claims hold every package to are one string.
 */
const rootNodeFloor = () => nodeFloorOf(rootManifest);

for (const { dir, manifest } of packages) {
  describe(`${manifest.name} packaging`, () => {
    const entryPoints = entryPointsOf(manifest);
    const conditions = (subpath) => manifest.exports[subpath];
    const buildConditions = (subpath) =>
      Object.entries(conditions(subpath)).filter(([name]) => name !== SOURCE_CONDITION);

    it("publishes at least one entry point", () => {
      // The floor under every loop below. A manifest whose `exports` lost its entries would
      // satisfy each of them by iterating nothing.
      expect(entryPoints.length).toBeGreaterThan(0);
      expect(entryPoints).toContain(".");
    });

    it("puts `types` before `default` in every export condition", () => {
      // Export conditions resolve in DECLARATION order, so `default` first means `types` is
      // never reached and every consumer silently loses type information. Alphabetical sorting
      // produces exactly that, because "default" sorts before "types".
      for (const subpath of entryPoints) {
        for (const [name, entry] of buildConditions(subpath)) {
          expect(Object.keys(entry), `${subpath} -> ${name}`).toEqual(["types", "default"]);
        }
      }
    });

    it("gives CJS its own .d.cts declarations", () => {
      // Under "type": "module" a single .d.ts is read as ESM even when resolving `require`, so
      // a CJS consumer gets types that masquerade as ESM. The .d.cts twin is the fix, and it
      // only exists because the build emits both.
      for (const subpath of entryPoints) {
        expect(conditions(subpath).require?.types, subpath).toMatch(/\.d\.cts$/);
        expect(conditions(subpath).import?.types, subpath).toMatch(/\.d\.ts$/);
      }
    });

    it("resolves to source only under the scoped condition, and to dist under every other", () => {
      // Declaration order is what makes source resolution work at all: the scoped condition has
      // to precede `import` and `require`, or nothing ever reaches it.
      for (const subpath of entryPoints) {
        expect(Object.keys(conditions(subpath))[0], subpath).toBe(SOURCE_CONDITION);
      }
    });

    it("lets no condition a third party sets resolve into src", () => {
      // The inverse of the rule above, and the one that catches a `development` spelling. Asked
      // of the WHOLE map rather than of the entry points, because a stylesheet subpath is a
      // conditions object too and resolves by the same rules.
      //
      // Every leaf is checked rather than a list of known-dangerous names: a condition this
      // file has never heard of is exactly the one a toolchain released after it will set.
      const reachable = leaves(manifest.exports);

      // A walk that found nothing would pass every assertion under it.
      expect(reachable.length).toBeGreaterThan(entryPoints.length);

      for (const { chain, target } of reachable) {
        if (chain.includes(SOURCE_CONDITION)) {
          continue;
        }

        expect(target, chain.join(" -> ")).not.toMatch(/^\.\/src\//);
      }

      // And the positive control: the scoped condition is reachable, and everything it reaches
      // IS source. A map that stopped naming it would satisfy the loop above by resolving
      // nothing to src at all.
      const fromSource = reachable.filter(({ chain }) => chain.includes(SOURCE_CONDITION));
      expect(fromSource.length).toBeGreaterThanOrEqual(entryPoints.length);

      for (const { chain, target } of fromSource) {
        expect(target, chain.join(" -> ")).toMatch(/^\.\/src\/.+\.(tsx?|css)$/);
      }
    });

    it("ships src alongside dist, excluding exactly the test files the suite has", () => {
      // The scoped condition resolves to ./src, so a tarball without it would leave this
      // workspace resolving to a file that is not there, and would strand the sourcemaps a
      // published build emits, which name these paths.
      //
      // The named files are the ones a consumer READS rather than runs. npm always ships README
      // and the licence texts whatever this array says; CHANGELOG is here because it does not,
      // and a package whose version history exists only on a repository is unreadable to anyone
      // consuming the tarball through a mirror or a vendored copy.
      //
      // The whole array is asserted, and the exclusions in the middle are DERIVED from the
      // suite on disk rather than listed. A package tested in both .ts and .tsx already needs
      // two globs, and a hand-written pair is tied to nothing: a suite that grew a third
      // spelling would ship inside the tarball with no gate to report it, because a fatter
      // tarball fails nothing anywhere. Deriving them makes both directions one assertion: a
      // missing exclusion and an exclusion with no file behind it are the same failure here.
      const suffixes = [...testSuffixes(join(dir, "src"))].sort();

      // The derivation's control: a walk that found nothing would expect no exclusions at all
      // and pass against a manifest that has them.
      expect(suffixes.length, `${manifest.name} has no test files`).toBeGreaterThan(0);

      const expected = [
        "dist",
        "src",
        ...suffixes.map((suffix) => `!src/**/*${suffix}`),
        "README.md",
        "CHANGELOG.md",
        ...LICENCE_FILES,
      ];

      // Anything after the licence texts is an extra notice a package ships because it
      // redistributes someone else's work. It is allowed, but only from a known set: an
      // unrecognised entry here is a directory somebody added to the tarball without saying why.
      const extras = manifest.files.slice(expected.length);

      expect(manifest.files.slice(0, expected.length), manifest.name).toEqual(expected);
      expect(
        extras.filter((entry) => entry !== NOTICE_FILE),
        manifest.name,
      ).toEqual([]);
    });

    it("has the files it promises a consumer will read", () => {
      // `files` is a PROMISE, and npm keeps it silently: a named path that does not exist is
      // omitted from the tarball without a warning. The rule above asserts the array's shape,
      // which is not the same question. A `CHANGELOG.md` listed and never written ships nothing,
      // and the only reader who would ever notice is one consuming the tarball through a mirror,
      // where there is no repository to fall back to.
      //
      // Only the literal paths are checked. `dist` is built rather than committed, and the
      // globs describe what to leave out.
      const promised = manifest.files.filter(
        (entry) => entry !== "dist" && entry !== "src" && !entry.startsWith("!"),
      );

      // The filter's control: a `files` array this walk read as empty would assert nothing.
      expect(promised.length, manifest.name).toBeGreaterThan(0);

      const missing = promised.filter((entry) => !existsSync(join(dir, entry)));

      expect(
        missing,
        `${manifest.name} promises these in \`files\` and does not have them`,
      ).toEqual([]);
    });

    it("declares every non-root subpath for legacy resolvers, and nothing else", () => {
      // node10 resolution ignores `exports` entirely, so without typesVersions a subpath entry
      // point resolves to nothing and the import fails to type-check, which is what `attw`
      // reports, and what `prepublishOnly` refuses to publish through.
      //
      // A package with one root entry needs no map: a legacy resolver reads the top-level
      // `types` field for it, and a map there would restate that field under a wildcard and
      // then need maintaining beside it. So the absence is asserted rather than skipped, and a
      // subpath added later fails here and says so.
      const subpaths = entryPoints.filter((entry) => entry !== ".");

      if (subpaths.length === 0) {
        expect("typesVersions" in manifest, manifest.name).toBe(false);
        expect(manifest.types).toMatch(/^\.\/dist\/.+\.d\.ts$/);

        return;
      }

      const declared = manifest.typesVersions["*"];

      for (const subpath of subpaths) {
        expect(declared[subpath.slice(2)], subpath).toEqual([legacyTypesFor(manifest, subpath)]);
      }

      // And nothing beyond them: a typesVersions key with no matching export advertises an
      // entry point only node10 consumers can reach.
      expect(Object.keys(declared).sort()).toEqual(subpaths.map((entry) => entry.slice(2)).sort());
    });

    it("names its entry fields inside dist", () => {
      // `main`, `module` and `types` are what a resolver predating `exports` reads, and they
      // are plain strings no condition guards: a value pointing into src would publish a
      // tarball whose legacy entry is TypeScript.
      for (const field of ["main", "module", "types"]) {
        expect(manifest[field], field).toMatch(/^\.\/dist\//);
      }
    });

    it("ships each stylesheet as its own subpath and marks it side-effectful", () => {
      // A CSS import has no binding for a bundler to trace, so without the sideEffects entry a
      // production build drops the file and the components render unstyled, which is not a
      // failure anyone sees in development, where nothing is tree-shaken.
      const stylesheets = stylesheetsOf(manifest);

      if (stylesheets.length === 0) {
        // A package with no stylesheet says so, rather than leaving the field off: `false` is
        // what lets a bundler drop an unused module, and an absent field means "assume every
        // module has side effects": the whole tree, kept.
        expect(manifest.sideEffects, manifest.name).toBe(false);

        return;
      }

      expect(manifest.sideEffects).toEqual(["*.css"]);

      for (const sheet of stylesheets) {
        const name = sheet.slice("./".length);

        // Every published sheet is GENERATED, so every one is a plain string pointing at dist, and
        // the missing `@mountaya/source` condition is the decision rather than the oversight it
        // resembles. The condition is safe only while a build step is a byte copy, and this one is
        // not: what ships is COMPOSED from every input `scripts/pack/compose-styles.mjs` lists for
        // the package (the renderer's sheet, the elements', Mantine's, the studio's), so
        // `src/styles.css` is one input among several, and resolving a workspace to it would style
        // this repository by bytes no consumer receives.
        expect(manifest.exports[sheet], sheet).toBe(`./dist/${name}`);

        // And the step that writes it. One script composes every package's sheets from one
        // table, because "the studio's rules come after the elements'" is a statement about two
        // packages and cannot be written in either one without the other agreeing by hand.
        expect(manifest.scripts.build, sheet).toContain("compose-styles.mjs");
      }
    });

    it("states its build's entries as a map, one for each module it exports", async () => {
      // The configuration as the build reads it, so an entry a config computes is judged by its value.
      const { default: config } = await import(join(dir, "vite.config.ts"));
      const builds = [config.pack].flat();

      // A package whose entries share no chunk is built as one configuration per entry, so what a
      // format holds is what all of its configurations hold together, each entry once.
      for (const [what, built] of [
        ["esm", builds.filter((build) => writesModules(build) && formatsOf(build).includes("esm"))],
        ["cjs", builds.filter((build) => writesModules(build) && formatsOf(build).includes("cjs"))],
        ["declarations", builds.filter((build) => build.dts !== false)],
      ]) {
        const names = built.flatMap(({ entry }) => Object.keys(entry ?? {}));
        // Two configurations write the declarations of a package built per entry, one per extension.
        const twins = what === "declarations" && built.length > 1 ? built.length : 1;

        expect(built.length, `${manifest.name} builds no ${what}`).toBeGreaterThan(0);
        expect(
          [...new Set(names)].filter(
            (name) => names.filter((other) => other === name).length !== twins,
          ),
          `${manifest.name}: these entries are built more or less than once as ${what}`,
        ).toEqual([]);
        expect(
          built.length === 1
            ? entryFaultsOf(built[0].entry, manifest)
            : [
                ...built
                  .filter(({ entry }) => Array.isArray(entry))
                  .map(() => "an entry is a list"),
                ...entryFaultsOf(Object.assign({}, ...built.map(({ entry }) => entry)), manifest),
              ],
          `${manifest.name}, ${what}`,
        ).toEqual([]);
      }
    });

    it("type-checks every configuration file at its root", () => {
      // A `*.config.ts` at a package's root is read by its tool and compiled by none: the bundler
      // and the test runner strip the types and run what is left, so an option a release renames or
      // retypes is passed on and ignored. The second program `typecheck` runs is the one that
      // names files outside `src`, so each configuration is held to its `include`.
      const configurations = readdirSync(dir).filter((name) => /\.config\.[cm]?ts$/.test(name));
      const project = ts.parseConfigFileTextToJson(
        "tsconfig.test.json",
        readFileSync(join(dir, "tsconfig.test.json"), "utf8"),
      );

      // The walk's control: every package here states its build and its suite in one file.
      expect(configurations, manifest.name).toContain("vite.config.ts");
      expect(project.error, manifest.name).toBeUndefined();
      // The second program is compiled by the runner, which names it.
      expect(PROGRAMS, manifest.name).toContain("tsconfig.test.json");
      expect(manifest.scripts.typecheck, manifest.name).toBe(TYPECHECK_SCRIPT);
      expect(
        configurations.filter((name) => !project.config.include.includes(name)),
        `${manifest.name}: these are in no \`include\` of tsconfig.test.json`,
      ).toEqual([]);
    });

    it("type-checks its two programs each to its end", () => {
      // `tsc --noEmit && tsc --noEmit -p tsconfig.test.json` ends at the first program that
      // fails, so one error in the source hides every error of the suites, and a checkout
      // whose neighbour is not built type-checks no suite at all. `scripts/pack/typecheck.mjs` runs
      // both whatever the first answers, and `typecheckFaultOf` states the rule.
      expect(typecheckFaultOf(manifest.scripts.typecheck), manifest.name).toBeUndefined();
    });

    it("composes exactly the stylesheets it exports", () => {
      // The script holds its table against the manifest when a build runs it. Held here too, so
      // a sheet exported and never composed fails the suite and not the first build after it.
      expect(sheetMismatchOf(composedSheets, manifest)).toBeUndefined();
    });

    it("ships the notice of every project its stylesheets hold", () => {
      // A sheet composed from a sibling's built sheet holds what the sibling's holds, and its
      // package redistributes it as much as the sibling does. `noticeGapsOf` states the rule.
      expect(noticeGapsOf({ dir, manifest }), manifest.name).toEqual([]);
    });

    it("marks its built chunks as client code exactly when React is in play", () => {
      // A React Server Components application importing one of these from a server tree has to
      // be told, or the bundler reports the violation against the CONSUMER's file, naming a
      // component they did not write. A package with no React has nothing to declare, and
      // adding the directive there would mark a transport as client-only for no reason.
      //
      // Asserted on the wiring, which is the whole of what can honestly be asserted here:
      // `dist/` is only as fresh as the last build, so a test reading it would report on bytes
      // that may predate the change under review. `add-client-directive.mjs` re-reads
      // everything it wrote and exits non-zero on a chunk it missed, so the artifact is
      // guaranteed by the build, which leaves one thing to lose: the step falling out.
      const isReact = "react" in (manifest.peerDependencies ?? {});
      const wired = manifest.scripts.build.includes("add-client-directive.mjs");

      expect(wired, manifest.name).toBe(isReact);
    });

    it("runs both README generators in its own lint, so a new package is governed by them", () => {
      // Both gates are DERIVED from what is on disk (the exports table from `exports`, the props
      // table from an interface), and both refuse an answer of silence: `generate-readme-props`
      // exits non-zero when the package is absent from its own `SUBJECTS` record. That refusal is
      // only reachable if the script runs here, and a package added without the step in its lint
      // chain is exactly the package whose configuration surface nobody wrote down.
      //
      // Asserted for every package including the ones with nothing to document, because "nothing
      // to document" is a statement the script makes and not an absence of one.
      for (const gate of ["generate-readme-exports.mjs", "generate-readme-props.mjs"]) {
        expect(manifest.scripts.lint, gate).toContain(`${gate} --check`);
        expect(manifest.scripts["generate:readme"], gate).toContain(gate);
      }
    });

    it("exposes package.json, so a consumer's tooling can read it back", () => {
      // An `exports` map is a wall: anything not named is unreachable, package.json included.
      // Bundlers and framework plugins read it to resolve versions and conditions, and the
      // failure without it is an ERR_PACKAGE_PATH_NOT_EXPORTED deep inside someone else's build.
      expect(manifest.exports["./package.json"]).toBe("./package.json");
    });

    it("bounds every peer below the next major", () => {
      // `>=0.1.0` accepts a future 2.0.0, so npm resolves a breaking major as satisfying the
      // range and the incompatibility surfaces as a runtime type error rather than an
      // install-time refusal.
      for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
        expect(range, name).not.toMatch(/^>=/);
      }
    });

    it("takes React only as a peer, and only at the version its code runs on", () => {
      // It has to be a peer at all because a pinned React is two Reacts in the tree, which does
      // not fail loudly: hooks throw about an invalid call, or a context silently resolves to
      // the other copy's default. It has to be 19 because these packages are written on `use()`
      // and context-as-provider, both React 19 APIs: a range admitting 18 installs cleanly and
      // then throws on first render.
      const peer = manifest.peerDependencies?.react;

      if (peer === undefined) {
        expect(Object.keys(manifest.dependencies ?? {}), manifest.name).not.toContain("react");

        return;
      }

      expect(peer).toBe("^19");
      // And a peer ONLY. A package listing React in both blocks hands npm a licence to install
      // its own copy beside the consumer's, which is the two-Reacts failure by the other door.
      expect(Object.keys(manifest.dependencies ?? {})).not.toContain("react");
    });

    it("marks every optional peer as one, and marks nothing else", () => {
      // `peerDependenciesMeta` keyed on a package that is not a peer is inert (it neither
      // warns nor installs), so the two lists have to be checked against each other rather than
      // each being read as correct on its own.
      const optional = Object.keys(manifest.peerDependenciesMeta ?? {});
      const peers = Object.keys(manifest.peerDependencies ?? {});

      expect(optional.filter((name) => !peers.includes(name))).toEqual([]);

      for (const name of optional) {
        expect(manifest.peerDependenciesMeta[name].optional, name).toBe(true);
      }
    });

    it("marks a type-only @mountaya peer optional", () => {
      // A peer nothing imports at RUNTIME must not be mandatory, because npm installs a peer
      // whether or not the graph reaches it. `@mountaya/elements` takes `@mountaya/client` for
      // types only (its own boundary test asserts every one of those imports is `import type`),
      // and a required peer would make `npm i @mountaya/elements` for the renderer-free `./geo`
      // demand the whole transport. Both packages' READMEs say a consumer drawing their own
      // GeoJSON takes the elements and never installs a client; this is what makes that true at
      // install time rather than only at bundle time.
      //
      // Type-only is read off the source, not asserted here: a package whose every mention of
      // the sibling is an `import type` has no runtime edge to it, whatever the manifest says.
      const peers = Object.keys(manifest.peerDependencies ?? {});
      const siblings = peers.filter((name) => name.startsWith("@mountaya/"));

      for (const sibling of siblings) {
        const mentions = tsFilesUnder(join(dir, "src")).flatMap((file) =>
          readFileSync(file, "utf8")
            .split("\n")
            .filter((line) => line.includes(`"${sibling}`) || line.includes(`'${sibling}`)),
        );

        if (mentions.length === 0) {
          continue;
        }

        const runtime = mentions.filter(
          (line) =>
            !/^\s*(?:import|export)\s+type\b/.test(line) && /^\s*(?:import|export)\b/.test(line),
        );

        if (runtime.length > 0) {
          continue;
        }

        expect(
          manifest.peerDependenciesMeta?.[sibling]?.optional,
          `${manifest.name} imports ${sibling} for types only, so the peer must be optional: ` +
            "a required peer makes npm install a package the graph never reaches.",
        ).toBe(true);
      }
    });

    it("pins what it resolves, and ranges only what the consumer resolves", () => {
      // Two rules, and the difference is who decides the version.
      //
      // `dependencies` and `devDependencies` are THIS package's own resolution, so they are
      // exact: a caret there means a rebuild months from now installs a version nobody chose,
      // and for a published artifact that is a supply chain surface as much as a
      // reproducibility one. The lockfile pins the tree a contributor gets; the manifest is
      // what a REBUILD reads, and only one of those two is shipped.
      //
      // A peer is the consumer's resolution, and the family peers are exact for a reason the
      // third-party ones invert: `@mountaya/*` move in lockstep (published together off one
      // contract), so naming an exact sibling is naming the version this build was verified
      // against. `^0.1.0` is worse than it looks: under semver that is `>=0.1.0 <0.2.0`, so the
      // first ordinary 0.x breaking release would make every sibling's peer unsatisfiable at once
      // and hand consumers ERESOLVE.
      const resolved = { ...manifest.dependencies, ...manifest.devDependencies };

      for (const [name, spec] of Object.entries(resolved)) {
        if (name in RANGED_DEPENDENCIES) {
          // A recorded exception is still a rule: it must be the range it is recorded for,
          // because an entry here that had drifted back to a pin would read as governed.
          expect(spec, `${name}: ${RANGED_DEPENDENCIES[name]}`).toMatch(/^[~^]/);

          continue;
        }

        expect(spec, `${manifest.name} -> ${name}`).not.toMatch(/^[~^]/);
      }

      for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
        if (name.startsWith("@mountaya/")) {
          expect(range, name).toBe(manifest.version);
        } else {
          // And a third-party peer must stay a RANGE. An exact React or Mantine peer forces a
          // consumer's whole application onto one patch release to install this package beside
          // it, which is the opposite of what a peer is for.
          expect(range, name).toMatch(/^[~^]/);
        }
      }
    });

    it("takes a types package as an optional peer, devDepended on exact inside its range", () => {
      // The rule OPTIONAL_TYPES_PEERS states. A required types peer makes npm install a package
      // no runtime reaches; a dependency puts it in every consumer's program; a dev pin outside
      // the peer range tests the source against types no consumer is allowed to install.
      const peers = manifest.peerDependencies ?? {};

      for (const name of Object.keys(peers).filter((peer) => peer.startsWith("@types/"))) {
        expect(
          name in OPTIONAL_TYPES_PEERS,
          `${manifest.name} peers ${name}, which OPTIONAL_TYPES_PEERS gives no sentence`,
        ).toBe(true);
        expect(
          manifest.peerDependenciesMeta?.[name]?.optional,
          `${name}: ${OPTIONAL_TYPES_PEERS[name]}`,
        ).toBe(true);
        expect(
          manifest.dependencies?.[name],
          `${manifest.name} peers ${name}, so it does not depend on it too`,
        ).toBeUndefined();

        const pinned = manifest.devDependencies?.[name];
        expect(
          withinCaret(pinned ?? "", peers[name]),
          `${manifest.name} devDepends on ${name} at ${pinned}, which is not an exact version ` +
            `inside its peer range ${peers[name]}`,
        ).toBe(true);
      }
    });

    it("devDepends on every @mountaya peer, so the build order can see it", () => {
      // A peer is the consumer's resolution and is NOT an edge in this workspace's graph.
      // The task graph (`scripts/check/gateTasks.mjs`) reads every field a sibling may be named in,
      // and npm installs a sibling for the ones that are this package's own, so a package that
      // peers a sibling and does not devDepend on it is one whose build may find no sibling at all.
      //
      // What that looks like is not a missing file. `tsc` resolves a sibling through its
      // published `exports`, whose `types` condition points into `dist`, so the build reports
      // `TS7016: Could not find a declaration file`, names a `.js` path, and suggests installing
      // an `@types` package that does not exist. It also passes as often as it fails, because
      // whether the sibling's `dist` happens to be there is a property of the last run.
      //
      // The rule is here so the pairing is a decision the manifest is held to rather than a
      // habit.
      const devDependencies = manifest.devDependencies ?? {};

      for (const [name, range] of Object.entries(manifest.peerDependencies ?? {})) {
        if (!name.startsWith("@mountaya/")) {
          continue;
        }

        expect(
          devDependencies[name],
          `${manifest.name} peers ${name} without devDepending on it, so npm may install none`,
        ).toBe(range);
      }
    });

    it("carries the licence the tarball ships", () => {
      // `files` names the licence texts, and npm renders the manifest's `license` on the package
      // page. The two are independent strings, so a licence change touching only the files
      // leaves the registry advertising the old terms.
      //
      // Both halves are DERIVED from the root rather than written here. The repository licenses
      // as ONE thing (every package's manifest and texts are the root's, copied), so the root is
      // the only place a licence is stated, and the day it changes this gate fails everywhere it
      // was not mirrored instead of passing on a stale copy. The root's own field names the
      // governing text, the form npm reads for a licence with no SPDX identifier.
      expect(rootManifest.license).toBe(LICENSE_FIELD);
      expect(manifest.license, manifest.name).toBe(rootManifest.license);

      for (const { file, text } of rootLicences) {
        expect(manifest.files, manifest.name).toContain(file);
        expect(readFileSync(join(dir, file), "utf8"), `${manifest.name} ${file}`).toBe(text);
      }
    });

    it("refuses to publish without building and checking the tarball first", () => {
      // The one gate that runs on the way out. `files` points at dist, so publishing without a
      // build ships a package whose every entry point resolves to nothing, and npm reports
      // that as a successful publish.
      for (const step of ["build", "publint", "attw"]) {
        expect(manifest.scripts.prepublishOnly, step).toContain(`npm run ${step}`);
      }
    });

    it("names somewhere to report a bug that is not the author's inbox", () => {
      // The repository has no issue tracker where it is hosted, so a report goes to the
      // shared support address rather than to whoever happened to write the package.
      expect(manifest.bugs).toEqual({ email: "support@mountaya.com" });
    });

    it("claims the Node floor CI actually runs the suite on", () => {
      // `engines.node` is the only field here that describes the CONSUMER's machine, which
      // makes it the easiest one to get wrong in both directions. It is held to the root's, the
      // floor `npm run ci` runs the suite on, rather than to `mise.toml`, so the floor stays a
      // claim something checked rather than a claim nobody did. A range rather than an exact
      // pin, deliberately: a consumer on a LATER Node is supported, and pinning would make the
      // package uninstallable the week Node moves.
      //
      // The floor is the oldest Node in long-term support, which is what makes it a statement
      // about these packages rather than about this repository's own toolchain. Nothing they
      // import needs a newer one (they are browser, React Native and worker libraries), so a
      // higher floor would refuse consumers for a reason that is not in the source. The number
      // is read, never typed: a package moved alone publishes a range no run proved.
      const floor = rootNodeFloor();

      // The derivation's control: a root stating no exact floor would make this `>=undefined`
      // and the assertion below a comparison of two things nobody wrote.
      expect(floor, "the root's engines.node states no exact floor").toMatch(/^\d+\.\d+\.\d+$/);

      expect(manifest.engines.node).toBe(`>=${floor}`);
    });
  });
}

test("every package is on the release train, at the same version", () => {
  // `fixed` is what makes the exact `@mountaya/*` peer pins installable: a peer naming version
  // X is only satisfiable if the sibling it names is published at X, so the group has to move
  // together. Changesets lists that group BY NAME, which is the one part of the arrangement
  // that a new package does not inherit, and the failure is invisible until release day, when
  // the package outside the group versions on its own and ships peer pins naming a version
  // nobody published.
  //
  // Read from disk rather than from the manifests, because a package absent from BOTH is the
  // case this exists to catch.
  const config = JSON.parse(readFileSync(join(ROOT, ".changeset", "config.json"), "utf8"));
  const grouped = (config.fixed ?? []).flat().sort();
  const names = packages.map(({ manifest }) => manifest.name).sort();

  expect(grouped, "Add the package to the `fixed` group in .changeset/config.json.").toEqual(names);

  // One version across the train, which is what `fixed` maintains and what the exact peers
  // assume. Asserted separately: a group listing every package still ships a broken release if
  // a manifest was hand-edited to a version the others do not carry.
  expect(new Set(packages.map(({ manifest }) => manifest.version)).size).toBe(1);

  // And nothing is exempted from it. `ignore` is how a package leaves the train quietly.
  expect(config.ignore ?? []).toEqual([]);
});

test("every recorded ranged dependency is still one somebody depends on", () => {
  // The inverse, and the reason the list above cannot rot into an excuse. An entry naming a
  // package nothing depends on is a paragraph explaining a decision nobody is taking, and it
  // would silently license a caret on that name the day it came back.
  const declared = new Set(
    packages.flatMap(({ manifest }) => Object.keys(manifest.dependencies ?? {})),
  );

  for (const name of Object.keys(RANGED_DEPENDENCIES)) {
    expect(declared.has(name), `${name} is recorded as ranged but is nobody's dependency`).toBe(
      true,
    );
  }
});

test("every recorded optional types peer is still one somebody peers", () => {
  // The same inverse for OPTIONAL_TYPES_PEERS: an entry naming a types package no manifest peers
  // is a sentence licensing a decision nobody is taking.
  const peered = new Set(
    packages.flatMap(({ manifest }) => Object.keys(manifest.peerDependencies ?? {})),
  );

  for (const name of Object.keys(OPTIONAL_TYPES_PEERS)) {
    expect(
      peered.has(name),
      `${name} is recorded as an optional types peer but nobody peers it`,
    ).toBe(true);
  }

  // The comparison's control: a helper that answered true for everything would pass every pin.
  expect(withinCaret("3.66.3", "^3.53.1")).toBe(true);
  expect(withinCaret("3.52.9", "^3.53.1")).toBe(false);
  expect(withinCaret("4.0.0", "^3.53.1")).toBe(false);
  expect(withinCaret("^3.66.3", "^3.53.1")).toBe(false);
});

test("the workspace root states the Node floor it publishes as an exact release", () => {
  // The root is private and ships to nobody, and it is the one manifest every package's floor is
  // held to above. It is also the manifest a contributor's `npm install` reads, so a root stating
  // a floor in a form no run can be started on (a caret, a major alone) would leave the packages
  // agreeing with a string nobody checked, and `npm run ci` refuses it for the same reason.
  expect(rootManifest.engines.node).toMatch(/^>=\d+\.\d+\.\d+$/);
  expect(rootNodeFloor()).toBeDefined();
});

test("mise.toml pins the ceiling `npm run ci` runs on, at or above the floor", () => {
  // The other end, asserted once rather than per package: `mise.toml` is one file, and repeating
  // the claim in every package's describe would report one drift once per package. The pin is
  // read by the reader the release preflight refuses a runtime with, so the Node a release is
  // built on and the ceiling a run proves are one string.
  const pinned = nodePinOf(readFileSync(join(ROOT, "mise.toml"), "utf8"));

  expect(pinned, "mise.toml pins no exact Node under [tools]").toBeDefined();
  expect(rootNodeFloor().localeCompare(pinned, undefined, { numeric: true })).toBeLessThan(1);
});

test("the mise.toml ci task starts its one named run on the floor", () => {
  // The floor is written twice: in `engines.node`, where a consumer reads it, and in the `ci` task,
  // which runs `npm run ci` under `mise exec node@<floor>` before the run on the pin. A task that
  // read it from the manifest would need a template mise asks to trust, so the copy is held here
  // instead: a task whose floor is not the one `engines.node` states runs the suite on a Node no
  // package claims, and the floor every package claims on none.
  const named = ciTaskNodesOf(readFileSync(join(ROOT, "mise.toml"), "utf8"));

  expect(named, "the ci task of mise.toml runs on no node@<version>").not.toEqual([]);
  expect(named).toEqual([rootNodeFloor()]);
});

test("no package re-declares a rule this file owns", () => {
  // The rule that keeps this file the only copy of each rule rather than one copy more.
  //
  // Each package keeps a `src/packaging.test.ts` for its EXCEPTIONS (the client having no
  // peers at all, the elements redistributing a third party's stylesheet). What must not grow
  // back there is a rule stated here, because two statements of one rule diverge in exactly
  // one direction: the copy nobody edits goes on passing while the original changes, and a
  // green suite reports agreement it never checked.
  //
  // Matched on the `it` titles, which are the rules' names. A title copied verbatim is how a
  // package arrives at a vendored gate: by starting from a sibling's file.
  //
  // Its OWN path through `import.meta.filename`, not by name. The rule reads this file to find
  // out which titles it owns, and a name spelled as a literal is a name a rename takes the whole
  // gate with: `readFileSync` throws, and the throw lands on the one test whose absence nothing
  // else reports. Every package's `packaging.test.ts` could then restate every rule here, with
  // the file that forbids it the only casualty.
  const owned = new Set(
    [...readFileSync(import.meta.filename, "utf8").matchAll(/^\s*it\(\s*"([^"]+)"/gm)].map(
      ([, title]) => title,
    ),
  );

  expect(owned.size).toBeGreaterThan(10);

  const offenders = [];
  for (const { dir, manifest } of packages) {
    const own = join(dir, "src", "packaging.test.ts");

    let source;
    try {
      source = readFileSync(own, "utf8");
    } catch {
      // A package with no exceptions needs no file of its own, and that is the healthy end
      // state rather than a gap: everything about it is derivable.
      continue;
    }

    for (const [, title] of source.matchAll(/^\s*it\(\s*"([^"]+)"/gm)) {
      if (owned.has(title)) {
        offenders.push(`${manifest.name}: ${title}`);
      }
    }
  }

  expect(
    offenders,
    "Delete the copy: this rule is asserted for every package in scripts/check/packaging/packaging.test.mjs.",
  ).toEqual([]);
});
