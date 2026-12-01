import type { Polygon, Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import type { SegmentEditOptions, ZoneEditOptions } from "../../editing/rules/types.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { refuseSegmentPositions, refuseSegmentSeed, refuseZoneSeed } from "./seeds.js";

/** segment builds the options of a freehand segment edit over `rest`. */
const segment = (rest: Partial<SegmentEditOptions>): SegmentEditOptions => ({
  color: "#1c7ed6",
  featureId: "seg-1",
  mode: "linestring",
  ...rest,
});

/** zone builds the options of a polygon zone edit seeded with `seedGeometry`. */
const zone = (seedGeometry: unknown): ZoneEditOptions => ({
  color: "#1c7ed6",
  featureId: "zone-1",
  mode: "polygon",
  // A caller with no type-check hands a geometry of any shape.
  seedGeometry: seedGeometry as Polygon,
});

describe("refuseSegmentPositions", () => {
  test("hands back the pins as they were given", () => {
    const startPin: Position = [6, 45];

    expect(refuseSegmentPositions(segment({ pinnedStart: startPin }), "AnEngine")).toEqual({
      endPin: undefined,
      startPin,
    });
  });

  test("reads no pin against the seed: a seed that starts elsewhere is the engine's to place", () => {
    expect(() =>
      refuseSegmentPositions(
        segment({
          pinnedStart: [5, 45],
          seedVias: [
            [6, 45],
            [7, 45],
          ],
        }),
        "AnEngine",
      ),
    ).not.toThrow();
  });

  test("refuses seedVias that is no list by name, and no TypeError leaves", () => {
    // The value is whatever a caller with no type-check wrote where a list of vias belongs.
    const seedVias = { 0: [6, 45] } as unknown as Position[];
    const read = () => refuseSegmentPositions(segment({ seedVias }), "AnEngine");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      'AnEngine: seedVias is {"0":[6,45]}; pass a list of [longitude, latitude] positions',
    );
  });
});

describe("refuseSegmentSeed", () => {
  test("refuses a seed that starts elsewhere than the pinned start, at nine decimals", () => {
    expect(() =>
      refuseSegmentSeed(
        segment({
          pinnedStart: [6, 45],
          seedVias: [
            [6.00000005, 45],
            [7, 45],
          ],
        }),
        "AnEngine",
      ),
    ).toThrow("AnEngine: seedVias starts at [6.00000005, 45] and pinnedStart is [6, 45]");
  });
});

describe("refuseZoneSeed", () => {
  test.each([
    ["no coordinates", { type: "Polygon" }, "undefined"],
    ["coordinates that are no list", { coordinates: "ring", type: "Polygon" }, '"ring"'],
    ["no ring", { coordinates: [], type: "Polygon" }, "[]"],
  ])("refuses a Polygon with %s by what it holds, and no TypeError leaves", (_what, seed, held) => {
    const read = () => refuseZoneSeed(zone(seed), "AnEngine");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(
      `AnEngine: seedGeometry is a Polygon whose coordinates are ${held}; pass one closed ring`,
    );
  });

  test("takes no seed as a create", () => {
    expect(() => refuseZoneSeed(zone(undefined), "AnEngine")).not.toThrow();
  });
});
