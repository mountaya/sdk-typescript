/**
 * How Data API results are painted.
 *
 * Paint constants only (no MapLibre types), so this sits beside `zones.ts` and `pois.ts`
 * and stays usable from a worker or a server render. The expressions that consume these
 * live at the renderer boundary, in `compose/`.
 *
 * The three treatments here each encode a rule an integrator would otherwise guess at:
 * isochrone bands are a *sequence* and must read as one; a suggestion set has one chosen
 * itinerary and several alternatives that must not compete with it; and a matrix connector's
 * whole job is to show relative cost.
 */

import { ITINERARY_DASHED_OPACITY, ITINERARY_LINE_DASHARRAY } from "./itineraries.js";

/**
 * ISOCHRONE_RAMP is the sequential scale isochrone bands are filled from, nearest first.
 *
 * **Not `zoneLevelColors`**, even though isochrones band at the ZONE rank. Those colours are
 * *semantic* (danger, info, resolved, warning), and reusing them would paint a 15-minute
 * reachability band "danger red" for no reason, which reads as an alert rather than a
 * measurement.
 *
 * Ordered light-to-dark so the nearest band is the palest: a reader's eye goes to the dark
 * edge, which is the limit of reach and the thing actually being asked about. A handful of
 * stops, because a request for more bands than that produces contours no one can tell apart:
 * past the last stop the ramp cycles rather than inventing colours, which is visibly wrong at
 * a glance instead of subtly wrong.
 */
export const ISOCHRONE_RAMP = [
  "#c5f6fa",
  "#99e9f2",
  "#66d9e8",
  "#3bc9db",
  "#22b8cf",
  "#15aabf",
] as const;

/** The fill opacity of an isochrone band. Low, because bands overlap by construction. */
export const ISOCHRONE_FILL_OPACITY = 0.35;

/** The outline of an isochrone band, so adjacent bands stay distinguishable when stacked. */
export const ISOCHRONE_LINE_COLOR = "#0b7285";
/** The width of an isochrone band's outline, in pixels. */
export const ISOCHRONE_LINE_WIDTH = 1;

/**
 * isochroneColor picks a band's fill from its position in the requested sequence.
 *
 * Keyed on INDEX rather than on the `value` itself, and that is deliberate: a range of
 * `[900, 1800, 2700]` and one of `[60, 120, 180]` are both three bands and should look
 * identical, because the question ("how far in three steps") is the same. Colouring by
 * absolute value would make a short walk and a long drive incomparable.
 */
export const isochroneColor = (index: number): string =>
  ISOCHRONE_RAMP[index % ISOCHRONE_RAMP.length] ?? ISOCHRONE_RAMP[0];

/**
 * The suggestion treatment: one chosen itinerary drawn solid, the rest dashed and dimmed.
 *
 * The dash and the dimming are the ITINERARY ones, aliased rather than restated. A suggested
 * alternative and an unconfirmed draft are the same claim (this line is provisional), and a
 * reader who learns the treatment on one surface must not meet a different one on the next.
 * They keep their own names because a caller reaching for the suggestion treatment should
 * not have to know it originates in the itinerary contract.
 */
export const SUGGESTION_CHOSEN_COLOR = "#2b8a3e";
/** The colour of a suggestion the reader has not chosen. */
export const SUGGESTION_ALTERNATIVE_COLOR = "#868e96";
/** The opacity an alternative suggestion paints at, the provisional itinerary's. */
export const SUGGESTION_ALTERNATIVE_OPACITY = ITINERARY_DASHED_OPACITY;
/** The dash an alternative suggestion paints in, the provisional itinerary's. */
export const SUGGESTION_ALTERNATIVE_DASHARRAY = ITINERARY_LINE_DASHARRAY;

/** The directions result line. Distinct from an itinerary's, which is saved rather than computed. */
export const DIRECTIONS_LINE_COLOR = "#1c7ed6";

/**
 * The matrix connector scale.
 *
 * A connector's only job is relative cost, so width carries it: the cheapest pair in the
 * grid draws at the minimum and the dearest at the maximum, interpolated between. Absolute
 * widths would say nothing: one matrix's "far" is another's "next door".
 */
export const MATRIX_LINE_COLOR = "#7048e8";
/** The width of the cheapest connector of a matrix, in pixels. */
export const MATRIX_LINE_MIN_WIDTH = 1;
/** The width of the dearest connector of a matrix, in pixels. */
export const MATRIX_LINE_MAX_WIDTH = 6;
/** The opacity a matrix connector paints at. */
export const MATRIX_LINE_OPACITY = 0.55;

/**
 * matrixLineWidth scales one cell's cost onto the connector width range.
 *
 * A degenerate grid, every pair identical or a single pair, has no spread to scale against,
 * so it draws at the minimum rather than dividing by zero and painting NaN, which MapLibre
 * renders as nothing at all. All three arguments are checked for finiteness, not just the
 * value: an infinite bound divides infinity by infinity, which is NaN, and a clamp cannot
 * rescue a NaN, since Math.min and Math.max both propagate it.
 *
 * The result is clamped rather than trusted to land in range. The renderer hands this the
 * grid's own extrema, so its interpolation cannot overshoot, but a published helper is called
 * with whatever the integrator has: a cost from outside the grid it was scaled against
 * extrapolates, and the two ends of the scale stop meaning what the legend says they mean.
 * Below the minimum it runs down through zero, which `line-width` is not specified to take
 * at all.
 *
 * @param value The cell's cost.
 * @param min The cheapest cost of the grid.
 * @param max The dearest cost of the grid.
 * @returns The connector's width in pixels, from {@link MATRIX_LINE_MIN_WIDTH} to
 *   {@link MATRIX_LINE_MAX_WIDTH}.
 */
export const matrixLineWidth = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return MATRIX_LINE_MIN_WIDTH;
  }

  const t = (value - min) / (max - min);
  const width = MATRIX_LINE_MIN_WIDTH + t * (MATRIX_LINE_MAX_WIDTH - MATRIX_LINE_MIN_WIDTH);

  return Math.min(MATRIX_LINE_MAX_WIDTH, Math.max(MATRIX_LINE_MIN_WIDTH, width));
};

/** The place and POI result markers. Circles, so they never collide with the sprite catalogue. */
export const RESULT_POINT_RADIUS = 6;
/** The colour of a result marker's outline. */
export const RESULT_POINT_STROKE_COLOR = "#ffffff";
/** The width of a result marker's outline, in pixels. */
export const RESULT_POINT_STROKE_WIDTH = 2;
/** The fill of a geocoded place's marker. */
export const PLACE_POINT_COLOR = "#f59f00";
/** The fill of a point of interest's marker. */
export const POI_RESULT_POINT_COLOR = "#1c7ed6";
