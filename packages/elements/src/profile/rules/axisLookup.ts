/**
 * Reading a place on the profile's distance axis: the item nearest a distance, and the band that
 * covers it.
 *
 * These are the two lookups a flight makes once a frame, and the shapes they read. They stand
 * apart from the modules that build what they read (`routeProfile.ts` walks an itinerary into
 * points and bands, `elevation.ts` into a series) and import neither: the bundler groups modules
 * by the entries that reach them, so a lookup declared beside a walk brings the walk, and all it
 * imports, into every entry that only looks up. `./camera` reads a frame's readout through this
 * module and carries no series maths for it.
 */

/**
 * nearestIndexAt binary-searches items ascending by distance for the one closest to a distance.
 *
 * The one search behind the series' `nearestPointIndexAt` and
 * {@link nearestRoutePointIndexAt}, which read two sample shapes on one rule: `-1` for no item,
 * the lower index on a tie, and the nearer end for a distance outside the items.
 *
 * @param items The items, ascending by the distance `distanceOf` reads.
 * @param distance The distance to find, in the unit `distanceOf` answers in.
 * @param distanceOf Reads one item's distance.
 * @returns The index of the closest item, or `-1` for an empty list.
 */
export const nearestIndexAt = <T>(
  items: readonly T[],
  distance: number,
  distanceOf: (item: T) => number,
): number => {
  if (items.length === 0) {
    return -1;
  }

  const at = (index: number): number => {
    const item = items[index];

    return item === undefined ? 0 : distanceOf(item);
  };

  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (at(mid) < distance) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  const before = low > 0 ? low - 1 : 0;
  const afterGap = Math.abs(at(low) - distance);
  const beforeGap = Math.abs(at(before) - distance);

  return beforeGap <= afterGap ? before : low;
};

/**
 * RouteProfilePoint is one sample on the profile chart: cumulative distance (km), elevation (m),
 * the `[lng, lat]` of the coordinate it was read from, and the owning segment.
 *
 * The coordinate rides along so a synced chart cursor can place a map marker at the hovered
 * point, and a tooltip can show its position, without a second walk of the geometry.
 *
 * Declared as an interface here rather than inferred from a schema, and the inversion is the
 * rule: the video profile source persists an array of these across a tool boundary and so needs
 * them VALIDATED, but validation is a studio concern. `@mountaya/studio` declares
 * `routeProfilePointSchema` against this type with `satisfies`, so the schema cannot drift from
 * the shape without failing to compile. This entry stays free of zod, which is what lets a
 * consumer draw an elevation profile without installing a validation runtime.
 */
export interface RouteProfilePoint {
  distanceKm: number;
  elevation: number;
  lat: number;
  lng: number;
  segmentId: string;
}

/**
 * InfoBand is one analysis stretch placed on the profile's distance axis: the
 * cumulative start/end distance (km) and the value (a surface/way-type enum or a
 * slope angle) classified over it. The surface/way-type/slope bars below the chart
 * render these as colored cells; the color resolution is the caller's, so the band
 * stays a mapping from a stretch of the axis to a value.
 */
export interface InfoBand<T> {
  endKm: number;
  startKm: number;
  value: T;
}

/**
 * AXIS_END_SLACK is how far past the last stretch's end a distance still reads that stretch, as
 * a share of that end: a billionth of it, which is a micrometer on a route of a kilometer.
 *
 * Two sums of one route differ in their last digits. A flight's length is summed in meters and
 * converted once, and a band's end is summed a leg at a time in kilometers, so the last frame of
 * a flight can stand a rounding past the end of the last band, where nothing covers it. A sum's
 * rounding grows with the distance summed, which is why the slack is a share of it: it stays
 * above what the sum of a route's legs can drift by, and a millimeter past the end of a route
 * of any real length is still past it.
 */
const AXIS_END_SLACK = 1e-9;

/**
 * stretchAt returns the stretch of the distance axis that holds a distance, or `null` when none
 * does: a gap between two stretches, a distance before the first, or one past the last.
 *
 * The one containment rule behind every reader of the axis: the bands under a flight
 * ({@link bandValueAt}) and the spans its segments take. The start is inclusive and the end
 * exclusive, so a shared boundary belongs to the stretch that starts there. The last stretch
 * holds its own end as well, and a distance up to {@link AXIS_END_SLACK} of that end past it, so
 * the sample at the end of the route resolves however its distance was summed.
 *
 * @param stretches The stretches, ascending and non-overlapping.
 * @param distanceKm The cumulative distance, in kilometers.
 */
export const stretchAt = <S extends { readonly endKm: number; readonly startKm: number }>(
  stretches: readonly S[],
  distanceKm: number,
): S | null => {
  for (let index = 0; index < stretches.length; index += 1) {
    const stretch = stretches[index];
    if (!stretch) {
      continue;
    }

    const isLast = index === stretches.length - 1;
    if (
      distanceKm >= stretch.startKm &&
      (distanceKm < stretch.endKm || (isLast && distanceKm <= stretch.endKm * (1 + AXIS_END_SLACK)))
    ) {
      return stretch;
    }
  }

  return null;
};

/**
 * bandValueAt returns the value of the band whose [startKm, endKm] stretch
 * contains the given cumulative distance (km), or null when no band covers it (a
 * gap between bands, or a distance past the last band's end). The bands are
 * ascending and non-overlapping the way buildInfoBands emits them, so a forward
 * scan stops at the first match; the start is inclusive and the end exclusive,
 * except the final band includes its own end so the very last sample still
 * resolves. It is the per-distance reader the video profile overlay calls once per
 * frame to read the surface / way-type / slope under the moving flight position,
 * the band counterpart to nearestRoutePointIndexAt's nearest-sample lookup for elevation.
 *
 * The containment is {@link stretchAt}'s, so a distance a rounding past the final band's end
 * reads that band, as the last frame of a flight does.
 */
export const bandValueAt = <T>(bands: readonly InfoBand<T>[], distanceKm: number): T | null => {
  const band = stretchAt(bands, distanceKm);

  return band === null ? null : band.value;
};

/**
 * nearestRoutePointIndexAt returns the index of the sample whose cumulative distance (km)
 * is closest to the given distance, or -1 for an empty series. The points are ascending by
 * `distanceKm`, since `buildElevationPoints` walks the chain head to tail accumulating
 * distance, so it binary-searches them to the insertion point, compares the two samples
 * either side and returns the nearer one (the lower index on a tie). The video profile
 * overlay reads it once per frame to place the moving flight position on the curve, so the
 * lookup is O(log P) rather than a full scan of every sample each frame.
 *
 * `nearestPointIndexAt` is the same search over the series' own sample shape. Both read
 * {@link nearestIndexAt}, each handing it how its sample states a distance, so the two cannot
 * answer differently and neither converts an array to ask.
 */
export const nearestRoutePointIndexAt = (
  points: readonly RouteProfilePoint[],
  distanceKm: number,
): number => nearestIndexAt(points, distanceKm, routePointDistanceKm);

/** Reads the distance a route point stands at, for {@link nearestIndexAt}. */
const routePointDistanceKm = (point: RouteProfilePoint): number => point.distanceKm;
