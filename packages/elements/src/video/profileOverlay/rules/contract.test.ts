import { describe, expect, it } from "vite-plus/test";

import {
  formatDistance as publishedFormatDistance,
  formatElevation as publishedFormatElevation,
  formatSlope as publishedFormatSlope,
  formatSpeed as publishedFormatSpeed,
  type UnitFormatOptions,
} from "../../../profile/index.js";
import {
  classifySteepness,
  type SteepnessClass as PublishedSteepnessClass,
  classifySteepness as publishedClassifySteepness,
  STEEPNESS_THRESHOLDS as publishedSteepnessThresholds,
  STEEPNESS_THRESHOLDS,
  type SteepnessClass,
} from "../../../profile/rules/steepness.js";
import {
  axisDistanceTicks,
  formatAxisDistance,
  formatClimbBadge,
  formatDistance,
  formatElevation,
  formatSlope,
  formatSpeed,
  joinCategories,
  speedKilometersPerHour,
  videoOverlayStringsFor,
} from "./contract.js";

/**
 * contract.ts hands the overlay two kinds of measurement vocabulary, and they are held
 * two different ways.
 *
 * The four number formatters are re-exported straight from @mountaya/elements, and core
 * re-exports the same four, so the overlay's burned-in caption and the studio panel's
 * readout are one function reached by two paths. What holds that is identity: driving
 * both over a matrix of inputs and comparing outputs would pass whichever way it was
 * arranged, including an arrangement where each side holds its own copy and they happen
 * to agree. `toBe` cannot pass that way. The matrix below asserts something else: what the
 * overlay needs from a caption, that a finite reading renders and an absent one renders
 * nothing, never a raw placeholder.
 *
 * The slope band classifier and its threshold table are held the same way and for the same
 * reason. A reproduction shares nothing with its original, so a value comparison over one
 * would assert only that two tables agree today; identity asserts there is one table.
 *
 * Test files are exempt from the leaf-boundary rule, so the core import here introduces no
 * architectural violation.
 */

/** LENGTHS is both measurement systems a distance/elevation/speed renders in. */
const LENGTHS = ["metric", "imperial"] as const;

/** LOCALES pairs an English and a French BCP 47 locale so the decimal separator and
 * the unit label localize together and both code paths are exercised. */
const LOCALES = ["en", "fr"] as const;

/** SLOPES is both slope render units; only formatSlope branches on it, but it is part
 * of the options shape so every formatter is driven with it populated. */
const SLOPES = ["degrees", "percentage"] as const;

/**
 * EDGE_INPUTS spans the cases the formatters special-case or convert: the three
 * fallthrough values (null, undefined, NaN), zero, a small positive, a negative
 * (a descent or below-sea-level reading), and a large value.
 */
const EDGE_INPUTS: ReadonlyArray<number | null | undefined> = [
  null,
  undefined,
  Number.NaN,
  0,
  12.5,
  -8.25,
  4_812,
];

/** options assembles the formatters' options shape from the matrix axes. The leaf and
 * core names both resolve to the published one, and the intersection says so: it stops
 * type-checking the moment either side stops being that shape. */
const options = (
  length: (typeof LENGTHS)[number],
  language: (typeof LOCALES)[number],
  slope: (typeof SLOPES)[number],
): UnitFormatOptions & UnitFormatOptions => ({
  language,
  length,
  // Pinned rather than a fifth and sixth axis. The overlay burns no temperature, and the
  // reciprocal rate form keeps a DIFFERENT absent-input contract from the three formatters
  // beside it: a rate of zero or less has no pace, so it renders nothing where the others
  // still caption. Driving it here would make the matrix's "a finite reading renders"
  // claim false for two of its own inputs; the four form/system combinations are pinned in
  // the profile's own units tests instead.
  pace: "per-time",
  slope,
  temperature: "celsius",
});

/**
 * FORMATTERS pairs each caption-producing formatter the overlay reaches with core's
 * export of the same name, so the identity check and the caption matrix below both walk
 * one list and a fifth formatter cannot join contract.ts without joining them.
 */
const FORMATTERS = [
  ["formatDistance", formatDistance, publishedFormatDistance],
  ["formatElevation", formatElevation, publishedFormatElevation],
  ["formatSlope", formatSlope, publishedFormatSlope],
  ["formatSpeed", formatSpeed, publishedFormatSpeed],
] as const;

describe("the overlay's formatters are the published ones", () => {
  for (const [name, leaf, core] of FORMATTERS) {
    it(`${name} is the same function the package exports, not a copy of it`, () => {
      // Identity, not equality: a copy that rounds the same way today passes every
      // value comparison and is exactly what this is here to catch.
      expect(leaf).toBe(core);
    });
  }
});

describe("the overlay's steepness bands are the published ones", () => {
  it("classifySteepness is the same function the package exports, not a copy of it", () => {
    expect(classifySteepness).toBe(publishedClassifySteepness);
  });

  it("STEEPNESS_THRESHOLDS is the same table, not a second one that agrees", () => {
    // The renderer reads `STEEPNESS_THRESHOLDS[0]` as the floor below which it paints no
    // warning band at all. A copy drifting by a degree moves that floor silently: the ramp
    // still renders, on ground the surface overlay is calling something else.
    expect(STEEPNESS_THRESHOLDS).toBe(publishedSteepnessThresholds);
  });

  it("SteepnessClass names the same union both ways", () => {
    // Types carry no runtime value to compare, so this is the assignability check standing in
    // for one: each direction fails to compile if the unions diverge.
    const fromLeaf: SteepnessClass = "35-40" satisfies PublishedSteepnessClass;
    const fromPublished: PublishedSteepnessClass = fromLeaf;
    // And back, so the check is mutual: a copy that DROPPED a band would still satisfy the
    // assignment above, since a narrower union assigns to a wider one.
    const backToLeaf: SteepnessClass = fromPublished;

    expect(backToLeaf).toBe("35-40");
  });
});

describe("every formatter renders a caption or nothing at all", () => {
  for (const [name, format] of FORMATTERS) {
    for (const input of EDGE_INPUTS) {
      const absent = input === null || input === undefined || Number.isNaN(input);

      it(`${name} ${absent ? "renders nothing" : "renders a caption"} for ${String(input)}`, () => {
        for (const length of LENGTHS) {
          for (const language of LOCALES) {
            for (const slope of SLOPES) {
              const rendered = format(input, options(length, language, slope));

              if (absent) {
                // An absent reading is an absent cell: the renderers test the string's
                // length and skip the draw, so anything non-empty paints a caption for a
                // measurement the route never carried.
                expect(rendered).toBe("");

                continue;
              }

              expect(rendered).not.toBe("");
              expect(rendered).not.toContain("null");
              expect(rendered).not.toContain("undefined");
              expect(rendered).not.toContain("NaN");
            }
          }
        }
      });
    }
  }
});

describe("speedKilometersPerHour restates the sample's rate in the formatter's unit", () => {
  it("converts meters per second into kilometers per hour", () => {
    // 10 m/s is 36 km/h, and the formatter states it in the reader's own unit from there.
    expect(speedKilometersPerHour(10)).toBeCloseTo(36, 9);
    expect(formatSpeed(speedKilometersPerHour(10), options("metric", "en", "degrees"))).toBe(
      "36 km/h",
    );
    // 36 km/h is 22.369… mph, which the shared formatter takes to one decimal.
    expect(formatSpeed(speedKilometersPerHour(10), options("imperial", "en", "degrees"))).toBe(
      "22.4 mph",
    );
  });

  it("passes a missing rate through as null so the readout drops", () => {
    for (const input of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(speedKilometersPerHour(input)).toBeNull();
      expect(formatSpeed(speedKilometersPerHour(input), options("metric", "en", "degrees"))).toBe(
        "",
      );
    }
  });
});

describe("formatClimbBadge", () => {
  it("composes the roadbook caption from the category and the localized grade", () => {
    expect(formatClimbBadge("hc", 9, options("metric", "en", "degrees"))).toBe("HC · 9%");
    expect(formatClimbBadge("2", 7.4, options("metric", "en", "degrees"))).toBe("CAT 2 · 7.4%");
    // The grade number localizes (French decimal comma); the category vocabulary is
    // the international roadbook nomenclature and never localizes.
    expect(formatClimbBadge("1", 8.5, options("metric", "fr", "degrees"))).toMatch(
      /^CAT 1 · 8,5[\u00a0\u202f]%$/u,
    );
  });

  it("writes the grade as the video language writes a percent", () => {
    // French sets a no-break space before the sign (regular or narrow, as the runtime's locale
    // data has it) and Turkish writes the sign first, as the progress beside the badge reads.
    expect(formatClimbBadge("2", 7.4, options("metric", "fr", "degrees"))).toMatch(
      /^CAT 2 · 7,4[\u00a0\u202f]%$/u,
    );
    expect(
      formatClimbBadge("hc", 9, { ...options("metric", "en", "degrees"), language: "tr" }),
    ).toBe("HC · %9");
  });

  it("states a grade that rounds to zero with no sign, as the progress beside it does", () => {
    // The badge reads the one percent rule, which keeps the sign of a figure that is still
    // negative once rounded and of no other.
    expect(formatClimbBadge("4", -0.04, options("metric", "en", "degrees"))).toBe("CAT 4 · 0%");
    expect(formatClimbBadge("4", -1.2, options("metric", "en", "degrees"))).toBe("CAT 4 · -1.2%");
  });

  it("drops the grade when it is absent rather than printing a placeholder", () => {
    expect(formatClimbBadge("4", null, options("metric", "en", "degrees"))).toBe("CAT 4");
  });
});

describe("axisDistanceTicks", () => {
  it("chooses the smallest nice step that keeps the tick count readable", () => {
    // A 12 km flight ticks every 2 km (12 / 1 = 12 ticks would crowd; 12 / 2 = 6 fits):
    // interior ticks at 2, 4, 6, 8, 10 km, and the last tick stays clear of the extent.
    const ticks = axisDistanceTicks(12_000, "metric");

    expect(ticks).toEqual([2_000, 4_000, 6_000, 8_000, 10_000]);
  });

  it("ticks whole miles for an imperial export", () => {
    // ~9.66 km = 6 miles: interior ticks every mile at 1..5 mi, positioned in meters.
    const ticks = axisDistanceTicks(6 * 1_609.344, "imperial");

    expect(ticks).toHaveLength(5);
    expect(ticks[0]).toBeCloseTo(1_609.344, 3);
  });

  it("returns no ticks for a degenerate extent", () => {
    expect(axisDistanceTicks(0, "metric")).toEqual([]);
    expect(axisDistanceTicks(Number.NaN, "metric")).toEqual([]);
  });

  it("keeps the whole-unit floor for a route shorter than a few units", () => {
    // The burn-in's own rule, and the reason the target is capped at the extent: a 3 km
    // route ticks at 1 and 2 km rather than refining onto half-kilometers. A frame that
    // cannot be zoomed has nothing to gain from a finer scale, and every label it can hold
    // is one a reader adds up without thinking.
    expect(axisDistanceTicks(3_000, "metric")).toEqual([1_000, 2_000]);
  });

  it("scales a tour past any fixed table of steps", () => {
    // An 800 km tour is longer than a bounded list of nice steps reaches, and an axis is
    // the thing a viewer reads position from, so the step grows with the extent instead of
    // the scale disappearing at the length where a table runs out.
    const ticks = axisDistanceTicks(800_000, "metric");

    expect(ticks.length).toBeGreaterThan(2);
    expect(ticks.every((tick) => tick % 100_000 === 0)).toBe(true);
  });

  it("answers nothing for an extent shorter than one display unit", () => {
    expect(axisDistanceTicks(400, "metric")).toEqual([]);
    expect(axisDistanceTicks(800, "imperial")).toEqual([]);
  });
});

describe("formatAxisDistance", () => {
  it("renders a bare whole number for an interior tick and a unit-suffixed last tick", () => {
    expect(formatAxisDistance(4_000, options("metric", "en", "degrees"), false)).toBe("4");
    expect(formatAxisDistance(10_000, options("metric", "en", "degrees"), true)).toBe("10 km");
    expect(formatAxisDistance(2 * 1_609.344, options("imperial", "en", "degrees"), true)).toBe(
      "2 mi",
    );
  });
});

describe("videoOverlayStringsFor", () => {
  it("resolves every video language to its own label set", () => {
    // The video language enum spans more languages than the app's own; each resolves to a
    // distinct set (spot-checked by the gradient label) rather than falling through to English.
    expect(videoOverlayStringsFor("en").gradient).toBe("Gradient");
    expect(videoOverlayStringsFor("fr").gradient).toBe("Pente");
    expect(videoOverlayStringsFor("es").gradient).toBe("Pendiente");
    expect(videoOverlayStringsFor("it").gradient).toBe("Pendenza");
    expect(videoOverlayStringsFor("de").gradient).toBe("Steigung");
    expect(videoOverlayStringsFor("zh").gradient).toBe("坡度");
    expect(videoOverlayStringsFor("ja").gradient).toBe("勾配");
  });

  it("resolves a regioned language by its base language and falls back to English", () => {
    expect(videoOverlayStringsFor("fr-CA").gradient).toBe("Pente");
    expect(videoOverlayStringsFor("pt-BR").gradient).toBe("Gradient");
  });
});

describe("joinCategories", () => {
  it("states the surface and the way type as one caption, each token made readable", () => {
    // One rule for the strip and the graph: declared in each, the two captions of one frame
    // could read one token two ways.
    expect(joinCategories("paved_smooth", "track")).toBe("Paved smooth · Track");
    expect(joinCategories("asphalt", "cycle-way")).toBe("Asphalt · Cycle way");
  });

  it("drops the token that is missing, and the separator with it", () => {
    expect(joinCategories("gravel", null)).toBe("Gravel");
    expect(joinCategories(null, "path")).toBe("Path");
    expect(joinCategories(null, null)).toBeNull();
    // A token of separators alone says nothing.
    expect(joinCategories("__", " - ")).toBeNull();
  });

  it("capitalizes the first letter alone, and keeps the rest as the wire wrote it", () => {
    expect(joinCategories("track grade2", null)).toBe("Track grade2");
  });
});
