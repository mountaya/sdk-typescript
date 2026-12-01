import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_SECTION_CHIP_STATS, sectionChipCells, sectionGrade } from "./sectionChips.js";

const leg = { sectionAscent: 450, sectionDescent: 30, sectionDistance: 6000 };

describe("sectionGrade", () => {
  it("is the climb less the loss over the distance, in degrees", () => {
    expect(sectionGrade(leg)).toBeCloseTo(4.004173, 6);
    expect(sectionGrade({ ...leg, sectionAscent: 30, sectionDescent: 450 })).toBeCloseTo(
      -4.004173,
      6,
    );
  });

  it("is none where a figure is missing or the leg has no length", () => {
    expect(sectionGrade({ ...leg, sectionDescent: null })).toBeNull();
    expect(sectionGrade({ ...leg, sectionDistance: 0 })).toBeNull();
    expect(sectionGrade({ ...leg, sectionDistance: null })).toBeNull();
  });
});

describe("sectionChipCells", () => {
  it("states the leg's length and climb where none is asked", () => {
    expect(DEFAULT_SECTION_CHIP_STATS).toEqual(["distance", "ascent"]);
    expect(sectionChipCells(leg)).toEqual([
      { key: "distance", value: 6000 },
      { key: "ascent", value: 450 },
    ]);
  });

  it("states the figures in the order asked, a figure with no value taking no cell", () => {
    expect(
      sectionChipCells({ ...leg, sectionDescent: null }, ["grade", "descent", "distance"]),
    ).toEqual([{ key: "distance", value: 6000 }]);
  });
});
