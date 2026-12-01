import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

/**
 * The entry points, held to the rules that actually apply to them.
 *
 * `@mountaya/elements` has a root that is a superset of its subpaths, and its own
 * `barrelParity.test.ts` asserts exactly that. **This package is shaped differently and the
 * rule does not transfer**: the root is the licensee DEFAULT (a map view, the controls, the
 * panels) and republishes the provider and the primitives of `./headless`, while `./elements`
 * (the canvas-free elements) and `./editor` (a map a host drives through a client) are
 * opt-ins the root does not republish. Porting the superset rule here would fail on every name
 * those two publish, none of which is drift.
 *
 * What is worth gating is what a MANY-entry package can get wrong that a two-entry one
 * cannot: one name meaning two things depending on which door a consumer came through. Every
 * name published from more than one entry must resolve to the same declaration, and the
 * exceptions are listed with their reason rather than discovered at a call site.
 *
 * The barrels are parsed with the TypeScript compiler, the way the README generator reads the
 * root barrel: a regular expression would misread `export type { … }`, a per-specifier `type`
 * modifier or an `as` rename, and the compiler reads them the way a consumer's compiler will.
 */

const SRC = import.meta.dirname;

/**
 * Every entry point that has a barrel, derived from `package.json`.
 *
 * Derived rather than listed, and that is the difference between a gate and a claim. A
 * hand-kept list narrows silently: an entry point added to `exports` and forgotten here ships
 * entirely ungated while the gate goes on passing over the ones it still knows about, less
 * coverage looking exactly like more health.
 *
 * `./package.json` is not code and a stylesheet has no barrel; everything else is required to
 * have one, so a new entry point cannot join the package without joining this.
 */
const BARRELS = Object.keys(
  (
    JSON.parse(readFileSync(join(SRC, "..", "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    }
  ).exports,
)
  .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
  .map((subpath) => ({
    barrel: subpath === "." ? join(SRC, "index.ts") : join(SRC, subpath.slice(2), "index.ts"),
    subpath,
  }));

/**
 * The subpaths the root barrel must not reach into, because reaching one is opting in.
 *
 * `./editor` is the one, and its distance from the root has a COST behind it rather than a
 * taste. It mounts the editor's imperative surface, so its graph reaches the renderers, the
 * engines and the pick modes, and a drawing engine is an optional peer, which means a name
 * mirrored onto the root hands an unresolved module to every consumer who imported this package
 * to render a zoom button. That failure names nothing: it surfaces as a bundler resolving
 * `terra-draw` in a tree that was never asked to install it.
 *
 * What is gated is that the root reaches NOTHING under the prefix, which is the property the
 * opt-in rests on, asserted rather than assumed.
 */
const optInSubpaths = new Set(["./editor"]);

/**
 * The names deliberately published as two things, each with its reason. Empty, and the reason
 * it is empty is the point.
 *
 * A name this package published as a TYPE (the row MODEL a hook returns) beside
 * `@mountaya/studio-react` publishing it as the COMPONENT rendering it would be a model through
 * one door and a component through another, which is the trap the rule below exists to catch
 * rather than an exception to it. The hooks that return those models are
 * `@mountaya/studio-react`'s, beside the components, and the models are named `EditActionsModel`,
 * `SegmentListModel`, `WaypointListModel` and `WaypointRowModel` there: the `Model` suffix
 * states the correspondence.
 *
 * Kept rather than deleted because the rule below still needs somewhere to put a deliberate
 * collision, and an empty set says "there are none" where a missing one says nothing.
 */
const crossPackagePairs = new Set<string>([]);

/** Reads a barrel into a SourceFile: syntax only, which is all an export list needs. */
const parse = (path: string): ts.SourceFile =>
  ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);

interface Exported {
  /**
   * The file on disk the specifier resolves to, which is what "one declaration" actually
   * means. Null when nothing answers to it: a broken barrel, caught by its own rule below.
   *
   * Compared rather than the specifier text, because two barrels at different depths spell
   * one module differently: the root reaches `./headless/x.js` where `./headless` reaches
   * `./x.js`. A string comparison reports that as two declarations, which is a false alarm
   * for every symbol the root republishes out of a subdirectory.
   */
  readonly file: string | null;
  readonly kind: "type" | "value";
  /** The specifier as written, which is what a reader sees in the diff. */
  readonly specifier: string;
}

/** Every name a barrel re-exports, with its kind and the module that declares it. */
const reExports = (source: ts.SourceFile): ReadonlyMap<string, Exported> => {
  const names = new Map<string, Exported>();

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

    const specifier = statement.moduleSpecifier.text;
    const file = moduleFile(source.fileName, specifier);
    for (const element of clause.elements) {
      names.set(element.name.text, {
        file,
        kind: statement.isTypeOnly || element.isTypeOnly ? "type" : "value",
        specifier,
      });
    }
  }

  return names;
};

/** The source file a barrel specifier names, or null when nothing on disk answers to it. */
const moduleFile = (barrel: string, specifier: string): string | null => {
  const base = join(dirname(barrel), specifier.replace(/\.js$/, ""));

  return [".tsx", ".ts"].map((extension) => `${base}${extension}`).find(existsSync) ?? null;
};

/**
 * Whether a module declares `<Name>Props`, exported or not.
 *
 * Deliberately blind to the `export` keyword: a props interface that exists and is not
 * published is exactly the state this gate was written to find, and matching only the exported
 * ones would make it agree with whatever the barrel already does.
 */
const declaresProps = (file: string, name: string): boolean =>
  new RegExp(`^(?:export )?(?:interface|type) ${name}Props\\b`, "m").test(
    readFileSync(file, "utf8"),
  );

describe("@mountaya/elements-react barrel parity", () => {
  for (const { barrel, subpath } of BARRELS) {
    it(`keeps the ${subpath} barrel a pure list of named re-exports`, () => {
      // Every rule below reads named re-export declarations and nothing else, so a local
      // declaration or an `export *` slipped into a barrel would be invisible to all of them.
      // Holding the barrels to named re-exports keeps the reads complete.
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
  }

  it("gives every name one meaning, whichever entry point it is reached through", () => {
    // The failure this package is uniquely exposed to. A consumer picks an entry point once
    // and imports by name forever after; a name that resolves to one declaration through the
    // root and to another through `./headless` hands two readers two things and tells neither.
    const seen = new Map<string, { entry: string; exported: Exported }>();
    const divergent: string[] = [];

    for (const { barrel, subpath } of BARRELS) {
      for (const [name, exported] of reExports(parse(barrel))) {
        const previous = seen.get(name);
        if (previous === undefined) {
          seen.set(name, { entry: subpath, exported });
          continue;
        }

        const agrees =
          previous.exported.file !== null &&
          previous.exported.file === exported.file &&
          previous.exported.kind === exported.kind;
        if (!agrees && !crossPackagePairs.has(name)) {
          divergent.push(
            `${name}: ${previous.entry} → ${previous.exported.specifier} ` +
              `(${previous.exported.kind}) vs ${subpath} → ${exported.specifier} (${exported.kind})`,
          );
        }
      }
    }

    expect(
      divergent.sort(),
      "Publish one declaration under both names, or add the name to DELIBERATE_COLLISIONS " +
        "with the reason the two are different things.",
    ).toEqual([]);
  });

  it("has no cross-package name pair to keep deliberate", () => {
    // The set above is EMPTY, and this asserts that rather than leaving it unsaid.
    //
    // A pair would need a check of its own: for every name in `crossPackagePairs`, this package
    // publishes it as a TYPE and `@mountaya/studio-react` as a VALUE (a model here, the component
    // that renders it there). That check reads the sibling's barrel off disk, which is an arrow
    // pointing at a package this one does not depend on and must never import, and with no pairs
    // it would read a file to iterate zero times: a test that asserts nothing while reading as
    // coverage, which is the worse of the two failures.
    //
    // A pair added here comes with that check: the model published here as a type, the component
    // there as a value, and both read. Until then the honest statement is that the collision does
    // not exist, and `crossPackagePairs` earns its keep one rule up, where it is the exemption
    // list for the divergence check.
    expect(
      [...crossPackagePairs],
      "a cross-package pair is back: restore the check that reads the sibling barrel, or this " +
        "name is a collision nothing is holding to being a type here and a value there",
    ).toEqual([]);
  });

  it("publishes the props type beside every component that declares one", () => {
    // A component whose props type is not exported is usable and not extendable: a consumer
    // cannot wrap it, cannot type a `Partial<>` of its options, and cannot name the argument
    // of a factory that renders it, so the escape hatch becomes
    // `ComponentProps<typeof MapView>`, which works and reads like a workaround because it
    // is one. It costs one word per declaration and nothing at runtime.
    //
    // Derived from the barrel and the modules it names, not from a list: the rule demands a
    // props type only where one is DECLARED, so a constant or a helper is never asked for one
    // and a component added tomorrow is covered the day it is written. A props interface under
    // some other name (`apiShape.test.tsx` names several) is out of scope here by the same
    // token, and stays out until someone names it `<Name>Props`.
    //
    // **A compound's sub-parts are covered, and not here.** `ItineraryProfile.Chart` is attached
    // as a property rather than re-exported, so this walk cannot see it, and `compound.test.tsx`
    // holds exactly this rule over the attached parts instead, reading each part's props type
    // off its declaration rather than assuming `<Name>Props`. Restating it here would be a
    // second, weaker copy of one rule: `DirectionsControl` and `DownloadControl` share one
    // `ActionControlProps`, which the name-guessing form above cannot express.
    const missing: string[] = [];
    const unresolved: string[] = [];
    let paired = 0;

    for (const { barrel, subpath } of BARRELS) {
      const exported = reExports(parse(barrel));

      for (const [name, entry] of exported) {
        if (entry.kind !== "value" || !/^[A-Z][a-z]/.test(name)) {
          continue;
        }

        const file = moduleFile(barrel, entry.specifier);
        if (file === null) {
          unresolved.push(`${subpath} → ${entry.specifier}`);
          continue;
        }

        if (!declaresProps(file, name)) {
          continue;
        }

        paired += 1;
        if (!exported.has(`${name}Props`)) {
          missing.push(`${subpath} → ${name}Props (declared in ${entry.specifier})`);
        }
      }
    }

    // The read's own control. A specifier that resolved to nothing would silently drop that
    // component from the rule, which is the same shape of failure as the rule not existing.
    expect(unresolved.sort(), "a barrel names a module that is not on disk").toEqual([]);

    // And the rule's. `/^[A-Z][a-z]/` skips SCREAMING constants by design, so a pattern that
    // over-tightened would pass by matching nothing at all.
    expect(
      paired,
      "the props-parity rule matched almost nothing: check the pattern",
    ).toBeGreaterThan(20);

    expect(
      missing.sort(),
      "Export the props interface and re-export it from the barrel, beside its component.",
    ).toEqual([]);
  });

  for (const subpath of optInSubpaths) {
    it(`keeps ${subpath} off the root barrel, because reaching it is opting in`, () => {
      // Asserted on the specifier prefix rather than on the name list, because a re-export
      // added under a rename would still pull the module in. What must be empty is the set of
      // root re-export declarations pointing INTO the subpath's tree, whatever they are called.
      const prefix = `.${subpath}/`;
      const root = parse(join(SRC, "index.ts"));

      const reaching = [...reExports(root)]
        .filter(([, exported]) => exported.specifier.startsWith(prefix))
        .map(([name]) => name);

      expect(reaching.sort()).toEqual([]);

      // A positive control on the predicate rather than on the walk: nothing here matches, and
      // that is the point, so the way this rule goes quiet is a prefix that stopped naming a
      // real directory, and an empty set can never report that.
      const controls = [...reExports(root)].filter(([, exported]) =>
        exported.specifier.startsWith("./controls/"),
      );
      expect(controls.length).toBeGreaterThan(0);
    });
  }

  it("covers every entry point the package publishes", () => {
    // The derivation's own control. `BARRELS` drives every rule above, so a filter that
    // over-matched would empty the loop and turn the whole suite green in one line, and an
    // entry point whose barrel is missing from disk would fail as a read error rather than as
    // the coverage gap it is.
    //
    // Stated as PROPERTIES rather than as a list of the subpaths. `BARRELS` is derived from
    // `exports`, so a literal here would compare the derivation against a hand-kept copy of its
    // own input: it would go red for a removal that is correct, and it could not go red for the
    // failure it is written to catch, an entry whose barrel is missing, because the list and the
    // manifest would still agree.
    //
    // What a literal would protect is below, said directly.

    // The filter emptying the loop is the way this whole suite turns green in one line.
    expect(BARRELS.length).toBeGreaterThan(1);
    expect(BARRELS.map(({ subpath }) => subpath)).toContain(".");

    // The filter over-matching is the other direction: neither of the two non-module subpaths
    // has a barrel, so either one surviving would fail every rule above as a read error.
    expect(
      BARRELS.filter(({ subpath }) => subpath.endsWith(".css") || subpath.endsWith("package.json")),
    ).toEqual([]);

    // And the coverage gap itself, reported as one: a published entry point whose barrel is not
    // on disk. Every rule above reads these files, so without this the failure arrives as a
    // stack trace from whichever rule happened to run first.
    expect(
      BARRELS.filter(({ barrel }) => !existsSync(barrel)).map(({ subpath }) => subpath),
    ).toEqual([]);

    // And the opt-in list is held to the same standard as the derivation. A name in
    // `optInSubpaths` that no longer matches a published subpath asserts nothing: the rule
    // above runs against a prefix nothing was ever going to match, and passes.
    const published = new Set(BARRELS.map(({ subpath }) => subpath));
    for (const subpath of optInSubpaths) {
      expect(published, `${subpath} is gated as opt-in but is not a published subpath`).toContain(
        subpath,
      );
    }

    for (const { barrel, subpath } of BARRELS) {
      expect(existsSync(barrel), `${subpath} is published with no barrel at ${barrel}`).toBe(true);
      expect(reExports(parse(barrel)).size, `${subpath} re-exports nothing`).toBeGreaterThan(0);
    }
  });
});
