import { describe, expect, it } from "vite-plus/test";

import type { ElevationPoint } from "./elevation.js";
import {
  isSegmentRowLit,
  litSegmentId,
  segmentRowCursor,
  waypointRowCursor,
} from "./tableCursor.js";

/** A series a sample every 250 m, due north. */
const points: ElevationPoint[] = [0, 250, 500, 750, 1000].map((distance, index) => ({
  distance,
  elevation: 1000 + index * 10,
  index,
  lngLat: [6, 45 + index * 0.00225],
}));

describe("segmentRowCursor", () => {
  it("pins the sample nearest the end of the row's leg and lights the series cut between its ends", () => {
    const cursor = segmentRowCursor(points, { from: 0, to: 400 });

    expect(cursor.marker).toBe(points[2]);
    expect(cursor.stretch?.coordinates).toEqual([
      [6, 45],
      [6, 45.00225],
      [6, 45.0036],
    ]);
  });

  it("pins the earlier of two samples as near the leg's end", () => {
    expect(segmentRowCursor(points, { from: 0, to: 625 }).marker).toBe(points[2]);
  });

  it("pins nothing and lights nothing for no row", () => {
    expect(segmentRowCursor(points, null)).toEqual({ marker: null, stretch: null });
  });
});

describe("waypointRowCursor", () => {
  it("pins the sample nearest the place's pass, and lights no leg", () => {
    expect(waypointRowCursor(points, { to: 700 })).toEqual({ marker: points[3], stretch: null });
    expect(waypointRowCursor(points, null)).toEqual({ marker: null, stretch: null });
  });
});

describe("litSegmentId", () => {
  it("is the segment the map's cursor is over while the app names none", () => {
    expect(litSegmentId(undefined, "col")).toBe("col");
    expect(litSegmentId(undefined, null)).toBeNull();
  });

  it("is the segment the app names, whatever the map's cursor is over", () => {
    expect(litSegmentId("valley", "col")).toBe("valley");
    expect(litSegmentId(null, "col")).toBeNull();
  });
});

describe("isSegmentRowLit", () => {
  const valley = { id: "valley", key: "valley" };
  const group = { id: "group:climb", key: "group:climb", memberIds: ["lower", "upper"] };

  it("lights the row the reader points at, and the row of the lit segment", () => {
    expect(isSegmentRowLit(valley, "valley", null)).toBe(true);
    expect(isSegmentRowLit(valley, null, "valley")).toBe(true);
    expect(isSegmentRowLit(valley, "group:climb", "upper")).toBe(false);
  });

  it("lights a collapsed group's row for each of its members", () => {
    expect(isSegmentRowLit(group, null, "upper")).toBe(true);
    expect(isSegmentRowLit(group, null, "valley")).toBe(false);
  });
});
