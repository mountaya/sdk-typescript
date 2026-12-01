import { describe, expect, it } from "vite-plus/test";

import { DEFAULT_READOUT_STATS, profileReadout } from "./cursorReadout.js";
import { cumulativeElevation, type ElevationPoint, type ElevationSeries } from "./elevation.js";

/** Up 40 m over 400 m, then down 10 m. */
const walk: ElevationSeries = {
  hasElevation: true,
  maxElevation: 1040,
  minElevation: 1000,
  points: [
    { distance: 0, elevation: 1000, index: 0, lngLat: [6, 45] },
    { distance: 200, elevation: 1020, index: 1, lngLat: [6, 45.0018] },
    { distance: 400, elevation: 1040, index: 2, lngLat: [6, 45.0036] },
    { distance: 600, elevation: 1030, index: 3, lngLat: [6, 45.0054] },
  ],
  totalDistance: 600,
};
const cumulative = cumulativeElevation(walk.points);
/** The walk's sample at an index, which every case below names one of. */
const sample = (index: number): ElevationPoint => {
  const point = walk.points[index];
  if (point === undefined) {
    throw new Error(`The walk holds no sample ${index}.`);
  }

  return point;
};

describe("profileReadout", () => {
  it("states the sample, the climb and loss from the start off the one scan, and the grade", () => {
    expect(DEFAULT_READOUT_STATS).toEqual(["distance", "elevation", "ascent", "descent"]);

    const readout = profileReadout(walk, cumulative, sample(3));

    expect(readout.cells).toEqual([
      { key: "distance", value: 600 },
      { key: "elevation", value: 1030 },
      { key: "ascent", value: 40 },
      { key: "descent", value: 10 },
    ]);
    // The last 50 m of curve: 1032.5 m down to 1030 m.
    expect(readout.grade).toBeCloseTo(-2.862405, 6);
    expect(readout.stretch).toBeNull();
  });

  it("states the figures in the order asked", () => {
    const readout = profileReadout(walk, cumulative, sample(2), {
      stats: ["descent", "distance"],
    });

    expect(readout.cells).toEqual([
      { key: "descent", value: 0 },
      { key: "distance", value: 400 },
    ]);
  });

  it("names the stretch the sample stands in, the later at a boundary two share", () => {
    const stretches = [
      { color: "#2f9e44", from: 0, label: "Path", to: 400 },
      { color: "#e8590c", from: 400, label: "Trail", to: 600 },
    ];

    expect(profileReadout(walk, cumulative, sample(2), { stretches }).stretch?.label).toBe("Trail");
    expect(profileReadout(walk, cumulative, sample(1), { stretches }).stretch?.label).toBe("Path");
  });

  it("reads no grade on a series of one sample", () => {
    const one: ElevationSeries = { ...walk, points: walk.points.slice(0, 1), totalDistance: 0 };

    expect(profileReadout(one, cumulativeElevation(one.points), sample(0)).grade).toBeNull();
  });
});
