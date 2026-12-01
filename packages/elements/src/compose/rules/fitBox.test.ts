import { LngLatBounds, type LngLatBoundsLike } from "maplibre-gl";
import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import { readFitBox } from "./fitBox.js";

describe("readFitBox", () => {
  test.each([
    ["a box in canonical form", [6, 45, 7, 46], [6, 45, 7, 46]],
    ["a box drawn from its north-east corner", [7, 46, 6, 45], [6, 45, 7, 46]],
    ["a box across the antimeridian", [179.5, -17, 180.5, -16], [179.5, -17, 180.5, -16]],
    ["a box with a longitude at an infinity", [-Infinity, 45, 7, 46], [-180, 45, 180, 46]],
  ] as [string, BoundingBox, BoundingBox][])("reads %s", (_name, written, read) => {
    expect(readFitBox(written, "fitBounds")).toEqual(read);
  });

  test.each([
    [
      "a pair of corners",
      [
        [6, 45],
        [7, 46],
      ],
      [6, 45, 7, 46],
    ],
    ["an LngLatBounds", new LngLatBounds([6, 45], [7, 46]), [6, 45, 7, 46]],
    [
      "corners across the antimeridian",
      new LngLatBounds([179.5, -17], [-179.5, -16]),
      [179.5, -17, 180.5, -16],
    ],
  ] as [string, LngLatBoundsLike, BoundingBox][])(
    "reads %s by its corners",
    (_name, written, read) => {
      expect(readFitBox(written, "fitBounds")).toEqual(read);
    },
  );

  // Each is what a caller's arithmetic, or a response read unparsed, hands a map.
  test.each([
    ["a longitude that is no number", [6.8, 45.8, Number.NaN, 45.9], "[6.8,45.8,NaN,45.9]"],
    ["a latitude that is no number", [6.8, Number.NaN, 6.9, 45.9], "[6.8,NaN,6.9,45.9]"],
    ["both longitudes at one infinity", [Infinity, 45, Infinity, 46], "[Infinity,45,Infinity,46]"],
    ["three numbers", [6.8, 45.8, 6.9], "[6.8,45.8,6.9]"],
    ["the six of a box that states altitudes", [6, 45, 0, 7, 46, 900], "[6,45,0,7,46,900]"],
    [
      "a corner that is no number",
      [
        [6, 45],
        [Number.NaN, 46],
      ],
      "[[6,45],[NaN,46]]",
    ],
    [
      "a latitude past a pole in a corner",
      [
        [6, 45],
        [7, 91],
      ],
      "[[6,45],[7,91]]",
    ],
    ["bounds that hold no corner", new LngLatBounds(), "new LngLatBounds()"],
    ["null", null, "null"],
    ["an object", { east: 7, north: 46 }, '{"east":7,"north":46}'],
  ] as [string, unknown, string][])(
    "refuses %s, quoted, by the call's name",
    (_name, written, quoted) => {
      const read = () => readFitBox(written as BoundingBox, "fitBounds");

      expect(read).toThrow(MountayaElementsError);
      expect(read).toThrow(`fitBounds: bounds is ${quoted}; pass [west, south, east, north]`);
    },
  );

  test("carries MapLibre's own error as the cause of a shape it could not read, and none for a box", () => {
    const causeOf = (written: unknown) => {
      try {
        readFitBox(written as BoundingBox, "fitBounds");
      } catch (error) {
        return (error as Error).cause;
      }

      return "nothing was thrown";
    };

    expect(
      causeOf([
        [6, 45],
        [Number.NaN, 46],
      ]),
    ).toBeInstanceOf(Error);
    expect(causeOf([6.8, 45.8, Number.NaN, 45.9])).toBeUndefined();
  });
});
