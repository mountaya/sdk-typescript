import type { Geometry } from "geojson";

import {
  projectOnSegment,
  type SegmentPoint,
  type SegmentProjection,
  SPLIT_MIN_END_DISTANCE_METERS,
  segmentLengthMeters,
} from "./metrics.js";

/**
 * SplitPickVerdict is {@link splitPickVerdict}'s answer: the `fraction` of the segment's length
 * a cut lands at, or the tool bus code refusing it. A refused point that does project onto the
 * line carries that `projection`, so a preview can still pin where the pointer is aimed.
 */
export type SplitPickVerdict =
  | { readonly fraction: number; readonly ok: true; readonly projection: SegmentProjection }
  | { readonly code: "invalid-input"; readonly ok: false }
  | {
      readonly code: "split-on-end" | "split-too-far";
      readonly ok: false;
      readonly projection: SegmentProjection;
    };

/**
 * splitPickVerdict judges a point picked to split a segment, the one judgement a split pick's
 * preview and its click both make: it projects the point onto the segment's line and answers
 * the fraction the cut lands at, or the first of these refusals.
 *
 * 1. `invalid-input`: the segment has no line to project onto.
 * 2. `split-too-far`: the point is further from the line than `toleranceMeters`, the pick's
 *    screen reach in ground meters where it was picked (`SPLIT_PICK_TOLERANCE_PX` pixels of
 *    `groundMetersPerPixel` each). A projection always lands, so without a reach a click
 *    anywhere would cut at an end. A point exactly at the reach is taken,
 *    `Number.POSITIVE_INFINITY` judges no reach (a point never aimed with a pointer), and a
 *    tolerance that is not a number refuses every point.
 * 3. `split-on-end`: the cut lands on an end, as {@link isSplitOnEnd} judges it.
 */
export const splitPickVerdict = (
  geojson: Geometry | null | undefined,
  lngLat: SegmentPoint,
  toleranceMeters: number,
): SplitPickVerdict => {
  const projection = projectOnSegment(geojson, lngLat);
  if (!projection) {
    return { code: "invalid-input", ok: false };
  }

  // Written as "not within reach" so a tolerance that is not a number refuses rather than
  // passes: NaN compares false both ways.
  if (!(projection.distanceMeters <= toleranceMeters)) {
    return { code: "split-too-far", ok: false, projection };
  }

  const { fraction } = projection;
  if (isSplitOnEnd(geojson, fraction)) {
    return { code: "split-on-end", ok: false, projection };
  }

  return { fraction, ok: true, projection };
};

/**
 * isSplitOnEnd reports whether a cut at `fraction` of a segment's length lands on one of its
 * ends: at the fraction 0 or 1, or leaving less than {@link SPLIT_MIN_END_DISTANCE_METERS} of
 * line on either side.
 *
 * The one statement of the end floor, for a cut picked on the map and for a fraction given
 * outright. Such a cut makes nothing or a piece the API refuses.
 *
 * @param geojson The segment's geometry. One with no length is on its end at every fraction.
 * @param fraction Where the cut lands, as a share of the segment's length from 0 to 1.
 */
export const isSplitOnEnd = (geojson: Geometry | null | undefined, fraction: number): boolean => {
  const lengthMeters = segmentLengthMeters(geojson);
  const headMeters = lengthMeters * fraction;

  return (
    fraction <= 0 ||
    fraction >= 1 ||
    headMeters < SPLIT_MIN_END_DISTANCE_METERS ||
    lengthMeters - headMeters < SPLIT_MIN_END_DISTANCE_METERS
  );
};
