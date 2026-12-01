import { describe, expect, test } from "vite-plus/test";

import { AREA_GRID_MIN, terrainToolContracts } from "./terrain.js";

/** What the terrain verbs take: a point, a box, a segment and how finely each is sampled. */

describe("studio.terrain.sampleArea", () => {
  const area = terrainToolContracts["studio.terrain.sampleArea"].input;
  const bbox = [6, 45, 6.1, 45.1];

  test("takes a box written west, south, east, north, with or without a grid", () => {
    expect(area.safeParse({ bbox }).success).toBe(true);
    expect(area.safeParse({ bbox, cols: AREA_GRID_MIN, rows: 64 }).success).toBe(true);
  });

  test("refuses a box of no area: no width, no height, or neither", () => {
    expect(area.safeParse({ bbox: [6, 45, 6, 45.1] }).success).toBe(false);
    expect(area.safeParse({ bbox: [6, 45, 6.1, 45] }).success).toBe(false);
    expect(area.safeParse({ bbox: [6, 45, 6, 45] }).success).toBe(false);
  });

  test("refuses a box written east before west, or north before south, and says the order it takes", () => {
    const inverted = area.safeParse({ bbox: [6.1, 45, 6, 45.1] });

    expect(inverted.success).toBe(false);
    expect(inverted.success ? "" : inverted.error.issues[0]?.message).toBe(
      "bbox must be [west, south, east, north] with west < east and south < north",
    );
    expect(area.safeParse({ bbox: [6, 45.1, 6.1, 45] }).success).toBe(false);
  });

  test("refuses a box with a corner off the globe, and takes one that reaches its edges", () => {
    expect(area.safeParse({ bbox: [-180, -90, 180, 90] }).success).toBe(true);
    expect(area.safeParse({ bbox: [-180.1, 45, 6, 46] }).success).toBe(false);
    expect(area.safeParse({ bbox: [6, 45, 180.1, 46] }).success).toBe(false);
    expect(area.safeParse({ bbox: [6, -90.1, 7, 46] }).success).toBe(false);
    expect(area.safeParse({ bbox: [6, 45, 7, 90.1] }).success).toBe(false);
  });

  test("refuses a box that is no four numbers", () => {
    expect(area.safeParse({ bbox: [6, 45, 6.1] }).success).toBe(false);
    expect(area.safeParse({ bbox: [6, 45, 6.1, 45.1, 0] }).success).toBe(false);
    expect(area.safeParse({}).success).toBe(false);
  });

  test("takes a grid from the fewest cells to the most on each side, in whole numbers", () => {
    expect(area.safeParse({ bbox, cols: AREA_GRID_MIN - 1 }).success).toBe(false);
    expect(area.safeParse({ bbox, rows: AREA_GRID_MIN - 1 }).success).toBe(false);
    expect(area.safeParse({ bbox, cols: 64, rows: 64 }).success).toBe(true);
    expect(area.safeParse({ bbox, cols: 65 }).success).toBe(false);
    expect(area.safeParse({ bbox, rows: 65 }).success).toBe(false);
    expect(area.safeParse({ bbox, cols: 8.5 }).success).toBe(false);
  });
});

describe("studio.terrain.sampleAlongSegment", () => {
  const along = terrainToolContracts["studio.terrain.sampleAlongSegment"].input;

  test("takes a segment alone, and a count from two to fifty", () => {
    expect(along.safeParse({ segmentId: "seg-a" }).success).toBe(true);
    expect(along.safeParse({ samples: 2, segmentId: "seg-a" }).success).toBe(true);
    expect(along.safeParse({ samples: 50, segmentId: "seg-a" }).success).toBe(true);
  });

  test("refuses one sample, fifty-one, a count that is no whole number, and no segment", () => {
    expect(along.safeParse({ samples: 1, segmentId: "seg-a" }).success).toBe(false);
    expect(along.safeParse({ samples: 51, segmentId: "seg-a" }).success).toBe(false);
    expect(along.safeParse({ samples: 12.5, segmentId: "seg-a" }).success).toBe(false);
    expect(along.safeParse({ samples: 12 }).success).toBe(false);
  });
});

describe("studio.terrain.sampleAt", () => {
  const at = terrainToolContracts["studio.terrain.sampleAt"].input;

  test("takes a point written longitude first, and refuses one off the globe", () => {
    expect(at.safeParse({ lngLat: [6.88, 45.85] }).success).toBe(true);
    expect(at.safeParse({ lngLat: [180, -90] }).success).toBe(true);
    expect(at.safeParse({ lngLat: [180.1, 0] }).success).toBe(false);
    expect(at.safeParse({ lngLat: [0, 90.1] }).success).toBe(false);
    // A pair transposed from a place east of 90 degrees is refused at its latitude.
    expect(at.safeParse({ lngLat: [35.68, 139.69] }).success).toBe(false);
  });
});

describe("studio.terrain.set", () => {
  const set = terrainToolContracts["studio.terrain.set"].input;

  test("takes a terrain's slug with a tint or with none, and refuses an empty slug or another tint", () => {
    expect(set.safeParse({ terrain: "satellite" }).success).toBe(true);
    expect(set.safeParse({ terrain: "satellite", variant: "dark" }).success).toBe(true);
    expect(set.safeParse({ terrain: "" }).success).toBe(false);
    expect(set.safeParse({ terrain: "satellite", variant: "sepia" }).success).toBe(false);
  });

  test("is granted to an embed, and no verb that samples is: a visitor switches the base map and reads no terrain", () => {
    const granted = Object.entries(terrainToolContracts)
      .filter(([, contract]) => contract.capability === "embedding")
      .map(([name]) => name);

    expect(granted).toEqual(["studio.terrain.set"]);
  });
});
