#!/usr/bin/env node
/**
 * One naming law, across every package here.
 *
 *   node scripts/check/source/lint-naming.mjs
 *
 * This is the half of the naming law that can fail. Each rule below is here because the tree
 * was already keeping it and the one place it was not cost a reader something.
 *
 *   1. A published component is `<Subject><Widget>`. The widget is the last token — what it is
 *      on screen. The subject is the domain entity its props ACCEPT, not what it emits or
 *      plots. A component whose props name no entity takes no subject, which is why `MapView`,
 *      `ZoomControl`, `Glyph` and `EmptyState` are all already correct.
 *   2. One subject, one spelling, for hooks. No two exported hooks may name one subject under
 *      two qualifiers — unless each is a different package's own context hook, in which case
 *      each leads with that package's subject and there is one spelling per package.
 *   3. A controlled pair is noun-symmetric (`x` ↔ `onXChange`), a handler verb is never a
 *      synonym of one already in the vocabulary, and a lifecycle verb is bare. Every `on*`
 *      member an interface or a type alias of a React package declares, private or published,
 *      is a name `HANDLER_VOCABULARY` holds (`handlerVocabulary.mjs`), and the list holds no
 *      name the tree has stopped declaring.
 *   4. A type declared in `engines/` never ends in a synonym of `Engine` (`Controller`,
 *      `Manager`, `Session`, `Service`, `Coordinator`): the word for a machine a binding drives
 *      is `Engine`. The gate refuses the synonyms and requires no suffix, since `engines/` also
 *      files what a machine is made of and is named for what it is (`MountayaMap`, a layer, a
 *      marker, a throttle). A null-object seam leads with `inert` and with no other word for
 *      it; a type never ends in Helper or Util. These read every name a module exports,
 *      published or not, as `sdk/SPEC.md` §9 in `mountaya/schemas` states for every SDK.
 *   5. A CONSTANT_CASE name is bound to a primitive or an array, judged by the value it holds: a
 *      string, a number, a bigint, a boolean, a symbol, `null` or `undefined`, a union of
 *      those, or an array or a tuple of anything. An object, a `Set`, a `Map`, a regular
 *      expression, a function and a component are named like any other value. It reads every
 *      `const`, `let` and `var` binding of every hand-written TypeScript module, a test as
 *      much as a source, at any depth and exported or not, and with them a function or a class
 *      declared under such a name, a static member of a class, and a name an import or an
 *      export gives a value (`x as NAME`, a default import, `* as NAME`). The house skill
 *      `typescript-conventions` is the rule's source: CONSTANT_CASE is for a genuinely constant
 *      primitive or array, and a schema, a factory and a configuration object stay
 *      lowerCamelCase.
 *
 * ## Why this is one root gate rather than six package ones
 *
 * Rule 2 compares a hook published by one package against a hook published by another:
 * `useDispatch` and `useStudioDispatch` are one subject under two qualifiers, and
 * `useMountayaTokens` beside `useStudioTokens` is the same shape and NOT a defect. Neither
 * judgement is reachable from inside one package — `compound.test.tsx` says why a per-package
 * gate cannot be shared: it reads its subjects through a real `import * as`, so it only ever
 * runs inside the package whose barrel it names. This one reads barrels off disk instead, so it
 * sees all six at once. Per-package `src/*.test.ts` carries exceptions only.
 *
 * ## Rules 1 to 4 read syntax, and rule 5 asks the checker one question
 *
 * Every token rules 1 to 4 read is in the syntax: `itineraryId`,
 * `readonly ItinerarySegmentInput[]`, `waypoint: Waypoint`, `export class XController`. So they
 * parse with a bare `ts.createSourceFile`, as `barrelParity.test.ts` and
 * `generate-readme-props.mjs` do, rather than standing up the program, host and checker
 * `check-readme-snippets.mjs` needs, a cost worth paying only when a type has to resolve.
 * Nothing they read has to resolve; it has to be READ.
 *
 * Rule 5 is the one a type has to resolve for, because what a name holds is not always written
 * beside it. `Symbol()`, `Object.freeze([...])`, a `.map(...)` over a tuple, a `.length` read,
 * an alias of another constant and the result of a unit conversion are each a primitive or an
 * array no initializer spells as one. A rule that judged the initializer would refuse every one
 * of them or carry each as an exemption, and that list would grow with every constant a
 * conversion derives. So a `const` over a literal or an array literal passes on sight, and
 * every other binding is put to a checker as one question: what type does this name hold? A
 * `let` or a `var` is among them whatever it starts as, because it holds whatever it is
 * assigned later, and the checker answers from the type it is declared to hold.
 *
 * One program answers for every package. It is built only when some binding needs it, and its
 * roots are every module rule 5 reads, whichever of them holds the question: a global one
 * module declares (a declaration file a package keeps beside its sources, a `declare global`
 * in a harness) reaches a constant in another through no import, and a program rooted at the
 * asking modules alone would read that constant as `any`. It reads the tree under the options
 * every suite in `tests/` is type-checked with: an `@mountaya/*` import resolves to `src/`, so
 * a constant derived from another package's constant is judged against today's source rather
 * than against a `dist/` that may be stale or absent.
 *
 * A name the checker reads as `any`, `unknown` or `never` is refused, because a gate that
 * passed what it could not resolve would report a clean tree the day an import stopped
 * resolving. One limit follows from the single set of options: the program loads Node's types
 * and no other project's `types` entry, so a value typed through one (an example's
 * `vite/client`, as in `import.meta.env.DEV`) reads as `any` here and takes an annotation.
 *
 * ## Where the law stops
 *
 * At the generated boundary. `packages/client/src/{rest,tiles,data}/*.gen.ts` reproduce the
 * contract's `operationId`s, `components/schemas` keys and SDL type names without a rename
 * table, and four more generated files carry names their generators chose. A defect in one of
 * those is fixed in `mountaya/schemas`, never renamed here — so every walk below skips
 * `*.gen.ts`, and `lint-naming.test.mjs` asserts the skip found something rather than trusting
 * that it did.
 *
 * Rule 5 stops at a second boundary, the language. It reads TypeScript, and the JavaScript
 * under `scripts/` and under each package's own `scripts/` is outside it. The house rule is
 * written for TypeScript, and the constants that JavaScript binds to an object include the
 * gates' own lists (`EXEMPT`, `RENDERING_TIMERS`, `DESIGN_SYSTEM` and their like), which a gate
 * prints by name in its count line or its failure message: the name is what the reader of a
 * red run searches for.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { exit } from "node:process";
import { fileURLToPath } from "node:url";

import ts from "@typescript/typescript6";

import { isDirectRun } from "../../lib/directRun.mjs";
import { isModuleSubpath } from "../../lib/moduleSubpaths.mjs";
import { isGenerated, keyOf, repositoryFiles } from "../../lib/proseSources.mjs";
import { HANDLER_VOCABULARY } from "./handlerVocabulary.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

/**
 * The domain entities a component may take as its subject.
 *
 * WRITTEN, and short on purpose — this is the half a reader can argue with. The derivation
 * below decides whether a PROP names one of these; this list decides what counts as one at all,
 * and it has to be written because "is this a domain entity" is not a question syntax answers.
 * `MountayaMapOptions`, `TileRequestTransform` and `ElevationPoint` are all published types a
 * prop can be typed with, and none of them is a thing a reader has; an entity is.
 *
 * `Organization` is the member that is NOT here and reads like it should be. The studio
 * resolves an `organizationId` in half a dozen places, but neither `@mountaya/elements` nor
 * `@mountaya/client` publishes a type called `Organization` — the contract spells the shape
 * several other ways — so the freshness sweep would drop it on the first run. An entity whose
 * type a consumer cannot name is a noun, and a noun is not enough to hang a rule on.
 *
 * Neither half can go vacuous alone, which is the point of having two. Empty this list and the
 * must-match table in `lint-naming.test.mjs` fails on the first row. Break the derivation and
 * the same table fails. And the freshness sweep beside it drops a member the day its type stops
 * being published by `@mountaya/elements` or `@mountaya/client`, so the list cannot rot into a
 * set of nouns nothing answers to.
 */
export const ENTITY_VOCABULARY = [
  "Collection",
  "Itinerary",
  "ItinerarySegment",
  "ItineraryWaypoint",
  "Poi",
  "Waypoint",
  "Zone",
];

/**
 * The entities that are AMBIENT in `@mountaya/studio-react`, and therefore impose no subject.
 *
 * The studio is one application editing one itinerary, and it threads that id through nearly
 * every surface it has: `SegmentList`, `PublicationNotice`, `UnpublishedPanel`,
 * `VideoExportWizard`. Under rule 1 read literally, all of them take `Itinerary` as a subject
 * and all of them are misnamed; renaming every one of them to one prefix would name nothing, and
 * a reader would scan a list of things that all start the same way. What a subject has to do is
 * DISTINGUISH, and an id every surface takes cannot.
 *
 * This is a scope statement rather than a carve-out, and it is CHECKED: `lint-naming.test.mjs`
 * fails if a `@mountaya/studio-react` component ever resolves an entity outside this set, and
 * fails a member of the set no component resolves any more. A `collectionId`, a `poiId` or a
 * `zoneId` is NOT ambient and stays governed there: the zone surfaces lead with their subject,
 * which is the evidence that the itinerary's id is different in kind rather than merely more
 * common.
 */
export const STUDIO_AMBIENT_SUBJECTS = new Set(["Itinerary"]);

/**
 * The qualifier a hook name may lead with, and what each one is.
 *
 * `Studio` and `Mountaya` are PACKAGE SUBJECTS: they say which package's context is being read,
 * which is the one thing a qualifier is for. The other three are the competing spellings rule 2
 * exists to collapse, and they stay in this list precisely so the collision is VISIBLE — a
 * qualifier the stripper does not know about is a subject that never collides with anything.
 */
const HOOK_QUALIFIERS = ["Studio", "Mountaya", "Viewer", "Element", "Scoped"];

/** The subject each package's own context hooks lead with. */
const PACKAGE_SUBJECT = {
  "@mountaya/client-react": "Mountaya",
  "@mountaya/elements-react": "Mountaya",
  "@mountaya/studio-react": "Studio",
};

/**
 * The handler verbs, and the synonyms that are not allowed to join them.
 *
 * The vocabulary is `onChange` `onClose` `onError` `onHover` `onSelect` `onClick` `onToggle`
 * `onReady` `onDestroy`, plus `on<Noun><Verb>` and `on<Verb><Noun>` built from them —
 * `onQueryChange`, `onTogglePanel`. That much `elements-react/src/index.ts` already wrote down.
 *
 * What it did not write down is the rule this gate can actually decide: a verb may not be a
 * SYNONYM of one already in the set. `onDismissPanel` beside `onClosePanel` is two words for
 * one event, which is the defect; `onSearch`, `onMerge` and `onRename` are not, because they
 * name an action the component performs rather than a generic event, and there is no verb in
 * the set that already means them. So the gate holds the synonyms and leaves the domain verbs
 * alone — a closed list of every allowed verb would have to include `onKeyDown` and `onBlur`,
 * which are React's names and not ours to legislate.
 */
const VERB_SYNONYMS = {
  Cancel: null,
  Choose: "Select",
  Dismiss: "Close",
  Dispose: "Destroy",
  Hide: "Close",
  Pick: "Select",
  Press: "Click",
  Set: "Change",
  Tap: "Click",
  Teardown: "Destroy",
  Update: "Change",
};

/** The lifecycle verbs, which are reported bare rather than scoped to a noun. */
const LIFECYCLE_VERBS = ["Ready", "Destroy", "Error"];

/** The suffixes that mean `Engine` and are therefore not allowed to sit beside it. */
const ENGINE_SYNONYMS = ["Controller", "Manager", "Session", "Service", "Coordinator"];

/**
 * The adjective a null-object seam leads with, and the ones that mean the same thing.
 *
 * `memory` is deliberately NOT here, and the distinction is the rule's whole point.
 * `memoryStudioStorage` keeps values for the lifetime of the object — it is an IMPLEMENTATION
 * that happens to forget, which a kiosk or a preview render wants on purpose, and its name says
 * so. `inert` is for a seam that does nothing at all, and calling a working store inert would
 * make the adjective mean "not the host's" rather than "does nothing", which is the state the
 * other four spellings were already in.
 */
const SEAM_SYNONYMS = new Set(["null", "noop", "nop", "dummy", "never", "silent", "no"]);

/**
 * The last words that name what a type's author could not say. `sdk/SPEC.md` §9 in
 * `mountaya/schemas` refuses them in every SDK, so a type here says what it is.
 */
const VAGUE_SUFFIXES = ["Helper", "Helpers", "Util", "Utils", "Utility", "Utilities"];

/**
 * The first word of a name, as the law reads it: `noopStorage` and `NoopStorage` lead with
 * `noop`, `NoOpStorage` with `no`, and `nullableValue` with `nullable`, which is not a refused
 * word. A SCREAMING_SNAKE constant is a constant, never a seam, and has no first word here.
 */
const leadingWord = (name) =>
  /^[A-Z0-9_]+$/.test(name) ? "" : (/^[A-Za-z][a-z0-9]*/.exec(name)?.[0] ?? "").toLowerCase();

/** Whether a name leads with a word that means `inert` and goes on to say what it stands in for. */
const leadsWithASeamSynonym = (name) => {
  const lead = leadingWord(name);
  return SEAM_SYNONYMS.has(lead) && name.length > lead.length;
};

/**
 * Every violation that is a decision rather than a defect, keyed by the name, valued by the
 * sentence saying why.
 *
 * Keyed and valued that way so a reason is mandatory BY SHAPE — an entry with no sentence is a
 * syntax error rather than a thing a reviewer has to notice. `entry-point-names.test.mjs` is the
 * precedent, and so is its freshness sweep: `lint-naming.test.mjs` fails on an allowlisted name
 * that no longer exists, because a stale exemption is a carve-out waiting for the next name to
 * collide with it.
 *
 * The CLI prints `N checked, M exempt` on every run, so this list growing is something a reader
 * sees rather than something they would have to go looking for.
 *
 * A rule 5 entry is keyed by the module and the name together, `"<path> <NAME>"` with the path
 * from the repository root, as `no-surplus-exports.test.mjs` keys its own. Two modules may each
 * bind one name, and a sentence written for one of them must not excuse the other. It covers
 * every binding of that name in that module.
 */
export const EXCEPTIONS = {
  "EditorMapViewProps.onClientDestroy":
    "One load announcing more than one subject takes a scope, and this one hands back both a " +
    "facade and a command surface. The rule is argued under `Lifecycle keeps its own words` in " +
    "elements-react/src/index.ts, cited by heading rather than by line, because the line " +
    "number was wrong within a release of being written and pointed a reader at a paragraph " +
    "about `onHover`.",
  "EditorMapViewProps.onClientReady":
    "The scoped half of the same pair: `<MapView>` says `onReady` because it has one subject; " +
    "this element has two and has to say which is ready.",
  "EditorMapViewProps.onMapReady":
    "The other half. Collapsing the three to bare `onReady` would report two different objects " +
    "through one handler and make the argument's type a union the caller has to narrow.",
  "ViewerMapViewProps.onClientDestroy":
    "The view-only twin of `<EditorMapView>` shares its lifecycle, and one load announcing a " +
    "facade and a command surface takes a scope, as `EditorMapViewProps.onClientDestroy` says.",
  "ViewerMapViewProps.onClientReady":
    "The scoped half of the same pair, as on `<EditorMapView>`: this element has two subjects " +
    "and has to say which is ready.",
  "ViewerMapViewProps.onMapReady":
    "The other half, as on `<EditorMapView>`: a bare `onReady` would report two different " +
    "objects through one handler.",
  "hook:Activities":
    "`useActivities` resolves the activity catalogue THROUGH the client and takes its options; " +
    "`useStudioActivities` reads the studio provider's already-resolved list and takes nothing. " +
    "Two kinds of hook sharing a noun, not two spellings of one. Reported against the law " +
    "rather than renamed, because `@mountaya/client-react` names EVERY resource hook for its " +
    "resource and prefixing three of them would break that convention to keep this one. Stated " +
    "without a count on purpose: the number was wrong here before the hooks it described had " +
    "finished moving, and `AGENTS.md` forbids one in prose for exactly that reason.",
  "hook:Itinerary":
    "The same pair one resource up: `useItinerary(id)` is a query and `useStudioItinerary()` " +
    "is the studio's current one. See `hook:Activities`: the decision covers all three together.",
  "hook:Layers":
    "`useLayers` queries the layer manifest through the client; `useMountayaLayers` reads the " +
    "elements provider's resolved state. See `hook:Activities`.",
};

/**
 * The barrels the walk does not read, each with what it is instead.
 *
 * `@mountaya/client`'s root publishes its generated surfaces through star declarations, and
 * exactly one of them is the shape that blinds a syntax walk: `export type * from
 * "./rest/coreResources.gen.js"`, which re-exports every named schema of the core's REST surface
 * under no name this file can see, as the admin unit's entry does its own. The rest are
 * `export * as ns` forms, and a namespace contributes one name — its own — which a walk CAN see.
 *
 * That one is enough. A star export publishes names this gate cannot read, so a rule run over
 * that barrel would report a clean package by reading nothing, which is the failure this
 * repository keeps finding. It is listed out of scope WITH a reason rather than contributing a
 * silent zero, and the header's "Where the law stops" says the same thing from the other side:
 * the names behind it are the contract's, and a defect in one is fixed in `mountaya/schemas`.
 *
 * `@mountaya/client`'s `./events` barrel is in scope and hand-written, so the package is not
 * absent from the gate — only the generated half of it is.
 */
const OUT_OF_SCOPE = {
  "@mountaya/client .":
    "Star declarations over the generated contract surface, one of which is a bare " +
    "`export type *` publishing every REST schema under no name a syntax walk can read. The " +
    "names are `operationId`s and `components/schemas` keys reproduced without a rename table " +
    "(the law stops at the generated boundary), so this barrel would report green by seeing " +
    "nothing.",
  "@mountaya/client ./admin":
    "The admin unit, over a star declaration of the same shape: a bare `export type *` publishing " +
    "every REST schema only the admin unit reaches, beside its operations as a namespace. The " +
    "generated names are the contract's, and a syntax walk reads none of them. Its hand-written " +
    "names, `MountayaAdmin` and webhook receiving, are declared in modules rule 4 reads whether or " +
    "not a barrel publishes them.",
  "@mountaya/client ./browser":
    "The browser-safe variant of the root, over the same star declarations and the same bare " +
    "`export type *`: the generated names it publishes are the contract's, and a syntax walk " +
    "reads none of them. Its hand-written names are the root's own, declared in modules rule 4 " +
    "reads whether or not a barrel publishes them.",
};

/** parse reads a module into a SourceFile — syntax only, which is all a name needs. */
const sources = new Map();
const parse = (file) => {
  let source = sources.get(file);
  if (source === undefined) {
    source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
    sources.set(file, source);
  }

  return source;
};

/** Every `.ts`/`.tsx` under a directory that is not a test, hand-written or generated. */
const modulesUnder = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);

    if (statSync(path).isDirectory()) {
      return modulesUnder(path);
    }

    return /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) ? [path] : [];
  });

/** Every `.ts`/`.tsx` under a directory that is neither a test nor generated. */
const walk = (dir) => modulesUnder(dir).filter((path) => !isGenerated(path));

/** The packages, derived from the workspace rather than listed. */
const packages = (root) =>
  readdirSync(join(root, "packages"))
    .map((name) => join(root, "packages", name))
    .filter((dir) => existsSync(join(dir, "package.json")) && existsSync(join(dir, "src")));

/**
 * The modules under every package's `src` that rules 1 to 4 walk, split by who writes them, as
 * repository-relative paths: `read` is every hand-written one, and `generated` is every one a
 * program writes, which the walk steps over. `constantSources` is the same answer for rule 5's
 * walk, and `lint-naming.test.mjs` asserts of each that the skip found something.
 */
export const lawSources = (root = ROOT) => {
  const modules = packages(root)
    .flatMap((packageDir) => modulesUnder(join(packageDir, "src")))
    .map((path) => keyOf(root, path));

  return {
    generated: modules.filter(isGenerated),
    read: modules.filter((path) => !isGenerated(path)),
  };
};

/**
 * The export condition every `@mountaya` package resolves to its own source, which is the key
 * an entry point's module is read under and the condition rule 5's program asks for.
 */
const SOURCE_CONDITION = "@mountaya/source";

/** A package's manifest, parsed. */
const manifestOf = (packageDir) =>
  JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8"));

/**
 * Every entry point a package publishes, with the module its manifest names for it.
 *
 * Derived from `package.json` for the reason `barrelParity.test.ts` gives: a hand-kept list
 * narrows in silence, and less coverage looks exactly like more health. The module is the one
 * the entry's source condition names and never a path guessed from the subpath:
 * `@mountaya/client/browser` is `src/browser.ts` and `@mountaya/client-react/query` is
 * `src/query.ts`, and a guess of `src/<subpath>/index.ts` finds neither.
 *
 * An entry that names no source, or a source that is not on the disk, throws by name. Left out
 * of the answer it would read as a package that publishes nothing there, and every rule over
 * the barrels would pass it by reading nothing. `lint-naming.test.mjs` asserts the partition
 * from the manifests' own keys: every entry is either walked or named in `OUT_OF_SCOPE`.
 */
export const barrelsOf = (packageDir) => {
  const manifest = manifestOf(packageDir);

  return Object.entries(manifest.exports ?? {})
    .filter(([subpath]) => isModuleSubpath(subpath))
    .map(([subpath, entry]) => {
      const named = typeof entry === "string" ? entry : entry?.[SOURCE_CONDITION];
      if (typeof named !== "string") {
        throw new Error(
          `lint-naming: ${manifest.name} ${subpath} names no module under \`${SOURCE_CONDITION}\`, ` +
            "so the walk cannot read what it publishes",
        );
      }

      const barrel = join(packageDir, named);
      if (!existsSync(barrel)) {
        throw new Error(
          `lint-naming: ${manifest.name} ${subpath} names ${named}, which is not on the disk`,
        );
      }

      return { barrel, name: manifest.name, subpath };
    });
};

/** The source file a barrel specifier names, or null when nothing on disk answers to it. */
const moduleFile = (barrel, specifier) => {
  const base = join(dirname(barrel), specifier.replace(/\.js$/, ""));

  return [".tsx", ".ts"].map((extension) => `${base}${extension}`).find(existsSync) ?? null;
};

/** Every name a barrel re-exports, with its kind and the module that declares it. */
export const reExports = (source) => {
  const names = new Map();

  for (const statement of source.statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }

    const clause = statement.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) {
      continue;
    }

    const file = moduleFile(source.fileName, statement.moduleSpecifier.text);
    for (const element of clause.elements) {
      names.set(element.name.text, {
        file,
        kind: statement.isTypeOnly || element.isTypeOnly ? "type" : "value",
      });
    }
  }

  return names;
};

/** Whether a barrel carries an `export *`, which is a name this walk cannot see. */
const hasStarExport = (source) =>
  source.statements.some(
    (statement) => ts.isExportDeclaration(statement) && statement.exportClause === undefined,
  );

/**
 * Every type name `@mountaya/elements` and `@mountaya/client` publish.
 *
 * The freshness half of the entity vocabulary. Read from the two packages a domain shape can
 * come from — the renderer's own types and the contract's — and never from a React package,
 * which is what keeps `ElementStyle` out: a presentation type that happens to be PascalCase, and
 * an entity is not.
 *
 * The generated modules are read DIRECTLY rather than through the star exports that publish
 * them, because a star is invisible to `reExports` — and the names behind each unit's
 * `export type * from "./rest/coreResources.gen.js"` are exactly the contract vocabulary an
 * entity has to be found in.
 */
export const publishedEntityTypes = (root = ROOT) => {
  const found = new Set();

  for (const name of ["elements", "client"]) {
    const dir = join(root, "packages", name);
    if (!existsSync(dir)) {
      continue;
    }

    for (const { barrel } of barrelsOf(dir)) {
      for (const [exported, entry] of reExports(parse(barrel))) {
        if (entry.kind === "type") {
          found.add(exported);
        }
      }
    }

    for (const file of readdirSync(join(dir, "src"), { recursive: true })
      .map((entry) => join(dir, "src", entry))
      .filter((path) => path.endsWith(".gen.ts"))) {
      for (const statement of parse(file).statements) {
        const modifiers = ts.getModifiers?.(statement) ?? [];
        const exported = modifiers.some((node) => node.kind === ts.SyntaxKind.ExportKeyword);

        if (
          exported &&
          (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement))
        ) {
          found.add(statement.name.text);
        }
      }
    }
  }

  return found;
};

/** Every type declared anywhere under a package's `src`, by name. */
export const typeIndex = (root = ROOT) => {
  const index = new Map();

  for (const packageDir of packages(root)) {
    for (const file of walk(join(packageDir, "src"))) {
      for (const statement of parse(file).statements) {
        if (
          (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
          !index.has(statement.name.text)
        ) {
          index.set(statement.name.text, file);
        }
      }
    }
  }

  return index;
};

/**
 * The props type a declaration ANNOTATES, read off the source rather than guessed.
 *
 * `compound.test.tsx` records why the guess fails: `DirectionsControl` and `DownloadControl`
 * share one `ActionControlProps`, so assuming `<Name>Props` would demand two aliases of one
 * type. The candidate ladder is its other lesson — a `memo()`-wrapped component is declared
 * twice, as `const XRoot = ({…}: XProps)` and as `export const X = memo(XRoot)`, and only the
 * first carries the annotation. Reading the first declaration found would report a component
 * with a perfectly good props type as having none, which is how a gate gets "fixed" by being
 * weakened.
 */
const annotationsIn = (file) => {
  const found = new Map();
  const source = parse(file);

  const parameterType = (node) => {
    let current = node;
    while (ts.isCallExpression(current) && current.arguments.length > 0) {
      current = current.arguments[0];
    }

    if (!ts.isArrowFunction(current) && !ts.isFunctionExpression(current)) {
      return null;
    }

    return current.parameters[0]?.type?.getText(source) ?? null;
  };

  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.initializer === undefined) {
          continue;
        }

        const type = parameterType(declaration.initializer);
        if (type !== null) {
          found.set(declaration.name.text, type);
        }
      }
    }

    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      const type = statement.parameters[0]?.type?.getText(source);
      if (type !== undefined) {
        found.set(statement.name.text, type);
      }
    }
  }

  return found;
};

/** The props type a component's declaration names, trying the `memo()` spelling second. */
export const propsTypeOf = (file, declared) => {
  const annotations = annotationsIn(file);

  for (const candidate of [declared, `${declared}Root`]) {
    const type = annotations.get(candidate);
    if (type !== undefined) {
      return type.replace(/^Readonly<(.*)>$/, "$1").trim();
    }
  }

  return null;
};

/** Every member of a props type, following the heritage clauses it extends. */
export const membersOf = (typeName, index, seen = new Set()) => {
  if (seen.has(typeName)) {
    return [];
  }
  seen.add(typeName);

  const file = index.get(typeName);
  if (file === undefined) {
    return [];
  }

  const source = parse(file);
  const property = (member) => ({
    name: member.name.getText(source),
    type: member.type?.getText(source) ?? "",
  });

  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement) && statement.name.text === typeName) {
      const inherited = (statement.heritageClauses ?? []).flatMap((clause) =>
        clause.types.flatMap((expression) =>
          membersOf(expression.expression.getText(), index, seen),
        ),
      );

      return [...inherited, ...statement.members.filter(ts.isPropertySignature).map(property)];
    }

    if (
      ts.isTypeAliasDeclaration(statement) &&
      statement.name.text === typeName &&
      ts.isTypeLiteralNode(statement.type)
    ) {
      return statement.type.members.filter(ts.isPropertySignature).map(property);
    }
  }

  return [];
};

/**
 * The entities one props member names, and how.
 *
 * `resolves` is the id form — `itineraryId`, `zoneId` — which is the contract every
 * resource-taking element keeps: pass an id and the element fetches it. That is the form that
 * makes a subject UNAMBIGUOUS, because the caller is naming the resource the element is about.
 *
 * `mentions` is the value form — `waypoint: Waypoint`, `segments: readonly ItinerarySegmentInput[]`.
 * It widens what a name may lead with without widening what the rule governs, which is what lets
 * `<ItinerarySegmentTable>` lead with the segment while resolving the itinerary.
 *
 * `markerId` is the false friend both forms have to miss, and they do: `Marker` is not in the
 * entity vocabulary, because a marker is a pin this element draws rather than a thing a reader
 * has. `height`, `className`, `children`, `disabled` and `style` miss for the same reason from
 * the other direction — nothing about them is shaped like an entity reference.
 */
export const entitiesOfProp = (member, entities = new Set(ENTITY_VOCABULARY)) => {
  const resolves = new Set();
  const mentions = new Set();

  const id = /^([a-z][A-Za-z0-9]*)Id$/.exec(member.name);
  if (id !== null) {
    const entity = `${id[1][0].toUpperCase()}${id[1].slice(1)}`;
    if (entities.has(entity)) {
      resolves.add(entity);
    }
  }

  for (const [, reference] of (member.type ?? "").matchAll(/\b([A-Z][A-Za-z0-9]*)\b/g)) {
    const entity = reference.endsWith("Input") ? reference.slice(0, -"Input".length) : reference;
    if (entities.has(entity)) {
      mentions.add(entity);
    }
  }

  return { mentions, resolves };
};

/**
 * Every published component, root and part, with the file that declares it.
 *
 * The parts matter more than the roots here, and they are the reason this cannot be a
 * barrel-only walk: `ElevationProfile`'s eleven parts are attached with `Object.assign` and
 * value-exported from no barrel at all — `elements-react/src/index.ts` publishes
 * `ProfileChartProps` as a TYPE and `ProfileChart` the value appears nowhere. A walk that read
 * only the barrels would find the compound, miss every part, and look exactly like it worked.
 */
export const publishedComponents = (root = ROOT) => {
  const found = [];

  for (const packageDir of packages(root)) {
    for (const { barrel, name, subpath } of barrelsOf(packageDir)) {
      const source = parse(barrel);
      if (OUT_OF_SCOPE[`${name} ${subpath}`] !== undefined) {
        continue;
      }

      for (const [exported, entry] of reExports(source)) {
        if (
          entry.kind !== "value" ||
          !/^[A-Z]/.test(exported) ||
          entry.file === null ||
          !entry.file.split(sep).includes("components")
        ) {
          continue;
        }

        found.push({ file: entry.file, kind: "root", name: exported, package: name, subpath });

        for (const [part, declared] of partsOf(entry.file, exported)) {
          found.push({
            file: entry.file,
            kind: "part",
            name: declared,
            package: name,
            part: `${exported}.${part}`,
            subpath,
          });
        }
      }
    }
  }

  return found;
};

/** The parts one `Object.assign(<Root>, { … })` attaches, as `[property, declaredName]`. */
export const partsOf = (file, component) => {
  const source = parse(file);
  const parts = [];

  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === "Object.assign" &&
      node.arguments.length > 1 &&
      ts.isObjectLiteralExpression(node.arguments[1]) &&
      node.arguments[0].getText(source).replace(/Root$/, "") === component
    ) {
      for (const property of node.arguments[1].properties) {
        if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.initializer)) {
          parts.push([property.name.getText(source), property.initializer.text]);
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return parts;
};

/** Rule 1 — a published component is `<Subject><Widget>`. */
const subjectViolations = (root, index, entities) => {
  const violations = [];
  const studioSubjects = new Set();
  let governed = 0;

  for (const component of publishedComponents(root)) {
    const props = propsTypeOf(component.file, component.name);
    if (props === null) {
      continue;
    }

    const resolves = new Set();
    const mentions = new Set();
    for (const member of membersOf(props, index)) {
      const named = entitiesOfProp(member, entities);
      for (const entity of named.resolves) {
        resolves.add(entity);
        mentions.add(entity);
      }
      for (const entity of named.mentions) {
        mentions.add(entity);
      }
    }

    if (component.package === "@mountaya/studio-react") {
      for (const entity of resolves) {
        studioSubjects.add(entity);
        if (STUDIO_AMBIENT_SUBJECTS.has(entity)) {
          resolves.delete(entity);
        }
      }
    }

    if (resolves.size === 0) {
      continue;
    }

    governed += 1;
    const bare = component.name.replace(/^(Studio|Mountaya|Embedded)/, "");
    if (
      [...mentions].some((entity) => bare.startsWith(entity) || component.name.startsWith(entity))
    ) {
      continue;
    }

    violations.push({
      hint:
        `Its props resolve ${[...resolves].sort().join(", ")}, so that is its subject. ` +
        "Lead with it and keep the widget last.",
      name: component.part ?? component.name,
      rule: "component-subject",
      where: relative(root, component.file),
    });
  }

  return { governed, studioSubjects, violations };
};

/** Rule 2 — one subject, one spelling, for hooks. */
const hookViolations = (root) => {
  const hooks = new Map();

  for (const packageDir of packages(root)) {
    for (const { barrel, name, subpath } of barrelsOf(packageDir)) {
      if (OUT_OF_SCOPE[`${name} ${subpath}`] !== undefined) {
        continue;
      }

      for (const [exported, entry] of reExports(parse(barrel))) {
        if (entry.kind !== "value" || !/^use[A-Z]/.test(exported)) {
          continue;
        }

        // Keyed by NAME rather than by package + name, and attributed to the package that
        // DECLARES it. A package that republishes another's hook shows one spelling twice
        // rather than two spellings: counting it as two would report the package that shares a
        // hook correctly as the one breaking the rule. `entry.file` is null exactly when the specifier left
        // this package, which is what makes the declaring site findable.
        const declared = hooks.get(exported);
        if (declared !== undefined && declared.file !== null) {
          continue;
        }

        hooks.set(exported, { file: entry.file, name: exported, package: name });
      }
    }
  }

  const bySubject = new Map();
  for (const hook of hooks.values()) {
    const rest = hook.name.slice("use".length);
    const qualifier =
      HOOK_QUALIFIERS.find(
        (candidate) => rest.startsWith(candidate) && rest.length > candidate.length,
      ) ?? "";
    const subject = rest.slice(qualifier.length);

    bySubject.set(subject, [...(bySubject.get(subject) ?? []), { ...hook, qualifier }]);
  }

  const violations = [];
  let collisions = 0;

  for (const [subject, group] of [...bySubject].sort()) {
    const spellings = [...new Set(group.map((hook) => hook.name))];
    if (spellings.length < 2) {
      continue;
    }

    collisions += 1;

    // Sentence two of the rule, and the reason it is not a carve-out: a hook reading a
    // package's own context leads with that package's subject, so `useMountayaTokens` beside
    // `useStudioTokens` is one spelling per package rather than two for one subject.
    const onePerPackage = new Set(group.map((hook) => hook.package)).size === group.length;
    if (
      onePerPackage &&
      group.every(
        (hook) => hook.qualifier !== "" && hook.qualifier === PACKAGE_SUBJECT[hook.package],
      )
    ) {
      continue;
    }

    violations.push({
      hint:
        `One subject, one spelling: ${spellings.sort().join(", ")}. Keep the one that leads ` +
        "with its package's subject and delete the other.",
      name: `hook:${subject}`,
      rule: "hook-subject",
      where: [...new Set(group.map((hook) => hook.package))].sort().join(" + "),
    });
  }

  return { collisions, violations };
};

/**
 * A controlled value's type with the absence it may accept stripped off.
 *
 * `<ItineraryProfile>` takes `range?: ProfileRange | null` and reports `(next: ProfileRange)`,
 * and that asymmetry is deliberate: `null` is how a controlled caller writes "the whole
 * itinerary" without knowing its length, and the element never REPORTS it — every change it
 * makes is a concrete window. A controlled value accepting an absence the handler never emits
 * is the ordinary shape of a controlled prop, so the rule allows the widening and still catches
 * the thing it was written for, which is two different types under one word.
 */
const stated = (type) =>
  type
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part !== "null" && part !== "undefined")
    .join(" | ");

/** Rule 3 — a controlled pair is noun-symmetric and a handler verb is never a synonym. */
const handlerViolations = (root, index) => {
  const violations = [];
  let handlers = 0;

  for (const packageDir of packages(root)) {
    for (const { barrel, name, subpath } of barrelsOf(packageDir)) {
      if (OUT_OF_SCOPE[`${name} ${subpath}`] !== undefined) {
        continue;
      }

      for (const [exported, entry] of reExports(parse(barrel))) {
        if (entry.kind !== "type" || !exported.endsWith("Props")) {
          continue;
        }

        const members = membersOf(exported, index);
        for (const member of members) {
          if (!/^on[A-Z]/.test(member.name)) {
            continue;
          }

          handlers += 1;
          const verb = member.name.slice("on".length);

          // The verb is the first word of the name or its last, `on<Verb><Noun>` and
          // `on<Noun><Verb>`, and a synonym is read as that whole word: `Settings` is no `Set`.
          const words = verb.match(/[A-Z][a-z0-9]*|[A-Z]+(?![a-z])/g) ?? [];
          for (const [synonym, canonical] of Object.entries(VERB_SYNONYMS)) {
            const leads = words[0] === synonym;
            if (canonical !== null && (leads || (words.length > 1 && words.at(-1) === synonym))) {
              const renamed = leads
                ? `${canonical}${verb.slice(synonym.length)}`
                : `${verb.slice(0, -synonym.length)}${canonical}`;

              violations.push({
                hint: `\`${synonym}\` is \`${canonical}\` under a second name: use on${renamed}.`,
                name: `${exported}.${member.name}`,
                rule: "handler-verb",
                where: relative(root, index.get(exported) ?? barrel),
              });
            }
          }

          for (const lifecycle of LIFECYCLE_VERBS) {
            if (verb.endsWith(lifecycle) && verb !== lifecycle) {
              violations.push({
                hint: `Lifecycle is reported bare, \`on${lifecycle}\`, unless one load announces more than one subject.`,
                name: `${exported}.${member.name}`,
                rule: "handler-lifecycle",
                where: relative(root, index.get(exported) ?? barrel),
              });
            }
          }

          const controlled = /^on([A-Z][A-Za-z0-9]*)Change$/.exec(member.name);
          if (controlled === null) {
            continue;
          }

          // Matched on the TYPE as well as the name, and the second half is what stops the
          // rule passing by coincidence. `MapControls` reported `onPreferencesChange` beside a
          // `preferences: boolean` that decides whether the control renders at all — a
          // different thing under the same word, which satisfied a name-only check while being
          // exactly the asymmetry the rule is about. Compared as TEXT because this is a syntax
          // walk: two spellings of one type would report a false pair, and that is a smaller
          // failure than a real one going unseen.
          const noun = `${controlled[1][0].toLowerCase()}${controlled[1].slice(1)}`;
          const reported = /\((?:[A-Za-z_$][\w$]*)\s*:\s*([\s\S]+?)\)\s*=>/.exec(member.type ?? "");
          const value = members.find((candidate) => candidate.name === noun);

          if (value === undefined) {
            violations.push({
              hint: `A controlled pair is noun-symmetric: name the value \`${noun}\`, not something else.`,
              name: `${exported}.${member.name}`,
              rule: "controlled-pair",
              where: relative(root, index.get(exported) ?? barrel),
            });
          } else if (reported !== null && stated(value.type) !== reported[1].trim()) {
            violations.push({
              hint:
                `\`${noun}\` is \`${stated(value.type)}\` and the handler reports ` +
                `\`${reported[1].trim()}\`: one of the two is a different thing wearing the same word.`,
              name: `${exported}.${member.name}`,
              rule: "controlled-pair",
              where: relative(root, index.get(exported) ?? barrel),
            });
          }
        }
      }
    }
  }

  return { handlers, violations };
};

/**
 * Every `on*` member an interface or a type alias of a React package declares, keyed by name
 * and valued by the modules that declare it.
 *
 * It reads membership through the parser: a property or a method signature at any depth of a
 * module's own interface and alias declarations, so a member of a nested shape and an arm of a
 * union are read, and a `readonly` modifier or its absence changes nothing. A private
 * declaration is read as much as a published one: the name a component's own props take today
 * is one barrel line away from a consumer. A member of an object, a parameter and a variable
 * declare no handler and are not read.
 */
const declaredHandlers = (root = ROOT) => {
  const found = new Map();

  for (const packageDir of packages(root)) {
    if (!manifestOf(packageDir).name.endsWith("-react")) {
      continue;
    }

    for (const file of walk(join(packageDir, "src"))) {
      const visit = (node) => {
        if (
          (ts.isPropertySignature(node) || ts.isMethodSignature(node)) &&
          ts.isIdentifier(node.name) &&
          /^on[A-Z]/.test(node.name.text)
        ) {
          const where = keyOf(root, file);
          const files = found.get(node.name.text) ?? [];
          if (!files.includes(where)) {
            files.push(where);
          }
          found.set(node.name.text, files);
        }

        ts.forEachChild(node, visit);
      };

      for (const statement of parse(file).statements) {
        if (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
          visit(statement);
        }
      }
    }
  }

  return found;
};

/** Where the written vocabulary lives, as a violation cites it. */
const VOCABULARY_MODULE = "scripts/check/source/handlerVocabulary.mjs";

/**
 * Rule 3's written half: every handler name a React package declares is on the list, and with
 * `sweep` every name on the list is one a React package declares.
 *
 * A name is reported once, with every module that declares it. The sweep is the list's own
 * freshness: an entry nothing declares would admit the name again the day it returned, with no
 * argument written for it.
 */
const vocabularyViolations = (root, vocabulary, sweep) => {
  const declared = declaredHandlers(root);
  const listed = new Set(vocabulary);
  const violations = [...declared]
    .filter(([name]) => !listed.has(name))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, files]) => ({
      hint:
        `No line of \`HANDLER_VOCABULARY\` (${VOCABULARY_MODULE}) holds it. Use the name the ` +
        "family already has for this, or add this one to the list with the reason it is none " +
        "of them.",
      name: `handler:${name}`,
      rule: "handler-vocabulary",
      where: files.join(", "),
    }));

  if (sweep) {
    for (const name of [...listed].sort()) {
      if (!declared.has(name)) {
        violations.push({
          hint:
            "No interface of a React package declares it any more. Delete the entry: a name " +
            "that returns is argued for again.",
          name: `handler:${name}`,
          rule: "handler-vocabulary",
          where: VOCABULARY_MODULE,
        });
      }
    }
  }

  return { names: declared.size, violations };
};

/**
 * Rule 4: a type under `engines/` ends in no synonym of `Engine`, a null-object seam leads with
 * `inert`, and a type says what it is.
 *
 * Each reads every hand-written name another file can name, published or not, which in a module
 * is what it exports: an internal name is one barrel line away from being published. A machine
 * is what the layout files under `engines/`, so the engine rule reads every type declared there,
 * an interface or an alias as much as a class. It refuses a synonym and requires no suffix: a
 * type there that is no machine a binding drives is named for what it is. Outside `engines/`
 * the five words are the domain's to use, which is why a store's `SegmentEditSession`, plain
 * data about an edit in progress, is right as it is.
 */
const engineViolations = (root) => {
  const violations = [];
  const seen = new Set();
  let engines = 0;
  let seams = 0;

  const report = (violation) => {
    const key = `${violation.rule} ${violation.name}`;
    if (!seen.has(key)) {
      seen.add(key);
      violations.push(violation);
    }
  };

  const reportSeam = (name, where) => {
    seams += 1;
    report({
      hint: "`inert` is the one adjective a null-object seam leads with.",
      name,
      rule: "seam-adjective",
      where,
    });
  };

  for (const packageDir of packages(root)) {
    for (const file of walk(join(packageDir, "src"))) {
      const inEngines = file.split(sep).includes("engines");
      const where = relative(root, file);

      for (const statement of parse(file).statements) {
        const modifiers = ts.getModifiers?.(statement) ?? [];
        if (!modifiers.some((node) => node.kind === ts.SyntaxKind.ExportKeyword)) {
          continue;
        }

        const isType =
          ts.isClassDeclaration(statement) ||
          ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isEnumDeclaration(statement);
        const names = ts.isVariableStatement(statement)
          ? statement.declarationList.declarations
              .filter((declaration) => ts.isIdentifier(declaration.name))
              .map((declaration) => declaration.name.text)
          : statement.name !== undefined && ts.isIdentifier(statement.name)
            ? [statement.name.text]
            : [];

        for (const name of names) {
          if (isType && inEngines) {
            engines += 1;
            const synonym = ENGINE_SYNONYMS.find((candidate) => name.endsWith(candidate));
            if (synonym !== undefined) {
              report({
                hint: `\`${synonym}\` is \`Engine\` under a second name, and the directory is already called \`engines\`.`,
                name,
                rule: "engine-suffix",
                where,
              });
            }
          }

          if (leadsWithASeamSynonym(name)) {
            reportSeam(name, where);
          }

          const vague = isType ? VAGUE_SUFFIXES.find((suffix) => name.endsWith(suffix)) : undefined;
          if (vague !== undefined) {
            report({
              hint: `\`${vague}\` names what the author could not: say what \`${name}\` is.`,
              name,
              rule: "vague-name",
              where,
            });
          }
        }
      }
    }

    // A barrel can publish a name its module never declared, `export { x as noopStorage }`, so
    // the published spelling is read too.
    for (const { barrel, name, subpath } of barrelsOf(packageDir)) {
      if (OUT_OF_SCOPE[`${name} ${subpath}`] !== undefined) {
        continue;
      }

      for (const [exported] of reExports(parse(barrel))) {
        if (leadsWithASeamSynonym(exported)) {
          reportSeam(exported, `${name}${subpath === "." ? "" : subpath}`);
        }
      }
    }
  }

  return { engines, seams, violations };
};

/**
 * The spelling rule 5 governs: words of capitals and digits joined by single underscores, led
 * by a capital.
 */
const constantCasePattern = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/**
 * Whether a name is spelled as a constant. One capital alone is as much UpperCamelCase as it is
 * a constant, so a name needs a second character before the rule reads it as one.
 */
const isConstantCase = (name) => name.length > 1 && constantCasePattern.test(name);

/** The extensions of a TypeScript module, a declaration file included. */
const typeScriptModulePattern = /\.(?:[cm]?ts|tsx)$/;

/**
 * The TypeScript modules under a root, split by who writes them, as repository-relative paths:
 * `read` is every hand-written one, which rule 5 judges, and `generated` is every one a program
 * writes, which it steps over.
 *
 * The walk is `lib/proseSources.mjs`'s, the one the prose gates share. It finds modules on the
 * disk and lists no directory, so a package's sources, suites, shared harnesses and benchmarks,
 * the examples, the browser and consumer suites and every config are read the day they exist.
 * JavaScript is in neither list, for the reason the header gives under "Where the law stops".
 */
export const constantSources = (root = ROOT) => {
  const modules = repositoryFiles(root).filter((path) => typeScriptModulePattern.test(path));

  return {
    generated: modules.filter(isGenerated),
    read: modules.filter((path) => !isGenerated(path)),
  };
};

/** The expression under the wrappers that change how a value is typed and never what it is. */
const unwrapped = (node) => {
  let current = node;

  while (
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isParenthesizedExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }

  return current;
};

/**
 * Whether an expression is a literal, or operators and templates over literals alone. Either is
 * a primitive whatever it is typed as, so the checker is not asked.
 */
const isLiteralValue = (node) => {
  const value = unwrapped(node);

  if (ts.isPrefixUnaryExpression(value)) {
    return isLiteralValue(value.operand);
  }

  if (ts.isBinaryExpression(value)) {
    return isLiteralValue(value.left) && isLiteralValue(value.right);
  }

  if (ts.isTemplateExpression(value)) {
    return value.templateSpans.every((span) => isLiteralValue(span.expression));
  }

  return (
    ts.isStringLiteral(value) ||
    ts.isNumericLiteral(value) ||
    ts.isBigIntLiteral(value) ||
    ts.isNoSubstitutionTemplateLiteral(value) ||
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    value.kind === ts.SyntaxKind.NullKeyword
  );
};

/**
 * Whether a declaration or a binding element is introduced by a `const`, `let` or `var`
 * statement, which a parameter and a `catch` variable are not.
 */
const bindsAVariable = (node) => {
  let owner = node;

  // A binding element sits in a pattern, and the pattern in whatever declares it.
  while (ts.isBindingElement(owner)) {
    owner = owner.parent.parent;
  }

  return ts.isVariableDeclaration(owner) && ts.isVariableDeclarationList(owner.parent);
};

/** Whether an import or an export clause, or one name of it, is spelled as a type alone. */
const isTypeOnlyAlias = (node) => {
  for (let current = node; current !== undefined; current = current.parent) {
    if (ts.isImportDeclaration(current) || ts.isExportDeclaration(current)) {
      return ts.isExportDeclaration(current) && current.isTypeOnly;
    }

    if ((ts.isImportSpecifier(current) || ts.isExportSpecifier(current)) && current.isTypeOnly) {
      return true;
    }

    if (ts.isImportClause(current) && current.isTypeOnly) {
      return true;
    }
  }

  return false;
};

/**
 * The identifier an import or an export binds a value to under a name of its own choosing, or
 * `undefined` for any other node: `x as NAME` in an import or an export, a default import, and
 * a namespace under `* as NAME`. A name imported or exported as it was declared is judged where
 * it is declared, and a clause spelled as a type binds no value.
 */
const aliasIdentifier = (node) => {
  const renamed =
    ((ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) &&
      node.propertyName !== undefined) ||
    ts.isNamespaceImport(node) ||
    ts.isNamespaceExport(node) ||
    (ts.isImportClause(node) && node.name !== undefined);

  return renamed && ts.isIdentifier(node.name) && !isTypeOnlyAlias(node) ? node.name : undefined;
};

/**
 * Every CONSTANT_CASE name a module gives a value: its identifier, whether its initializer
 * already says the value is a primitive or an array, what it declares when the declaration
 * itself says it is neither, and whether it is an alias.
 *
 * A binding is a name a `const`, `let` or `var` statement introduces, at any depth and
 * destructured or not. Beside the bindings the rule reads a function or a class declared under
 * such a name, which is refused on sight (`declares`), a static member of a class, and a name
 * an import or an export gives a value (`alias`): `export { studioStrings as STUDIO_STRINGS }`
 * publishes an object under capitals through no binding. A parameter, a `catch` variable, a
 * member of an object and an instance member of a class are none of these, and none is read.
 *
 * Only a `const` and a `static readonly` member are settled by their initializer. A `let`, a
 * `var` or a member that can be assigned holds whatever it is assigned later, so the value it
 * starts with says nothing about the others, and a destructured name or an alias has no
 * initializer of its own to read: each is always a question, and the checker answers a `let`
 * or a `var` from the type the binding is declared to hold.
 */
const constantBindings = (source) => {
  const found = [];
  const settles = (initializer) => {
    const value = initializer === undefined ? undefined : unwrapped(initializer);

    return value !== undefined && (ts.isArrayLiteralExpression(value) || isLiteralValue(value));
  };

  const visit = (node) => {
    const alias = aliasIdentifier(node);

    if (
      (ts.isVariableDeclaration(node) || ts.isBindingElement(node)) &&
      ts.isIdentifier(node.name) &&
      isConstantCase(node.name.text) &&
      bindsAVariable(node)
    ) {
      found.push({
        identifier: node.name,
        settled:
          ts.isVariableDeclaration(node) &&
          (node.parent.flags & ts.NodeFlags.Constant) !== 0 &&
          settles(node.initializer),
      });
    } else if (
      (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
      node.name !== undefined &&
      isConstantCase(node.name.text)
    ) {
      found.push({
        declares: ts.isClassDeclaration(node) ? "a class" : "a function",
        identifier: node.name,
        settled: false,
      });
    } else if (
      ts.isPropertyDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      isConstantCase(node.name.text) &&
      (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static) !== 0
    ) {
      found.push({
        identifier: node.name,
        settled:
          (ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Readonly) !== 0 &&
          settles(node.initializer),
      });
    } else if (alias !== undefined && isConstantCase(alias.text)) {
      found.push({ alias: true, identifier: alias, settled: false });
    }

    ts.forEachChild(node, visit);
  };

  visit(source);

  return found;
};

/**
 * The type flags of a primitive: a string, a number, a bigint, a boolean, a symbol, `null` and
 * `undefined`, each with its literal and enum forms.
 */
const PRIMITIVE_TYPE_FLAGS =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.ESSymbolLike |
  ts.TypeFlags.Null |
  ts.TypeFlags.Undefined;

/**
 * The type flags of a type that says nothing about what a name holds: `any`, `unknown` and
 * `never`.
 */
const UNRESOLVED_TYPE_FLAGS = ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never;

/**
 * Whether a type is one a CONSTANT_CASE name may hold: a primitive, an array or a tuple.
 *
 * A union holds one of its members at a time, so every member has to qualify. An intersection
 * is all of its members at once, so one that qualifies decides it: a branded string is a string.
 *
 * A type parameter, an indexed access and a conditional type hold what their constraint holds:
 * `T extends string` is a string, and a `T` nothing constrains is refused, because nothing says
 * what it holds. An interface that extends an array is an array, which is what a match result
 * and a template's strings are. A typed array and an `ArrayLike` are neither: each is an object
 * that is read by index.
 */
const isPrimitiveOrArray = (checker, type) => {
  if (type.isUnion()) {
    return type.types.every((member) => isPrimitiveOrArray(checker, member));
  }

  if (type.isIntersection()) {
    return type.types.some((member) => isPrimitiveOrArray(checker, member));
  }

  if ((type.flags & PRIMITIVE_TYPE_FLAGS) !== 0) {
    return true;
  }

  // Before the array question, which `any` and `never` would both pass: each is assignable to
  // everything, an array included.
  if ((type.flags & UNRESOLVED_TYPE_FLAGS) !== 0) {
    return false;
  }

  if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
    const constraint = checker.getBaseConstraintOfType(type);

    // A constraint that is the type itself would be the same question asked again.
    return (
      constraint !== undefined && constraint !== type && isPrimitiveOrArray(checker, constraint)
    );
  }

  return checker.isArrayLikeType(type);
};

/**
 * The compiler options rule 5's program reads a tree under: the two bases every suite in
 * `tests/` extends, the source condition and the JSX transform.
 *
 * Read from this repository whichever root is under lint, so a fixture tree is judged by the
 * house's own compiler settings and needs none of its own. The test base brings Node's types,
 * which a suite reading the disk names, and `typeRoots` pins where they are found: left to its
 * default, the compiler looks beside the working directory, and the answer would depend on
 * where the gate was started from.
 */
export const checkerOptions = () => {
  const base = (name) => {
    const { config, error } = ts.readConfigFile(join(ROOT, name), ts.sys.readFile);
    if (error !== undefined) {
      throw new Error(
        `lint-naming: ${name} does not parse: ` +
          ts.flattenDiagnosticMessageText(error.messageText, "\n"),
      );
    }

    return config.compilerOptions ?? {};
  };

  const { errors, options } = ts.convertCompilerOptionsFromJson(
    {
      ...base("tsconfig.base.json"),
      ...base("tsconfig.test.base.json"),
      customConditions: [SOURCE_CONDITION],
      jsx: "react-jsx",
      typeRoots: [join(ROOT, "node_modules", "@types")],
    },
    ROOT,
  );

  if (errors.length > 0) {
    throw new Error(
      "lint-naming: the compiler refuses the options rule 5 reads the tree under: " +
        errors.map((error) => ts.flattenDiagnosticMessageText(error.messageText, "\n")).join("; "),
    );
  }

  return options;
};

/**
 * What a rule 5 violation tells its reader to do, by what the checker said the name holds.
 *
 * The repair differs, and the hint says which. A type that resolves to nothing takes an
 * annotation or a repaired import, and renaming it would hide the import that stopped
 * resolving. A type parameter, an indexed access or a conditional type takes a constraint, when
 * a primitive or an array is what it holds. Anything else is an object, and takes another name.
 */
const constantHint = (checker, type) => {
  const read = `\`${checker.typeToString(type)}\``;

  if ((type.flags & UNRESOLVED_TYPE_FLAGS) !== 0) {
    return (
      `The checker reads it as ${read}, so nothing says what it holds. Annotate the binding, ` +
      "or repair the import its value comes through."
    );
  }

  if ((type.flags & ts.TypeFlags.Instantiable) !== 0) {
    return (
      `It holds ${read}, which no constraint narrows to a primitive or an array. Constrain the ` +
      "type it is declared with, or name it like any other value: lowerCamelCase."
    );
  }

  return (
    `It holds ${read}, which is neither a primitive nor an array. Name it like any other ` +
    "value: lowerCamelCase, or UpperCamelCase for a component."
  );
};

/** What a rule 5 violation says of a function or a class declared under a constant's name. */
const declarationHint = (declares) =>
  `It declares ${declares}, which is neither a primitive nor an array. Name it like any other: ` +
  "lowerCamelCase for a function, UpperCamelCase for a class or a component.";

/**
 * The type of the value an alias names, or `undefined` when it names no value at all: an
 * interface imported under capitals is a type, which the rule does not read.
 */
const aliasedValueType = (checker, identifier) => {
  const symbol = checker.getSymbolAtLocation(identifier);
  if (symbol === undefined) {
    return checker.getTypeAtLocation(identifier);
  }

  const target =
    (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;

  return (target.flags & ts.SymbolFlags.Value) === 0
    ? undefined
    : checker.getTypeOfSymbolAtLocation(target, identifier);
};

/**
 * Rule 5: a CONSTANT_CASE name is bound to a primitive or an array, judged by its value.
 *
 * Two passes. The first is syntax over every module `constantSources` reads: it settles a
 * `const` whose initializer is a literal or an array literal, and refuses a function or a class
 * declared under a constant's name. The second runs only when a name is left over: one program
 * rooted at every module the first pass read, and one question to its checker per name left
 * over, which is the type of the name. The header says why a rule over the initializer alone
 * would not do, and why the roots are the whole walk.
 *
 * A violation is named `"<path> <NAME>"`, so an exemption reaches one module's binding and
 * never a homonym in another, and it is reported once per module with every line it is bound on.
 */
const constantViolations = (root) => {
  // The compiler names a module it reaches through a workspace link by its real path. A root
  // spelled any other way would put each such module in the program twice.
  const base = realpathSync(root);
  const { read } = constantSources(base);
  const asking = [];
  const refused = new Map();
  let constants = 0;

  // One entry per module and name, with every line the name is refused on.
  const refuse = (path, source, identifier, hint) => {
    const { line } = source.getLineAndCharacterOfPosition(identifier.getStart(source));
    const names = refused.get(path) ?? new Map();
    const entry = names.get(identifier.text) ?? { hint, lines: [] };

    entry.lines.push(line + 1);
    names.set(identifier.text, entry);
    refused.set(path, names);
  };

  for (const path of read) {
    const file = join(base, path);
    // Read through the cache rules 1 to 4 filled and never added to it: the suites are most of
    // the tree's text, no other rule reads them, and a parsed module kept is memory the
    // program below needs.
    const source =
      sources.get(file) ??
      ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.ESNext, true);
    const bindings = constantBindings(source);

    constants += bindings.length;
    for (const { declares, identifier } of bindings) {
      if (declares !== undefined) {
        refuse(path, source, identifier, declarationHint(declares));
      }
    }

    if (bindings.some(({ declares, settled }) => !settled && declares === undefined)) {
      asking.push(path);
    }
  }

  let questions = 0;

  if (asking.length > 0) {
    // Every module the walk reads is a root, so a global one of them declares is seen as its
    // own project's type-check sees it. Only the modules in `asking` are put to the checker.
    const program = ts.createProgram(
      read.map((path) => join(base, path)),
      checkerOptions(),
    );
    const checker = program.getTypeChecker();

    for (const path of asking) {
      const source = program.getSourceFile(join(base, path));
      if (source === undefined) {
        throw new Error(`lint-naming: the program holds no module for ${path}, which it was given`);
      }

      for (const { alias, declares, identifier, settled } of constantBindings(source)) {
        if (settled || declares !== undefined) {
          continue;
        }

        questions += 1;
        const type =
          alias === true
            ? aliasedValueType(checker, identifier)
            : checker.getTypeAtLocation(identifier);
        if (type === undefined || isPrimitiveOrArray(checker, type)) {
          continue;
        }

        refuse(path, source, identifier, constantHint(checker, type));
      }
    }
  }

  // In the order of the walk, which is the order a reader meets the modules in.
  const violations = read.flatMap((path) =>
    [...(refused.get(path) ?? [])].map(([name, { hint, lines }]) => ({
      hint,
      name: `${path} ${name}`,
      rule: "constant-case",
      where: `${path}:${lines.sort((a, b) => a - b).join(", ")}`,
    })),
  );

  return { constants, questions, violations };
};

/**
 * runLint walks every package and returns every violation, with what it checked. `exceptions`
 * is the allowlist a violation is looked up in by name: `EXCEPTIONS`, unless a test hands it
 * another to show what an entry does and does not excuse.
 *
 * `vocabulary` is the list of handler names rule 3 holds the tree to. Left out, it is
 * `HANDLER_VOCABULARY`, and the list is swept for an entry nothing declares only when the tree
 * under lint is this repository's own: a fixture tree is held to the list, and is not what the
 * list is held against. A list handed over is swept against the tree it is handed with.
 */
export const runLint = (root = ROOT, exceptions = EXCEPTIONS, vocabulary = undefined) => {
  sources.clear();

  const index = typeIndex(root);
  const entities = new Set(ENTITY_VOCABULARY);

  const subjects = subjectViolations(root, index, entities);
  const hooks = hookViolations(root);
  const handlers = handlerViolations(root, index);
  const names = vocabularyViolations(
    root,
    vocabulary ?? HANDLER_VOCABULARY,
    vocabulary !== undefined || realpathSync(root) === realpathSync(ROOT),
  );
  const engines = engineViolations(root);
  const constants = constantViolations(root);

  const all = [
    ...subjects.violations,
    ...hooks.violations,
    ...handlers.violations,
    ...names.violations,
    ...engines.violations,
    ...constants.violations,
  ];

  const exempt = all.filter((violation) => exceptions[violation.name] !== undefined);

  return {
    checked:
      subjects.governed +
      hooks.collisions +
      handlers.handlers +
      names.names +
      engines.engines +
      constants.constants,
    exempt,
    stats: {
      constantQuestions: constants.questions,
      constants: constants.constants,
      engines: engines.engines,
      governed: subjects.governed,
      handlerNames: names.names,
      handlers: handlers.handlers,
      hookCollisions: hooks.collisions,
      seams: engines.seams,
    },
    studioSubjects: subjects.studioSubjects,
    violations: all.filter((violation) => exceptions[violation.name] === undefined),
  };
};

/**
 * Every entry point the walk reads a barrel for, as `"<package> <subpath>"`, which
 * `lint-naming.test.mjs` holds against the manifests' own keys.
 */
export const manifestEntries = (root = ROOT) =>
  packages(root).flatMap((packageDir) =>
    barrelsOf(packageDir).map(({ name, subpath }) => `${name} ${subpath}`),
  );

export { hasStarExport, OUT_OF_SCOPE, parse };

if (isDirectRun(import.meta.url)) {
  const { checked, exempt, violations } = runLint();

  // Printed on every run, green or red, so a quietly growing exemption list is something a
  // reader SEES rather than something they would have to go and count.
  console.log(`lint-naming: ${checked} checked, ${exempt.length} exempt`);

  if (violations.length === 0) {
    exit(0);
  }

  const byRule = new Map();
  for (const violation of violations) {
    byRule.set(violation.rule, [...(byRule.get(violation.rule) ?? []), violation]);
  }

  console.error(
    `\nlint-naming: ${violations.length} violation(s) across ${byRule.size} rule(s).\n`,
  );

  for (const [rule, bucket] of byRule) {
    console.error(`  [${rule}] ${bucket.length}`);
    for (const violation of bucket) {
      console.error(`      - ${violation.name}  (${violation.where})`);
      console.error(`        ${violation.hint}`);
    }
    console.error("");
  }

  exit(1);
}
