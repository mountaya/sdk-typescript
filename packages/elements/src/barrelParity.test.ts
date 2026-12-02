import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * Parity between the root barrel and every subpath barrel.
 *
 * The root re-exports each subpath's modules name by name rather than through `export *`:
 * the explicit list is what the README exports table is generated from, and what a reviewer
 * reads in a diff. The cost of explicit lists is drift. A name added to a subpath barrel
 * but not the root ships under the subpath while the package root and the README deny it
 * exists, and the reverse ships a root name the dedicated entry point lacks. Either way, a
 * consumer standing at exactly the entry point built for them concludes the package does
 * not have the thing.
 *
 * The barrels are parsed with the TypeScript compiler, the way the README generator reads
 * the root barrel: a regular expression would misread `export type { … }`, a per-specifier
 * `type` modifier or an `as` rename, and the compiler reads them the way a consumer's
 * compiler will.
 */

const SRC = import.meta.dirname;

/**
 * Every subpath entry point that has a barrel of its own, derived from `package.json`.
 *
 * Derived rather than listed, and that is the difference between a gate and a claim. A
 * hand-kept list narrows silently: a subpath added to `exports` and forgotten here ships
 * entirely ungated, and the gate goes on passing over the entries it still knows about (the
 * classic vacuous failure, where less coverage looks exactly like more health).
 *
 * `.` is the root the subpaths are compared AGAINST. Everything else is required to have a
 * barrel, so a new entry point cannot join the package without joining this.
 *
 * Except the ASSETS, and the discriminator is the file extension. A module entry is named
 * without one (`./geo`, `./editor`) because that is what lets the conditions under it pick
 * `.js`, `.cjs` or `.d.ts`; an entry that names a concrete file is publishing that file and has
 * no barrel to compare. `./package.json`, `./styles.css` and `./maplibre-worker.mjs` are such
 * entries. The rule is written over the extension rather than as a list so the next asset needs
 * no edit here, and the `.` check stays explicit, because the root IS a module and is excluded
 * for its own reason.
 */
const SUBPATH_BARRELS = Object.keys(
  // The cast names the one member read here of this package's own manifest, whose shape
  // `scripts/check/packaging/packaging.test.mjs` holds.
  (
    JSON.parse(readFileSync(join(SRC, "..", "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    }
  ).exports,
)
  .filter((subpath) => subpath !== "." && !/\.[a-z]+$/.test(subpath))
  .map((subpath) => {
    const segment = subpath.slice("./".length);

    return { barrel: join(SRC, segment, "index.ts"), prefix: `./${segment}/`, subpath };
  });

/**
 * The subpaths the root deliberately does NOT mirror, and the reason it does not.
 *
 * `./video` is the clearest case, opt-in for an optional peer and for its weight at once. It takes
 * `mediabunny` as an optional peer, so mirroring it onto the root would hand an unresolved
 * encoder to every consumer who ever drew a line; and it is the heaviest thing this package
 * ships, an encoder, a frame pump and the overlay designs, which a consumer showing a map runs
 * none of.
 *
 * `./editor` is opt-in for both reasons too. It loads the edit peers (`terra-draw`, its MapLibre
 * adapter and `@maplibre/maplibre-gl-directions`), and it is the studio's imperative surface:
 * the command contract, the renderers that draw an itinerary mid-edit, the pick modes and
 * guards, which a consumer showing a finished route runs none of. Mirroring it onto the root
 * would put the whole editor in the graph of the entry that every map takes, which is the cost
 * the separate entry exists to avoid.
 *
 * `./collab` and `./agent` are opt-in because each is a LIVE CONNECTION. Both hold a session
 * that opens a stream, keeps it open, reconnects it and tears it down, and a consumer rendering
 * a finished route opens neither: mirroring either onto the root would put a reconnection loop
 * and a run lifecycle in the graph of the entry a map takes. They are also the two entries whose
 * seam is a transport rather than a value, so a consumer who never installs `@mountaya/client`
 * has nothing to hand them; the root staying clear of both is what keeps that a choice.
 *
 * `./camera` is opt-in because it is a WORKLOAD rather than a description: trajectory maths, a
 * spline smoother, a terrain-clearance pass and a bitrate table, none of which a consumer
 * drawing a map has any use for. It is also the entry that proves the rule cuts both ways: it is
 * renderer-free AND zod-free, so it is kept off the root for the weight of its own code rather
 * than of its dependencies.
 *
 * `./i18n` is opt-in for a reason unlike any of the others: it is TINY. It holds no words at
 * all (a merge rule, two override shapes and a resolver), and mirroring it onto the root would
 * put the vocabulary of OVERRIDING words beside the words themselves, where a reader would
 * reasonably expect `resolveBundle` to resolve something. It is machinery a bundle uses, not a
 * bundle, and the entry is what says so.
 *
 * `./map-client` is opt-in because it is the editor's CONTRACT: the command surface a tool bus
 * drives a map through, as types only. A consumer drawing a finished route drives no map by
 * command, and mirroring it would put that whole interface on the root's declarations, against the
 * ceiling below.
 *
 * `./timezone` is one function over a large table. It is the clearest case of the rule the
 * entry-point policy states directly: a root barrel never carries timezone data.
 *
 * `./navigation` is opt-in because it is a WORKLOAD of its own, as `./camera` is: following a
 * route, its step adapters, its progress and the engine that asks for routes and moves through
 * the statuses. A consumer drawing a map follows no route, and one following a route needs no
 * map, so neither carries the other.
 *
 * `./testing` holds the fixtures a consumer's suite stands on (the map double, the map-client stub
 * and spy). A consumer who writes no test against this package resolves none of it, and the
 * root reaching it would put test fixtures in every application's graph.
 *
 * `./view` is the map client of a host that shows a map and never edits one. It implements the
 * whole command surface `./map-client` types, so mirroring it would put that interface on the
 * root's declarations, against the ceiling below, and a client in the graph of every map that
 * no tool bus drives.
 *
 * `./i18n/fr` is the elements' French, an entry of its own so a page that reads in English never
 * loads it. The root mirroring it would load French into every page that takes the root.
 *
 * So the direction of the rule inverts for these, and the inversion is asserted rather than
 * assumed. Parity here would be the bug; the gate below is that the root reaches NOTHING under
 * any of their prefixes, which is the property the opt-in actually rests on.
 */
const optInSubpaths = new Set([
  "./agent",
  "./camera",
  "./collab",
  "./editor",
  "./i18n",
  "./i18n/fr",
  "./map-client",
  "./navigation",
  "./testing",
  "./timezone",
  "./video",
  "./view",
]);

const MIRRORED_BARRELS = SUBPATH_BARRELS.filter(({ subpath }) => !optInSubpaths.has(subpath));

/** parse reads a barrel into a SourceFile, syntax only, which is all an export list needs. */
const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);

/**
 * reExports returns every name a barrel re-exports from modules the predicate accepts,
 * mapped to whether the export is type-only. The flag is part of the parity: a name demoted
 * from value to type on one side erases at runtime for exactly the consumers standing on
 * that side, which is as breaking as the name disappearing.
 *
 * The predicate is how the two halves of a subpath's list are told apart: a specifier that
 * climbs out of the subpath's own directory (`../`) names a package-level module, and those
 * names are held to a different rule below.
 */
const reExports = (
  source: ts.SourceFile,
  includes: (specifier: string) => boolean,
): Record<string, "type" | "value"> => {
  const names: Record<string, "type" | "value"> = {};

  for (const statement of source.statements) {
    if (!ts.isExportDeclaration(statement) || statement.moduleSpecifier === undefined) {
      continue;
    }

    if (!ts.isStringLiteral(statement.moduleSpecifier)) {
      continue;
    }

    if (!includes(statement.moduleSpecifier.text)) {
      continue;
    }

    const clause = statement.exportClause;
    if (clause === undefined || !ts.isNamedExports(clause)) {
      continue;
    }

    for (const element of clause.elements) {
      names[element.name.text] = statement.isTypeOnly || element.isTypeOnly ? "type" : "value";
    }
  }

  return names;
};

/**
 * republishedFromElsewhere returns the names a subpath barrel publishes through a module of its
 * own tree that itself re-exports them from another tree, where a second entry the root mirrors
 * publishes the same name: a name declared once, in the entry its declaration belongs to, and
 * published by this entry as well.
 *
 * The barrel names the module inside its own tree, so the module is read for the re-export: a
 * specifier that climbs out of the subpath's directory names the tree that declares the name.
 * A name no other mirrored entry publishes is this entry's alone on the root, and is no part of
 * the answer.
 */
const republishedFromElsewhere = (barrel: string): Set<string> => {
  const tree = dirname(barrel);
  const names = new Set<string>();
  const publishedByAnother = new Set(
    MIRRORED_BARRELS.filter((other) => other.barrel !== barrel).flatMap((other) =>
      Object.keys(reExports(parse(other.barrel), () => true)),
    ),
  );

  for (const statement of parse(barrel).statements) {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.moduleSpecifier === undefined ||
      !ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      continue;
    }

    const named = statement.moduleSpecifier.text;
    const module = join(tree, named.replace(/\.js$/, ".ts"));
    const outside = (specifier: string): boolean =>
      specifier.startsWith(".") && !join(dirname(module), specifier).startsWith(`${tree}/`);
    // What the barrel publishes out of that module, among what the module takes from outside.
    const offered = reExports(parse(barrel), (specifier) => specifier === named);
    for (const name of Object.keys(reExports(parse(module), outside))) {
      if (name in offered && publishedByAnother.has(name)) {
        names.add(name);
      }
    }
  }

  return names;
};

/**
 * The root's declaration file, and the ceiling it may not pass.
 *
 * A RATCHET rather than a budget: the number below is what the file measures, and the rule is
 * that it does not grow. A declaration file can grow without failing anything else: a consumer
 * of a zoom control would type-check every name an opt-in entry publishes to reach a button, and
 * the only symptom would be `tsc` being slow.
 *
 * Measured on the built file rather than the source, because what a consumer resolves is
 * `dist/index.d.ts`. Raw bytes rather than gzipped: a type checker reads the file, it does not
 * decompress it, so the number that matters to the thing being protected is the uncompressed
 * one.
 *
 * The bundler writes a name the root re-exports twice, once where it takes it out of a chunk and once
 * where it publishes it, so most of the file is two lists of names and none of it a declaration.
 *
 * Lower it when it drops. That is the ratchet working, not a chore.
 */
const ROOT_DECLARATION_CEILING_BYTES = 42_320;

describe("@mountaya/elements barrel parity", () => {
  it("keeps the root declaration file under its recorded ceiling", () => {
    const declaration = join(SRC, "..", "dist", "index.d.ts");

    // The suite runs after `build` in the task graph. On its own, an absent artifact is reported as
    // exactly that rather than as a passing rule: that is the failure mode a size gate cannot afford,
    // since "the file is not there" and "the file is small" are the same number.
    expect(existsSync(declaration), "dist/index.d.ts is missing: run the build first").toBe(true);

    const bytes = statSync(declaration).size;

    expect(
      bytes,
      `dist/index.d.ts is ${bytes} bytes, over the recorded ceiling of ${ROOT_DECLARATION_CEILING_BYTES}`,
    ).toBeLessThanOrEqual(ROOT_DECLARATION_CEILING_BYTES);
  });

  it("re-exports no module the root has no business carrying", () => {
    // The ratchet above says the root's declarations may not GROW. This says what they may be
    // made of, and it is the half that fails first: a ceiling is a number someone can raise,
    // while a tree that does not belong on the root is an argument someone has to make.
    //
    // The opt-in rule further down already refuses `./camera`, `./i18n` and the rest by prefix.
    // What it cannot see is a directory that is not a published subpath at all: `editing/` is
    // internal, and a `video/` module added to this barrel before anyone decided it was root API
    // would trip nothing. The root is what a consumer gets for typing `@mountaya/elements` with no
    // subpath, so the list is stated, with the reason each tree earns its place.
    const rootTrees: Record<string, string> = {
      auth: "the tile request transform, which a map cannot fetch a tile without",
      compose: "the facade, the layer registry, the overlay slots: the map itself",
      data: "the shapes a map is handed: itineraries, analyses, the nullable maths over them",
      editing: "the draft and cursor types the facade's own options name; internal, no entry",
      errors: "the error family every entry throws",
      geo: "geometry and projection, which the facade returns and takes",
      icons: "the glyph seam a marker draws through",
      layers: "the ranked layer specifications the registry stands up",
      profile: "elevation maths and the formatters a readout is written with",
      search: "the search vocabulary a map's own control speaks",
      seams: "the sockets an element is handed: locating a person, routing a line",
      style: "the style document, the language relabel, the segment palette",
      rules: "the tile specification and the vocabularies the whole package shares",
      units: "the unit factors and conversions every readout and measurement states through",
    };

    const specifiers = [
      ...readFileSync(join(SRC, "index.ts"), "utf8").matchAll(/from\s*["']\.\/([^"']+)["']/g),
      // The DOMAIN, which is the first segment: the kind directory under it says what sort of
      // file the specifier names and the rule has nothing to say about that. A root-level
      // specifier has no directory at all and stands for itself.
    ].map(([, specifier = ""]) => {
      // The pattern's one group always captures, so the default is never the value read.
      const [tree] = specifier.split("/");

      return specifier.includes("/") ? (tree ?? specifier) : specifier;
    });

    // A scan that read nothing would agree with any list at all, so it is proved to have read
    // the barrel before its contents are judged.
    expect(specifiers.length).toBeGreaterThan(20);
    expect([...new Set(specifiers)].sort()).toEqual(Object.keys(rootTrees).sort());

    // And every reason is a reason. An empty string here would satisfy the equality above while
    // recording nothing, which is how a stated list decays into a list.
    for (const [tree, because] of Object.entries(rootTrees)) {
      expect(because.length, `${tree} is listed without a reason`).toBeGreaterThan(20);
    }
  });

  for (const { barrel, subpath } of SUBPATH_BARRELS) {
    it(`keeps the ${subpath} barrel a pure list of named re-exports`, () => {
      // The parity below reads named re-export declarations and nothing else, so a local
      // declaration or an `export *` slipped into the barrel would be invisible to it.
      // Holding the barrel to named re-exports keeps the gate's read complete.
      const source = parse(barrel);

      for (const statement of source.statements) {
        const named =
          ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier !== undefined &&
          ts.isStringLiteral(statement.moduleSpecifier) &&
          statement.exportClause !== undefined &&
          ts.isNamedExports(statement.exportClause);

        expect(named, statement.getText(source)).toBe(true);
      }
    });

    it(`republishes package-level symbols ${subpath} exports from outside its own tree`, () => {
      // A subpath barrel may re-export a symbol declared at package level: the base error class,
      // which a subpath THROWS and a consumer needs to catch without importing the root and its
      // renderer. The subpath cannot satisfy that under its own prefix: the owning entry already
      // exports the name from the module that declares it, and a second re-export would be a
      // duplicate rather than parity. So the requirement is the weaker, true one: SOME entry a
      // consumer can take offers the name, with the same kind.
      //
      // Which entry is derived from where the symbol is DECLARED, not assumed to be the root.
      // The root does not export an opt-in entry's names, by design, so a rule spelled "the root
      // must too" would force `maplibre-gl`'s editor surface back onto the entry a map takes.
      const ownerFor = (specifier: string): { barrel: string; subpath: string } => {
        const owner = SUBPATH_BARRELS.find(({ prefix }) =>
          specifier.replace(/^(\.\.\/)+/, "./").startsWith(prefix),
        );

        return owner ?? { barrel: join(SRC, "index.ts"), subpath: "." };
      };

      const source = parse(barrel);

      for (const statement of source.statements) {
        if (
          !ts.isExportDeclaration(statement) ||
          statement.moduleSpecifier === undefined ||
          !ts.isStringLiteral(statement.moduleSpecifier) ||
          !statement.moduleSpecifier.text.startsWith("../")
        ) {
          continue;
        }

        const owner = ownerFor(statement.moduleSpecifier.text);
        const offered = reExports(parse(owner.barrel), () => true);
        const names = reExports(
          parse(barrel),
          (specifier) => specifier === statement.moduleSpecifier?.getText(source).slice(1, -1),
        );

        for (const [name, kind] of Object.entries(names)) {
          expect(
            offered[name],
            `${subpath} re-exports ${name}; ${owner.subpath} declares it and must offer it too`,
          ).toBe(kind);
        }
      }
    });
  }

  for (const { barrel, prefix, subpath } of MIRRORED_BARRELS) {
    it(`re-exports from the root exactly what ${subpath} exports`, () => {
      const root = parse(join(SRC, "index.ts"));
      const fromRoot = reExports(root, (specifier) => specifier.startsWith(prefix));
      const published = reExports(parse(barrel), () => true);
      // A name another entry's tree declares, which this entry publishes as well, is on the
      // root once, from the tree that declares it: two re-exports of one name do not compile.
      const elsewhere = republishedFromElsewhere(barrel);
      const own = Object.fromEntries(
        Object.entries(published).filter(([name]) => !elsewhere.has(name)),
      );
      const offered = reExports(root, () => true);
      for (const name of elsewhere) {
        expect(offered[name], `the root offers ${name}, which ${subpath} republishes`).toBe(
          published[name],
        );
      }

      // Two empty sets would agree vacuously, so the gate first proves it read something.
      //
      // There is no second half for a barrel republishing a PACKAGE-LEVEL module from `../`,
      // and that is the layout rather than a rule: a module lives in the domain whose entry
      // publishes it, so `errors/rules/errors.ts` is inside the tree
      // `./errors` names and there is nothing left to reach across for. If a case ever returns,
      // so does the split, and so does the control that proved it was exercised.
      expect(Object.keys(own).length).toBeGreaterThan(0);
      // One object equality carries both directions, and a failure diff names the exact export (and
      // whether it is a type or a value) that one barrel has and the other lacks.
      expect(fromRoot).toEqual(own);
    });
  }

  for (const subpath of optInSubpaths) {
    it(`keeps ${subpath} off the root barrel, because reaching it is opting in`, () => {
      // The inverse of the parity rule, and the reason the exemption above is not a hole. An
      // opt-in subpath is opt-in because the root cannot reach it; the moment one name is
      // mirrored, every consumer of the package root resolves an optional peer they never
      // asked for, and nothing about that failure names this file.
      //
      // Asserted on the specifier prefix rather than on the name list because a re-export
      // added under a rename would still pull the module in. What must be empty is the set of
      // root re-export declarations pointing INTO the subpath's tree, whatever they are called.
      const prefix = `${subpath}/`;
      const root = parse(join(SRC, "index.ts"));

      expect(reExports(root, (specifier) => specifier.startsWith(prefix))).toEqual({});

      // A positive control on the predicate rather than on the walk: nothing here matches (that is
      // the point), so the way this rule goes quiet is a prefix that stopped naming the subpath, and
      // an empty set can never report that.
      expect(reExports(root, (specifier) => specifier.startsWith("./geo/"))).not.toEqual({});
    });
  }

  it("reads a name one entry declares and another publishes as well, and finds the one there is", () => {
    // The control of the rule the parity above leans on: a walk that found nothing would let a
    // name a mirrored entry publishes go missing from the root unseen, and one that found too
    // much would excuse a name the root owes.
    const republished = Object.fromEntries(
      MIRRORED_BARRELS.map(({ barrel, subpath }) => [
        subpath,
        [...republishedFromElsewhere(barrel)],
      ]).filter(([, names]) => (names?.length ?? 0) > 0),
    );

    // The ceiling of a search's results: declared with the geo entry's bounds, so a contract
    // reads it without the search engine, and published by the search entry beside its engine.
    // The great-circle distance: declared with the radius it measures on, in the geo entry, and
    // published by the profile entry beside the distances a profile walks.
    // The shapes an entry's own signatures name and another entry declares: the profile inputs a
    // data resource answers, the padding a dock fits with, the viewport and bounds a search is
    // biased to and the unit options it formats with. Each is published by the entry that names
    // it, because a declaration bundler routes a shape no entry of its own publishes through
    // whichever entry does, and for these that would be the root or the editor, which bring the
    // renderer.
    expect(republished).toEqual({
      "./data": [
        "ProfileInput",
        "ProfileCharacteristics",
        "ItineraryCharacteristics",
        "ItinerarySegmentInput",
        "Waypoint",
      ],
      "./profile": ["FitBoundsPadding", "haversineMeters"],
      "./search": ["SEARCH_LIMIT_MAX", "MapViewport", "BoundingBox", "UnitFormatOptions"],
    });
  });

  it("covers every subpath the package publishes", () => {
    // The derivation's own control. `SUBPATH_BARRELS` drives every rule above, so a filter
    // that over-matched would empty the loop and turn the whole suite green in one line,
    // and an entry point whose barrel is missing from disk would fail as a read error rather
    // than as the coverage gap it is.
    expect(SUBPATH_BARRELS.length).toBeGreaterThan(1);

    for (const { barrel, subpath } of SUBPATH_BARRELS) {
      expect(existsSync(barrel), `${subpath} is published with no barrel at ${barrel}`).toBe(true);
    }

    // And the exemption list is held to the same standard as the derivation. A name in
    // `optInSubpaths` that no longer matches a published subpath exempts nothing and asserts
    // nothing: the mirroring loop keeps passing over the entries it still knows about, and
    // the inverse rule above runs against a prefix nothing was ever going to match.
    const published = new Set(SUBPATH_BARRELS.map(({ subpath }) => subpath));
    for (const subpath of optInSubpaths) {
      expect(
        published,
        `${subpath} is exempt from parity but is not a published subpath`,
      ).toContain(subpath);
    }
    expect(MIRRORED_BARRELS.length).toBe(SUBPATH_BARRELS.length - optInSubpaths.size);
  });

  it("keeps every subpath barrel inside its own tree", () => {
    // A barrel republishing from `../` is a subpath whose implementation lives somewhere else,
    // which is exactly what a reader following an entry point cannot see. Under the
    // kind-directory layout a module belongs to the domain whose entry publishes it, so this
    // is checkable rather than merely preferred.
    const crossing = SUBPATH_BARRELS.filter(
      ({ barrel }) =>
        Object.keys(reExports(parse(barrel), (specifier) => specifier.startsWith("../"))).length >
        0,
    ).map(({ subpath }) => subpath);

    expect(SUBPATH_BARRELS.length).toBeGreaterThan(5);
    expect(crossing).toEqual([]);
  });
});
