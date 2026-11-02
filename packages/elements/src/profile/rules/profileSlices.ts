import type { ElevationPoint, ProfileRange } from "./elevation.js";
import { nearestPointIndexAt } from "./elevation.js";
import { PROFILE_VIEWBOX } from "./scale.js";

/**
 * How many buckets a scrub is quantized into.
 *
 * On an eight-hundred-pixel chart that is a little over three pixels a bucket, which is finer
 * than a pointer is read and far finer than a curve drawn from five hundred samples can
 * distinguish. The count is fixed rather than derived from the element's width because
 * deriving it would mean measuring the element, which is the whole thing this design avoids.
 */
export const HIT_SLICES = 240;

/** SLICE_WIDTH is the width of one of the {@link HIT_SLICES} columns, in the chart's unit space. */
export const SLICE_WIDTH = PROFILE_VIEWBOX / HIT_SLICES;

/** One column of the invisible grid a pointer is read through. */
export interface HitSlice {
  readonly slice: number;
  /** Unit-space x of the column's left edge, which is also a CSS percentage. */
  readonly x: number;
  /** The sample this column resolves to, or `-1` where the series has none. */
  readonly index: number;
}

/**
 * buildSlices resolves the whole grid once, rather than binary-searching per pointer move.
 *
 * The geometry depends only on the series and the window, so these columns are stable across
 * an entire scrub, and a bucket index is exactly what an arrow key steps, which is why
 * keyboard scrubbing is the same code path as the pointer.
 *
 * The navigator drags through the same grid as the chart. Two grids with two ways of reading a
 * pointer would be two interaction models, and the second one is always the one nobody tested.
 */
export const buildSlices = (points: readonly ElevationPoint[], range: ProfileRange): HitSlice[] => {
  const span = range.to - range.from;

  return Array.from({ length: HIT_SLICES }, (_, slice) => ({
    index: nearestPointIndexAt(points, range.from + ((slice + 0.5) / HIT_SLICES) * span),
    slice,
    x: slice * SLICE_WIDTH,
  }));
};

/**
 * distanceForSlice reads the distance a column stands for.
 *
 * The navigator needs the distance rather than the sample: a window edge is a place on the
 * axis, not a point on the curve, and snapping it to the nearest sample would make a drag
 * jump by a sample's width on a coarsely-sampled itinerary.
 */
export const distanceForSlice = (slice: number, range: ProfileRange): number =>
  range.from + ((slice + 0.5) / HIT_SLICES) * (range.to - range.from);
