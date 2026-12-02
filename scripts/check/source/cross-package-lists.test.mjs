import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * A list one package keeps ABOUT another, held against the list that owns it.
 *
 * `@mountaya/studio`'s `boundary.test.ts` names which of `@mountaya/elements`' entry points
 * bring the renderer, and `@mountaya/elements`' own `boundary.test.ts` names the same four. Two
 * lists, in two packages, with nothing between them — and the docblock beside the copy says so
 * plainly: "a package cannot import another package's suite."
 *
 * That sentence is true and it is not the end of the argument. A package cannot, and the ROOT
 * can: this is the same reason `lint-naming.mjs` is a root gate rather than six package ones —
 * rule 2 there compares a hook published by one package against a hook published by another,
 * which no per-package run can see. A cross-package list is that shape exactly.
 *
 * **The direction of the failure is what makes it worth a gate.** Adding an entry to
 * `@mountaya/elements` that brings the renderer, and not adding it here, does not fail as a
 * boundary violation in `@mountaya/elements` — its own reciprocal assertion covers that. It
 * fails in `@mountaya/studio`, as a forbidden runtime import, in a file that did nothing wrong.
 * A contributor then goes looking for a leak that is not there.
 *
 * Read as source text rather than imported, because these are `describe`-scoped constants in
 * suites that shell out to a real build in `beforeAll` — importing one to read an array would
 * run a build per assertion.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * Each pair: one list, two addresses, and the sentence saying which address owns it.
 *
 * `owner` is the package whose own suite anchors the list with a reciprocal assertion — for the
 * renderer-bound entries, `@mountaya/elements` checks that every name it excuses from the
 * renderer-free walk does in fact reach the renderer. `copy` is the package that leans on that
 * promise and therefore has to repeat it.
 */
const PAIRS = [
  {
    copy: {
      file: "packages/studio/src/boundary.test.ts",
      name: "RENDERER_BOUND_ELEMENTS",
    },
    owner: {
      file: "packages/elements/src/boundary.test.ts",
      name: "RENDERER_BOUND_ENTRIES",
    },
    why: "which entry points of @mountaya/elements bring the renderer. @mountaya/elements anchors it — every name it excuses from the renderer-free walk is separately asserted to reach the renderer — and @mountaya/studio repeats it to decide which of those promises it may lean on at runtime.",
  },
];

/**
 * The string array a named `const` is initialised with, in one file.
 *
 * Deliberately narrow: it matches an array of double-quoted strings on one line and nothing
 * else. A list that grew past one line, or picked up a computed member, stops matching — and
 * `null` fails the control below rather than comparing two things nobody read.
 */
const literalArray = (file, name) => {
  const source = readFileSync(join(ROOT, file), "utf8");
  const match = new RegExp(`\\bconst ${name} = \\[([^\\]\\n]*)\\]`).exec(source);

  if (match === null) return null;

  return [...match[1].matchAll(/"([^"]*)"/g)].map(([, value]) => value);
};

for (const { copy, owner, why } of PAIRS) {
  test(`${copy.name} agrees with ${owner.name}`, () => {
    const ownerList = literalArray(owner.file, owner.name);
    const copyList = literalArray(copy.file, copy.name);

    // The extraction's control, and it is the half that matters. A regex that stopped matching
    // would read as an absent list and let the comparison below pass over two nulls, which is
    // the exact failure mode this gate exists to end rather than to reproduce.
    expect(
      ownerList,
      `${owner.file} no longer declares ${owner.name} as a one-line array`,
    ).not.toBe(null);
    expect(copyList, `${copy.file} no longer declares ${copy.name} as a one-line array`).not.toBe(
      null,
    );
    expect(ownerList.length, `${owner.name} is empty`).toBeGreaterThan(0);

    expect(
      copyList,
      `${copy.file} and ${owner.file} disagree about ${why} ${owner.file} owns it.`,
    ).toStrictEqual(ownerList);
  });
}

test("every recorded pair names a reason rather than a label", () => {
  // The same friction the naming gate applies to its exemptions. A pair added with "same list"
  // beside it is a pair nobody had to justify, and the list of pairs is how a second hand-kept
  // cross-package constant gets governed instead of noticed.
  for (const { copy, why } of PAIRS) {
    expect(why.length, `${copy.name} needs a reason, not a label`).toBeGreaterThan(80);
  }

  console.log(`cross-package-lists: ${PAIRS.length} pair(s) checked.`);
});
