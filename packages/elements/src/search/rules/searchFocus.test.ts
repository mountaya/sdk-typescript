import fc from "fast-check";
import { expect, test } from "vite-plus/test";

import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { searchFocus } from "./searchFocus.js";

test("a centre the wire already writes is answered digit for digit", () => {
  // Wrapping is arithmetic, and arithmetic on a value that needed none costs its last digits: a
  // camera that never crossed the antimeridian sends the centre it holds.
  expect(searchFocus([6.86, 45.83])).toEqual([6.86, 45.83]);
  expect(searchFocus([180, 0])).toEqual([180, 0]);
  expect(searchFocus([-180, 0])).toEqual([-180, 0]);
});

test.each([
  [197.5, -162.5],
  [-190, 170],
  [540, -180],
  [-545, 175],
  [917.5, -162.5],
])(
  "a longitude of %s past the antimeridian is the place the wire writes as %s",
  (longitude, wrapped) => {
    expect(searchFocus([longitude, 21.3])).toEqual([wrapped, 21.3]);
  },
);

test("a latitude past a pole is held at the pole", () => {
  expect(searchFocus([6.86, 90.5])).toEqual([6.86, 90]);
  expect(searchFocus([6.86, -91])).toEqual([6.86, -90]);
});

test.each([
  [[Number.NaN, 45.83]],
  [[6.86, Number.NaN]],
  [[Number.POSITIVE_INFINITY, 45.83]],
  [[6.86, Number.NEGATIVE_INFINITY]],
] as const)("a centre of %j names no point", (center) => {
  expect(searchFocus(center)).toBeUndefined();
});

test("whatever a camera counted up to, the focus is in range and names the same meridian", () => {
  fc.assert(
    fc.property(
      fc.double({ max: 3_600, min: -3_600, noNaN: true }),
      fc.double({ max: 120, min: -120, noNaN: true }),
      (longitude, latitude) => {
        const [wrapped, held] = searchFocus([longitude, latitude]) ?? [Number.NaN, Number.NaN];
        const turns = (longitude - wrapped) / DEGREES_PER_TURN;

        expect(Math.abs(wrapped)).toBeLessThanOrEqual(180);
        expect(Math.abs(held)).toBeLessThanOrEqual(90);
        expect(Math.abs(turns - Math.round(turns))).toBeLessThan(1e-9);
      },
    ),
  );
});
