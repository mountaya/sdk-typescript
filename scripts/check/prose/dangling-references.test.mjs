import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { GROWN_FIX, ratchet, SHRINK_COMMAND, sizeOf } from "./proseBaseline.mjs";
import { danglingReferences, referenceIn } from "./proseRules.mjs";

/**
 * A name in backticks in a comment or a document points at something, and it has to exist.
 *
 * Backticks are how this repository says "this is code": a file, a module, a function, a type.
 * A reader follows one, and so does an agent, which is the reader that follows every one of
 * them. A backticked name that resolves to nothing sends both to look for something that is not
 * there, and it survives review because nothing about it reads wrong: a test file named in a
 * comment looks exactly like a file until somebody searches for it. Names drift the way code
 * does (a file moves, a symbol is renamed, a component is deleted), and the prose that named
 * them stays.
 *
 * ## What resolves
 *
 * A reference is either a path or a name, decided by its shape.
 *
 * - A path is a backticked token ending in an extension some file in this repository has (a
 *   `.js` specifier also finds the `.ts` or `.tsx` it compiles from). It resolves when a file
 *   whose path ends with it exists here, generated files included, or when a package publishes
 *   it (a stylesheet or worker in `exports`). A trailing `:line` is ignored.
 * - A name is a backticked identifier shaped like code (camelCase, PascalCase with more than one
 *   word, CONSTANT_CASE), alone or as a call, a generic, a JSX tag or a member chain, each part
 *   checked on its own unless the whole chain is itself declared or held as a string (a
 *   verb's name such as `studio.itinerary.segment.insert`). It resolves when something in the
 *   repository declares it (in any scope, a member, a parameter and a key of the repository's
 *   own JSON configuration included), when a non-test module holds it as a string (a wire value
 *   such as an error code), when a file is named after it, when the TypeScript lib, TypeScript's
 *   own API or an ambient `@types` package declares it, or when the declarations of a dependency
 *   declare it: a dependency of the file's own package (a workspace dependency brings its own
 *   along), one the file imports, or one of theirs.
 *
 * ## What it does not check
 *
 * - Anything unbackticked, and any backticked text that is neither shape: a phrase, a snippet
 *   with an operator in it, a tool name, a CSS custom property, a package specifier, a URL.
 * - A lowercase word or a single capitalised word, which is as often a value or an English word
 *   as a symbol (`options`, `Camera`), and a name spelled with a placeholder (`onXChange`,
 *   `Foo.tsx`).
 * - A name introduced as hypothetical, as `HYPOTHETICAL` states: the alternative a design
 *   argument rejects exists nowhere, because it was rejected. A path gets no such reading. Most
 *   paths written after "a", "no" or "rather than" are stale rather than hypothetical, so a file
 *   a sentence names on purpose without creating it goes in `EXEMPT` instead.
 * - Whether a name resolves to the RIGHT declaration. It resolves when anything declares it, so
 *   a name that moved between packages, or a member cited on the wrong type, passes.
 * - A path into a build output (`dist/`, a `.d.ts`), into an installed package, or with an
 *   extension no file here has (`.yaml`, `.go`, `.sh`), all of which live outside this tree.
 * - A pending changeset or a CHANGELOG, whose job is to name what a release removed.
 *
 * ## Why a baseline and an exemption list
 *
 * The tree carries dangling references today, and a gate that lands red is a gate somebody
 * switches off. `dangling-references.baseline.json` holds them per file, keyed by the reference,
 * and `proseBaseline.mjs` states the ratchet: a reference the baseline does not hold fails,
 * and a baseline entry the tree no longer carries fails as stale until `SHRINK_COMMAND`
 * removes it. The baseline only shrinks, as the references in it are corrected.
 *
 * `EXEMPT` is the other list, and it is permanent: a reference that resolves nowhere on
 * purpose, keyed by the file it sits in and the reference, valued by the sentence saying why. A
 * counterexample a rule names in order to refuse it is one; a file in a sibling repository this
 * one is paired with is another. An entry whose reference no longer dangles fails as stale.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const BASELINE = join(import.meta.dirname, "dangling-references.baseline.json");

/** The rule over this tree, from `proseRules.mjs`: one file's verdict, and every file's. */
const { danglingIn, scan } = danglingReferences(ROOT);

/**
 * The references that resolve nowhere on purpose, keyed `"path reference"` and valued by why.
 */
const EXEMPT = {
  // The files this repository is paired with in its siblings.
  "AGENTS.md frontend/scripts/check/lint-file-structure.mjs":
    "The platform's twin of this repository's layout lint, named where the pairing is stated; " +
    "vendoring.test.mjs records the pair.",
  "scripts/check/source/kind-contents.test.mjs frontend/scripts/check/lint-file-structure.mjs":
    "The platform's twin of the layout lint, named as the reason this gate reads contents in a " +
    "file of its own.",
  "scripts/check/source/lint-file-structure.mjs frontend/scripts/check/lint-file-structure.mjs":
    "The platform file this one is the declared twin of, in the header that declares it.",
  "scripts/check/prose/published-vocabulary.test.mjs unit-vocabulary.test.mjs":
    "The platform's twin of this rule over the agent's authored YAML, named as the decision this " +
    "one follows rather than a second one.",
  "AGENTS.md sdk/SPEC.md":
    "The behaviour every SDK implements, in mountaya/schemas's sdk/ tree, which is cloned " +
    "beside this repository rather than into it.",
  "AGENTS.md sdk/elements/glyphs.json":
    "The contract's glyph table, in mountaya/schemas's sdk/ tree, which the elements' glyph generator prints from the sibling checkout.",
  "AGENTS.md sdk/elements/tokens.json":
    "The contract's design tokens, in mountaya/schemas's sdk/ tree, which scripts/generate/generate-elements-data.mjs prints from the sibling checkout.",
  "AGENTS.md sdk/elements/words.json":
    "The contract's words, in mountaya/schemas's sdk/ tree, which scripts/generate/generate-elements-data.mjs prints from the sibling checkout.",
  "scripts/check/source/lint-naming.mjs sdk/SPEC.md":
    "The naming law every SDK holds, in mountaya/schemas's sdk/ tree, named as the statement " +
    "this gate enforces here.",
  "scripts/check/source/lint-naming.test.mjs sdk/SPEC.md":
    "The naming law every SDK holds, in mountaya/schemas's sdk/ tree, named as the boundary " +
    "the case under it pins.",
  "scripts/check/contract/conformance.test.mjs SPEC.md":
    "The behaviour this runner proves, in mountaya/schemas's sdk/ tree, which it reads from " +
    "the sibling checkout.",
  "scripts/check/contract/conformance.test.mjs PARITY.md":
    "The parity report mountaya/schemas derives from each SDK's conformance run, in that " +
    "repository's sdk/ tree.",
  "scripts/check/contract/conformanceWords.mjs BadRequestError":
    "The contract's own name for a 400, as a conformance fixture spells it; this SDK publishes " +
    "it under its prefix, which is the point the sentence makes.",
  "packages/elements/scripts/build-worker.mjs ./maplibre-gl-shared.mjs":
    "A chunk inside maplibre-gl's own dist that the worker build inlines by its literal file " +
    "name: installed, never authored here.",

  // Counterexamples: a name a rule refuses, or a gate's account of the defect it caught.
  "scripts/check/source/lint-naming.mjs noopStorage":
    "A worked example of the first word the naming law reads, a seam name the law refuses, so " +
    "nothing declares it.",
  "scripts/check/source/lint-naming.mjs NoopStorage":
    "A worked example of the first word the naming law reads, a seam name the law refuses, so " +
    "nothing declares it.",
  "scripts/check/source/lint-naming.mjs NoOpStorage":
    "A worked example of the first word the naming law reads, a seam name the law refuses, so " +
    "nothing declares it.",
  "scripts/check/source/lint-naming.mjs nullableValue":
    "A worked example of the first word the naming law reads, a name whose first word only " +
    "starts like a refused one; an illustration, declared nowhere.",
  "AGENTS.md onDismissPanel":
    "The naming law's worked example of a handler verb that is a synonym; the gate that refuses " +
    "it is why nothing declares it.",
  "packages/elements/src/index.ts defaultIconProvider":
    "The name this entry deliberately does not publish, argued against in the sentence that " +
    "names it.",
  "packages/studio-react/src/index.ts theme/index.ts":
    "The barrel this entry deliberately does not create, named in the sentence arguing that no " +
    "entry point publishes one and that the layout lint refuses it.",
  "scripts/check/source/lint-naming.mjs ElevationProfile":
    "The naming gate's account of the defect it catches, naming the component it found; the " +
    "component is gone because the gate caught it.",
  "scripts/check/source/lint-naming.mjs ProfileChart":
    "The naming gate's account of the defect it catches, naming the value it found missing.",
  "scripts/check/source/lint-naming.mjs ProfileChartProps":
    "The naming gate's account of the defect it catches, naming the type it found published.",
  "scripts/check/source/lint-naming.mjs onDismissPanel":
    "The naming law's worked example of a handler verb that is a synonym, which this gate refuses.",
  "scripts/check/source/lint-naming.mjs useDispatch":
    "The naming law's counterexample, a second spelling of one subject, which this gate refuses.",
  "scripts/check/source/lint-naming.test.mjs ElevationProfile":
    "The naming gate's account of the defect its walk exists for, naming the component it found.",
  "scripts/check/source/lint-naming.test.mjs ProfileChartProps":
    "The naming gate's account of the defect its walk exists for, naming the type it found.",
  "scripts/check/source/lint-naming.test.mjs sdkTypeShadows":
    "The earlier gate a wildcard re-export blinded, named in the account of why this one reads " +
    "declarations.",
  "scripts/check/source/one-declaration.test.mjs METERS_PER_KM":
    "A second spelling of the kilometer factor, named as the duplicate this rule compares names " +
    "to find.",
  "scripts/check/prose/published-vocabulary.test.mjs METRES_PER_MILE":
    "The spelling a word-boundary pattern misses, named as why this rule matches a bare substring.",
  "scripts/check/prose/published-vocabulary.test.mjs MARKER_PROXIMITY_METRES":
    "The British spelling this rule refuses, named in its account of the drift it caught.",
  "scripts/check/prose/published-vocabulary.test.mjs haversineMetres":
    "The British spelling this rule refuses, named in its account of the drift it caught.",

  // Another ecosystem's vocabulary, named as the port's side of a seam.
  "packages/studio/src/seams/rules/formatters.ts DateFormatter":
    "Swift's formatter, named as a port's spelling of the same pattern language.",
  "packages/studio/src/seams/rules/formatters.ts DateTimeFormatter":
    "Java's formatter, named as a port's spelling of the same pattern language.",
  "packages/studio/src/seams/rules/saveFile.ts Uint8List":
    "Dart's byte list, named as what a Flutter host hands the same seam.",

  // Names the declarations a package reads leave out.
  "packages/studio/src/data/rules/cache.ts cancelQueries":
    "TanStack Query's method, named as what a data layer reaches for; this package declares no " +
    "TanStack dependency, which is the sentence's point.",
  "packages/studio/src/data/rules/cache.ts fetchQuery":
    "TanStack Query's method, named as what a data layer reaches for; this package declares no " +
    "TanStack dependency, which is the sentence's point.",
  "packages/studio-react/src/styleCollisions.test.ts MODULE_NOT_FOUND":
    "The code Node gives a failed import, a runtime value no declaration file spells.",
  "packages/studio-react/src/styles.css optionsDropdownCheckIcon":
    "A class inside Mantine's Combobox stylesheet, which its runtime carries and its " +
    "declarations never name.",
};

/**
 * How long a walk over the tree may take.
 *
 * It parses every module in the repository for its declarations and reads the declaration files
 * of every dependency a package declares, which takes several seconds alone, and
 * `mountaya/platform`'s `make test` runs these suites next to its own. The ceiling catches a
 * walk that never terminates, not one running slowly under load.
 */
const REFERENCE_SCAN_TIMEOUT_MS = 120_000;

describe("a backticked reference", () => {
  const context = {
    extensions: new Set([".css", ".json", ".md", ".mjs", ".ts", ".tsx"]),
    installed: (name) => ["maplibre-gl", "react"].includes(name),
  };
  const read = (span) => referenceIn(span, context);

  it("reads a path by its extension, whatever directory it names", () => {
    for (const [span, path] of [
      ["documents.test.ts", "documents.test.ts"],
      ["contract.ts:246", "contract.ts"],
      ["mountayaControls.css", "mountayaControls.css"],
      [
        "packages/client/src/core/rules/selection.ts",
        "packages/client/src/core/rules/selection.ts",
      ],
      ["../profile/units.js", "../profile/units.js"],
      ["scripts/check/source/lint-naming.mjs", "scripts/check/source/lint-naming.mjs"],
    ]) {
      expect(read(span), span).toEqual({ kind: "path", path });
    }
  });

  it("reads a name, each code-shaped part of a chain, a call, a generic and a JSX tag", () => {
    for (const [span, names] of [
      ["MountayaClientProvider", ["MountayaClientProvider"]],
      ["buildTheme()", ["buildTheme"]],
      ["routeHazardKeys", ["routeHazardKeys"]],
      ["<StreetViewModal>", ["StreetViewModal"]],
      ["<StreetViewModal />", ["StreetViewModal"]],
      ["new SearchEngine(options)", ["SearchEngine"]],
      ["MapClient.onViewportChange", ["MapClient", "onViewportChange"]],
      ["Map#setMissingStyleImageResolver", ["setMissingStyleImageResolver"]],
      ["StudioBus<StudioToolInputs>", ["StudioBus"]],
      ["SEGMENT_CEILING", ["SEGMENT_CEILING"]],
    ]) {
      expect(read(span), span).toEqual({ kind: "name", names });
    }
  });

  it("is neither shape when it is prose, a value, a placeholder or outside this tree", () => {
    for (const span of [
      "options",
      "Camera",
      "studio.search.run",
      "--mtya-accent",
      "@mountaya/elements",
      "https://mountaya.com",
      "a ?? b",
      "onXChange",
      "useStudioX",
      "PascalCase.tsx",
      "Foo.test.tsx",
      "./x.js",
      ".test.tsx",
      "dist/index.d.ts",
      "index.d.ts",
      "sdk/registry.yaml",
      "maplibre-gl/dist/maplibre-gl.css",
      "true",
    ]) {
      expect(read(span), span).toBe(null);
    }
  });
});

describe("the resolver", () => {
  /** The references a synthetic comment in a package's source leaves dangling. */
  const danglingInComment = (pkg, references) =>
    danglingIn(
      `packages/${pkg}/src/probe/rules/probe.ts`,
      `/**\n${references.map((reference) => ` * See \`${reference}\`.`).join("\n")}\n */\n`,
    ).dangling.map(({ line, reference }) => `${line} ${reference}`);

  it(
    "catches every dangling reference a planted comment holds, by line",
    () => {
      // References found dangling in the tree by reading: each is planted here, so the proof
      // survives the day the tree stops carrying them.
      const planted = [
        "documents.test.ts",
        "mapAlerts.test.ts",
        "iconProvider.test.ts",
        "sdkTwins.test.ts",
        "sdkComponentShadows",
        "studioRoot.ts",
        "cameraPlan.ts",
        "mountayaControls.css",
        "MountayaClientProvider",
        "<StreetViewModal>",
        "buildTheme",
        "routeHazardKeys",
      ];

      expect(danglingInComment("studio-react", planted)).toEqual(
        planted.map((reference, index) => `${index + 2} ${reference}`),
      );
    },
    REFERENCE_SCAN_TIMEOUT_MS,
  );

  it(
    "resolves what the repository, the lib and a declared dependency declare",
    () => {
      expect(
        danglingInComment("elements", [
          "contract.ts",
          "packages/elements/src/editor/rules/contract.ts:246",
          "boundary.test.ts",
          "./camera.js",
          "styles.css",
          "MountayaMap",
          "MapClient.onViewportChange",
          "AbortController",
          "Promise",
          "updateInternalDependencies",
          "noUncheckedIndexedAccess",
          "LngLatBounds",
        ]),
      ).toEqual([]);
    },
    REFERENCE_SCAN_TIMEOUT_MS,
  );

  it(
    "passes a name introduced as hypothetical, and not a name the sentence cites",
    () => {
      const inComment = (sentence) =>
        danglingIn("packages/studio-react/src/probe/rules/probe.ts", `// ${sentence}\n`).dangling
          .length;

      for (const sentence of [
        "One prop rather than an `embedOrigin` and a `shareOrigin`.",
        "A Vue `shallowRef` or a Flutter `ValueNotifier` binds the same pair.",
        "The engine has no `pinOnMove` of its own.",
        "A table of them is not an `<ItineraryTable>`.",
        "Rather than folding into one `onStep`, the wizard reports each.",
      ]) {
        expect(inComment(sentence), sentence).toBe(0);
      }

      for (const sentence of [
        "Every dialog renders under one `buildTheme`.",
        "The keys come from `routeHazardKeys`.",
        "The nearest `MountayaClientProvider` answers.",
        "A bare `StudioBus` let a caller type-check it.",
      ]) {
        expect(inComment(sentence), sentence).toBe(1);
      }
    },
    REFERENCE_SCAN_TIMEOUT_MS,
  );

  it(
    "reads a dependency's names only where a package declares or imports it",
    () => {
      const onlyInMapLibre = "setTransformRequest";

      expect(danglingInComment("elements", [onlyInMapLibre])).toEqual([]);
      expect(danglingInComment("client", [onlyInMapLibre])).toEqual([`2 ${onlyInMapLibre}`]);
      expect(
        danglingIn(
          "packages/client/src/probe/rules/probe.ts",
          `import type { Map } from "maplibre-gl";\n// See \`${onlyInMapLibre}\`.\n`,
        ).dangling,
      ).toEqual([]);
    },
    REFERENCE_SCAN_TIMEOUT_MS,
  );

  it(
    "takes no vocabulary from a relative import, so no build decides a verdict",
    () => {
      // A segment of a tool name: nothing in the repository declares it, and only the studio's
      // built declarations spell it as a word of its own. Read through `..` as a package, the
      // import below would reach them, and the reference would pass wherever a build had run.
      const onlyInABuild = "editSetPosition";

      expect(
        danglingIn(
          "packages/studio/src/probe/rules/probe.ts",
          `import { bus } from "../../bus/rules/bus.js";\n// See \`${onlyInABuild}\`.\n`,
        ).dangling.map(({ line, reference }) => `${line} ${reference}`),
      ).toEqual([`2 ${onlyInABuild}`]);
    },
    REFERENCE_SCAN_TIMEOUT_MS,
  );
});

describe("the tree", () => {
  it(
    "carries no dangling reference its baseline does not hold",
    () => {
      const { checked, dangling } = scan();
      const live = dangling.filter(({ path, reference }) => !(`${path} ${reference}` in EXEMPT));
      const counts = {};
      for (const { path, reference } of live) {
        counts[path] ??= {};
        counts[path][reference] = (counts[path][reference] ?? 0) + 1;
      }

      const { baseline, grown, over, stale } = ratchet(BASELINE, counts);
      const exempt = dangling.length - live.length;

      // Printed before the assertions, so a growing list is something a reader SEES on a red
      // run as well as a green one.
      console.log(
        `dangling-references: ${checked} checked, ${exempt + sizeOf(baseline).occurrences} exempt ` +
          `(EXEMPT ${exempt}, baseline ${sizeOf(baseline).occurrences})`,
      );

      expect(checked, "the walk found almost no references to check").toBeGreaterThan(1000);

      expect(grown, GROWN_FIX).toEqual([]);

      expect(
        over.flatMap(({ key, path }) =>
          live
            .filter((each) => each.path === path && each.reference === key)
            .map(({ line }) => `${path}:${line} \`${key}\``),
        ),
        "these backticked references resolve to nothing in the repository, the TypeScript lib or " +
          "a declared dependency. Point each at what exists now, or delete it; a reference that " +
          "resolves nowhere on purpose goes in EXEMPT with the sentence saying why",
      ).toEqual([]);

      expect(
        stale.map(
          ({ allowed, count, key, path }) =>
            `${path}: \`${key}\` baseline ${allowed}, now ${count}`,
        ),
        `these baseline entries describe no dangling reference. Shrink them with ${SHRINK_COMMAND}; ` +
          "the baseline only shrinks",
      ).toEqual([]);

      const exemptLive = new Set(dangling.map(({ path, reference }) => `${path} ${reference}`));
      expect(
        Object.keys(EXEMPT).filter((key) => !exemptLive.has(key)),
        "these EXEMPT entries describe no dangling reference: the reference resolves now, or " +
          "the file no longer carries it. Delete each; an exemption with nothing to exempt is a " +
          "sentence nobody can check",
      ).toEqual([]);
    },
    REFERENCE_SCAN_TIMEOUT_MS,
  );

  it("values every exemption by a sentence of its own", () => {
    for (const [key, reason] of Object.entries(EXEMPT)) {
      expect(reason.length, `${key} needs a reason, not a label`).toBeGreaterThanOrEqual(40);
      expect(reason, `${key} is not a sentence`).toMatch(/\.$/);
    }
  });
});
