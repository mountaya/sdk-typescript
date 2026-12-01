import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import packageJson from "../package.json" with { type: "json" };
import * as copilot from "./copilot/index.js";
import * as embed from "./embed/index.js";
import * as importFlow from "./import/index.js";
import * as studio from "./index.js";
import * as video from "./video/index.js";

/**
 * The compound-component convention.
 *
 * An element composed of named parts publishes those parts as PROPERTIES of the element, and
 * publishes each part's props type flat. `SegmentList.Row` is the renderable child;
 * `SegmentRowProps` is the name a caller writes in a type position. Two spellings, two jobs: a
 * dot for placing, a flat name for typing.
 *
 * **This file exists because the convention would otherwise narrow two gates that work.**
 * `apiShape.test.tsx` derives its className/style subjects from the barrel's function exports,
 * and a part attached as a property is not one, so every sub-part would slip past a rule the
 * elements beside them are held to, silently. The rules below are the replacement, and they are
 * derived from the objects themselves rather than from a list somebody has to remember to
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
 * The root carries the studio's surfaces, and `./copilot`, `./embed`, `./import` and `./video`
 * the opt-in ones. Listing the barrels is how an entry point joins this gate (the alternative,
 * listing compounds by hand, is the thing the whole file exists to avoid), and the coverage rule
 * below is what stops that list from narrowing silently.
 *
 * `@mountaya/elements-react` runs the same rules over its own barrel, in its own copy of this
 * file. Not shared: the gate reads its subjects through a real `import * as`, so it can only
 * ever run inside the package whose barrel it names.
 */
const BARRELS: readonly [string, Record<string, unknown>, string][] = [
  ["index.ts", studio as Record<string, unknown>, join(SRC, "index.ts")],
  ["copilot/index.ts", copilot as Record<string, unknown>, join(SRC, "copilot", "index.ts")],
  ["embed/index.ts", embed as Record<string, unknown>, join(SRC, "embed", "index.ts")],
  ["import/index.ts", importFlow as Record<string, unknown>, join(SRC, "import", "index.ts")],
  ["video/index.ts", video as Record<string, unknown>, join(SRC, "video", "index.ts")],
];

/**
 * Entry points a compound cannot live on. `./testing` carries fixtures, and a stand-in composed
 * out of dotted parts would be a framework rather than a stand-in: its providers wrap children
 * and nothing else.
 *
 * `./headless` and `./map` publish hooks, and a hook has no parts to attach. That is the same
 * promise their never-rules make from the other side: nothing under either renders, so nothing
 * under either can be composed.
 *
 * Declared rather than filtered, because "this entry has no compounds" and "this entry may not
 * have compounds" are different claims and only the second survives somebody adding the first
 * component to it.
 */
const partlessEntries = new Set<string>(["headless/index.ts", "map/index.ts", "testing/index.ts"]);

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
 * always the same word: `SegmentList.Row` is declared `SegmentRow`. `memo()` wraps that away,
 * which is why the wrapper's `displayName` and its inner type are both read.
 */
const declaredNameOf = (part: unknown): string => {
  const fn = part as { name?: string; displayName?: string; type?: { name?: string } };

  return fn.displayName ?? fn.type?.name ?? fn.name ?? "";
};

/**
 * The type a part's declaration ANNOTATES its props with.
 *
 * Read off the source rather than guessed as `<Name>Props`, and the difference is not cosmetic:
 * in `@mountaya/elements-react`, `DirectionsControl` and `DownloadControl` are one pair of
 * buttons sharing one `ActionControlProps`, so a gate that assumed the name would demand two
 * aliases of one type, exactly the two-spellings-for-one-thing this convention forbids
 * everywhere else. What the rule actually promises is that a caller can NAME the props of a part
 * they can place, and that is what reading the annotation checks.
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
    // shapes in this package put different things after the parameter list: an arrow, a
    // return-type annotation before the arrow, and, for a `memo(function X(…) {`, a body brace and
    // no arrow at all. The walk closes at the right place in each.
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
    // green in one line: the vacuous pass this file exists to prevent elsewhere.
    const found = compounds();

    expect(found.length).toBeGreaterThan(0);
    expect(found.map(([name]) => name)).toContain("SegmentList");
  });

  it("reads every entry point a compound could be published from", () => {
    // `BARRELS` is a list, and a list narrows in silence: an entry point added to `exports`
    // and forgotten here ships its compounds ungated while every rule below goes on passing
    // over the barrels it still knows about. Derived from the manifest so that cannot happen,
    // with the one partless entry named and reasoned rather than quietly absent.
    const published = Object.keys(packageJson.exports)
      .filter((subpath) => subpath !== "./package.json" && !subpath.endsWith(".css"))
      .map((subpath) => (subpath === "." ? "index.ts" : `${subpath.slice(2)}/index.ts`));

    expect([...BARRELS.map(([name]) => name), ...partlessEntries].sort()).toEqual(published.sort());
    expect(published.length).toBeGreaterThan(0);
  });

  it("hangs only renderable components off an element", () => {
    for (const [name, component] of compounds()) {
      for (const [part, value] of partsOf(component)) {
        expect(isComponent(value), `${name}.${part}`).toBe(true);
      }
    }
  });

  it("sees the memoized parts, not just the plain ones", () => {
    // The control for `isComponent`. `memo()` returns an object, so a test of
    // `typeof === "function"` would skip every memoized part and report green over the parts it
    // is written to cover.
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
    // The half of the convention a dot cannot do. A caller composing `<SegmentList.Row>` needs its
    // props, and a namespace reaches no type, so each part's props are published under a flat
    // name, on the same barrel the part is reachable from, which is why the path travels with the
    // compound.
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
    // The control for `propsTypeOf`, on the shape that produced the rule: `SegmentRow` is a
    // `memo(function X(…))`, whose parameter list ends at a body brace rather than an arrow, so
    // a reader anchored on `=>` finds nothing and reports it as a part with no props type.
    expect(propsTypeOf("SegmentRow")).toBe("SegmentRowProps");
    expect(propsTypeOf("SegmentRowBody")).toBe("SegmentRowBodyProps");
  });

  it("gives one component one spelling, except where a flat name was already published", () => {
    // `MapControls.Zoom` and `ZoomControl` are the same component under two names, which is
    // allowed and listed: the flat ones shipped first and are independently useful. What is not
    // allowed is a NEW part that also arrives flat, because then a reader meets one component
    // twice and has to work out whether they are the same.
    const aliased = new Set(["MapControls", "SegmentList"]);
    const twice: string[] = [];

    for (const [name, component] of compounds()) {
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
