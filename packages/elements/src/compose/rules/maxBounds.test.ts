// @vitest-environment happy-dom

import { LngLatBounds } from "maplibre-gl";
import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { readMaxBounds } from "./maxBounds.js";

describe("readMaxBounds", () => {
  test("hands a box over in canonical form, as the box rule reads it", () => {
    expect(readMaxBounds([7, 46, 6, 45])).toEqual([6, 45, 7, 46]);
  });

  test("hands a pair of corners under a turn wide over untouched, a pair across the antimeridian included", () => {
    const across: [[number, number], [number, number]] = [
      [170, -10],
      [-170, 10],
    ];

    expect(readMaxBounds(across)).toBe(across);
  });

  test("writes a lock in MapLibre's shapes a turn or more wide as the whole world a hair under a turn, its latitudes kept", () => {
    const [west = 0, south, east = 0, north] = readMaxBounds(
      new LngLatBounds([-200, -10], [200, 10]),
    ) as number[];

    expect([south, north]).toEqual([-10, 10]);
    expect(east - west).toBeLessThan(360);
    expect(east - west).toBeGreaterThan(359);
  });

  test("refuses a lock MapLibre cannot read, quoting it and carrying MapLibre's own words", () => {
    const read = () =>
      readMaxBounds([
        [6, 45],
        [7, 91],
      ]);

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      /^The maxBounds \[\[6,45\],\[7,91\]\] cannot be read as a pan lock \(MapLibre: /,
    );
  });

  test("quotes an empty LngLatBounds as the expression that builds one", () => {
    expect(() => readMaxBounds(new LngLatBounds())).toThrow("new LngLatBounds()");
  });

  test("refuses a lock with no width, quoting it as written", () => {
    const read = () =>
      readMaxBounds([
        [6, 45],
        [6, 46],
      ]);

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow("[[6,45],[6,46]]");
  });
});
