/**
 * The ratchet a prose gate lands green on, and the one direction it moves.
 *
 * A prose gate lands on a tree that already breaks its rule in many places, and a gate that lands
 * red is a gate somebody switches off. So each one reads its violations against a baseline: a
 * JSON file beside it, `{ [path]: { [key]: count } }`, holding what the tree carried the day the
 * gate landed. A count above its baseline fails, and so does a count in a file the baseline does
 * not name. A baseline count above what the file holds today fails too, as stale: an entry that
 * outlives its violation would excuse the next one written in its place.
 *
 * Between the two a baseline only shrinks. `shrinkBaseline` is the one writer, run as
 * `SHRINK_COMMAND` names: it lowers every count to what the tree holds, drops what reaches zero,
 * and never raises a count or adds a key, so running it can accept a fix and never a violation.
 * It is a separate step on purpose: a gate that repaired its own baseline on every run would
 * exit green with the violation still on the branch.
 *
 * A baseline is a file, and a file can be edited by hand: a new violation with its count raised
 * to match is neither over nor stale. So each baseline has a ceiling recorded beside it, the
 * total its last shrink left, and a baseline that holds more than its ceiling fails as grown.
 * The shrink step is the ceiling's one writer too, and it only lowers it.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";

/** The command that shrinks every prose baseline to what the tree holds. */
export const SHRINK_COMMAND =
  "PROSE_BASELINE=shrink npx vp test run scripts/check/prose/stale-prose.test.mjs " +
  "scripts/check/prose/orphan-docblocks.test.mjs scripts/check/prose/dangling-references.test.mjs";

/** Whether this run was asked to shrink the baselines. */
const shrinking = () => process.env.PROSE_BASELINE === "shrink";

/** A baseline read from disk, or an empty one when the file does not exist. */
export const readBaseline = (file) =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

/** How many occurrences a baseline holds in all, and in how many files. */
export const sizeOf = (baseline) => ({
  files: Object.keys(baseline).length,
  occurrences: Object.values(baseline)
    .flatMap((keys) => Object.values(keys))
    .reduce((sum, count) => sum + count, 0),
});

/**
 * The file a baseline's ceiling is recorded in: beside it, under the same gate's name.
 *
 * @throws {Error} When `file` is not named `<gate>.baseline.json`, since the ceiling of any
 * other name would be written over the baseline itself.
 */
export const ceilingFileOf = (file) => {
  if (!file.endsWith(".baseline.json")) {
    throw new Error(
      `${basename(file)} is not named <gate>.baseline.json, so it has no ceiling file`,
    );
  }

  return file.replace(/\.baseline\.json$/, ".ceiling.json");
};

/** The ceiling recorded for a baseline, or null where none is: no file, or no whole number. */
export const readCeiling = (file) => {
  const recorded = ceilingFileOf(file);

  if (!existsSync(recorded)) {
    return null;
  }

  const { occurrences } = JSON.parse(readFileSync(recorded, "utf8"));

  return Number.isInteger(occurrences) && occurrences >= 0 ? occurrences : null;
};

/**
 * Records a total as a baseline's ceiling where none is recorded or the total is lower. A ceiling
 * is never raised here: raising one is an edit somebody makes by hand and a reviewer reads.
 */
const lowerCeiling = (file, occurrences) => {
  const recorded = readCeiling(file);

  if (recorded === null || occurrences < recorded) {
    writeFileSync(ceilingFileOf(file), `${JSON.stringify({ occurrences }, null, 2)}\n`);
  }
};

/** What a gate says of a baseline that grew, after the entries {@link growthOf} answers. */
export const GROWN_FIX =
  "a baseline only shrinks, and its ceiling is the total its last shrink left. An entry raised " +
  "or added by hand excuses a violation nobody fixed: rewrite the prose it excuses and restore " +
  `the entry. Where no ceiling is recorded, ${SHRINK_COMMAND} records one`;

/**
 * How a baseline stands against its ceiling, as the sentences a gate fails with: none where it
 * holds no more than its last shrink left.
 */
export const growthOf = (file, baseline) => {
  const ceiling = readCeiling(file);
  const { occurrences } = sizeOf(baseline);

  if (ceiling === null) {
    return [`${basename(file)}: no ceiling is recorded in ${basename(ceilingFileOf(file))}`];
  }

  return occurrences > ceiling
    ? [
        `${basename(file)}: holds ${occurrences} occurrences, ${occurrences - ceiling} above the ` +
          `${ceiling} its last shrink left`,
      ]
    : [];
};

/**
 * Today's counts against a baseline.
 *
 * `counts` has the baseline's shape and holds every violation the gate found. The answer lists
 * each count above what the baseline allows (`over`) and each baseline entry above what the tree
 * holds today (`stale`), both sorted by path and key.
 */
export const compareToBaseline = (counts, baseline) => {
  const over = [];
  const stale = [];

  for (const [path, keys] of Object.entries(counts)) {
    for (const [key, count] of Object.entries(keys)) {
      const allowed = baseline[path]?.[key] ?? 0;
      if (count > allowed) {
        over.push({ allowed, count, key, path });
      }
    }
  }

  for (const [path, keys] of Object.entries(baseline)) {
    for (const [key, allowed] of Object.entries(keys)) {
      const count = counts[path]?.[key] ?? 0;
      if (count < allowed) {
        stale.push({ allowed, count, key, path });
      }
    }
  }

  const byPlace = (left, right) =>
    left.path.localeCompare(right.path) || left.key.localeCompare(right.key);

  return { over: over.sort(byPlace), stale: stale.sort(byPlace) };
};

/** A baseline with its paths and keys in order, so a rewrite is a reviewable diff. */
const ordered = (baseline) =>
  Object.fromEntries(
    Object.keys(baseline)
      .sort()
      .map((path) => [
        path,
        Object.fromEntries(
          Object.keys(baseline[path])
            .sort()
            .map((key) => [key, baseline[path][key]]),
        ),
      ]),
  );

/**
 * The baseline lowered to today's counts: each count becomes the smaller of the two, an entry at
 * zero leaves, and nothing absent from the baseline enters it.
 */
export const shrinkBaseline = (counts, baseline) => {
  const shrunk = {};

  for (const [path, keys] of Object.entries(baseline)) {
    for (const [key, allowed] of Object.entries(keys)) {
      const kept = Math.min(allowed, counts[path]?.[key] ?? 0);
      if (kept > 0) {
        shrunk[path] = { ...shrunk[path], [key]: kept };
      }
    }
  }

  return ordered(shrunk);
};

/** Writes a baseline in the layout the formatter gives JSON, so a rewrite passes `lint:code`. */
export const writeBaseline = (file, baseline) => {
  writeFileSync(file, `${JSON.stringify(ordered(baseline), null, 2)}\n`);
};

/**
 * The ratchet step every prose gate runs: shrink the baseline when this run was asked to, lower
 * its ceiling to what the shrink left, and answer the comparison against the baseline that is on
 * disk afterwards, with how it stands against its ceiling as `grown`.
 */
export const ratchet = (file, counts) => {
  if (shrinking()) {
    const shrunk = shrinkBaseline(counts, readBaseline(file));

    writeBaseline(file, shrunk);
    lowerCeiling(file, sizeOf(shrunk).occurrences);
  }

  const baseline = readBaseline(file);

  return { baseline, grown: growthOf(file, baseline), ...compareToBaseline(counts, baseline) };
};
