import { describe, expect, it } from "vite-plus/test";

import type { ResolvedCharacteristics } from "./sections.js";
import { DEFAULT_STAT_STRIP_STATS, statStripCells } from "./statStrip.js";

const itinerary: ResolvedCharacteristics = {
  altitudeMax: 1850,
  altitudeMin: 1035,
  ascent: 1531,
  descent: 1408,
  distance: 24_300,
  duration: 32_400,
  slopeMax: 18.5,
  slopeMin: -15.2,
  trailDifficultyMax: "T3",
  trailDifficultyMin: "T1",
};

describe("statStripCells", () => {
  it("states the itinerary's length, climb, loss and highest point where none is asked", () => {
    expect(DEFAULT_STAT_STRIP_STATS).toEqual(["distance", "ascent", "descent", "elevation"]);
    expect(statStripCells(itinerary, null)).toEqual([
      { key: "distance", value: 24_300 },
      { key: "ascent", value: 1531 },
      { key: "descent", value: 1408 },
      { key: "elevation", value: 1850 },
    ]);
  });

  it("states the figures in the order asked, the difficulty as written", () => {
    expect(
      statStripCells(itinerary, null, ["difficulty", "grade", "duration"]).map(
        ({ value }) => value,
      ),
    ).toEqual(["T3", 18.5, 32_400]);
  });

  it("gives a figure with no value no cell", () => {
    expect(
      statStripCells({ ...itinerary, ascent: null, duration: undefined }, null, [
        "ascent",
        "duration",
        "distance",
      ]),
    ).toEqual([{ key: "distance", value: 24_300 }]);
  });

  it("states the cursor's distance, altitude and grade while a scrub stands, never the itinerary's", () => {
    const cursor = { distance: 5000, elevation: 1400, grade: 6.2 };

    expect(statStripCells(itinerary, cursor, ["distance", "elevation", "grade", "ascent"])).toEqual(
      [
        { key: "distance", value: 5000 },
        { key: "elevation", value: 1400 },
        { key: "grade", value: 6.2 },
        { key: "ascent", value: 1531 },
      ],
    );
    expect(statStripCells(itinerary, { ...cursor, grade: null }, ["grade"])).toEqual([]);
  });
});
