import type { Geometry } from "geojson";
import { describe, expect, it } from "vite-plus/test";

import { type LegEmphasisMap, writeLegEmphasis } from "./legEmphasis.js";

const emphasisMap = () => {
  const writes: unknown[] = [];
  const map: LegEmphasisMap = {
    clearEmphasis: () => {
      writes.push("clear");
    },
    setEmphasis: (feature, options) => {
      writes.push({ color: options?.color, geometry: feature?.geometry });
    },
  };

  return { map, writes };
};

const leg: Geometry = {
  coordinates: [
    [6, 45],
    [6, 45.001],
  ],
  type: "LineString",
};

describe("writeLegEmphasis", () => {
  it("lights the stretch pointed at, in the colour asked", () => {
    const { map, writes } = emphasisMap();

    expect(writeLegEmphasis(map, false, leg, "#e8590c")).toBe(true);
    expect(writes).toEqual([{ color: "#e8590c", geometry: leg }]);
  });

  it("clears the slot only where this element lit it", () => {
    const { map, writes } = emphasisMap();

    expect(writeLegEmphasis(map, false, null)).toBe(false);
    expect(writes).toEqual([]);

    expect(writeLegEmphasis(map, true, null)).toBe(false);
    expect(writes).toEqual(["clear"]);
  });
});
