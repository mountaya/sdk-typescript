import { describe, expect, it } from "vite-plus/test";

import type { ProfileSample } from "../../../camera/rules/profileSamples.js";
import { buildProfileCurve } from "./curve.js";
import { graph } from "./graphDesign.js";

/** How wide the stand-in context measures one code unit of a string, whatever the font. */
const GLYPH_WIDTH = 8;

/** A landscape frame at the overlay's reference size. */
const landscapeFrame = { height: 720, width: 1280 };

const metricEnglish = {
  language: "en",
  length: "metric",
  pace: "per-distance",
  slope: "degrees",
  temperature: "celsius",
} as const;

/**
 * A 2D context that records the text it is asked to draw and measures a string by its length,
 * so a width is a count the cases can state and half a surrogate pair has a width of its own.
 */
const textRecorder = () => {
  const drawn: string[] = [];
  const measured: string[] = [];
  const held = {
    createLinearGradient: () => ({ addColorStop: (): void => {} }),
    fillText: (text: string): void => {
      drawn.push(text);
    },
    measureText: (text: string) => {
      measured.push(text);

      return { width: text.length * GLYPH_WIDTH };
    },
  };
  const context = new Proxy(held, {
    // Every other member is a drawing call or a style the cases do not read.
    get: (target, name) => (name in target ? Reflect.get(target, name) : (): void => {}),
    set: () => true,
  });

  return {
    // The design reads a handful of the context's members, and the stand-in answers those:
    // nothing here hands it to a canvas.
    context: context as unknown as CanvasRenderingContext2D,
    drawn,
    measured,
  };
};

/** A sample on a flight of two segments, standing on the one named. */
const sampleOn = (segmentName: string): ProfileSample => ({
  ascentM: 200,
  climbAvgGradePercent: null,
  climbCategory: null,
  climbEndKm: null,
  distanceKm: 4,
  elevation: 1_400,
  progress: 0.4,
  segmentName,
  slopeDeg: 6,
  speed: null,
  surface: null,
  waytype: null,
});

/** What the graph design draws for a segment's name, on a flight that crosses two segments. */
const drawnNameOf = (segmentName: string): string | undefined => {
  const sample = sampleOn(segmentName);
  const curve = buildProfileCurve([
    { ...sample, distanceKm: 0, elevation: 1_000, progress: 0, segmentName: "Approach" },
    sample,
    { ...sample, distanceKm: 10, elevation: 1_800, progress: 1 },
  ]);
  const { context, drawn } = textRecorder();

  graph(context, sample, curve, landscapeFrame, metricEnglish);

  // The name is the one text drawn that opens as the name does.
  const opening = Array.from(segmentName).slice(0, 2).join("");

  return drawn.find((text) => text.startsWith(opening));
};

/** Four people and the three joiners that make one family of them. */
const FAMILY = "👨\u200d👩\u200d👧\u200d👦";

/** A lone half of a surrogate pair, which is what a cut inside a character leaves. */
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("the graph design's segment name", () => {
  it("is drawn as it is written where it fits its chip", () => {
    expect(drawnNameOf("Summit push")).toBe("Summit push");
  });

  it("is cut where it is longer than its chip, and ends in one ellipsis", () => {
    const name = "The long traverse under the north face to the upper glacier and beyond the col";

    const drawn = drawnNameOf(name) ?? "";

    expect(drawn.endsWith("…")).toBe(true);
    expect(drawn.split("…")).toHaveLength(2);
    expect(name.startsWith(drawn.slice(0, -1))).toBe(true);
    expect(drawn.length).toBeLessThan(name.length);
    // No wider than a chip that takes half the panel, and the panel is no wider than the frame.
    expect(drawn.length * GLYPH_WIDTH).toBeLessThanOrEqual(landscapeFrame.width / 2);
  });

  it("is cut between characters, never inside one written as a surrogate pair", () => {
    // Each mountain is one character and two code units, so a cut by code unit splits one. A
    // letter ahead of them moves every pair by a unit, so one of the two names has a pair
    // across the chip's edge whatever its width.
    for (const lead of ["", "a"]) {
      const drawn = drawnNameOf(`${lead}${"🏔".repeat(120)}`) ?? "";

      expect(drawn.endsWith("…")).toBe(true);
      expect(loneSurrogate.test(drawn), `the cut of ${JSON.stringify(drawn)}`).toBe(false);
    }
  });

  it("never ends a cut on the joiner of a sequence it cut through", () => {
    // A family is four people joined by three joiners, eleven code units in all. With zero to
    // ten letters ahead of them, the chip's edge falls after each of the three joiners in turn.
    for (let lead = 0; lead < FAMILY.length; lead += 1) {
      const drawn = drawnNameOf(`${"a".repeat(lead)}${FAMILY.repeat(40)}`) ?? "";

      expect(drawn.endsWith("…")).toBe(true);
      expect(drawn.slice(0, -1).endsWith("\u200d"), `the cut of a name led by ${lead}`).toBe(false);
      expect(loneSurrogate.test(drawn)).toBe(false);
    }
  });

  it("is left out on a flight of one segment", () => {
    const sample = sampleOn("Summit push");
    const curve = buildProfileCurve([{ ...sample, distanceKm: 0, progress: 0 }, sample]);
    const { context, drawn } = textRecorder();

    graph(context, sample, curve, landscapeFrame, metricEnglish);

    expect(drawn.filter((text) => text.startsWith("Sum"))).toEqual([]);
  });
});

describe("a name too long for its slot, frame after frame", () => {
  it("is cut on the first frame only: the next one draws the cut it already found", () => {
    // The name and its slot are the same for every frame of a segment, and a cut costs one
    // measurement per character removed.
    const name = `A segment named at length ${"and on ".repeat(30)}past its half of the panel`;
    const sample = sampleOn(name);
    const curve = buildProfileCurve([
      { ...sample, distanceKm: 0, elevation: 1_000, progress: 0, segmentName: "Approach" },
      sample,
      { ...sample, distanceKm: 10, elevation: 1_800, progress: 1 },
    ]);
    const { context, measured } = textRecorder();
    const opening = name.slice(0, 6);

    graph(context, sample, curve, landscapeFrame, metricEnglish);
    const first = measured.filter((text) => text.startsWith(opening)).length;
    measured.length = 0;
    graph(context, sample, curve, landscapeFrame, metricEnglish);

    // The second frame measures the name once, as the chip it is drawn in sizes itself to the
    // cut: the cut itself is not searched for again.
    expect(first).toBeGreaterThan(2);
    expect(measured.filter((text) => text.startsWith(opening))).toHaveLength(1);
  });
});
