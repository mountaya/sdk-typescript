import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { isModuleSubpath, moduleSubpathsOf } from "../../lib/moduleSubpaths.mjs";
import {
  barrelsOf,
  constantSources,
  ENTITY_VOCABULARY,
  EXCEPTIONS,
  entitiesOfProp,
  hasStarExport,
  lawSources,
  manifestEntries,
  membersOf,
  OUT_OF_SCOPE,
  parse,
  partsOf,
  propsTypeOf,
  publishedComponents,
  publishedEntityTypes,
  reExports,
  runLint,
  STUDIO_AMBIENT_SUBJECTS,
  typeIndex,
} from "./lint-naming.mjs";

/**
 * The naming law's gate, held to the thing this tree keeps finding out the hard way: a rule that
 * reports an empty list is indistinguishable from a rule that read nothing.
 *
 * Two halves. The first is a positive control per rule — a fixture tree spelling each one wrong
 * and the gate asked to say so BY NAME, on the model of `lint-file-structure.test.mjs`. The
 * second is the vacuity controls over the REAL tree, one per way a walk here could go quiet: the
 * entity vocabulary matching no prop, the `memo()` double declaration hiding the props
 * annotation, the compound parts being on no barrel, an `export *` hiding names, the allowlist
 * emptying by omission, the walk reaching fewer barrels than the manifest publishes, rule 5
 * reading fewer modules than the repository holds, and rule 5 asking the checker nothing.
 *
 * Rule 5 has a third kind of control, because it is the one rule that judges a value rather
 * than a spelling: the values it must keep. A rule that read the initializer in place of the
 * value would refuse `Symbol()`, a `.map(...)` over a tuple and an alias of an array, and a
 * table of refusals alone would never show it.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * How long the walk may take, and why it is not the default five seconds.
 *
 * It parses every source file in every package with the TypeScript compiler, which takes a
 * couple of seconds alone — and `mountaya/platform`'s `make test` runs the backend, the
 * frontend and this repository's suites CONCURRENTLY. `orphan-docblocks.test.mjs` passed here
 * and timed out there, which is the worst shape a gate can have: green on the machine that
 * wrote it, red on the one that gates the merge, and a failure message about a timeout rather
 * than about a name. Generous on purpose — the ceiling catches a walk that has stopped
 * terminating, not this one running slowly.
 */
const NAMING_SCAN_TIMEOUT_MS = 60_000;

/** The real tree's result, computed once — every vacuity control reads the same walk. */
const actual = runLint(ROOT);

/**
 * Builds a two-package fixture: manifests publishing one barrel each, and whatever files a case
 * needs. Two rather than one because rule 2 is cross-package by nature and a single-package
 * fixture could not express its subject collision at all.
 */
const fixture = (files) => {
  const root = mkdtempSync(join(tmpdir(), "mtya-naming-"));

  for (const [name, dir] of [
    ["@mountaya/elements-react", "elements-react"],
    ["@mountaya/studio-react", "studio-react"],
  ]) {
    const packageDir = join(root, "packages", dir);
    mkdirSync(join(packageDir, "src"), { recursive: true });
    writeFileSync(
      join(packageDir, "package.json"),
      JSON.stringify({ exports: { ".": { "@mountaya/source": "./src/index.ts" } }, name }),
    );
    writeFileSync(join(packageDir, "src", "index.ts"), "export {};\n");
  }

  for (const [path, body] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, body);
  }

  return root;
};

/** The rules reported for a fixture, by name. */
const rulesFor = (files) => runLint(fixture(files)).violations.map(({ rule }) => rule);

/** A violation as the real-tree case prints it: the rule, the name and the place. */
const printed = ({ name, rule, where }) => `[${rule}] ${name} (${where})`;

describe("the naming law's positive controls", () => {
  it(
    "passes a tree that keeps every rule",
    () => {
      // The floor. Every case below asserts that a rule FIRED, and a gate that fired on
      // everything would satisfy all of them while being useless. Rule 5's share of it is a
      // constant per way of reaching a primitive or an array, the derived ones included, beside
      // an object under an ordinary name.
      expect(
        rulesFor({
          "packages/elements-react/src/geo/rules/earth.ts":
            "export const EARTH_RADIUS_M = 6_371_008.8;\n" +
            "export const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;\n" +
            'export const AXES = ["x", "y"] as const;\n' +
            "export const AXIS_COUNT = AXES.length;\n" +
            "export const axisLabels = { x: 'east', y: 'north' };\n",
          "packages/elements-react/src/index.ts":
            'export { ItineraryProfile } from "./elements/components/ItineraryProfile.js";\n' +
            'export type { ItineraryProfileProps } from "./elements/components/ItineraryProfile.js";\n' +
            'export { useMountayaTokens } from "./hooks/useMountayaTokens.js";\n',
          "packages/elements-react/src/elements/components/ItineraryProfile.tsx":
            "export interface ItineraryProfileProps {\n" +
            "  readonly itineraryId?: string;\n" +
            "  readonly onClose?: () => void;\n" +
            "}\n" +
            "export const ItineraryProfile = (props: ItineraryProfileProps) => null;\n",
          "packages/elements-react/src/hooks/useMountayaTokens.ts":
            "export const useMountayaTokens = () => ({});\n",
          "packages/studio-react/src/index.ts":
            'export { useStudioTokens } from "./headless/hooks/useStudioTokens.js";\n',
          "packages/studio-react/src/headless/hooks/useStudioTokens.ts":
            "export const useStudioTokens = () => ({});\n",
        }),
      ).toEqual([]);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it("names a component after what it plots rather than what its props accept", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/index.ts":
          'export { ElevationProfile } from "./elements/components/ElevationProfile.js";\n',
        "packages/elements-react/src/elements/components/ElevationProfile.tsx":
          "export interface ElevationProfileProps {\n  readonly itineraryId?: string;\n}\n" +
          "export const ElevationProfile = (props: ElevationProfileProps) => null;\n",
      }),
    ).toContain("component-subject");
  });

  it("names one hook subject under two qualifiers", () => {
    expect(
      rulesFor({
        "packages/studio-react/src/index.ts":
          'export { useDispatch } from "./headless/hooks/useDispatch.js";\n' +
          'export { useStudioDispatch } from "./headless/hooks/useStudioDispatch.js";\n',
        "packages/studio-react/src/headless/hooks/useDispatch.ts":
          "export const useDispatch = () => null;\n",
        "packages/studio-react/src/headless/hooks/useStudioDispatch.ts":
          "export const useStudioDispatch = () => null;\n",
      }),
    ).toContain("hook-subject");
  });

  it("spells a handler verb as a synonym of one already in the vocabulary", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/index.ts":
          'export type { MapControlsProps } from "./controls/components/MapControls.js";\n',
        "packages/elements-react/src/controls/components/MapControls.tsx":
          "export interface MapControlsProps {\n  readonly onDismissPanel?: () => void;\n}\n",
      }),
    ).toContain("handler-verb");
  });

  it("declares a handler under a name the vocabulary does not hold, on a private interface too", () => {
    // The written half of rule 3. A handler name is not a type, so nothing else tells a press
    // from `onClick`, and the list reads every `on*` member an interface or an alias of a React
    // package declares: one no barrel publishes, a member of a nested shape, an arm of a union
    // and a method as much as a property.
    const root = fixture({
      "packages/studio-react/src/panels/components/LayersRail.tsx":
        "interface LayersRailProps {\n" +
        "  onPress: () => void;\n" +
        "  readonly onClose?: () => void;\n" +
        "  readonly actions: {\n" +
        "    onActivate?(): void;\n" +
        "  };\n" +
        "}\n" +
        "type RailArm = { onTapped: () => void } | { readonly kind: 'idle' };\n" +
        "export const LayersRail = (props: LayersRailProps | RailArm) => null;\n",
      // A member of an object, a parameter and a variable are no declaration of a handler.
      "packages/studio-react/src/panels/rules/rail.ts":
        "export const railHandlers = { onShove: () => undefined };\n" +
        "export const onNudge = (onBump: () => void) => onBump();\n",
    });

    expect(runLint(root).violations.map(printed)).toEqual(
      ["onActivate", "onPress", "onTapped"].map(
        (name) =>
          `[handler-vocabulary] handler:${name} ` +
          "(packages/studio-react/src/panels/components/LayersRail.tsx)",
      ),
    );
  });

  it("refuses a name the vocabulary holds and no interface declares any more", () => {
    // The inverse, so a name removed from the source is removed from the list and cannot
    // admit itself again later. A fixture tree is held to the repository's list and is not
    // what that list is swept against: the sweep runs for a list the caller hands over.
    const root = fixture({
      "packages/elements-react/src/controls/components/ZoomControl.tsx":
        "export interface ZoomControlProps {\n  readonly onZoomIn?: () => void;\n}\n",
    });

    expect(runLint(root).violations).toEqual([]);
    expect(runLint(root, EXCEPTIONS, ["onZoomIn", "onZoomOut"]).violations.map(printed)).toEqual([
      "[handler-vocabulary] handler:onZoomOut (scripts/check/source/handlerVocabulary.mjs)",
    ]);
  });

  it("reads a synonym as a word of the name, first or last, and never as its first letters", () => {
    // `on<Verb><Noun>` and `on<Noun><Verb>` are both the vocabulary's, so the verb is the first
    // word or the last. A noun that begins like a synonym is no synonym: settings are no
    // "set", and an "updated at" is no "update".
    const violations = runLint(
      fixture({
        "packages/elements-react/src/index.ts":
          'export type { RowProps } from "./panels/components/Row.js";\n',
        "packages/elements-react/src/panels/components/Row.tsx":
          "export interface RowProps {\n" +
          "  readonly settings?: string;\n" +
          "  readonly onSettingsChange?: (next: string) => void;\n" +
          "  readonly updatedAt?: string;\n" +
          "  readonly onUpdatedAtChange?: (next: string) => void;\n" +
          "  readonly onSettle?: () => void;\n" +
          "  readonly onPanelDismiss?: () => void;\n" +
          "  readonly onPickRow?: () => void;\n" +
          "}\n",
      }),
      EXCEPTIONS,
      ["onSettingsChange", "onUpdatedAtChange", "onSettle", "onPanelDismiss", "onPickRow"],
    ).violations;

    expect(violations.map(({ hint, name, rule }) => `[${rule}] ${name}: ${hint}`)).toEqual([
      "[handler-verb] RowProps.onPanelDismiss: `Dismiss` is `Close` under a second name: use onPanelClose.",
      "[handler-verb] RowProps.onPickRow: `Pick` is `Select` under a second name: use onSelectRow.",
    ]);
  });

  it("scopes a lifecycle verb to a noun", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/index.ts":
          'export type { MapViewProps } from "./map/components/MapView.js";\n',
        "packages/elements-react/src/map/components/MapView.tsx":
          "export interface MapViewProps {\n  readonly onMapReady?: () => void;\n}\n",
      }),
    ).toContain("handler-lifecycle");
  });

  it("breaks the symmetry of a controlled pair", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/index.ts":
          'export type { PreferencesPanelProps } from "./panels/components/PreferencesPanel.js";\n',
        "packages/elements-react/src/panels/components/PreferencesPanel.tsx":
          "export interface PreferencesPanelProps {\n" +
          "  readonly value?: string;\n" +
          "  readonly onPreferencesChange?: (next: string) => void;\n" +
          "}\n",
      }),
    ).toContain("controlled-pair");
  });

  it("ends a stateful machine in a synonym of Engine", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/search/engines/search.ts":
          "export class SearchController {}\n",
      }),
    ).toContain("engine-suffix");
  });

  it("ends a machine's interface in a synonym of Engine, not only its class", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/search/engines/search.ts":
          "export interface SearchSession { readonly query: string }\n",
      }),
    ).toContain("engine-suffix");
  });

  it("requires no suffix of a type under `engines/` that is named for what it is", () => {
    // The rule the gate holds is the refusal of a synonym. `engines/` also files what a
    // machine is made of (a map, a layer, a throttle), and none of those is renamed to end in
    // `Engine`.
    expect(
      rulesFor({
        "packages/elements-react/src/editor/engines/tileWarmer.ts":
          "export class TileWarmer {}\n" + "export interface WarmLayer { readonly id: string }\n",
      }),
    ).toEqual([]);
  });

  it("leaves the five words to the domain outside `engines/`", () => {
    // `sdk/SPEC.md` §9's boundary: a machine is what the layout files under `engines/`, and
    // plain data describing an edit in progress may be called an edit session.
    expect(
      rulesFor({
        "packages/studio-react/src/segments/stores/segmentEdit.ts":
          "export interface SegmentEditSession { readonly draft: string }\n",
      }),
    ).not.toContain("engine-suffix");
  });

  it("leads a null-object type with a word that is not `inert`", () => {
    expect(
      rulesFor({
        "packages/studio-react/src/seams/rules/storage.ts": "export class NoopStudioStorage {}\n",
      }),
    ).toContain("seam-adjective");
  });

  it("reads the first word whole, and leaves a constant alone", () => {
    // `nullable` is not `null`, and a SCREAMING_SNAKE constant is never a seam: both are names
    // a word-prefix match would have reported.
    expect(
      rulesFor({
        "packages/studio-react/src/viewer/rules/scope.ts":
          "export const NO_PERSONAL_SCOPE = 'none';\n" +
          "export const nullableLabel = (value: string | null) => value ?? '';\n" +
          "export const normalizeBoundingBox = (box: number[]) => box;\n",
      }),
    ).not.toContain("seam-adjective");
  });

  it("names a type for what it is, never a helper", () => {
    expect(
      rulesFor({
        "packages/elements-react/src/geo/rules/format.ts": "export class FormatHelper {}\n",
      }),
    ).toContain("vague-name");
  });

  it("leads a null-object seam with an adjective that is not `inert`", () => {
    expect(
      rulesFor({
        "packages/studio-react/src/index.ts":
          'export { silentStudioNotify } from "./seams/rules/notify.js";\n',
        "packages/studio-react/src/seams/rules/notify.ts":
          "export const silentStudioNotify = () => undefined;\n",
      }),
    ).toContain("seam-adjective");
  });

  it("reads an entry point at the module its manifest names, whatever the file is called", () => {
    // An entry point is the module its manifest's source condition names, and that is not
    // always `src/<subpath>/index.ts`: `@mountaya/client/browser` is `src/browser.ts`. A walk
    // that guessed the path from the subpath would find no file there and read no name.
    expect(
      rulesFor({
        "packages/elements-react/package.json": JSON.stringify({
          exports: {
            ".": { "@mountaya/source": "./src/index.ts" },
            "./browser": { "@mountaya/source": "./src/browser.ts" },
          },
          name: "@mountaya/elements-react",
        }),
        "packages/elements-react/src/browser.ts":
          'export { memoryStorage as noopStorage } from "./seams/rules/storage.js";\n',
        "packages/elements-react/src/seams/rules/storage.ts":
          "export const memoryStorage = () => undefined;\n",
      }),
    ).toEqual(["seam-adjective"]);
  });

  it("refuses an entry point whose module it cannot read, by name", () => {
    // The other way a walk goes quiet: an entry that names no source, or a source that is not
    // on the disk, read as a package that publishes nothing there.
    const manifest = (entry) =>
      JSON.stringify({
        exports: { ".": { "@mountaya/source": "./src/index.ts" }, "./ghost": entry },
        name: "@mountaya/elements-react",
      });

    expect(() =>
      runLint(
        fixture({
          "packages/elements-react/package.json": manifest({
            "@mountaya/source": "./src/ghost.ts",
          }),
        }),
      ),
    ).toThrow("@mountaya/elements-react ./ghost names ./src/ghost.ts, which is not on the disk");
    expect(() =>
      runLint(
        fixture({
          "packages/elements-react/package.json": manifest({ import: "./dist/ghost.js" }),
        }),
      ),
    ).toThrow("@mountaya/elements-react ./ghost names no module under `@mountaya/source`");
  });

  it("leaves a component whose props name no entity alone", () => {
    // The rule's own boundary. `MapView`, `ZoomControl`, `Glyph` and `EmptyState` are correct
    // BECAUSE they take no subject, and a rule that demanded one of every component would
    // rename all four to something worse.
    expect(
      rulesFor({
        "packages/elements-react/src/index.ts":
          'export { ZoomControl } from "./controls/components/ZoomControl.js";\n',
        "packages/elements-react/src/controls/components/ZoomControl.tsx":
          "export interface ZoomControlProps {\n" +
          "  readonly className?: string;\n" +
          "  readonly disabled?: boolean;\n" +
          "  readonly markerId?: string;\n" +
          "}\n" +
          "export const ZoomControl = (props: ZoomControlProps) => null;\n",
      }),
    ).toEqual([]);
  });
});

/** The module of the fixture below that holds every binding rule 5 refuses. */
const REFUSED_MODULE = "packages/elements-react/src/geo/rules/refused.ts";

/** The module of the fixture below that holds every binding rule 5 keeps. */
const KEPT_MODULE = "packages/elements-react/src/geo/rules/kept.ts";

/**
 * The bindings rule 5 refuses, keyed by name and valued by the kind of value each one stands for.
 *
 * Some are not an object for certain, and are refused because nothing says what they hold.
 * `UNRESOLVED_VALUE` imports from a module that does not exist, so the checker reads it as
 * `any`: a gate that passed it would pass a whole tree whose imports had stopped resolving.
 * `UNKNOWN_VALUE` and `NEVER_VALUE` are what a call is declared to return, `UNBOUNDED` is a
 * type parameter with no constraint, and `EVOLVING_TABLE` is a `let` with no annotation, which
 * the checker types by what is assigned to it later and reads as `any` where it is declared.
 *
 * `ACTIVE_TABLE`, `LEGACY_TABLE` and `LIVE_ENTRIES` are a `let` or a `var` that starts as a
 * primitive or an array and is declared to hold an object as well. Each holds whatever it is
 * assigned later, so the value it starts with settles nothing. `LIVE_STOPS` is the same shape on
 * a static member that can be assigned.
 *
 * `RIDGE_FACTORY` and `RIDGE_SCALE` are a function and a class declared under a constant's name,
 * refused on sight (`REFUSED_ON_SIGHT`). `RIDGE_LABELS`, `DEFAULT_TABLE`, `KEPT_RULES`,
 * `PUBLISHED_PALETTE` and `KEPT_NAMESPACE` are bound by no statement at all: an import or an
 * export gives an object the name.
 */
const refusedConstants = {
  ACTIVE_TABLE: "a `let` that starts as `null` and admits an object",
  ALIAS_OF_OBJECT: "an alias of an object",
  ANNOTATED_ONLY: "a union that admits an object",
  ARROW_FUNCTION: "an arrow function",
  CALL_RESULT: "a call that returns an object",
  CONST_OBJECT: "an object under `as const`",
  DEFAULT_TABLE: "an object imported by default",
  EVOLVING_TABLE: "a `let` that starts as `null`, with no annotation",
  FIRST_TABLE: "an object read by index",
  GENERIC_TABLE: "a type parameter constrained to an object",
  H3_CELLS: "an object under a name that carries a digit",
  INDEXED_TABLE: "an `ArrayLike`",
  KEPT_NAMESPACE: "a module's namespace exported under `* as`",
  KEPT_RULES: "a module's namespace imported under `* as`",
  LEGACY_TABLE: "a `var` that starts as a number and admits an object",
  LIVE_ENTRIES: "a `let` that starts as an array literal and admits a `Set`",
  LIVE_STOPS: "a static member that starts as an array literal and admits an object",
  MAP_OF_SLUGS: "a `Map`",
  NESTED_TABLE: "an object bound inside a function",
  NEVER_VALUE: "a value the checker reads as `never`",
  OBJECT_LITERAL: "an object literal",
  PUBLISHED_PALETTE: "an object exported under an alias",
  RIDGE_ENTRY: "an object bound by destructuring",
  RIDGE_FACTORY: "a function declared under the name",
  RIDGE_LABELS: "an object imported under an alias",
  RIDGE_SCALE: "a class declared under the name",
  SAMPLES: "a typed array",
  SET_OF_SLUGS: "a `Set`",
  SLUG_PATTERN: "a regular expression",
  STOPS: "a static member over an object",
  UNBOUNDED: "a type parameter nothing constrains",
  UNKNOWN_VALUE: "a value the checker reads as `unknown`",
  UNRESOLVED_VALUE: "a value the checker cannot resolve",
  VOID_VALUE: "a value typed `void`",
};

/** The names of `refusedConstants` a declaration refuses by itself, so the checker is never asked. */
const REFUSED_ON_SIGHT = ["RIDGE_FACTORY", "RIDGE_SCALE"];

/**
 * The bindings rule 5 keeps, keyed by name and valued by the way each one reaches a primitive or
 * an array. `SETTLED_BY_SYNTAX` names the ones an initializer settles; every other one is a
 * question for the checker, and a rule that judged the initializer would refuse it.
 */
const keptConstants = {
  ALIAS_OF_ARRAY: "an alias of an array",
  ASSERTED_LABEL: "an object literal asserted to be a string",
  ASSERTED_TABLE: "a string literal asserted to be an object",
  COUNTER: "a `let` over a number, with no annotation",
  DAY_MS: "arithmetic over literals",
  DEFAULT_SLUG: "a branded string a call returns",
  DEGREES_TO_RADIANS: "arithmetic over a read",
  EARTH_RADIUS_M: "a number literal",
  FROZEN_SLUGS: "an array `Object.freeze` returns",
  GENERIC_ID: "an indexed access whose constraint is a string",
  GENERIC_KEY: "a type parameter constrained to a string",
  GENERIC_LIST: "a type parameter constrained to an array",
  HAS_SLUGS: "a boolean a comparison yields",
  MATCHED: "a match result, or `null`",
  MAX_ZOOM: "a static member over a number literal",
  MAYBE_SLUG: "a union of a string and `null`",
  NEGATIVE_OFFSET: "a negated literal",
  OPEN_SLOT: "an exported `let` that starts as `null`, with no annotation",
  OPTIONAL_LABEL: "a union of primitives",
  OUTER_RING: "an interface that extends an array",
  PENDING_LABEL: "an annotation with no initializer",
  PRIVATE_KEY: "a symbol `Symbol()` returns",
  PUBLISHED_SLUGS: "a tuple exported under an alias",
  RETYPED_LIST: "an array literal under an angle-bracket assertion, in parentheses",
  RETYPED_SLUGS: "an array literal asserted to be an object",
  RIDGE_SLUGS: "a tuple imported under an alias",
  SLUGS: "an array literal",
  SLUG_COUNT: "a `.length` read",
  SLUG_TOTAL: "a bigint `BigInt(...)` returns",
  STOP_COUNT: "a static member over a `.length` read",
  TABLE_ROW: "an interface imported under an alias, which names no value",
  TILE_URL: "a template over a constant",
  TIMEOUT_LABEL: "a template over literals",
  TUPLE_LENGTH: "a number bound by destructuring",
  UPPER_SLUGS: "a `.map(...)` over a tuple",
};

/**
 * The names of `keptConstants` an initializer settles, so the checker is never asked.
 *
 * `RETYPED_SLUGS` and `ASSERTED_TABLE` are the ones the two passes would answer differently: the
 * value of each is an array or a literal and its asserted type is an object. The rule is by
 * value, so the initializer wins. `ASSERTED_LABEL` is the other way round, an object literal
 * asserted to be a string: no initializer settles an object, so the checker is asked and
 * answers from the assertion. `COUNTER` is a literal as well and is not here: it is a `let`, and
 * only a `const` is settled by what it starts as. `OPEN_SLOT` is a `let` over `null` with no
 * annotation, which the checker types `null` because it is exported: `EVOLVING_TABLE` of the
 * refused table is the same statement with no `export`, and reads as `any`.
 */
const SETTLED_BY_SYNTAX = [
  "ASSERTED_TABLE",
  "DAY_MS",
  "EARTH_RADIUS_M",
  "MAX_ZOOM",
  "NEGATIVE_OFFSET",
  "RETYPED_LIST",
  "RETYPED_SLUGS",
  "SLUGS",
  "TIMEOUT_LABEL",
];

/** The fixture both tables describe, linted once: every case below reads the same result. */
const lintConstants = () =>
  runLint(
    fixture({
      "packages/elements-react/src/geo/rules/defaulted.ts":
        "const table = { ridge: 1 };\n" + "export default table;\n",
      [REFUSED_MODULE]:
        'import { missing } from "./nowhere.js";\n' +
        'import DEFAULT_TABLE from "./defaulted.js";\n' +
        'import { ridgeLabels as RIDGE_LABELS } from "./kept.js";\n' +
        'import * as KEPT_RULES from "./kept.js";\n' +
        "export interface Table {\n" +
        "  readonly ridge: number;\n" +
        "}\n" +
        "declare const read: () => unknown;\n" +
        "declare const fail: () => never;\n" +
        "declare const run: () => void;\n" +
        "declare const indexed: ArrayLike<number>;\n" +
        "declare const tables: readonly Table[];\n" +
        'const palette = { ridge: "#1f2933" };\n' +
        "const describeRidge = () => ({ ridge: 1 });\n" +
        "export const OBJECT_LITERAL = { ridge: 1 };\n" +
        "export const H3_CELLS = { resolution: 9 };\n" +
        'export const SET_OF_SLUGS = new Set(["hiking"]);\n' +
        'export const MAP_OF_SLUGS = new Map([["hiking", 1]]);\n' +
        "export const SLUG_PATTERN = /^[a-z]+$/;\n" +
        "export const ARROW_FUNCTION = (value: number) => value * 2;\n" +
        "export const CONST_OBJECT = { ridge: 1 } as const;\n" +
        "export const ALIAS_OF_OBJECT = palette;\n" +
        "export const CALL_RESULT = describeRidge();\n" +
        "export const UNRESOLVED_VALUE = missing;\n" +
        "export let ANNOTATED_ONLY: { ridge: number } | undefined;\n" +
        "export let ACTIVE_TABLE: Table | null = null;\n" +
        "export var LEGACY_TABLE: Table | 0 = 0;\n" +
        "export let LIVE_ENTRIES: string[] | Set<string> = [];\n" +
        "let EVOLVING_TABLE = null;\n" +
        "export const FIRST_TABLE = tables[0];\n" +
        "export const UNKNOWN_VALUE = read();\n" +
        "export const NEVER_VALUE = fail();\n" +
        "export const VOID_VALUE = run();\n" +
        "export function RIDGE_FACTORY() {\n" +
        "  return DEFAULT_TABLE.ridge + KEPT_RULES.EARTH_RADIUS_M;\n" +
        "}\n" +
        "export class RIDGE_SCALE {}\n" +
        "export class RidgeScale {\n" +
        "  static readonly STOPS = { max: 22, min: 0 };\n" +
        "  static LIVE_STOPS: readonly number[] | Table = [];\n" +
        "}\n" +
        "export const ridgeLabel = () => RIDGE_LABELS.ridge;\n" +
        'export const ridgeSlugs = ["ridge"] as const;\n' +
        "export { palette as PUBLISHED_PALETTE };\n" +
        'export * as KEPT_NAMESPACE from "./kept.js";\n' +
        "export const SAMPLES = new Float64Array(4);\n" +
        "export const INDEXED_TABLE = indexed;\n" +
        'export const { ridge: RIDGE_ENTRY } = { ridge: { color: "#1f2933" } };\n' +
        "export const ridgeTable = () => {\n" +
        "  const NESTED_TABLE = { ridge: 1 };\n" +
        "  return NESTED_TABLE;\n" +
        "};\n" +
        "export const anyOf = <T>(value: T) => {\n" +
        "  const UNBOUNDED = value;\n" +
        "  return UNBOUNDED;\n" +
        "};\n" +
        "export const tableOf = <T extends Table>(value: T) => {\n" +
        "  const GENERIC_TABLE = value;\n" +
        "  EVOLVING_TABLE = value;\n" +
        "  return GENERIC_TABLE;\n" +
        "};\n",
      [KEPT_MODULE]:
        'const slugs = ["hiking", "cycling"] as const;\n' +
        'type Slug = string & { readonly brand: "Slug" };\n' +
        "interface Ring extends Array<readonly [number, number]> {}\n" +
        "declare const ring: Ring;\n" +
        "const slug = (value: string) => value as Slug;\n" +
        "export const EARTH_RADIUS_M = 6_371_008.8;\n" +
        `export const TILE_URL = \`https://tiles.example/\${EARTH_RADIUS_M}\`;\n` +
        'export const PRIVATE_KEY = Symbol("key");\n' +
        'export const SLUGS = ["hiking", "cycling"];\n' +
        "export const NEGATIVE_OFFSET = -1;\n" +
        "export const DAY_MS = 24 * 60 * 60 * 1000;\n" +
        `export const TIMEOUT_LABEL = \`\${30}s\`;\n` +
        'export const RETYPED_SLUGS = ["hiking"] as unknown as Readonly<Record<number, string>>;\n' +
        'export const RETYPED_LIST = <Readonly<Record<number, string>>>(<unknown>["hiking"]);\n' +
        "export const UPPER_SLUGS = slugs.map((entry) => entry.toUpperCase());\n" +
        "export const ALIAS_OF_ARRAY = slugs;\n" +
        "export const SLUG_COUNT = slugs.length;\n" +
        'export const FROZEN_SLUGS = Object.freeze(["hiking"]);\n' +
        "export const DEGREES_TO_RADIANS = Math.PI / 180;\n" +
        'export const OPTIONAL_LABEL = SLUG_COUNT > 1 ? "many" : undefined;\n' +
        'export const DEFAULT_SLUG = slug("hiking");\n' +
        "export const { length: TUPLE_LENGTH } = slugs;\n" +
        "export let PENDING_LABEL: string | undefined;\n" +
        "export let COUNTER = 0;\n" +
        "export let OPEN_SLOT = null;\n" +
        "export const ASSERTED_LABEL = { ridge: 1 } as unknown as string;\n" +
        'export const ASSERTED_TABLE = "ridge" as unknown as { readonly ridge: number };\n' +
        'export const ridgeLabels = { ridge: "Ridge" };\n' +
        "export { slugs as PUBLISHED_SLUGS };\n" +
        "export const HAS_SLUGS = slugs.length > 0;\n" +
        "export const SLUG_TOTAL = BigInt(slugs.length);\n" +
        "export const MAYBE_SLUG = SLUG_COUNT > 1 ? slugs[0] : null;\n" +
        'export const MATCHED = "peak-1".match(/\\d+/);\n' +
        "export const OUTER_RING = ring;\n" +
        "export const keyOf = <T extends string>(value: T) => {\n" +
        "  const GENERIC_KEY = value;\n" +
        "  return GENERIC_KEY;\n" +
        "};\n" +
        "export const listOf = <T extends readonly number[]>(value: T) => {\n" +
        "  const GENERIC_LIST = value;\n" +
        "  return GENERIC_LIST;\n" +
        "};\n" +
        "export const idOf = <T extends { readonly id: string }>(value: T) => {\n" +
        '  const GENERIC_ID: T["id"] = value.id;\n' +
        "  return GENERIC_ID;\n" +
        "};\n" +
        // A static member, settled by its initializer or put to the checker, and the names an
        // import gives: a tuple, and an interface, which is a type and names no value.
        "export class ZoomScale {\n" +
        "  static readonly MAX_ZOOM = 22;\n" +
        "  static readonly STOP_COUNT = slugs.length;\n" +
        // What the rule does not read, whatever it holds: an instance member of a class.
        "  readonly STOPS = { max: 22, min: 0 };\n" +
        "}\n" +
        'import { ridgeSlugs as RIDGE_SLUGS, ridgeTable, Table as TABLE_ROW } from "./refused.js";\n' +
        // Then one capital alone, which is not a constant's spelling, a member of an object, a
        // name imported as a type, a parameter and a `catch` variable.
        "export const K = { ridge: 1 };\n" +
        "export const zoomLimits = { MAX_ZOOM: { studio: 22 } };\n" +
        'import type { Table as TABLE_SHAPE } from "./refused.js";\n' +
        "export const firstRidge = (table: TABLE_SHAPE | TABLE_ROW) => table.ridge + RIDGE_SLUGS.length;\n" +
        "export const scaleBy = (FACTOR: { by: number }) => FACTOR.by * ridgeTable().ridge;\n" +
        "export const attempt = () => {\n" +
        "  try {\n" +
        "    return scaleBy({ by: 2 });\n" +
        "  } catch (FAILURE) {\n" +
        "    return FAILURE;\n" +
        "  }\n" +
        "};\n",
    }),
  );

describe("rule 5 judges a constant by its value", () => {
  let linted;
  const constants = () => {
    linted ??= lintConstants();

    return linted;
  };

  it.each(Object.entries(refusedConstants))(
    "refuses %s over %s",
    (name) => {
      const violation = constants().violations.find(
        (candidate) => candidate.name === `${REFUSED_MODULE} ${name}`,
      );

      expect(violation, `${name} is not reported`).toBeDefined();
      expect(violation.rule).toBe("constant-case");
      expect(violation.where).toMatch(new RegExp(`^${REFUSED_MODULE}:\\d+$`));
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it.each(Object.entries(keptConstants))(
    "keeps %s over %s",
    (name) => {
      expect(constants().violations.map((violation) => violation.name)).not.toContain(
        `${KEPT_MODULE} ${name}`,
      );
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "reports the refused bindings and nothing else, having read every one",
    () => {
      // The other half of the kept table, which a gate that read nothing would also satisfy:
      // every name of both modules is counted, and the checker is asked about each one that
      // neither an initializer settles nor a declaration refuses. The kept module also binds an
      // object to one capital, and spells a member of an object, an instance member of a
      // class, a type's import, a parameter and a `catch` variable as constants, each over an
      // object: the rule reads none of them, so none is in either sum or in the report.
      const { stats, violations } = constants();
      const refused = Object.keys(refusedConstants);
      const kept = Object.keys(keptConstants);

      expect(violations.map((violation) => violation.name).sort()).toEqual(
        refused.map((name) => `${REFUSED_MODULE} ${name}`).sort(),
      );
      expect(stats.constants).toBe(refused.length + kept.length);
      expect(stats.constantQuestions).toBe(
        refused.length + kept.length - SETTLED_BY_SYNTAX.length - REFUSED_ON_SIGHT.length,
      );
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "says what the checker read, so the hint names the repair",
    () => {
      // The repair differs, and the hint has to say which. An object takes another name. A
      // value the checker could not resolve takes an annotation or a repaired import, and
      // renaming it would hide the import that stopped resolving. A type parameter takes a
      // constraint, when a primitive or an array is what it holds.
      const hintFor = (name) =>
        constants().violations.find((violation) => violation.name === `${REFUSED_MODULE} ${name}`)
          ?.hint;

      expect(hintFor("SET_OF_SLUGS")).toContain("It holds `Set<string>`");
      expect(hintFor("SET_OF_SLUGS")).toContain("is neither a primitive nor an array");
      expect(hintFor("SET_OF_SLUGS")).toContain("Name it like any other value");

      for (const [name, read] of [
        ["UNRESOLVED_VALUE", "any"],
        ["EVOLVING_TABLE", "any"],
        ["UNKNOWN_VALUE", "unknown"],
        ["NEVER_VALUE", "never"],
      ]) {
        expect(hintFor(name)).toContain(`The checker reads it as \`${read}\``);
        expect(hintFor(name)).toContain("Annotate the binding");
      }

      for (const name of ["UNBOUNDED", "GENERIC_TABLE"]) {
        expect(hintFor(name)).toContain(
          "It holds `T`, which no constraint narrows to a primitive or an array",
        );
        expect(hintFor(name)).toContain("Constrain the type it is declared with");
      }

      // A `let` is read by the type it is declared to hold, whatever it starts as.
      expect(hintFor("ACTIVE_TABLE")).toContain("It holds `Table | null`");

      // `void` is no primitive a name can hold, and it is not unresolved either: the hint is
      // the object's.
      expect(hintFor("VOID_VALUE")).toContain(
        "It holds `void`, which is neither a primitive nor an array",
      );

      // A declaration says what it is, so the hint names it and the checker is not asked.
      expect(hintFor("RIDGE_FACTORY")).toContain("It declares a function");
      expect(hintFor("RIDGE_SCALE")).toContain("It declares a class");

      // An alias is read by the value it names, wherever that is declared.
      expect(hintFor("RIDGE_LABELS")).toContain("It holds `{ ridge: string; }`");
      expect(hintFor("PUBLISHED_PALETTE")).toContain("It holds `{ ridge: string; }`");

      // The fixture is read under this repository's own compiler options and has none of its
      // own: `noUncheckedIndexedAccess` is what puts `undefined` in an indexed read.
      expect(hintFor("FIRST_TABLE")).toContain("It holds `Table | undefined`");
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "reports a name a module binds twice once, with both lines, under one exemption",
    () => {
      const module = "packages/studio-react/src/map/rules/palette.ts";
      const root = fixture({
        [module]:
          "export const light = () => {\n" +
          "  const PALETTE = { ridge: '#fff' };\n" +
          "  return PALETTE;\n" +
          "};\n" +
          "export const dark = () => {\n" +
          "  const PALETTE = { ridge: '#000' };\n" +
          "  return PALETTE;\n" +
          "};\n",
      });

      expect(runLint(root).violations.map(printed)).toEqual([
        `[constant-case] ${module} PALETTE (${module}:2, 6)`,
      ]);

      // The freshness sweep counts one reported violation per allowlisted name, so an entry
      // that covers both bindings has to answer to one violation rather than two.
      const excused = runLint(root, { [`${module} PALETTE`]: "Both tables, for one reason." });

      expect(excused.violations).toEqual([]);
      expect(excused.exempt.map((violation) => violation.name)).toEqual([`${module} PALETTE`]);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "reads tests, harnesses, examples and suites, and leaves JavaScript alone",
    () => {
      // The reach, by path. Every TypeScript module holds the same object under the same name,
      // and so do two scripts: the rule is written for TypeScript, and a gate's own lists are
      // printed by name in its count line.
      const table = "export const PALETTE = { ridge: 1 };\n";
      const read = [
        "examples/viewer/src/main.ts",
        "examples/viewer/vite.config.ts",
        "packages/studio-react/bench/palette.bench.ts",
        "packages/studio-react/scripts/palette.d.ts",
        "packages/studio-react/src/map/rules/palette.test.ts",
        "packages/studio-react/src/map/rules/palette.ts",
        "packages/studio-react/test/paletteHelpers.tsx",
        "tests/browser/specs/palette.spec.ts",
        "tests/consumer/vitest.config.mts",
      ];
      const { violations } = runLint(
        fixture({
          ...Object.fromEntries(read.map((path) => [path, table])),
          "packages/studio-react/scripts/generate-palette.mjs": table,
          "scripts/palette.test.mjs": table,
        }),
      );

      expect(violations.map(printed).sort()).toEqual(
        read.map((path) => `[constant-case] ${path} PALETTE (${path}:1)`),
      );
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "steps over a generated module, and the skip found one",
    () => {
      // The generated boundary, with its twin beside it: the same text under a hand-written
      // name is refused, so the module's name is what excused the first one.
      const glyphs = "export const GLYPHS = { peak: 'M0 0' };\n";
      const root = fixture({
        "packages/elements-react/src/icons/rules/glyphs.gen.ts": glyphs,
        "packages/elements-react/src/icons/rules/glyphs.ts": glyphs,
      });

      expect(runLint(root).violations.map((violation) => violation.name)).toEqual([
        "packages/elements-react/src/icons/rules/glyphs.ts GLYPHS",
      ]);
      expect(constantSources(root).generated).toEqual([
        "packages/elements-react/src/icons/rules/glyphs.gen.ts",
      ]);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "judges a constant derived from another package's constant against that package's source",
    () => {
      // The fixture's manifests publish one condition, `@mountaya/source`, and no build
      // output exists, so the import resolves only when the program reads the tree under that
      // condition. Read any other way `AXES` is `any`, and both constants are refused.
      const module = "packages/studio-react/src/map/rules/axes.ts";
      const root = fixture({
        "packages/elements-react/src/index.ts": 'export const AXES = ["x", "y"] as const;\n',
        [module]:
          'import { AXES } from "@mountaya/elements-react";\n' +
          "export const AXIS_COUNT = AXES.length;\n" +
          "export const FIRST_AXIS = AXES[0];\n" +
          "export const axes = { first: FIRST_AXIS };\n" +
          "export const AXIS_TABLE = axes;\n",
      });

      // The link npm writes for a workspace, which is how one package finds another.
      mkdirSync(join(root, "node_modules", "@mountaya"), { recursive: true });
      symlinkSync(
        join(root, "packages", "elements-react"),
        join(root, "node_modules", "@mountaya", "elements-react"),
        "dir",
      );

      const { stats, violations } = runLint(root);

      // The object beside them is the control: the module was put to the checker.
      expect(violations.map(printed)).toEqual([
        `[constant-case] ${module} AXIS_TABLE (${module}:5)`,
      ]);
      expect(stats.constantQuestions).toBe(3);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "reads a global another module of the tree declares, as that project's own type-check does",
    () => {
      // Neither constant's module imports the module that declares what it reads: a declaration
      // file a package keeps beside its sources, and a `declare global` in a harness. A program
      // rooted at the asking modules alone holds neither declaration, reads both names as
      // `any`, and refuses two primitives.
      const versions = "packages/elements-react/src/rules/version.ts";
      const { stats, violations } = runLint(
        fixture({
          "packages/elements-react/src/build.d.ts":
            "declare const __BUILD__: string;\n" +
            "declare const __LIMITS__: { readonly ridge: number };\n",
          [versions]:
            "export const BUILD_ID = __BUILD__;\n" + "export const BUILD_LIMITS = __LIMITS__;\n",
          "tests/browser/fixtures/window.ts":
            "declare global {\n" +
            "  interface Window {\n" +
            "    readonly harnessSeed: number;\n" +
            "  }\n" +
            "}\n" +
            "export {};\n",
          "tests/browser/specs/seed.spec.ts": "export const SEED = window.harnessSeed;\n",
        }),
      );

      // The object beside them is the control: the global was resolved, not waved through.
      expect(violations.map(printed)).toEqual([
        `[constant-case] ${versions} BUILD_LIMITS (${versions}:2)`,
      ]);
      expect(violations[0]?.hint).toContain("It holds `{ readonly ridge: number; }`");
      expect(stats.constantQuestions).toBe(3);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "answers the same from another working directory",
    () => {
      // The compiler looks for `@types` beside the working directory unless it is told where.
      // Every case above runs from the repository root, where that default finds them, so only
      // a run started elsewhere can tell: without Node's types a suite's `node:` import stops
      // resolving, and the constants read through one are refused as `any`.
      //
      // Node names a module by its real path, and the gate compares that with the path it was
      // started by, so the path handed over is the real one.
      const { status, stderr, stdout } = spawnSync(
        process.execPath,
        [realpathSync(join(import.meta.dirname, "lint-naming.mjs"))],
        { cwd: tmpdir(), encoding: "utf8" },
      );
      const reported = [...stderr.matchAll(/^ {6}- (.+) {2}\(.+\)$/gm)].map(([, name]) => name);

      expect(stdout).toBe(
        `lint-naming: ${actual.checked} checked, ${actual.exempt.length} exempt\n`,
      );
      expect(reported.sort()).toEqual(actual.violations.map(({ name }) => name).sort());
      expect(status).toBe(actual.violations.length === 0 ? 0 : 1);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "reads a tree with no suite under the house's compiler options, from any working directory",
    () => {
      // The real tree cannot hold these three options: every module is a root of its program,
      // so Node's types reach it through the suites' own test runner and the gate answers the
      // same with any of them gone. A tree of two modules has nothing else to lean on. Node's
      // types come from the test base's `types`, found where `typeRoots` pins them and not
      // beside the working directory, and an element's `key` is a string or `null` only under
      // the JSX transform: read any other way each constant is `any`, and refused.
      const scratch = "packages/elements-react/src/rules/scratch.ts";
      const root = fixture({
        "packages/elements-react/src/components/Mark.tsx":
          'export const MARK_KEY = (<span key="ridge" />).key;\n',
        [scratch]:
          'import { tmpdir } from "node:os";\n' +
          "export const SCRATCH_ROOT = tmpdir();\n" +
          "export const scratch = { root: SCRATCH_ROOT };\n" +
          "export const SCRATCH_TABLE = scratch;\n",
      });

      // React's types, where the transform's own import finds them: beside the fixture.
      mkdirSync(join(root, "node_modules", "@types"), { recursive: true });
      symlinkSync(
        join(ROOT, "node_modules", "@types", "react"),
        join(root, "node_modules", "@types", "react"),
        "dir",
      );

      const gate = pathToFileURL(realpathSync(join(import.meta.dirname, "lint-naming.mjs")));
      const { stderr, stdout } = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { runLint } from ${JSON.stringify(gate.href)};\n` +
            `const { stats, violations } = runLint(${JSON.stringify(root)});\n` +
            "console.log(JSON.stringify({\n" +
            "  names: violations.map(({ name }) => name),\n" +
            "  questions: stats.constantQuestions,\n" +
            "}));\n",
        ],
        { cwd: tmpdir(), encoding: "utf8" },
      );

      expect(stderr).toBe("");
      // The object beside them is the control: both modules were put to the checker.
      expect(JSON.parse(stdout)).toEqual({ names: [`${scratch} SCRATCH_TABLE`], questions: 3 });
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "runs when it is started through a linked path",
    () => {
      // Node names a module by its real path, whatever path started it. A gate that compared
      // the two as text would take itself for an import the day it was started through a link
      // (`/var` and `/tmp` on macOS, a linked checkout anywhere), print nothing and exit 0: a
      // pass by not running.
      const link = join(mkdtempSync(join(tmpdir(), "mtya-naming-link-")), "scripts");
      symlinkSync(import.meta.dirname, link, "dir");

      const { status, stdout } = spawnSync(process.execPath, [join(link, "lint-naming.mjs")], {
        encoding: "utf8",
      });

      expect(stdout).toBe(
        `lint-naming: ${actual.checked} checked, ${actual.exempt.length} exempt\n`,
      );
      expect(status).toBe(actual.violations.length === 0 ? 0 : 1);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it(
    "fails the real-tree case on an object planted in a real module, by path and name",
    () => {
      // A private copy of a module the tree ships, at the path it ships at, with one object
      // planted under a CONSTANT_CASE name. The module's own constants are derived (a sum and
      // an alias), so the copy shows both halves on real text: the checker keeps what the tree
      // holds, and the assertion the real tree is held to fails on the planted name alone.
      const module = "packages/studio-react/src/rules/sizing.ts";
      const text = readFileSync(join(ROOT, module), "utf8");

      expect(
        text,
        `${module} imports something, and a private copy of it cannot stand alone: plant in ` +
          "another module",
      ).not.toMatch(/^import /m);

      const planted = "export const PLANTED_SIZES = { sm: 12 };\n";
      const line = text.split("\n").length;
      // The homonym: the same name over the same object in another package's module.
      const homonym = "packages/elements-react/src/rules/sizing.ts";
      const root = fixture({ [homonym]: planted, [module]: `${text}${planted}` });

      expect(runLint(root).violations.map(printed).sort()).toEqual([
        `[constant-case] ${homonym} PLANTED_SIZES (${homonym}:1)`,
        `[constant-case] ${module} PLANTED_SIZES (${module}:${line})`,
      ]);

      // An exemption is keyed by the path and the name together, so one written for the
      // homonym excuses the homonym and leaves the planted binding reported.
      const excused = runLint(root, {
        [`${homonym} PLANTED_SIZES`]: "The homonym's own reason, which is not this module's.",
      });

      expect(excused.exempt.map((violation) => violation.name)).toEqual([
        `${homonym} PLANTED_SIZES`,
      ]);
      expect(excused.violations.map(printed)).toEqual([
        `[constant-case] ${module} PLANTED_SIZES (${module}:${line})`,
      ]);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );
});

describe("the entity vocabulary is derived AND written", () => {
  it("matches the prop shapes the whole rule exists for", () => {
    // The derivation's control, on the model of `published-vocabulary.test.mjs`: a green run
    // has to be evidence the predicate CAN fire, not evidence that a regular expression
    // compiled. The must-not-match half carries `markerId`, which is the false friend — a
    // marker is a pin an element draws, not a thing a reader has.
    for (const [member, expected] of [
      [{ name: "itineraryId", type: "string" }, "Itinerary"],
      [{ name: "zoneId", type: "string" }, "Zone"],
      [{ name: "collectionId", type: "string" }, "Collection"],
    ]) {
      expect([...entitiesOfProp(member).resolves], member.name).toEqual([expected]);
    }

    expect([...entitiesOfProp({ name: "waypoint", type: "Waypoint" }).mentions]).toEqual([
      "Waypoint",
    ]);
    expect([
      ...entitiesOfProp({ name: "segments", type: "readonly ItinerarySegmentInput[]" }).mentions,
    ]).toEqual(["ItinerarySegment"]);

    for (const member of [
      { name: "height", type: "number" },
      { name: "className", type: "string" },
      { name: "children", type: "ReactNode" },
      { name: "disabled", type: "boolean" },
      { name: "style", type: "ElementStyle" },
      { name: "markerId", type: "string" },
    ]) {
      const named = entitiesOfProp(member);
      expect([...named.resolves, ...named.mentions], member.name).toEqual([]);
    }
  });

  it("is written down, and every member is still a published type", () => {
    // The freshness sweep, on `entry-point-names.test.mjs`'s model. The written half is what
    // stops the derivation calling `MountayaMapOptions` an entity; this is what stops the
    // written half rotting into a set of nouns nothing answers to.
    const published = publishedEntityTypes(ROOT);

    expect(published.size, "the published-type walk resolved almost nothing").toBeGreaterThan(200);
    expect(ENTITY_VOCABULARY.length).toBeGreaterThan(4);

    for (const entity of ENTITY_VOCABULARY) {
      expect(
        published,
        `${entity} is in the entity vocabulary and is no longer a type @mountaya/elements or @mountaya/client publishes`,
      ).toContain(entity);
    }

    // And the discriminator, asserted rather than assumed: these are published PascalCase types
    // a prop is genuinely annotated with, and none of them is a domain entity. If the
    // vocabulary ever absorbs one, the rule starts demanding components lead with a config type.
    for (const notAnEntity of ["MountayaMapOptions", "TileRequestTransform", "ElevationPoint"]) {
      expect(ENTITY_VOCABULARY, notAnEntity).not.toContain(notAnEntity);
    }
  });

  it(
    "reaches the two props the rule was written for",
    () => {
      // Asserted BY HAND, because every other control here would pass over a walk that found
      // the component and read none of its members. `itineraryId` is what makes the profile
      // governed at all; `segments` is what `<ItinerarySegmentTable>` takes for the same reason.
      const component = publishedComponents(ROOT).find(
        ({ name }) => name === "ItineraryProfile" || name === "ElevationProfile",
      );

      expect(component, "the profile element is on no barrel this walk reads").toBeDefined();

      const props = propsTypeOf(component.file, component.name);
      expect(props).toMatch(/Props$/);

      const members = membersOf(props, typeIndex(ROOT));
      const names = members.map(({ name }) => name);
      expect(names).toContain("itineraryId");
      expect(names).toContain("segments");

      const resolved = members.flatMap((member) => [...entitiesOfProp(member).resolves]);
      expect(resolved).toContain("Itinerary");
    },
    NAMING_SCAN_TIMEOUT_MS,
  );
});

/** Every package directory, derived from the workspace the manifests live in. */
const barrelRoots = () =>
  readdirSync(join(ROOT, "packages"))
    .map((name) => join(ROOT, "packages", name))
    .filter((dir) => existsSync(join(dir, "package.json")));

/**
 * Every module entry point the manifests publish, as `"<package> <subpath>"`, read from each
 * `package.json` by this suite and from nothing the gate derives: a list built from the gate's
 * own walk would compare the walk with itself.
 */
const publishedEntries = () =>
  barrelRoots().flatMap((dir) => {
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));

    return Object.keys(manifest.exports ?? {})
      .filter(isModuleSubpath)
      .map((subpath) => `${manifest.name} ${subpath}`);
  });

describe("the walk cannot go quiet", () => {
  it(
    "reads the compound parts, which are on no barrel at all",
    () => {
      // `ElevationProfile`'s eleven parts are attached with `Object.assign` and value-exported
      // from nowhere — the barrel publishes `ProfileChartProps` as a TYPE and the component
      // itself appears on no export list. So a barrel-only walk finds the compound, misses
      // every part, and looks exactly like it worked. `apiShape.test.tsx` is the model.
      const components = publishedComponents(ROOT);
      const parts = components.filter(({ kind }) => kind === "part");

      // A separately failing line on purpose: parts going to zero must not be absorbed into a
      // total that the roots keep healthy.
      expect(parts.length, "the compound-part walk found nothing").toBeGreaterThan(10);

      const names = parts.map(({ name }) => name);
      expect(names).toContain("ItinerarySegmentTableRow");
      expect(
        names.some((name) => name === "ItineraryProfileChart" || name === "ProfileChart"),
        "the profile's chart part is not on the walk",
      ).toBe(true);

      expect(components.filter(({ kind }) => kind === "root").length).toBeGreaterThan(100);

      // And the reader itself, pointed straight at the `Object.assign` it has to parse. The
      // walk above could find the parts through some other path and leave this broken; asking
      // the derivation directly is what makes the eleven a fact rather than a coincidence.
      const attached = partsOf(
        join(ROOT, "packages/elements-react/src/elements/components/ItineraryProfile.tsx"),
        "ItineraryProfile",
      );

      expect(attached.length, "the Object.assign reader found no parts on the profile").toBe(11);
      expect(attached.map(([part]) => part)).toContain("Chart");
      expect(attached.map(([, declared]) => declared)).toContain("ItineraryProfileChart");
    },
    NAMING_SCAN_TIMEOUT_MS,
  );

  it("reads a props annotation the `memo()` double declaration hides", () => {
    // `compound.test.tsx:164-167` records how this one "fixes" a gate by weakening it: a
    // memoized part is declared twice, as `const XRoot = ({…}: XProps)` and as
    // `export const X = memo(XRoot)`, and only the first carries the annotation. Its three
    // controls, ported — a shared props type the name-guessing form cannot express, an ordinary
    // one, and the `memo(function X(…))` shape whose parameter list ends at a body brace.
    const file = (relative) => join(ROOT, "packages", "elements-react", "src", relative);

    expect(propsTypeOf(file("controls/components/ActionControls.tsx"), "DirectionsControl")).toBe(
      "ActionControlProps",
    );
    // The double declaration itself: `const XRoot = ({…}: XProps)` carries the annotation and
    // `export const X = memo(XRoot)` does not, so a ladder that stopped at the first
    // declaration found would report this one as having no props type at all.
    expect(
      propsTypeOf(
        file("elements/components/ItinerarySegmentTableRow.tsx"),
        "ItinerarySegmentTableRow",
      ),
    ).toBe("ItinerarySegmentTableRowProps");
  });

  it("holds every barrel it reads to named re-exports, and names the ones it cannot", () => {
    // `packages/client/src/index.ts` carries eight `export *` declarations, including the
    // 228-name `export type * from "./rest/coreResources.gen.js"` that blinded `sdkTypeShadows`. A
    // star is invisible to this walk, so that barrel is listed out of scope WITH a reason
    // rather than contributing a silent zero — and every barrel that is in scope has to parse
    // to something.
    const starred = [];
    const empty = [];

    for (const packageDir of barrelRoots()) {
      for (const { barrel, name, subpath } of barrelsOf(packageDir)) {
        const entry = `${name} ${subpath}`;
        if (OUT_OF_SCOPE[entry] !== undefined) {
          continue;
        }

        const source = parse(barrel);
        if (hasStarExport(source)) {
          starred.push(entry);
        }

        if (reExports(source).size === 0) {
          empty.push(entry);
        }
      }
    }

    expect(
      starred.sort(),
      "a barrel in scope carries an `export *`, whose names this walk cannot see: list it in " +
        "OUT_OF_SCOPE with what it is instead, or make it a named re-export",
    ).toEqual([]);
    expect(empty.sort(), "a barrel in scope parsed to zero names").toEqual([]);
  });

  it("reads an entry named without an extension as a module, and one that names a file as none", () => {
    // The line every walk over `exports` draws. A module subpath carries no extension, which
    // is what lets its conditions resolve to `.js`, `.cjs` or `.d.ts` by who is asking; a
    // subpath that names a file has nothing left to choose, and publishes that file.
    for (const subpath of [".", "./geo", "./editor/rules"]) {
      expect(isModuleSubpath(subpath), subpath).toBe(true);
    }

    for (const subpath of ["./package.json", "./styles.css", "./maplibre-worker.mjs"]) {
      expect(isModuleSubpath(subpath), subpath).toBe(false);
    }

    expect(
      moduleSubpathsOf({
        exports: { ".": {}, "./geo": {}, "./package.json": "./package.json", "./styles.css": "" },
      }),
    ).toEqual([".", "./geo"]);
    // A manifest that publishes nothing has no module subpath, and is no error to a walk.
    expect(moduleSubpathsOf({ name: "@mountaya/fixture" })).toEqual([]);
  });

  it("reads every barrel the manifests publish, or says why not", () => {
    // The blind spot that is live today one directory over: `studio-react/src/apiShape.test.tsx`
    // imports ONE barrel while the manifest publishes seven entries, so any gate modelled on it
    // inherits a hole in the package that most needs checking. Asserted as a partition, the way
    // `compound.test.tsx` does it — every published entry is walked or named.
    //
    // The two sides are read apart: the entries from the manifests, by this suite, and the
    // barrels from the gate's own walk. An entry whose module the walk does not reach is on
    // the first side alone, and is named.
    const entries = publishedEntries();
    const walked = manifestEntries(ROOT).filter((entry) => OUT_OF_SCOPE[entry] === undefined);

    expect([...walked, ...Object.keys(OUT_OF_SCOPE)].sort()).toEqual([...entries].sort());
    expect(entries.length, "the manifest walk found almost no entry points").toBeGreaterThan(25);
    expect(walked.length).toBeGreaterThan(25);
  });

  it("checked something, and the count it prints is that something", () => {
    // `barrelParity.test.ts`'s "matched almost nothing — check the pattern", one rule at a
    // time. A total would let any one of them collapse to zero unnoticed.
    expect(actual.stats.governed, "rule 1 governs no component").toBeGreaterThan(3);
    expect(actual.stats.handlers, "rule 3 read no handler").toBeGreaterThan(80);
    expect(actual.stats.handlerNames, "rule 3 read almost no handler name").toBeGreaterThan(100);
    expect(actual.stats.engines, "rule 4 found no engine").toBeGreaterThan(15);
    expect(actual.stats.constants, "rule 5 read almost no constant").toBeGreaterThan(1000);
    expect(actual.checked).toBe(
      actual.stats.governed +
        actual.stats.hookCollisions +
        actual.stats.handlers +
        actual.stats.handlerNames +
        actual.stats.engines +
        actual.stats.constants,
    );
  });

  it("asks the checker about the constants no initializer settles", () => {
    // Rule 5's own way of going quiet. A walk that settled every binding by its initializer
    // would never build the program, and the tree's derived constants (a unit conversion's
    // result, a `.length` read, an alias) would be judged by nothing while the count above
    // stayed healthy.
    expect(
      actual.stats.constantQuestions,
      "rule 5 asked the checker almost nothing",
    ).toBeGreaterThan(100);
    expect(actual.stats.constantQuestions).toBeLessThan(actual.stats.constants);
  });

  it("reads every hand-written TypeScript module for rule 5, and steps over the generated ones", () => {
    // By path, because a count cannot say which half of the tree went missing. The suites and
    // the examples are where rule 5 reaches and rules 1 to 4 do not, and the generated modules
    // are the boundary: the skip has to have found some, or it is a pattern that matches
    // nothing and a walk that reads the contract's names as this repository's.
    const { generated, read } = constantSources(ROOT);

    for (const [reason, pattern] of [
      ["a package's source", /^packages\/[^/]+\/src\/.+(?<!\.test)\.tsx?$/],
      ["a package's suite", /^packages\/[^/]+\/src\/.+\.test\.tsx?$/],
      ["a package's shared harness", /^packages\/[^/]+\/test\//],
      ["an example", /^examples\/[^/]+\/src\//],
      ["the browser suite", /^tests\/browser\//],
      ["the consumer suite", /^tests\/consumer\//],
    ]) {
      expect(
        read.some((path) => pattern.test(path)),
        `rule 5 reads no module of ${reason}`,
      ).toBe(true);
    }

    expect(read.filter((path) => path.endsWith(".gen.ts"))).toEqual([]);
    expect(read.filter((path) => !/\.(?:[cm]?ts|tsx)$/.test(path))).toEqual([]);
    expect(generated.length, "the generated skip stepped over nothing").toBeGreaterThan(5);
    expect(generated.filter((path) => !path.endsWith(".gen.ts"))).toEqual([]);
  });

  it("steps over the generated modules in the walk rules 1 to 4 share, and the skip found some", () => {
    // The same boundary on the other walk. Rule 4 reads every name a module under `src/`
    // exports, so the twin control is a machine under a refused suffix: the hand-written one
    // is reported and the generated one beside it is not.
    const machine = "export class SearchController {}\n";
    const root = fixture({
      "packages/elements-react/src/search/engines/search.gen.ts": machine,
      "packages/elements-react/src/search/engines/search.ts": machine,
    });

    expect(runLint(root).violations.map(printed)).toEqual([
      "[engine-suffix] SearchController (packages/elements-react/src/search/engines/search.ts)",
    ]);
    expect(lawSources(root).generated).toEqual([
      "packages/elements-react/src/search/engines/search.gen.ts",
    ]);

    const { generated, read } = lawSources(ROOT);

    expect(generated.length, "the generated skip stepped over nothing").toBeGreaterThan(5);
    expect(generated.filter((path) => !path.endsWith(".gen.ts"))).toEqual([]);
    expect(read.filter((path) => path.endsWith(".gen.ts"))).toEqual([]);
    expect(read.filter((path) => /\.test\.tsx?$/.test(path))).toEqual([]);
    expect(read.length, "rules 1 to 4 walk almost no module").toBeGreaterThan(500);
  });

  it("finds no ambient subject in the studio it was not told about", () => {
    // The scope statement, checked. `@mountaya/studio-react` threads the itinerary, its
    // collection and the owning organization through nearly every surface it has, so none of
    // the three imposes a subject there. A `poiId` or a `zoneId` surfacing on one of those
    // components is a subject nothing is ambient about, and it fails here rather than
    // inheriting a reason written for the itinerary.
    expect(actual.studioSubjects.size, "the studio walk resolved no entity at all").toBeGreaterThan(
      0,
    );
    for (const ambient of STUDIO_AMBIENT_SUBJECTS) {
      expect(
        actual.studioSubjects,
        `${ambient} is declared ambient in the studio and no component there resolves it any more`,
      ).toContain(ambient);
    }

    // And the other half: a studio component resolving something outside the ambient set is
    // governed like any other, which is why `Waypoint` and `Zone` show up here and are not
    // exempt from anything.
    expect([...actual.studioSubjects].sort()).toContain("Zone");
  });
});

describe("the allowlist", () => {
  it("is exactly these entries, each one argued for by name", () => {
    // Asserted by exact contents rather than by size, on `barrelParity.test.ts`'s model: an
    // allowlist that grew by one would otherwise be a passing test. An entry joining this list
    // is a sentence somebody wrote in the same commit.
    expect(Object.keys(EXCEPTIONS).sort()).toEqual([
      "EditorMapViewProps.onClientDestroy",
      "EditorMapViewProps.onClientReady",
      "EditorMapViewProps.onMapReady",
      "ViewerMapViewProps.onClientDestroy",
      "ViewerMapViewProps.onClientReady",
      "ViewerMapViewProps.onMapReady",
      "hook:Activities",
      "hook:Itinerary",
      "hook:Layers",
    ]);
  });

  it("gives every entry a reason, because the shape makes one mandatory", () => {
    for (const [name, reason] of Object.entries(EXCEPTIONS)) {
      expect(typeof reason, name).toBe("string");
      expect(reason.length, `${name} has no reason worth reading`).toBeGreaterThan(60);
    }
  });

  it(
    "drops an entry the day its violation stops existing",
    () => {
      // The freshness sweep, `entry-point-names.test.mjs`'s half that matters most: a stale
      // exemption is a carve-out sitting there waiting for the next name to collide with it.
      // Every allowlisted name must still be something the walk reports.
      const reported = new Set(actual.exempt.map(({ name }) => name));

      for (const name of Object.keys(EXCEPTIONS)) {
        expect(reported, `${name} is allowlisted and is no longer a violation`).toContain(name);
      }

      expect(actual.exempt.length).toBe(Object.keys(EXCEPTIONS).length);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );
});

describe("the tree keeps the law", () => {
  it(
    "has no violation the allowlist does not name",
    () => {
      expect(
        actual.violations.map(({ name, rule, where }) => `[${rule}] ${name} (${where})`).sort(),
      ).toEqual([]);
    },
    NAMING_SCAN_TIMEOUT_MS,
  );
});
