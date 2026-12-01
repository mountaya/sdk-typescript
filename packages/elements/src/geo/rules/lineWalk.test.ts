import type { Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { haversineMeters } from "./geodesy.js";
import { namesPlace, walkLine } from "./lineWalk.js";

describe("namesPlace", () => {
  test("holds for a longitude and a latitude that are finite numbers, with or without an elevation", () => {
    expect(namesPlace([6, 45])).toBe(true);
    expect(namesPlace([6, 45, 1000])).toBe(true);
    expect(namesPlace([0, 0])).toBe(true);
    // The elevation is no part of the place: a vertex with none that is finite still stands.
    expect(namesPlace([6, 45, Number.NaN])).toBe(true);
  });

  test("fails for a missing vertex, a short one and a coordinate that is no finite number", () => {
    expect(namesPlace(undefined)).toBe(false);
    expect(namesPlace([])).toBe(false);
    expect(namesPlace([6])).toBe(false);
    expect(namesPlace([Number.NaN, 45])).toBe(false);
    expect(namesPlace([6, Number.POSITIVE_INFINITY])).toBe(false);
  });
});

describe("walkLine", () => {
  const line: Position[] = [
    [6, 45],
    [6.01, 45],
    [6.02, 45],
  ];
  const step = haversineMeters([6, 45], [6.01, 45]);

  test("answers the distance at the last vertex, counted from the start it is given", () => {
    expect(walkLine(line, 0, haversineMeters)).toBeCloseTo(2 * step, 6);
    expect(walkLine(line, 500, haversineMeters)).toBeCloseTo(500 + 2 * step, 6);
    expect(walkLine([], 500, haversineMeters)).toBe(500);
    expect(walkLine([[6, 45]], 500, haversineMeters)).toBe(500);
  });

  test("hands each vertex the distance it stands at, in order", () => {
    const seen: [number, Position | null, number][] = [];
    walkLine(line, 0, haversineMeters, (distance, vertex, index) => {
      seen.push([distance, vertex, index]);
    });

    expect(seen).toEqual([
      [0, [6, 45], 0],
      [expect.closeTo(step, 6), [6.01, 45], 1],
      [expect.closeTo(2 * step, 6), [6.02, 45], 2],
    ]);
  });

  test("measures across a vertex that names no place, from the last one that did", () => {
    const holed: Position[] = [
      [6, 45, 1000],
      [Number.NaN, 45, 1010],
      [6.02, 45, 1020],
      [6.03, 45, 1030],
    ];
    const seen: [number, boolean][] = [];
    const total = walkLine(holed, 0, haversineMeters, (distance, vertex) => {
      seen.push([distance, vertex !== null]);
    });

    // Read on, the one vertex turns every later distance into NaN.
    expect(total).toBeCloseTo(haversineMeters([6, 45], [6.03, 45]), 3);
    expect(seen).toEqual([
      [0, true],
      [0, false],
      [expect.closeTo(haversineMeters([6, 45], [6.02, 45]), 6), true],
      [expect.closeTo(total, 6), true],
    ]);
  });

  test("still calls on a hole in the array, so an index keeps its vertex", () => {
    const sparse = new Array<Position>(3);
    sparse[0] = [6, 45];
    sparse[2] = [6.02, 45];
    const indices: number[] = [];
    const total = walkLine(sparse, 0, haversineMeters, (_distance, _vertex, index) => {
      indices.push(index);
    });

    expect(indices).toEqual([0, 1, 2]);
    expect(total).toBeCloseTo(haversineMeters([6, 45], [6.02, 45]), 6);
  });

  test("sums in the unit its measure answers in", () => {
    const kilometers = (from: Position, to: Position): number => haversineMeters(from, to) / 1000;

    expect(walkLine(line, 0, kilometers)).toBeCloseTo((2 * step) / 1000, 9);
  });
});
