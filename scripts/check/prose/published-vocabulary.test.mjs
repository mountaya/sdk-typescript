import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * One spelling of one unit, across everything a licensee reads.
 *
 * These packages published `WAYPOINT_PROXIMITY_METERS` and `MARKER_PROXIMITY_METRES` — the same
 * radius, the same value, one package — alongside `haversineMetres` next to `pointAtMeters` and
 * `boundingBoxSpanMeters`. Sixteen exported names used one spelling and eight the other, while
 * `mountaya/schemas`, which is the reference a licensee reads BEFORE the SDK, is American in
 * 52 places out of 56. So they typed `meters` in the docs and `METRES` in the editor, and
 * nothing anywhere said which was intended.
 *
 * It is the kind of drift no compiler can see and no reviewer reliably catches, because each
 * addition is locally consistent with the file it lands in. A rule is the only thing that
 * holds it.
 *
 * American, to match the contract rather than to settle a preference: the OpenAPI descriptions
 * are the customer-facing text, they were already US, and changing them would have moved the
 * published reference to chase the SDK.
 *
 * Prose as well as names. A README that reads `metres` beside `formatDistance` returning meters
 * teaches the wrong word, and the word is the whole reason this rule exists.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/**
 * The British spelling of the unit family, which no name and no sentence here may use.
 *
 * A bare substring rather than a word-boundary pattern, because the boundary is what makes this
 * rule miss the names it most needs to catch: `_` is a word character, so `\bMETRES?\b` does not
 * match `METRES_PER_MILE`. And it needs no boundary to be safe — no English word contains
 * `metre` except the unit family itself. `parameter`, `perimeter` and `telemetry` are the
 * near-misses, and all three carry `meter`/`metr`, never `metre`.
 */
const FORBIDDEN = /metre/i;

/**
 * The one line that keeps both spellings, and the reason.
 *
 * `@mountaya/elements/agent`'s generated surface table carries the agent's routing INTENTS,
 * and an intent is a phrase a USER types rather than vocabulary this project chooses.
 * Respelling one removes a phrasing instead of unifying a word: a reader who asks for "more
 * metres of elevation gain" stops reaching the skill that answers them, silently, and the
 * routing table is the last place a silent miss would be noticed.
 *
 * The skill that carries the twin says so in its own comment, and `mountaya/platform`'s
 * `unit-vocabulary.test.mjs` already steps over the same phrase in the authored YAML. This is
 * that decision arriving in a second repository because the compiled table moved here — not a
 * second decision.
 *
 * It is a whole-line match on the phrase rather than a file exemption, so the table's names,
 * descriptions and every other string in it stay held to the rule.
 */
const EXEMPT_LINE = /metres of elevation gain/;

const filesUnder = (dir, matches, acc = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      if (entry.name !== "node_modules" && entry.name !== "dist") {
        filesUnder(full, matches, acc);
      }
    } else if (matches.test(entry.name)) {
      acc.push(full);
    }
  }

  return acc;
};

/**
 * The repository's own documents, which a licensee opens before any package's: named, at the
 * root. A walk for their names would find a skill's README and the changesets' first.
 */
const REPOSITORY_DOCUMENTS = ["README.md", "CONTRIBUTING.md", "SECURITY.md"];

/** Every source file and README across the packages, plus the repository's own docs. */
const subjects = (root = ROOT) => {
  const packages = join(root, "packages");
  const found = readdirSync(packages).flatMap((entry) =>
    filesUnder(join(packages, entry), /\.(ts|tsx|mjs|css|md)$/),
  );

  return [...found, ...REPOSITORY_DOCUMENTS.map((name) => join(root, name))];
};

/** Every line under a root that spells the unit the British way, as `<path>:<line>  <text>`. */
const offendersIn = (root = ROOT) => {
  const offenders = [];

  for (const file of subjects(root)) {
    readFileSync(file, "utf8")
      .split("\n")
      .forEach((line, index) => {
        if (FORBIDDEN.test(line) && !EXEMPT_LINE.test(line)) {
          offenders.push(`${file.slice(root.length + 1)}:${index + 1}  ${line.trim()}`);
        }
      });
  }

  return offenders;
};

test("spells the unit one way, everywhere a licensee reads", () => {
  expect(
    offendersIn(),
    "Use the American spelling: it is what mountaya/schemas publishes, and one vocabulary " +
      "is the point.",
  ).toEqual([]);

  // The scan's own control. A walk that resolved to nothing finds no offenders and reports a
  // clean vocabulary, which is exactly the shape of the gates this repository keeps rewriting.
  expect(subjects().length).toBeGreaterThan(100);
});

test("reads the repository's own three documents, by path, and no other file of their names", () => {
  // The documents a licensee opens first sit at the root, and a search for their names finds
  // more than twenty files below it: a skill's README, the changesets' README, a package's.
  // The first three such a walk meets are whichever the file system lists first.
  const root = mkdtempSync(join(tmpdir(), "mtya-vocabulary-"));
  const planted = "It drifts a few metres.\n";

  try {
    for (const [path, text] of [
      [".agents/skills/first/README.md", planted],
      [".changeset/README.md", planted],
      ["docs/README.md", planted],
      ["packages/elements/README.md", planted],
      ["packages/elements/src/geo/rules/distance.ts", "export const METRES_PER_MILE = 1609.344;\n"],
      ["CONTRIBUTING.md", planted],
      ["README.md", planted],
      ["SECURITY.md", planted],
    ]) {
      mkdirSync(join(root, path, ".."), { recursive: true });
      writeFileSync(join(root, path), text);
    }

    expect(offendersIn(root).sort()).toEqual([
      "CONTRIBUTING.md:1  It drifts a few metres.",
      "README.md:1  It drifts a few metres.",
      "SECURITY.md:1  It drifts a few metres.",
      "packages/elements/README.md:1  It drifts a few metres.",
      "packages/elements/src/geo/rules/distance.ts:1  export const METRES_PER_MILE = 1609.344;",
    ]);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }

  const read = subjects().map((file) => file.slice(ROOT.length + 1));

  for (const document of ["CONTRIBUTING.md", "README.md", "SECURITY.md"]) {
    expect(read, `${document} of the repository is not read`).toContain(document);
  }
});

test("the exemption is as narrow as it claims", () => {
  // A control, so the carve-out cannot quietly widen into "anything mentioning metres".
  expect(EXEMPT_LINE.test('    "metres of elevation gain",')).toBe(true);
  expect(EXEMPT_LINE.test("  climbs 300 metres in the first hour")).toBe(false);
  expect(EXEMPT_LINE.test("export const MARKER_PROXIMITY_METRES = 12;")).toBe(false);
});

test("the rule matches the spellings it was written for", () => {
  // The predicate's control, so a green run is evidence the check can fail rather than
  // evidence that a regular expression compiled.
  // METRES_PER_MILE is here because it is what an earlier spelling of this rule missed: `_` is
  // a word character, so a `\b`-anchored pattern steps over exactly the CONSTANT_CASE names
  // this exists to catch.
  for (const spelling of [
    "MARKER_PROXIMITY_METRES",
    "haversineMetres",
    "FEET_PER_METRE",
    "METRES_PER_KILOMETRE",
    "METRES_PER_MILE",
    "a few metres of drift",
    "Kilometres",
  ]) {
    expect(FORBIDDEN.test(spelling), spelling).toBe(true);
  }

  for (const spelling of [
    "MARKER_PROXIMITY_METERS",
    "haversineMeters",
    "FEET_PER_METER",
    "METERS_PER_MILE",
    "a few meters of drift",
    "parameter",
    "perimeter",
    "telemetry",
  ]) {
    expect(FORBIDDEN.test(spelling), spelling).toBe(false);
  }
});
