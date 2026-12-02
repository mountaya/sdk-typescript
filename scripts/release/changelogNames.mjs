// The names a CHANGELOG writes in backticks, held to what the packages publish.
//
// Read by `changelog.test.mjs` over every CHANGELOG.md, and by `version.mjs` over the notes it has
// just written, so a note naming something no package publishes is refused before anybody commits
// it rather than by CI on the version commit.
//
// A note writes a great many things in backticks that are no export: a word of the language
// (`false`, `null`), a member the contract puts on the wire (`actor_type`, `terms_accepted`), a
// message's text. Every export of the family but a few is written in camelCase, PascalCase or
// CONSTANT_CASE, so a name is read as one the packages could publish where it holds a capital
// letter, and a name written in lower case is read only where `LOWERCASE_EXPORTS` lists it. The
// rule then reads every export there is: `changelog.test.mjs` holds each name of the export tables
// to it, so a new export in lower case fails there until it is listed. What the rule reads and no
// package publishes is either stale or one of `NOT_AN_EXPORT`, each of which a note has a reason
// to name.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The exports of the family written in lower case: namespaces of the generated contract, the
 * renderer the elements publish under its own name, and a few functions. An entry stays once its
 * export is gone, so a note that still names it is reported rather than read as a word.
 */
export const LOWERCASE_EXPORTS = new Set([
  "cx",
  "data",
  "maplibregl",
  "paginate",
  "renumber",
  "rest",
  "tiles",
]);

/**
 * Names the rule reads that a CHANGELOG may write without any package publishing them, each a
 * thing a release note has to be able to say: a class of the platform, a header of the contract,
 * and a third party's option or function the notes explain a relationship to. A prop or an option
 * of a component belongs here too once a note names one: a prop is no export, and its own props
 * table documents it. `changelog.test.mjs` fails an entry no CHANGELOG needs.
 */
export const NOT_AN_EXPORT = new Set([
  // The platform.
  "Date",
  // A header of the contract.
  "RateLimit",
  // Third-party, named because a note explains the relationship: Vite's option, and MapLibre's
  // function and map option.
  "optimizeDeps",
  "setWorkerUrl",
  "transformRequest",
]);

/** isCheckedName answers whether the rule reads `name` as one the packages could publish. */
export const isCheckedName = (name) => /[A-Z]/.test(name) || LOWERCASE_EXPORTS.has(name);

/**
 * backtickedNamesOf answers every identifier `text` writes in backticks, in order: a name, or a
 * component written as its JSX tag (`<ItineraryProfile>`), whose angle brackets are dropped.
 */
export const backtickedNamesOf = (text) =>
  [...text.matchAll(/`<?([A-Za-z_$][\w$]*)>?`/g)].map(([, name]) => name);

/**
 * publishedNamesOf answers every name a package's README publishes, read out of the block
 * `generate-readme-exports.mjs` writes from the barrels, which that package's `lint` holds to them,
 * or `undefined` where the README holds no such block. Each row's first column says where a name is
 * declared (a kind directory, or a package such as `geojson`) and names nothing published, so the
 * names are read from the columns after it.
 */
export const publishedNamesOf = (readme) => {
  const from = readme.indexOf("<!-- exports:start -->");
  const to = readme.indexOf("<!-- exports:end -->");

  if (from === -1 || to < from) {
    return undefined;
  }

  return new Set(
    readme
      .slice(from, to)
      .split("\n")
      .filter((line) => line.startsWith("| "))
      .flatMap((line) =>
        line
          .split(" | ")
          .slice(1)
          .flatMap((cell) => [...cell.matchAll(/`([A-Za-z_$][\w$]*)`/g)].map(([, name]) => name)),
      ),
  );
};

/**
 * familySurfaceOf answers every name a package under `packages/` of `root` publishes. A CHANGELOG
 * may name a sibling's export, so a name is held to the family's surface rather than its own
 * package's.
 */
export const familySurfaceOf = (root) => {
  const packages = join(root, "packages");
  const names = new Set();

  for (const name of existsSync(packages) ? readdirSync(packages) : []) {
    const readme = join(packages, name, "README.md");
    const published = existsSync(readme)
      ? publishedNamesOf(readFileSync(readme, "utf8"))
      : undefined;

    for (const entry of published ?? []) {
      names.add(entry);
    }
  }

  return names;
};

/**
 * unpublishedNamesOf answers the names `text` writes in backticks that the rule reads and that
 * neither `surface` holds nor `NOT_AN_EXPORT` excuses, each once, in the order first written.
 */
export const unpublishedNamesOf = ({ surface, text }) => [
  ...new Set(
    backtickedNamesOf(text).filter(
      (name) => isCheckedName(name) && !surface.has(name) && !NOT_AN_EXPORT.has(name),
    ),
  ),
];
