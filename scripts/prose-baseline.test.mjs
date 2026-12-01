import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  ceilingFileOf,
  growthOf,
  ratchet,
  readBaseline,
  readCeiling,
  sizeOf,
  writeBaseline,
} from "./lib/proseBaseline.mjs";

/**
 * `lib/proseBaseline.mjs` is the one writer of every prose baseline, held here on baselines this
 * suite plants.
 *
 * `stale-prose.test.mjs` holds the comparison and the shrink as functions over two objects. This
 * suite holds what reaches the disk: what a run writes and when, what it answers against, and the
 * ceiling that makes a baseline raised by hand a failure. Each case writes its own baseline into
 * a directory of its own, so none reads the tree's.
 */

/** The planted directories of this suite, removed when it ends. */
const planted = [];

afterAll(() => {
  for (const directory of planted) {
    rmSync(directory, { force: true, recursive: true });
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A planted baseline file, holding `baseline` when one is given, with its ceiling when given. */
const plant = (baseline, ceiling) => {
  const directory = mkdtempSync(join(tmpdir(), "prose-baseline-"));
  const file = join(directory, "probe.baseline.json");
  planted.push(directory);

  if (baseline !== undefined) {
    writeFileSync(file, `${JSON.stringify(baseline, null, 2)}\n`);
  }
  if (ceiling !== undefined) {
    writeFileSync(ceilingFileOf(file), `${JSON.stringify({ occurrences: ceiling }, null, 2)}\n`);
  }

  return file;
};

const BASELINE = { "b.ts": { narration: 2, "em-dash": 3 }, "a.ts": { "em-dash": 1 } };

describe("a baseline on disk", () => {
  it("reads as empty where the file does not exist", () => {
    const file = plant();

    expect(readBaseline(file)).toEqual({});
    expect(sizeOf(readBaseline(file))).toEqual({ files: 0, occurrences: 0 });
    expect(sizeOf(BASELINE)).toEqual({ files: 2, occurrences: 6 });
  });

  it("is written with its paths and its keys in order, in the layout the formatter keeps", () => {
    const file = plant();

    writeBaseline(file, BASELINE);

    expect(readFileSync(file, "utf8")).toBe(
      '{\n  "a.ts": {\n    "em-dash": 1\n  },\n  "b.ts": {\n    "em-dash": 3,\n    "narration": 2\n  }\n}\n',
    );
  });
});

describe("the ratchet step", () => {
  const counts = { "b.ts": { narration: 5, "em-dash": 1 }, "c.ts": { "em-dash": 4 } };

  it("writes nothing on a run that was not asked to shrink", () => {
    const file = plant(BASELINE, 6);
    const before = readFileSync(file, "utf8");
    const { baseline, grown, over, stale } = ratchet(file, counts);

    expect(readFileSync(file, "utf8")).toBe(before);
    expect(readCeiling(file)).toBe(6);
    expect(baseline).toEqual(BASELINE);
    expect(grown).toEqual([]);
    expect(over.map(({ key, path }) => `${path} ${key}`)).toEqual([
      "b.ts narration",
      "c.ts em-dash",
    ]);
    expect(stale.map(({ key, path }) => `${path} ${key}`)).toEqual([
      "a.ts em-dash",
      "b.ts em-dash",
    ]);
  });

  it("shrinks the file when asked, sorted, and answers against what it wrote", () => {
    const file = plant(BASELINE, 6);

    vi.stubEnv("PROSE_BASELINE", "shrink");
    const { baseline, grown, over, stale } = ratchet(file, counts);

    // A count is lowered to the tree's, an entry at zero leaves, and nothing is raised or added:
    // the narration the tree holds more of keeps its 2, and c.ts enters no baseline.
    expect(readFileSync(file, "utf8")).toBe(
      '{\n  "b.ts": {\n    "em-dash": 1,\n    "narration": 2\n  }\n}\n',
    );
    expect(baseline).toEqual({ "b.ts": { "em-dash": 1, narration: 2 } });
    expect(stale).toEqual([]);
    expect(over.map(({ key, path }) => `${path} ${key}`)).toEqual([
      "b.ts narration",
      "c.ts em-dash",
    ]);

    // The ceiling follows the shrink down.
    expect(readCeiling(file)).toBe(3);
    expect(grown).toEqual([]);
  });

  it("answers `shrink` to no other value of the variable", () => {
    const file = plant(BASELINE, 6);
    const before = readFileSync(file, "utf8");

    vi.stubEnv("PROSE_BASELINE", "1");
    ratchet(file, counts);

    expect(readFileSync(file, "utf8")).toBe(before);
  });
});

describe("a baseline's ceiling", () => {
  it("fails a baseline that holds more than its last shrink left, by how much", () => {
    // The case the ceiling exists for: a new violation, and its count raised by hand to match.
    // Neither over nor stale, and grown.
    const raised = { ...BASELINE, "a.ts": { "em-dash": 2 } };
    const file = plant(raised, 6);
    const { grown, over, stale } = ratchet(file, raised);

    expect(over).toEqual([]);
    expect(stale).toEqual([]);
    expect(grown).toEqual([
      "probe.baseline.json: holds 7 occurrences, 1 above the 6 its last shrink left",
    ]);

    // An entry added by hand is the same failure.
    const added = { ...BASELINE, "c.ts": { narration: 1 } };

    expect(growthOf(plant(added, 6), added)).toEqual([
      "probe.baseline.json: holds 7 occurrences, 1 above the 6 its last shrink left",
    ]);

    // And a baseline at its ceiling, or under it, is none.
    expect(growthOf(plant(BASELINE, 6), BASELINE)).toEqual([]);
    expect(growthOf(plant(BASELINE, 9), BASELINE)).toEqual([]);
  });

  it("fails a baseline with no ceiling recorded, and a ceiling that is no whole number", () => {
    const file = plant(BASELINE);

    expect(readCeiling(file)).toBeNull();
    expect(growthOf(file, BASELINE)).toEqual([
      "probe.baseline.json: no ceiling is recorded in probe.ceiling.json",
    ]);

    for (const occurrences of ["6", 6.5, -1, null]) {
      const unread = plant(BASELINE);
      writeFileSync(ceilingFileOf(unread), JSON.stringify({ occurrences }));

      expect(readCeiling(unread), String(occurrences)).toBeNull();
    }
  });

  it("is recorded by a shrink where none is, lowered by one, and raised by none", () => {
    const tree = { "a.ts": { "em-dash": 1 }, "b.ts": { narration: 2, "em-dash": 3 } };

    vi.stubEnv("PROSE_BASELINE", "shrink");

    // None recorded: the shrink records the total it left.
    const unrecorded = plant(BASELINE);
    ratchet(unrecorded, tree);
    expect(readFileSync(ceilingFileOf(unrecorded), "utf8")).toBe('{\n  "occurrences": 6\n}\n');

    // A ceiling under the baseline, as a hand raise leaves it: the shrink keeps the ceiling, so
    // the run that was asked to shrink still fails the baseline as grown.
    const raised = plant(BASELINE, 4);
    expect(ratchet(raised, tree).grown).toEqual([
      "probe.baseline.json: holds 6 occurrences, 2 above the 4 its last shrink left",
    ]);
    expect(readCeiling(raised)).toBe(4);
  });

  it("is kept in a file of its own, and refuses a baseline of another name", () => {
    expect(ceilingFileOf("/tree/scripts/stale-prose.baseline.json")).toBe(
      "/tree/scripts/stale-prose.ceiling.json",
    );
    expect(() => ceilingFileOf("/tree/scripts/stale-prose.json")).toThrow(
      "stale-prose.json is not named <gate>.baseline.json",
    );
  });

  it("is recorded for every baseline of the tree, at no less than the baseline holds", () => {
    const scripts = join(import.meta.dirname);
    const gates = ["dangling-references", "orphan-docblocks", "stale-prose"];

    for (const gate of gates) {
      const file = join(scripts, `${gate}.baseline.json`);

      expect(existsSync(file), `${gate}.baseline.json`).toBe(true);
      expect(growthOf(file, readBaseline(file)), gate).toEqual([]);
    }

    console.log(`prose-baseline (ceilings): ${gates.length} checked, 0 exempt`);
  });
});
