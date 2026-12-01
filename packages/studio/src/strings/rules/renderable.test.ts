import { expect, test } from "vite-plus/test";

import { frStudioStrings } from "../fr/rules/fr.js";
import { studioStrings } from "./studioCopy.js";

/**
 * Every leaf of the bundle is renderable by a consumer that has no translation runtime.
 *
 * This is the whole promise of the seam. A consumer mounts the studio, reads a sentence off
 * `useStudioStrings()`, and puts it on screen, so a sentence is only correct if putting it on
 * screen is all there is to do. Two shapes break that, both of them forms a translation runtime
 * such as i18next understands and a property read does not.
 *
 * - `{{token}}` is an interpolation. It renders as those literal characters, because there is no
 *   interpolator here: a string that needs a value is a FUNCTION, which is the rule that removes
 *   the need for one.
 * - `<tag/>` is markup for i18next's `Trans` component, which reads it and substitutes React
 *   nodes. A consumer holding the string has no `Trans` and no node table, so the tag renders as
 *   text. A sentence that needs chrome inside it either carries the character it wants (`←`) or
 *   is split into the parts the surface composes.
 *
 * Both are silent in the worst way: the string is present, the type is `string`, and the reader
 * sees punctuation where a word belongs.
 */
const interpolation = /\{\{[^}]*\}\}/;
const markup = /<\/?[a-zA-Z][^>]*>/;

/** Every leaf, as the dotted path that reaches it paired with the strings it can produce. */
const leaves = (node: unknown, path: string): [string, string][] => {
  if (typeof node === "string") {
    return [[path, node]];
  }

  // A function leaf is a sentence with a hole. Calling it with plausible arguments is how its
  // TEXT gets seen at all: the halves around the hole are what this file is checking, and they
  // are unreachable from the declaration.
  if (typeof node === "function") {
    const probe = node as (...args: unknown[]) => unknown;
    const produced = [0, 1, 2]
      .map((arity) => {
        try {
          return probe(...Array.from({ length: arity }, () => "x"));
        } catch {
          return undefined;
        }
      })
      .concat(
        (() => {
          try {
            return probe(2, 3, 4, 5);
          } catch {
            return undefined;
          }
        })(),
      )
      .filter((value): value is string => typeof value === "string");

    return produced.map((value) => [path, value]);
  }

  if (Array.isArray(node)) {
    return node.flatMap((child, index) => leaves(child, `${path}[${index}]`));
  }

  if (typeof node !== "object" || node === null) {
    return [];
  }

  return Object.entries(node).flatMap(([key, child]) =>
    leaves(child, path === "" ? key : `${path}.${key}`),
  );
};

const ALL = Object.entries({ en: studioStrings.en, fr: frStudioStrings }).flatMap(
  ([language, bundle]) =>
    leaves(bundle, "").map(([path, value]): [string, string] => [`${language}.${path}`, value]),
);

test("no sentence carries an interpolation token", () => {
  expect(ALL.filter(([, value]) => interpolation.test(value)).map(([path]) => path)).toEqual([]);
});

test("no sentence carries markup a renderer would have to interpret", () => {
  expect(ALL.filter(([, value]) => markup.test(value)).map(([path]) => path)).toEqual([]);
});

test("no sentence carries an em dash", () => {
  // The house's punctuation, held where a reader meets it: a full stop, a colon, a comma or
  // parentheses say what the dash was standing in for.
  expect(ALL.filter(([, value]) => value.includes("\u2014")).map(([path]) => path)).toEqual([]);
});

/**
 * The control both cases need. Each asserts that a filter came back empty, which is also what a
 * walk that reached nothing would report, and the function branch above is exactly the kind of
 * thing that can stop producing without failing. The floors are well under the real counts, so
 * they answer "did this file look at the bundle" and nothing narrower.
 */
test("the walk reaches the whole bundle, both languages and both leaf shapes", () => {
  expect(ALL.length).toBeGreaterThan(2000);
  expect(ALL.filter(([path]) => path.startsWith("en."))).not.toHaveLength(0);
  expect(ALL.filter(([path]) => path.startsWith("fr."))).not.toHaveLength(0);

  // A function leaf produces its text more than once (one entry per arity that answered), so a
  // path appearing twice is the tell that the function branch ran.
  const paths = ALL.map(([path]) => path);

  expect(paths.length).toBeGreaterThan(new Set(paths).size);
});
