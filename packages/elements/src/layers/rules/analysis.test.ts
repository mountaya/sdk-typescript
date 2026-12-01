import { expect, test } from "vite-plus/test";

import {
  DIRECTIONS_LINE_COLOR,
  ISOCHRONE_FILL_OPACITY,
  ISOCHRONE_LINE_COLOR,
  ISOCHRONE_RAMP,
  isochroneColor,
  MATRIX_LINE_COLOR,
  MATRIX_LINE_MAX_WIDTH,
  MATRIX_LINE_MIN_WIDTH,
  matrixLineWidth,
  PLACE_POINT_COLOR,
  POI_RESULT_POINT_COLOR,
  RESULT_POINT_STROKE_COLOR,
  SUGGESTION_ALTERNATIVE_COLOR,
  SUGGESTION_ALTERNATIVE_DASHARRAY,
  SUGGESTION_ALTERNATIVE_OPACITY,
  SUGGESTION_CHOSEN_COLOR,
} from "./analysis.js";
import { ITINERARY_DASHED_OPACITY, ITINERARY_LINE_DASHARRAY } from "./itineraries.js";

/**
 * The analysis palette.
 *
 * Every failure this file gates is silent at the renderer. A colour MapLibre cannot parse
 * drops the whole layer, a width that arrives as `NaN` draws nothing at all, and a ramp that
 * lost a stop repaints a band the shade of its neighbour. None of the three throws, and none
 * of the three is visible in a diff, so they are pinned here instead.
 */

/** The colour form MapLibre parses without falling back: six digits, lowercase, one hash. */
const hex = /^#[0-9a-f]{6}$/;

test("isochroneColor reads a band's fill off its position in the sequence", () => {
  // Keyed on index rather than on the band's value, so three bands look like three bands
  // whether the ranges are seconds or meters.
  for (const [index, stop] of ISOCHRONE_RAMP.entries()) {
    expect(isochroneColor(index)).toBe(stop);
  }
});

test("isochroneColor cycles back to the first stop rather than inventing a colour", () => {
  // Past the last stop the ramp repeats, which reads as obviously wrong at a glance. The
  // alternative, a generated seventh shade, is subtly wrong, and a reader trusts it.
  expect(isochroneColor(ISOCHRONE_RAMP.length)).toBe(ISOCHRONE_RAMP[0]);
  expect(isochroneColor(ISOCHRONE_RAMP.length + 2)).toBe(ISOCHRONE_RAMP[2]);

  // An index below the range is the other side of the same guarantee: the `??` fallback is
  // what keeps a negative modulo from handing MapLibre `undefined`.
  expect(isochroneColor(-1)).toBe(ISOCHRONE_RAMP[0]);
});

test("the isochrone ramp is a set of distinct hex stops", () => {
  // A duplicated stop merges two reachability bands into one shade, which reads as a routing
  // result rather than as a palette typo. The count is read off the array so the ramp can
  // grow or shrink without editing this line; the length check is the positive control that
  // keeps an emptied ramp from passing every assertion below it vacuously.
  expect(ISOCHRONE_RAMP.length).toBeGreaterThan(1);
  expect(new Set(ISOCHRONE_RAMP).size).toBe(ISOCHRONE_RAMP.length);

  for (const stop of ISOCHRONE_RAMP) {
    expect(stop).toMatch(hex);
  }
});

test("every colour in the palette is a hex literal MapLibre can parse", () => {
  // MapLibre resolves an unparseable colour by dropping the layer that carries it, so a
  // typo costs the whole isochrone set or the whole matrix rather than one wrong shade.
  const colors = [
    DIRECTIONS_LINE_COLOR,
    ISOCHRONE_LINE_COLOR,
    MATRIX_LINE_COLOR,
    PLACE_POINT_COLOR,
    POI_RESULT_POINT_COLOR,
    RESULT_POINT_STROKE_COLOR,
    SUGGESTION_ALTERNATIVE_COLOR,
    SUGGESTION_CHOSEN_COLOR,
  ];

  for (const color of colors) {
    expect(color).toMatch(hex);
  }
});

test("the isochrone band fill is translucent, because bands overlap by construction", () => {
  // Every band contains the ones before it. At full opacity only the outermost is visible,
  // which is the one measurement a reader did not ask for.
  expect(ISOCHRONE_FILL_OPACITY).toBeGreaterThan(0);
  expect(ISOCHRONE_FILL_OPACITY).toBeLessThan(1);
});

test("matrixLineWidth spans the connector range from the cheapest pair to the dearest", () => {
  // The endpoints are the contract: the cheapest cell in a grid draws at the minimum and the
  // dearest at the maximum, whatever the absolute costs are. A midpoint cell lands halfway,
  // which is what makes the width readable as relative cost rather than as a category.
  expect(matrixLineWidth(0, 0, 100)).toBe(MATRIX_LINE_MIN_WIDTH);
  expect(matrixLineWidth(100, 0, 100)).toBe(MATRIX_LINE_MAX_WIDTH);
  expect(matrixLineWidth(50, 0, 100)).toBe((MATRIX_LINE_MIN_WIDTH + MATRIX_LINE_MAX_WIDTH) / 2);
});

test("matrixLineWidth clamps a cost from outside the grid it was scaled against", () => {
  // The renderer hands it only the grid's own extrema, where the interpolation cannot
  // overshoot. Published, it is called with whatever the integrator has, and an unclamped
  // width paints a connector off the end of its own scale: wider than the legend's maximum
  // above, and running down through zero below, which is not a width `line-width` accepts.
  // Neither throws, and both are a paint bug in someone else's map.
  expect(matrixLineWidth(200, 0, 100)).toBe(MATRIX_LINE_MAX_WIDTH);
  expect(matrixLineWidth(-100, 0, 100)).toBe(MATRIX_LINE_MIN_WIDTH);

  // A single step past each end, so the clamp is pinned at the boundary rather than only for
  // a value gross enough that any guard would have caught it.
  expect(matrixLineWidth(101, 0, 100)).toBe(MATRIX_LINE_MAX_WIDTH);
  expect(matrixLineWidth(-1, 0, 100)).toBe(MATRIX_LINE_MIN_WIDTH);
});

test("matrixLineWidth draws at the minimum rather than handing MapLibre a NaN", () => {
  // A grid with no spread has nothing to scale against, and a missing cell has no cost at
  // all. Both would divide into a `NaN` width, which MapLibre renders as nothing: a
  // connector that is simply absent, with no error anywhere to explain it.
  expect(matrixLineWidth(5, 10, 10)).toBe(MATRIX_LINE_MIN_WIDTH);
  expect(matrixLineWidth(5, 10, 3)).toBe(MATRIX_LINE_MIN_WIDTH);
  expect(matrixLineWidth(Number.NaN, 0, 100)).toBe(MATRIX_LINE_MIN_WIDTH);
  expect(matrixLineWidth(Number.POSITIVE_INFINITY, 0, 100)).toBe(MATRIX_LINE_MIN_WIDTH);

  // An infinite BOUND reaches the same NaN by a second path, dividing infinity by infinity,
  // and it is the path a clamp cannot close: Math.min and Math.max both propagate NaN. The
  // spread check does not catch it either, since any finite max is above a min of -Infinity.
  expect(matrixLineWidth(5, Number.NEGATIVE_INFINITY, 0)).toBe(MATRIX_LINE_MIN_WIDTH);
  expect(matrixLineWidth(5, 0, Number.POSITIVE_INFINITY)).toBe(MATRIX_LINE_MIN_WIDTH);
  expect(matrixLineWidth(5, 0, Number.NaN)).toBe(MATRIX_LINE_MIN_WIDTH);
});

test("the suggestion alternative treatment IS the dashed itinerary treatment", () => {
  // The alias is the contract, not a coincidence: a suggested alternative and an unconfirmed
  // draft make the same claim, so a reader who learns the dash on one surface must not meet
  // a different one on the next. Identity rather than equality, because a copied literal is
  // exactly how the two drift apart while both keep looking deliberate.
  expect(SUGGESTION_ALTERNATIVE_OPACITY).toBe(ITINERARY_DASHED_OPACITY);
  expect(SUGGESTION_ALTERNATIVE_DASHARRAY).toBe(ITINERARY_LINE_DASHARRAY);
});
