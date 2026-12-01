import { fc, test as property } from "@fast-check/vitest";
import { describe, expect, it } from "vite-plus/test";

import type { ElevationPoint, ProfileRange } from "./elevation.js";
import { nearestPointIndexAt } from "./elevation.js";
import { buildSlices, distanceForSlice, HIT_SLICES, SLICE_WIDTH } from "./profileSlices.js";
import { PROFILE_VIEWBOX } from "./scale.js";

/** A series of evenly spaced samples, `stepMeters` apart, climbing a meter per sample. */
const evenSeries = (count: number, stepMeters: number): ElevationPoint[] =>
  Array.from({ length: count }, (_, index) => ({
    distance: index * stepMeters,
    elevation: 1000 + index,
    index,
    lngLat: [6, 45 + index * 0.001] as const,
  }));

describe("the hit grid", () => {
  it("tiles the whole unit space with columns of one width", () => {
    expect(HIT_SLICES * SLICE_WIDTH).toBe(PROFILE_VIEWBOX);

    const slices = buildSlices(evenSeries(11, 100), { from: 0, to: 1000 });

    expect(slices).toHaveLength(HIT_SLICES);
    expect(slices.map((entry) => entry.slice)).toEqual(
      Array.from({ length: HIT_SLICES }, (_, slice) => slice),
    );
    expect(slices[0]?.x).toBe(0);
    expect(slices[1]?.x).toBe(SLICE_WIDTH);
    expect(slices.at(-1)?.x).toBeCloseTo(PROFILE_VIEWBOX - SLICE_WIDTH, 9);
  });

  it("resolves each column to the sample nearest its centre, not its left edge", () => {
    // Two samples a kilometer apart: the columns left of the middle read the first and the
    // columns right of it read the second. A column read at its left edge would hand the
    // column that straddles the middle to the first sample.
    const points = evenSeries(2, 1000);
    const slices = buildSlices(points, { from: 0, to: 1000 });

    expect(slices[0]?.index).toBe(0);
    expect(slices[HIT_SLICES / 2 - 1]?.index).toBe(0);
    expect(slices[HIT_SLICES / 2]?.index).toBe(1);
    expect(slices.at(-1)?.index).toBe(1);
  });

  it("reads a window's own stretch, so a zoomed chart scrubs the samples it draws", () => {
    const points = evenSeries(101, 100);
    const slices = buildSlices(points, { from: 2000, to: 3000 });

    expect(slices[0]?.index).toBe(20);
    expect(slices.at(-1)?.index).toBe(30);
    for (const entry of slices) {
      expect(entry.index).toBeGreaterThanOrEqual(20);
      expect(entry.index).toBeLessThanOrEqual(30);
    }
  });

  it("answers -1 in every column of a series with no sample", () => {
    const slices = buildSlices([], { from: 0, to: 1000 });

    expect(slices).toHaveLength(HIT_SLICES);
    expect(slices.every((entry) => entry.index === -1)).toBe(true);
  });

  it("holds one sample in every column of a window with no width", () => {
    const slices = buildSlices(evenSeries(11, 100), { from: 500, to: 500 });

    expect(slices.every((entry) => entry.index === 5)).toBe(true);
  });
});

describe("distanceForSlice", () => {
  it("states a column's centre on the distance axis", () => {
    const range: ProfileRange = { from: 0, to: 2400 };

    // 2,400 m over the grid is ten meters a column, read at its middle.
    expect(distanceForSlice(0, range)).toBe(5);
    expect(distanceForSlice(1, range)).toBe(15);
    expect(distanceForSlice(HIT_SLICES - 1, range)).toBe(2395);
  });

  it("offsets by the window's start", () => {
    expect(distanceForSlice(0, { from: 12_000, to: 14_400 })).toBe(12_005);
  });

  it("stays between two samples, where a column's sample would snap to one", () => {
    // The navigator's reason for asking: with samples a kilometer apart, a window edge moves
    // by a column and not by a sample.
    const range: ProfileRange = { from: 0, to: 1000 };
    const points = evenSeries(2, 1000);
    const distance = distanceForSlice(60, range);

    expect(distance).toBeCloseTo(252.083_333, 5);
    expect(points[buildSlices(points, range)[60]?.index ?? -1]?.distance).toBe(0);
  });

  property.prop([
    fc.double({ max: 200_000, min: 0, noNaN: true }),
    fc.double({ max: 200_000, min: 1, noNaN: true }),
    fc.integer({ max: HIT_SLICES - 1, min: 0 }),
    fc.integer({ max: 600, min: 2 }),
  ])(
    "is the distance buildSlices resolves the same column at, inside the window",
    (from, span, slice, count) => {
      const range: ProfileRange = { from, to: from + span };
      const points = evenSeries(count, (from + span) / (count - 1));
      const distance = distanceForSlice(slice, range);

      expect(distance).toBeGreaterThan(range.from);
      expect(distance).toBeLessThan(range.to);
      expect(buildSlices(points, range)[slice]?.index).toBe(nearestPointIndexAt(points, distance));
    },
  );

  property.prop([
    fc.double({ max: 200_000, min: 0, noNaN: true }),
    fc.double({ max: 200_000, min: 1, noNaN: true }),
    fc.integer({ max: HIT_SLICES - 2, min: 0 }),
  ])("steps forward by one column's share of the window", (from, span, slice) => {
    const range: ProfileRange = { from, to: from + span };

    expect(distanceForSlice(slice + 1, range) - distanceForSlice(slice, range)).toBeCloseTo(
      span / HIT_SLICES,
      6,
    );
  });
});
