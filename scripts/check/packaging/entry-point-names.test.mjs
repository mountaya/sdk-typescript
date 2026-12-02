import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { SKIPPED_DIRECTORIES } from "../../lib/proseSources.mjs";

/**
 * Every `@mountaya/…` specifier this repository WRITES DOWN, held against the ones that resolve.
 *
 * A doc comment naming an import path is the one kind of documentation a consumer acts on
 * immediately: they copy it. And it is the one kind nothing checks — a specifier inside a
 * comment compiles, passes every lint, and survives the entry point it names being renamed,
 * split or deleted. Three had:
 *
 *  - `@mountaya/elements/studio`, in thirty places, after the studio's rules became their own
 *    package. It was the header of `@mountaya/studio`'s own root barrel, naming itself wrongly.
 *  - `@mountaya/elements/studio/handlers`, the same way, in the handlers barrel's header.
 *  - `@mountaya/elements-react/headless`, which has never existed: the headless entry is
 *    `@mountaya/studio-react/headless`, and the comment predates the split.
 *
 * Prose as well as code, because prose is where they all were. A README, a test header and a
 * props doc comment are read by exactly the person who is about to write the import.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** A specifier shape: `@mountaya/<package>` with any number of subpath segments after it. */
const SPECIFIER = /@mountaya\/[a-z][a-z-]*(?:\/[a-z][\w.-]*)*/g;

/**
 * Specifiers that are not entry points and never will be, each with what it is instead.
 *
 * Short, and every entry is a different KIND of thing — which is the argument for listing them
 * rather than widening the pattern: a pattern loose enough to skip all of them would skip a real
 * stale subpath too. The freshness test below drops one the day it stops being written anywhere,
 * which is how `@mountaya/sdk-typescript` left: this repository's own manifest name is never mentioned in
 * a comment, so an exemption for it was a carve-out protecting nothing.
 */
const NOT_AN_ENTRY_POINT = {
  "@mountaya/source": "the export condition every package publishes its TypeScript under",
  "@mountaya/fixture": "the throwaway package name the script suites scaffold under",
  "@mountaya/fixture-sibling":
    "the second throwaway package `check-readme-snippets.test.mjs` scaffolds beside the first, as its " +
    "sibling in a workspace",
  "@mountaya/not-a-real-package":
    "the name `generate-readme-props.test.mjs` scaffolds under precisely because nothing claims it",
};

/**
 * Every `@mountaya/…` name this repository legitimately writes: each package's entry points, and
 * each example's workspace name.
 *
 * The examples are in because `npm run dev --workspace @mountaya/example-studio-vite` is the
 * line three READMEs tell a reader to run, and it is a specifier-shaped string that resolves
 * through npm rather than through an `exports` map. Derived from the directory rather than
 * pattern-matched on the `example-` prefix, so an example renamed out of that convention is still
 * covered and an `@mountaya/example-…` that does not exist still fails.
 */
const entryPoints = () => {
  const found = new Set();

  for (const group of ["packages", "examples"]) {
    const base = join(ROOT, group);

    for (const entry of readdirSync(base)) {
      const dir = join(base, entry);
      if (!statSync(dir).isDirectory()) {
        continue;
      }

      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      found.add(manifest.name);

      for (const subpath of Object.keys(manifest.exports ?? {})) {
        if (subpath === "." || subpath === "./package.json") {
          continue;
        }

        found.add(`${manifest.name}${subpath.slice(1)}`);
      }
    }
  }

  return found;
};

/**
 * Every file a specifier could be written in: source, scripts, docs, examples.
 *
 * This file is the one file exclusion, and it has to be: its own header names the three dead
 * specifiers it was written to catch, which is the most useful thing it can say and would
 * otherwise be the first thing it failed on. Read through `import.meta.filename` rather than by
 * name, so renaming the suite does not quietly re-include it.
 *
 * The directories left out are the prose walk's (`SKIPPED_DIRECTORIES`, each with its reason),
 * read at the repository's root and at a workspace's where the record says so, and `.changeset`,
 * whose notes name what a release removed.
 */
const SELF = import.meta.filename;

/** Whether the walk leaves `name`, a directory inside `dir`, unread. */
const skipped = (dir, name) => {
  if (name === ".changeset") {
    return true;
  }

  const rule = Object.hasOwn(SKIPPED_DIRECTORIES, name) ? SKIPPED_DIRECTORIES[name] : undefined;

  return (
    rule !== undefined &&
    (rule.where === "anywhere" || dir === ROOT || existsSync(join(dir, "package.json")))
  );
};

const subjects = (dir, acc = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && skipped(dir, entry.name)) {
      continue;
    }

    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      subjects(full, acc);
    } else if (/\.(ts|tsx|mjs|md)$/.test(entry.name) && full !== SELF) {
      acc.push(full);
    }
  }

  return acc;
};

/**
 * The specifiers a text writes that name nothing `published` holds, each as
 * `<line>  <specifier>` with the 1-based line it is written on.
 *
 * A stylesheet is a published file like any entry point, so `published` holds each one a
 * manifest names and a stylesheet no manifest names is as stale as a subpath that is gone.
 */
const staleIn = (text, published) =>
  text.split("\n").flatMap((line, index) =>
    [...line.matchAll(SPECIFIER)]
      .map(([specifier]) => specifier)
      .filter(
        (specifier) =>
          !published.has(specifier) &&
          !(specifier in NOT_AN_ENTRY_POINT) &&
          // A subpath of a throwaway package is that package's own to publish.
          !Object.keys(NOT_AN_ENTRY_POINT).some((name) => specifier.startsWith(`${name}/`)) &&
          // A trailing `.` belongs to the sentence the specifier ends.
          !published.has(specifier.replace(/\.$/, "")),
      )
      .map((specifier) => `${index + 1}  ${specifier}`),
  );

test("the reader names a specifier no manifest publishes, a stylesheet as much as a module", () => {
  const published = entryPoints();

  expect(
    staleIn(
      [
        'import "@mountaya/elements-react/styles.css";',
        'import "@mountaya/elements-react/mantine.css";',
        "See `@mountaya/elements/geo`.",
        "See `@mountaya/elements/studio`.",
        'import { fixture } from "@mountaya/fixture";',
      ].join("\n"),
      published,
    ),
  ).toEqual(["2  @mountaya/elements-react/mantine.css", "4  @mountaya/elements/studio"]);
});

test("every `@mountaya/…` specifier written down resolves to a published entry point", () => {
  const published = entryPoints();
  const files = subjects(ROOT);

  // Both controls. A manifest walk that found nothing would make every specifier stale, and a
  // file walk that found nothing would make every specifier fine.
  expect(published.size).toBeGreaterThan(20);
  expect(files.length).toBeGreaterThan(100);

  const stale = files.flatMap((file) =>
    staleIn(readFileSync(file, "utf8"), published).map(
      (found) => `${file.slice(ROOT.length + 1)}:${found}`,
    ),
  );

  expect(
    stale,
    "Name an entry point that exists, or add it to NOT_AN_ENTRY_POINT with what it is instead.",
  ).toEqual([]);
});

test("every listed non-entry-point is still something this repository writes down", () => {
  // Otherwise the list is where stale exemptions accumulate, and the next specifier to collide
  // with one inherits a carve-out written for something else.
  const written = new Set(
    subjects(ROOT).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(SPECIFIER)].map(([specifier]) => specifier),
    ),
  );

  for (const specifier of Object.keys(NOT_AN_ENTRY_POINT)) {
    expect(written, `${specifier} is no longer mentioned anywhere`).toContain(specifier);
  }
});
