import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };
import * as editorEntry from "./editor/index.js";
import * as elementsEntry from "./elements/index.js";
import * as headlessEntry from "./headless/index.js";
import * as elements from "./index.js";

/**
 * The compound-component convention.
 *
 * An element composed of named parts publishes those parts as PROPERTIES of the element, and
 * publishes each part's props type flat. `ItinerarySegmentTable.Row` is the renderable child;
 * `ItinerarySegmentTableRowProps` is the name a caller writes in a type position. Two spellings,
 * two jobs: a dot for placing, a flat name for typing.
 *
 * **This file exists because the convention would otherwise narrow two gates that already
 * work.** `apiShape.test.tsx` derives its className/style subjects from the barrel's function
 * exports, and a part attached as a property is not one, so every sub-part would slip past a
 * rule the elements beside them are held to, silently. The rules below close that gap, and they
 * are derived from the objects themselves rather than from a list somebody has to remember to
 * extend.
 */

const SRC = join(import.meta.dirname, ".");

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
 * Is this a thing React can render?
 *
 * A plain function component OR one of React's wrapper objects. `memo()` returns an OBJECT, so
 * a `typeof === "function"` test silently skips every memoized part, passing while checking
 * none of the parts that most need checking.
 */
const isComponent = (value: unknown): boolean =>
  typeof value === "function" ||
  (typeof value === "object" && value !== null && "$$typeof" in value);

/**
 * The barrels a compound can live on, with the file each one's text is read from.
 *
 * `./elements` carries the elements themselves. Listing the barrels is how an entry point joins
 * this gate (the alternative, listing compounds by hand, is the thing the whole file exists to
 * avoid), and the coverage rule below is what stops that list from narrowing silently.
 *
 * `@mountaya/studio-react` runs the same rules over its own barrel, in its own copy of this
 * file. Not shared: the gate reads its subjects through a real `import * as`, so it can only
 * ever run inside the package whose barrel it names.
 */
const BARRELS: readonly [string, Record<string, unknown>, string][] = [
  ["index.ts", elements as Record<string, unknown>, join(SRC, "index.ts")],
  ["editor/index.ts", editorEntry as Record<string, unknown>, join(SRC, "editor", "index.ts")],
  [
    "headless/index.ts",
    headlessEntry as Record<string, unknown>,
    join(SRC, "headless", "index.ts"),
  ],
  [
    "elements/index.ts",
    elementsEntry as Record<string, unknown>,
    join(SRC, "elements", "index.ts"),
  ],
];

/**
 * The code entries a compound cannot live on.
 *
 * Empty: every code entry this package publishes is in `BARRELS`, so every one of them is a
 * place a compound could appear.
 *
 * Kept rather than deleted because the coverage rule below is a PARTITION: an entry belongs to
 * `BARRELS` or to this set, and an empty set is how that partition says "none" instead of
 * leaving the reader to infer it from an arithmetic that happens to work out.
 */
const partlessEntries = new Set<string>([]);

/** Every barrel export that is a function carrying PascalCase renderable properties. */
const compounds = (): [string, Record<string, unknown>, string][] =>
  BARRELS.flatMap(([, barrel, path]) =>
    Object.entries(barrel)
      .filter(([name, value]) => {
        if (typeof value !== "function" || !/^[A-Z]/.test(name)) {
          return false;
        }

        return Object.keys(value).some(
          (key) =>
            /^[A-Z]/.test(key) && isComponent((value as unknown as Record<string, unknown>)[key]),
        );
      })
      .map(
        ([name, value]) =>
          [name, value as unknown as Record<string, unknown>, path] as [
            string,
            Record<string, unknown>,
            string,
          ],
      ),
  );

/** The parts hanging off one compound, by the name a caller reaches them through. */
const partsOf = (component: Record<string, unknown>): [string, unknown][] =>
  Object.entries(component).filter(([key, value]) => /^[A-Z]/.test(key) && isComponent(value));

/**
 * Reads a props declaration out of the sources, the way `apiShape.test.tsx` does.
 *
 * Interfaces AND aliases, because a props type is not always an interface: `StreetViewControlProps`
 * is a union that requires exactly one of two drop handlers, which can only be spelled as an
 * alias. A reader that demanded `interface` would report that one as undeclared and be wrong.
 */
const declarationOf = (name: string): string | null => {
  const opener = new RegExp(String.raw`^(?:export\s+)?(?:interface|type)\s+${name}\b`, "m");

  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const match = opener.exec(source);
    if (match === null) {
      continue;
    }

    const end = source.indexOf("\n}", match.index);

    return source.slice(match.index, end === -1 ? undefined : end);
  }

  return null;
};

/**
 * The name a part's own declaration carries.
 *
 * A part is reached as `Parent.Part` and declared under its own name, and the two are not
 * always the same word: `ItinerarySegmentTable.Row` is declared `ItinerarySegmentTableRow`.
 * `memo()` wraps that away, which is why the wrapper's `displayName` and its inner type are
 * both read.
 */
const declaredNameOf = (part: unknown): string => {
  const fn = part as { name?: string; displayName?: string; type?: { name?: string } };

  return fn.displayName ?? fn.type?.name ?? fn.name ?? "";
};

/**
 * The type a part's declaration ANNOTATES its props with.
 *
 * Read off the source rather than guessed as `<Name>Props`, and the difference is not cosmetic:
 * `DirectionsControl` and `DownloadControl` are one pair of buttons sharing one
 * `ActionControlProps`, so a gate that assumed the name would demand two aliases of one type,
 * exactly the two-spellings-for-one-thing this convention forbids everywhere else. What the
 * rule actually promises is that a caller can NAME the props of a part they can place, and that
 * is what reading the annotation checks.
 *
 * Two candidate spellings, tried in order and NOT short-circuited on the first declaration
 * found: `memo()`-wrapped parts are declared twice, once as `const XRoot = ({…}: XProps)` and
 * once as `export const X = memo(XRoot)`, and the second carries no annotation at all. Returning
 * at the first match would read the wrapper, find nothing, and report a part with a perfectly
 * good props type as having none, which is how a gate ends up "fixed" by weakening it.
 *
 * A third spelling exists and is not ours: a name the TRANSFORMER disambiguated. The other memo
 * shape in this package is `export const X = memo(function X(…))`, where the named function
 * expression shadows the const it is assigned to, and a bundler resolving that shadow renames
 * the inner function to `X2`, which is the name that reaches `Function.prototype.name` at
 * runtime. The suffix is an artifact of whichever esbuild the toolchain happens to install, so
 * a lookup that depended on it would pass or fail on a dependency bump with no source change.
 * Stripping it is safe because the stripped candidate still has to MATCH a declaration in this
 * package's source to be believed.
 */
const propsTypeOf = (declared: string): string | null => {
  const undisambiguated = declared.replace(/\d+$/, "");

  for (const candidate of [
    declared,
    `${declared}Root`,
    undisambiguated,
    `${undisambiguated}Root`,
  ]) {
    const found = annotationOf(candidate);
    if (found !== null) {
      return found;
    }
  }

  return null;
};

/** The props type named in one `const <name> = …` declaration's parameter list. */
const annotationOf = (name: string): string | null => {
  const opener = new RegExp(String.raw`(?:export\s+)?const\s+${name}\s*=\s*`);

  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const match = opener.exec(source);
    if (match === null) {
      continue;
    }

    // Bounded by the declaration's own parenthesis walk rather than by the arrow, because the
    // three shapes in this package put three different things after the parameter list: an
    // arrow, a return-type annotation before the arrow, and, for a `memo(function X(…) {`, a
    // body brace and no arrow at all. The walk closes at the right place in all three.
    const open = source.indexOf("(", match.index + match[0].length);
    const close = closingParen(source, open);
    if (open === -1 || close === -1) {
      return null;
    }

    return /:\s*([A-Za-z_$][\w$]*)\s*\)/.exec(source.slice(open, close + 1))?.[1] ?? null;
  }

  return null;
};

/** The index of the `)` that closes the `(` at `open`, or -1. */
const closingParen = (source: string, open: number): number => {
  let depth = 0;

  for (let index = open; index < source.length; index += 1) {
    if (source[index] === "(") {
      depth += 1;
    } else if (source[index] === ")") {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
};

describe("the compound-component convention", () => {
  it("finds compound elements at all", () => {
    // The derivation's own control. A filter that matched nothing would turn every rule below
    // green in one line: the vacuous pass this whole file exists to prevent elsewhere.
    const found = compounds();

    expect(found.length).toBeGreaterThan(0);
    expect(found.map(([name]) => name)).toContain("ItineraryProfile");
    // And one from ANOTHER barrel, so a walk that only ever read one would fail here.
    expect(found.map(([name]) => name)).toContain("ItinerarySegmentTable");
    expect(found.map(([name]) => name)).toContain("MapControls");
  });

  it("reads every entry point a compound could be published from", () => {
    // `BARRELS` is a list, and a list narrows in silence: an entry point added to `exports`
    // and forgotten here ships its compounds ungated while every rule below goes on passing
    // over the barrels it still knows about. Derived from the manifest so that cannot happen,
    // with an entry that has no parts named in `partlessEntries` rather than quietly absent.
    const published = Object.keys(packageJson.exports)
      .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
      .map((subpath) => (subpath === "." ? "index.ts" : `${subpath.slice(2)}/index.ts`));

    expect([...BARRELS.map(([name]) => name), ...partlessEntries].sort()).toEqual(published.sort());
    expect(published.length).toBeGreaterThan(2);
  });

  it("hangs only renderable components off an element", () => {
    for (const [name, component] of compounds()) {
      for (const [part, value] of partsOf(component)) {
        expect(isComponent(value), `${name}.${part}`).toBe(true);
      }
    }
  });

  it("sees the memoized parts, not just the plain ones", () => {
    // The control for `isComponent`. `memo()` returns an object, and a test of
    // `typeof === "function"` skips every memoized part and reports green over the parts it is
    // written to cover.
    const memoized = compounds().flatMap(([name, component]) =>
      partsOf(component)
        .filter(([, value]) => typeof value === "object")
        .map(([part]) => `${name}.${part}`),
    );

    expect(memoized.length).toBeGreaterThan(0);
  });

  it("keeps the root callable, so attaching parts never changes what the element IS", () => {
    // `Object.assign` returns the function, and a reader has to be able to rely on that: an
    // element that became an object with a `render` on it would break every existing call site
    // and every `typeof value === "function"` derivation in the gates beside this one.
    for (const [name, component] of compounds()) {
      expect(typeof component, name).toBe("function");
    }
  });

  it("publishes each part's props type flat, so a caller can name it", () => {
    // The half of the convention a dot cannot do. A custom column's `cell` callback is typed
    // against a row; a caller composing `<ItinerarySegmentTable.Row>` needs its props. Neither
    // is reachable through the namespace, so both are published under a flat name, on the same
    // barrel the part is reachable from, which is why the path travels with the compound.
    const missing: string[] = [];

    for (const [name, component, barrel] of compounds()) {
      for (const [part, value] of partsOf(component)) {
        const declared = declaredNameOf(value);
        const props = propsTypeOf(declared);
        if (props === null) {
          missing.push(`${name}.${part} → no props annotation found on ${declared}`);
          continue;
        }

        if (declarationOf(props) === null) {
          missing.push(`${name}.${part} → ${props} is annotated but not declared`);
          continue;
        }

        if (!barrelPublishes(barrel, props)) {
          missing.push(`${name}.${part} → ${props} is declared but not exported`);
        }
      }
    }

    expect(missing.sort()).toEqual([]);
  });

  it("reads a shared props type rather than assuming one per part", () => {
    // The control for `propsTypeOf`. Two of `MapControls`' parts share `ActionControlProps`, so
    // a reader that guessed `<Name>Props` would report both as missing, and the obvious "fix"
    // would be two aliases of one type, which is the duplication this whole file argues against.
    expect(propsTypeOf("DirectionsControl")).toBe("ActionControlProps");
    expect(propsTypeOf("DownloadControl")).toBe("ActionControlProps");
    // And the ordinary case still resolves, so the assertion above is not the only one passing.
    expect(propsTypeOf("ItinerarySegmentTableRow")).toBe("ItinerarySegmentTableRowProps");
    // A `memo(function X(…))` too, whose parameter list ends at a body brace rather than an
    // arrow. `ItineraryProfileWaypoints` is this package's memoized part; `@mountaya/studio-react`
    // holds the same assertion over `SegmentRow`.
    expect(propsTypeOf("ItineraryProfileWaypoints")).toBe("ItineraryProfileWaypointsProps");
  });

  it("gives one component one spelling, except where a flat name was already published", () => {
    // `MapControls.Zoom` and `ZoomControl` are the same component under two names, which is
    // allowed and listed: the flat ones are independently useful. What is not allowed is a NEW
    // part that also arrives flat, because then a reader meets one component twice and has to
    // work out whether they are the same.
    const aliased = new Set(["MapControls"]);
    const twice: string[] = [];
    const published = compounds();

    // An allowance for a compound this package does not publish, or one whose parts are no
    // longer exported flat, excuses nothing and reads as if it did.
    for (const name of aliased) {
      const component = published.find(([compound]) => compound === name)?.[1];
      const flat =
        component === undefined
          ? []
          : [...partsOf(component)].filter(([, value]) =>
              BARRELS.flatMap(([, barrel]) => Object.values(barrel)).includes(value),
            );

      expect(
        flat.length,
        `${name} is allowed two spellings and has none to excuse`,
      ).toBeGreaterThan(0);
    }

    for (const [name, component] of published) {
      if (aliased.has(name)) {
        continue;
      }

      for (const [part, value] of partsOf(component)) {
        const flat = BARRELS.flatMap(([, barrel]) => Object.entries(barrel)).find(
          ([exported, candidate]) => candidate === value && /^[A-Z]/.test(exported),
        );
        if (flat !== undefined) {
          twice.push(`${name}.${part} is also exported as ${flat[0]}`);
        }
      }
    }

    expect(twice.sort()).toEqual([]);
  });
});

/** Reads a barrel's own text, so a type-only export counts as published. */
const barrelPublishes = (barrel: string, name: string): boolean =>
  new RegExp(String.raw`\b${name}\b`).test(readFileSync(barrel, "utf8"));
