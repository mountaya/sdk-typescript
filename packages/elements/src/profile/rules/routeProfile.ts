import type { GeometryCollection, Position } from "geojson";

import type { TrailDifficultyType } from "@mountaya/client";

import type { ItinerarySegment, ItineraryWaypoint } from "../../data/rules/itinerary.js";
import { maxOrNull, minOrNull, sumOrNull } from "../../data/rules/nullable.js";
import { haversineMeters } from "../../geo/rules/geodesy.js";
// The RULES module rather than `../../geo/index.js`. A barrel import inside one package reaches
// every module the barrel names (the boundary, corridor, coordinate-formatting and
// segment-geometry rules, none of which a profile needs), and the bundler groups modules by
// which entry points reach them, so `./profile` would carry the whole of `./geo`'s chunk to get
// two functions out of it.
import { extractPoint } from "../../geo/rules/geometry.js";
import { walkLine } from "../../geo/rules/lineWalk.js";
import { convertSpeed, METERS_PER_KILOMETER } from "../../units/rules/conversions.js";
import type { InfoBand, RouteProfilePoint } from "./axisLookup.js";
import {
  MARKER_PROXIMITY_METERS,
  type MarkerToProject,
  profileLines,
  projectMarkers,
} from "./elevation.js";

// Declared in `axisLookup.ts`, which an entry that only reads a profile reaches without this
// module's walks, and published from here beside the rules that build what they read.
export {
  bandValueAt,
  type InfoBand,
  nearestRoutePointIndexAt,
  type RouteProfilePoint,
} from "./axisLookup.js";

/**
 * ProfileCharacteristics is the summary the profile renders above the chart:
 * total distance (m), the estimated duration (s), the altitude min/max (m), total
 * ascent + descent (m), the slope range (steepest descending + ascending
 * gradient, degrees), and the trail-difficulty range (easiest + hardest graded
 * stretch). Every field is nullable because the source metrics are null for a 2D
 * segment or one whose metrics were never computed: a null field renders as
 * absent rather than zero. It is scoped to the selected segment, or aggregated
 * across the whole itinerary.
 */
export interface ProfileCharacteristics {
  altitudeMax: number | null;
  altitudeMin: number | null;
  ascent: number | null;
  descent: number | null;
  distance: number | null;
  duration: number | null;
  /**
   * durationPartial is true when the duration above is a sum over SOME of the segments:
   * at least one contributed a duration and at least one carried none.
   *
   * The fold treats a null as absent, which is right for every other field here and
   * dangerous for this one. A total distance over two of three segments is obviously
   * short; a total DURATION over two of three is a number a reader plans a day around.
   * On a three-segment ski tour where only the last leg carries a duration, the header
   * reads "3h 24min" for a 56 km route: that one leg, presented as the whole.
   *
   * False when every segment contributed, and false when none did (the duration is then
   * null, which the caller already renders as absent rather than as a total).
   */
  durationPartial: boolean;
  slopeMax: number | null;
  slopeMin: number | null;
  /**
   * stopDuration is the time planned to be spent AT waypoints along the route (hut
   * stops, aid stations, scheduled breaks), summed from their timing. Null when no
   * waypoint plans one, which is the common case.
   *
   * Kept apart from `duration` rather than folded into it, because they answer different
   * questions: `duration` is moving time, and a reader comparing two routes wants that
   * one. A caller showing elapsed time adds them.
   */
  stopDuration: number | null;
  trailDifficultyMax: TrailDifficultyType | null;
  trailDifficultyMin: TrailDifficultyType | null;
}

/**
 * trailDifficultyRank orders each trail-difficulty grade within its own scale,
 * so a range can span the easiest and hardest stretch of an itinerary. `unknown` maps
 * to null: it means the way carries no difficulty tag, not that the ground is
 * easy, so it takes no position on the scale and is skipped when folding a range.
 *
 * The SAC and mountain-biking grades share one table because they share one
 * field, and comparing across them would be meaningless: the ranks are only
 * ever compared within one itinerary, which is graded on a single scale (the
 * activity's routing profile picks it, and an activity is itinerary-wide).
 * Keyed on the generated TrailDifficultyType so a new grade fails to typecheck
 * until it is ranked.
 */
export const trailDifficultyRank: Record<TrailDifficultyType, number | null> = {
  "alpine-hiking": 4,
  "demanding-alpine-hiking": 5,
  "demanding-mountain-hiking": 3,
  "difficult-alpine-hiking": 6,
  hiking: 1,
  "mountain-hiking": 2,
  "mtb-0": 0,
  "mtb-1": 1,
  "mtb-2": 2,
  "mtb-3": 3,
  "mtb-4": 4,
  "mtb-5": 5,
  "mtb-6": 6,
  unknown: null,
};

/**
 * WaypointProjection places a waypoint on the distance axis: the waypoint id and
 * the cumulative distance (km) along the itinerary line where it sits. A single
 * waypoint can yield several projections (a looping or doubling-back itinerary passes
 * near the same point more than once), so the profile can mark each close pass.
 */
export interface WaypointProjection {
  distanceKm: number;
  waypointId: string;
}

/**
 * IndexedInfo is one coordinate-index-ranged analysis entry stored on a segment:
 * the inclusive [from_index, to_index] range into that segment's itinerary coordinates
 * and the value classified over it. It is the common shape of slope_info, speed_info,
 * surface_info, trail_difficulty_info, and way_type_info, so buildInfoBands can map any
 * of them onto the distance axis with one walk. Exported so other studio surfaces (the
 * live itinerary preview that projects a routed response onto a segment) can shape their
 * entries to the same contract the panel reads.
 */
export interface IndexedInfo<T> {
  from_index: number;
  to_index: number;
  value: T;
}

/**
 * buildInfoBands maps a segment's coordinate-index-ranged analysis (slope, speed, surface,
 * trail difficulty, or way type) onto the profile's cumulative distance axis.
 *
 * The stored from_index/to_index reference each segment's own itinerary-coordinate array, so it
 * walks every segment's leaf LineString accumulating distance, resolves each entry's index range
 * to a start/end distance, and offsets by the itinerary distance preceding the segment, so the
 * bands line up with the chart whether the profile is scoped to one segment or the whole
 * itinerary. `select` pulls the info array off a segment (s => s.surface_info, etc.); a segment
 * with no line or no info contributes no bands. An index beyond the segment's coordinates clamps
 * to its last vertex so a stale range never reads past the line.
 *
 * A band of no length is dropped, and a band that carries its predecessor's value and starts
 * where it ends, or before, is merged into it. Two values are one as `Object.is` compares them,
 * so two slopes at no number merge, and a slope of 0 and one of -0 stay two bands.
 *
 * The distances are the ones {@link buildElevationPoints} walks, so a band stands under the
 * points it colours: distance accumulates within a line, the jump to the next line or the next
 * segment costs none, and a segment advances the axis by every line it holds, the lines of a
 * `MultiLineString` included, whether or not it yields a band. The indices address those same
 * lines laid end to end, the array `segmentLineCoordinates` answers and a collapsed group's
 * entries are rebased against. A vertex that names no place keeps its index and stands at the
 * distance of the last vertex that names one.
 *
 * `select` is written as the bare field read, and those fields are nullable on the
 * wire: the API layer normalizes an absent analysis to an empty array on the way in,
 * so a null never actually reaches here, but the wire type still spells one. Accepting
 * it keeps that residue in this one signature instead of making every call site
 * state it again.
 */
export const buildInfoBands = <T>(
  segments: readonly ItinerarySegment[],
  select: (segment: ItinerarySegment) => readonly IndexedInfo<T>[] | null | undefined,
): InfoBand<T>[] => {
  const bands: InfoBand<T>[] = [];
  let itineraryKm = 0;

  for (const segment of segments) {
    // The distance at each vertex of the segment's lines laid end to end, the array the stored
    // indices address, so an index resolves to a distance in O(1). The walk is the one
    // `buildElevationPoints` makes over the same lines: distance accumulates within a line and
    // the jump to the next line costs none.
    const cumulativeKm: number[] = [];
    let segmentKm = 0;
    for (const coordinates of profileLines(segment.geojson)) {
      segmentKm = walkLine(coordinates, segmentKm, haversineKm, (km) => {
        cumulativeKm.push(km);
      });
    }

    const lastIndex = cumulativeKm.length - 1;
    if (lastIndex >= 1) {
      const distanceAt = (index: number): number =>
        cumulativeKm[Math.min(Math.max(index, 0), lastIndex)] ?? 0;

      for (const info of select(segment) ?? []) {
        const startKm = itineraryKm + distanceAt(info.from_index);
        const endKm = itineraryKm + distanceAt(info.to_index);

        // Drop bands whose endpoints collapse to the same vertex (a stored entry
        // referencing a single index, or two indices on a duplicate coordinate):
        // they cannot paint a strip and would otherwise key-collide with their
        // neighbour. Merge a band with the previous one when it carries the same
        // value and butts up against it, so the analysis bar shows one continuous
        // stretch instead of two visually identical cells. The same value is the
        // same as every derived value compares, `Object.is`: two slopes at no
        // number are one value, and a slope of 0 and one of -0 are two.
        if (endKm - startKm <= 0) {
          continue;
        }

        const previous = bands.at(-1);
        if (previous && Object.is(previous.value, info.value) && previous.endKm >= startKm) {
          previous.endKm = endKm;

          continue;
        }

        bands.push({ endKm, startKm, value: info.value });
      }
    }

    // Every segment advances the axis by the length its points take, band or no band.
    itineraryKm += segmentKm;
  }

  return bands;
};

/**
 * haversineKm is the great-circle distance between two [lng, lat] positions in kilometers:
 * {@link haversineMeters}, the one statement of the formula, over {@link METERS_PER_KILOMETER}.
 *
 * Kilometers are this module's unit (`distanceKm` on every sample, `startKm` and `endKm` on
 * every band, and the same vocabulary through the video pipeline that reads them), so the
 * distances here are summed in kilometers rather than converted at every call site.
 */
export const haversineKm = (a: Position, b: Position): number =>
  haversineMeters(a, b) / METERS_PER_KILOMETER;

/**
 * buildElevationPoints walks every line of each segment's geometry, accumulating distance and
 * reading the z (3rd) coordinate as elevation.
 *
 * The lines are the ones {@link buildElevationSeries} walks, read through the same
 * {@link profileLines}: a `LineString` at any depth of a `GeometryCollection` and each line of a
 * `MultiLineString`, with a directions segment's via `MultiPoint` left out. So the points stand
 * on the axis the series draws: distance accumulates within a line, and the jump to the next
 * line or the next segment costs none.
 *
 * A vertex whose third coordinate is absent or not a finite number advances the distance and
 * yields no point, so a segment with no line or only 2D coordinates contributes none. A vertex
 * that names no place, one whose longitude or latitude is missing or no finite number, yields
 * no point and charges no distance: the line is measured across it ({@link walkLine}), as
 * `itineraryToRouteGeometry` leaves it out of the route a flight follows.
 */
export const buildElevationPoints = (
  segments: readonly ItinerarySegment[],
): RouteProfilePoint[] => {
  const points: RouteProfilePoint[] = [];
  let distanceKm = 0;

  for (const segment of segments) {
    for (const coordinates of profileLines(segment.geojson)) {
      distanceKm = walkLine(coordinates, distanceKm, haversineKm, (km, vertex) => {
        const elevation = vertex?.[2];
        if (vertex === null || elevation === undefined || !Number.isFinite(elevation)) {
          return;
        }

        const [lng = 0, lat = 0] = vertex;
        points.push({ distanceKm: km, elevation, lat, lng, segmentId: segment.id });
      });
    }
  }

  return points;
};

/**
 * committedPaceOf is an itinerary's committed effective pace, in km/h, across its segments: the
 * total distance over the total duration, which is the pace that reproduces the duration the
 * segments state. A segment counts only when its distance is a finite number of zero or more and
 * its duration a finite number above zero, so one with no timing is not read as instant and a
 * negative or non-finite figure never turns the pace into NaN.
 *
 * Weighted by duration rather than by distance, because duration is what the segments carry: a
 * mean of each segment's own pace would state a pace no total reproduces.
 *
 * @param segments The segments to fold, read for their `distance` in meters and their
 *   `duration` in seconds, and for nothing else.
 * @returns The pace in km/h, or null where no segment counts, as where none carries timing.
 * @example
 * committedPaceOf([
 *   { distance: 10_000, duration: 3600 },
 *   { distance: 5000, duration: 3600 },
 * ]); // 7.5
 */
export const committedPaceOf = (
  segments: readonly Pick<ItinerarySegment, "distance" | "duration">[],
): number | null => {
  let meters = 0;
  let seconds = 0;
  for (const { distance, duration } of segments) {
    if (
      distance === null ||
      distance === undefined ||
      duration === null ||
      duration === undefined ||
      !(Number.isFinite(distance) && distance >= 0 && Number.isFinite(duration) && duration > 0)
    ) {
      continue;
    }

    meters += distance;
    seconds += duration;
  }

  return seconds > 0
    ? convertSpeed(meters / seconds, "meter-per-second", "kilometer-per-hour")
    : null;
};

// The absent-aware folds `profileCharacteristics` is built from (`maxOrNull`, `minOrNull` and
// `sumOrNull`) are deliberately NOT re-exported: a caller that wants them takes them from the
// module that owns them, `data/rules/nullable.ts`.

/**
 * profileCharacteristics folds the given segments' stored metrics into the summary
 * the profile renders above the chart: distance, duration, and ascent/descent are
 * summed, altitude min/max are the extremes, the slope range spans the steepest
 * descending gradient (gradient_min, negative) to the steepest ascending one
 * (gradient_max, positive), and the trail-difficulty range spans the easiest and
 * hardest graded stretch. The metrics are read straight off the segments (the
 * server computes and stores them), so a single-segment selection reads that
 * segment's own metrics and the whole itinerary reads their aggregate. Each field
 * stays null until a segment contributes it, so a 2D itinerary with no elevation
 * yields an all-null summary the caller renders as absent rather than zero; the
 * duration is the sum of the non-null segment durations, or null when none carry one.
 *
 * Trail difficulty skips `unknown` stretches: an untagged way makes no difficulty
 * claim, so counting it as the bottom of the range would read as "this itinerary has
 * easy sections" on an itinerary that is simply unclassified. An itinerary whose stretches
 * are all unknown therefore yields a null range and the caller renders no value.
 *
 * @param segments The segments to fold, in chain order.
 * @param waypoints The waypoints whose planned stops `stopDuration` sums.
 * @default waypoints `[]`
 */
export const profileCharacteristics = (
  segments: readonly ItinerarySegment[],
  waypoints: readonly ItineraryWaypoint[] = [],
): ProfileCharacteristics => {
  const summary: ProfileCharacteristics = {
    altitudeMax: null,
    altitudeMin: null,
    ascent: null,
    descent: null,
    distance: null,
    duration: null,
    durationPartial: false,
    slopeMax: null,
    slopeMin: null,
    stopDuration: null,
    trailDifficultyMax: null,
    trailDifficultyMin: null,
  };

  // Counted rather than derived at the end, because "some segments carried a duration
  // and some did not" cannot be read back off the sum: absent and zero fold the same.
  let withDuration = 0;

  // The ranks of the range bounds, tracked alongside the values so each
  // comparison is one lookup rather than a re-resolve of the current extremes.
  let hardestRank: number | null = null;
  let easiestRank: number | null = null;

  for (const segment of segments) {
    summary.distance = sumOrNull(summary.distance, segment.distance);
    summary.duration = sumOrNull(summary.duration, segment.duration);
    if (segment.duration !== null && segment.duration !== undefined) {
      withDuration += 1;
    }
    summary.ascent = sumOrNull(summary.ascent, segment.ascent);
    summary.descent = sumOrNull(summary.descent, segment.descent);
    summary.altitudeMin = minOrNull(summary.altitudeMin, segment.altitude_min);
    summary.altitudeMax = maxOrNull(summary.altitudeMax, segment.altitude_max);
    summary.slopeMin = minOrNull(summary.slopeMin, segment.gradient_min ?? null);
    summary.slopeMax = maxOrNull(summary.slopeMax, segment.gradient_max ?? null);

    for (const entry of segment.trail_difficulty_info ?? []) {
      const rank = trailDifficultyRank[entry.value];

      // `== null` catches BOTH cases, and they are different cases. `null` is a ranked-but-
      // unpositioned grade (`unknown`: the way carries no difficulty tag). `undefined` is a
      // grade the wire sent that this table has never heard of, which a `Record` keyed on the
      // generated type says cannot happen and a running API can do anyway. Letting the second
      // fall through would pin `hardestRank` to `undefined` on the first such entry, and every
      // later comparison against it would read false, so one off-contract value would silently
      // freeze the whole itinerary's difficulty range at that grade.
      if (rank == null) {
        continue;
      }

      if (hardestRank === null || rank > hardestRank) {
        hardestRank = rank;
        summary.trailDifficultyMax = entry.value;
      }

      if (easiestRank === null || rank < easiestRank) {
        easiestRank = rank;
        summary.trailDifficultyMin = entry.value;
      }
    }
  }

  // A sum over SOME of the segments is not the route's duration, and the caller has to
  // be able to tell. Zero-contributor is not partial: the duration is null there, which
  // already reads as absent.
  summary.durationPartial = withDuration > 0 && withDuration < segments.length;

  // The time planned AT the waypoints, folded separately (see `stopDuration`). Read off
  // the timing block, which is absent on most waypoints.
  for (const waypoint of waypoints) {
    summary.stopDuration = sumOrNull(summary.stopDuration, waypoint.timing?.stop_duration ?? null);
  }

  return summary;
};

/**
 * WAYPOINT_PROXIMITY_METERS is how close the itinerary line must pass to a waypoint
 * for the waypoint to be marked on the profile at that distance. A waypoint dropped
 * beside (not exactly on) the itinerary still projects onto it within this radius; one
 * farther than this is an off-itinerary point with no place on the profile. The value
 * is generous enough to catch a POI snapped near the line yet tight enough that an
 * unrelated waypoint elsewhere on the map does not appear.
 *
 * It is {@link MARKER_PROXIMITY_METERS}, read and not restated: one radius decides a close pass
 * for a marker and for a waypoint.
 */
export const WAYPOINT_PROXIMITY_METERS = MARKER_PROXIMITY_METERS;

/**
 * projectWaypoints places each waypoint on the profile's distance axis at every
 * point the itinerary line passes within {@link WAYPOINT_PROXIMITY_METERS} of it. The line
 * is the segments' lines in chain order (the same walk buildElevationPoints does), so a
 * projection's distance lines up with the chart: the jump between two segments adds no
 * distance, and a waypoint beside that jump is near no leg of it.
 *
 * A waypoint can yield several projections: each contiguous run of below-threshold
 * legs is one close pass, collapsed to its single nearest point, so a looping or
 * doubling-back itinerary marks the waypoint once per pass rather than once per leg. A
 * waypoint the line never approaches yields nothing, and so does one that records no point.
 * Display only: the projection carries no authoring affordance.
 *
 * It is {@link projectMarkers} over the wire's own shapes, in kilometers: one walk and one
 * projection, so a waypoint and a marker at one place stand at one distance.
 */
export const projectWaypoints = (
  segments: readonly ItinerarySegment[],
  waypoints: readonly ItineraryWaypoint[],
  proximityMeters = WAYPOINT_PROXIMITY_METERS,
): WaypointProjection[] => {
  const chain: GeometryCollection = {
    geometries: segments.flatMap((segment) => (segment.geojson ? [segment.geojson] : [])),
    type: "GeometryCollection",
  };

  const markers = waypoints.flatMap((waypoint): MarkerToProject[] => {
    const [lng, lat] = extractPoint(waypoint.geojson)?.coordinates ?? [];

    return lng === undefined || lat === undefined ? [] : [{ id: waypoint.id, lngLat: [lng, lat] }];
  });

  return projectMarkers(chain, markers, proximityMeters).map(({ distance, id }) => ({
    distanceKm: distance / METERS_PER_KILOMETER,
    waypointId: id,
  }));
};
