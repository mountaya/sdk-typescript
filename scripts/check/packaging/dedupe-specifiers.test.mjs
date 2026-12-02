import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test } from "vite-plus/test";

/**
 * A `resolve.dedupe` entry only collapses a module if it is spelled as a package.
 *
 * Vite reduces a specifier to its package id before it consults this list — `zustand/vanilla`
 * and `zustand/middleware` are both `zustand` — and then asks whether the list CONTAINS that
 * id. So a subpath in the list matches nothing, ever. It does not warn, and it reads exactly
 * like the entry that would have worked, sitting under a comment explaining the duplication it
 * prevents.
 *
 * That is not hypothetical: `@mountaya/elements` listed `zustand/vanilla`, which is how the
 * studio store is imported, so the one library whose duplication silently splits store identity
 * — a write landing in a store nothing is subscribed to — was the one the list did not cover.
 *
 * The configs are found rather than listed. A package added tomorrow brings its own
 * `vite.config.ts`, and a rule that had to be told about it would go on passing over the
 * three it already knew.
 */

const PACKAGES = join(import.meta.dirname, "..", "..", "..", "packages");

/** A bare package id: `name` or `@scope/name`, and nothing after it. */
const isPackageId = (specifier) => /^(?:@[^/]+\/)?[^/]+$/.test(specifier);

/** Every `packages/<name>/vite.config.ts` that exists, with its resolved dedupe list. */
const dedupeLists = async () => {
  const found = [];

  for (const entry of readdirSync(PACKAGES).sort()) {
    const config = join(PACKAGES, entry, "vite.config.ts");

    if (!existsSync(config)) {
      continue;
    }

    // Imported rather than parsed. The config is the artifact Vite actually reads, so
    // evaluating it answers with the array that will be applied — where a regular expression
    // would answer with the array as written, and the two differ the moment one is composed.
    const module = await import(pathToFileURL(config).href);

    found.push({ dedupe: module.default?.resolve?.dedupe ?? [], package: entry });
  }

  return found;
};

test("every dedupe entry is a package id, not a subpath", async () => {
  const lists = await dedupeLists();

  const subpaths = lists.flatMap(({ dedupe, package: name }) =>
    dedupe
      .filter((specifier) => !isPackageId(specifier))
      .map((specifier) => `${name}: ${specifier}`),
  );

  expect(
    subpaths,
    "Vite matches this list against a package id, so a subpath entry dedupes nothing. " +
      "Name the package instead — it covers every subpath of it.",
  ).toEqual([]);

  // Two controls, because each failure mode passes this rule perfectly on its own. A walk that
  // resolved to no configs finds no subpaths; so does a config whose dedupe list is empty.
  //
  // Every package carries a suite and therefore a config, so the count is asserted against the
  // packages rather than against a floor — a config renamed or given a different extension then
  // fails here rather than dropping out of the scan.
  expect(
    lists.map(({ package: name }) => name),
    "a package has no vite.config.ts, so its dedupe list is governed by nothing",
  ).toEqual(readdirSync(PACKAGES).sort());
  expect(
    lists.flatMap(({ dedupe }) => dedupe).length,
    "read the configs but collected no dedupe entries",
  ).toBeGreaterThan(0);
});

test("the rule rejects the spelling that started it", () => {
  // The predicate's own control. Asserting only that today's lists pass leaves no evidence the
  // check can fail, which is the state the broken entry sat in.
  expect(isPackageId("zustand/vanilla")).toBe(false);
  expect(isPackageId("@mountaya/elements/profile")).toBe(false);
  expect(isPackageId("zustand")).toBe(true);
  expect(isPackageId("@mountaya/elements")).toBe(true);
});
