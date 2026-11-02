// The lookups' own module and not `routeProfile.ts`, which also walks an itinerary and projects
// its waypoints: reached from here, it would bring the elevation series' maths into `./camera`.
import {
  bandValueAt,
  type InfoBand,
  nearestRoutePointIndexAt,
  type RouteProfilePoint,
  stretchAt,
} from "../../profile/rules/axisLookup.js";
import { type ClimbCategory, climbAt, detectClimbs } from "../../profile/rules/climbs.js";
import { METERS_PER_KILOMETER } from "../../units/rules/conversions.js";
import { type CameraPlan, type RouteGeometry, refuseUnplannableRoute } from "./plan.js";
import { cumulativeMeters, groundMetersAt, routeGroundMeters } from "./route.js";
import { CAMERA_TRACK_CAP, posePlanSignature, resolveFrameProgressions } from "./track.js";

/**
 * SegmentSpan places one itinerary segment on the cumulative distance axis: the segment's display
 * `name`, its `speed` (m/s, null when the segment never carried the metric), and the
 * `[startKm, endKm]` stretch it spans.
 *
 * The overlay reads the speed and segment name under the moving flight position from these: the
 * band counterpart for the per-segment channels the index-ranged analyses do not carry.
 */
export interface SegmentSpan {
  endKm: number;
  name: string;
  speed: number | null;
  startKm: number;
}

/**
 * ProfileSource is the plan-independent analysis the live profile overlay resolves a per-frame
 * sample from: the `elevationPoints` series, the categorical `surfaceBands` / `waytypeBands`, the
 * numeric `slopeBands`, and the per-segment `segmentSpans`.
 *
 * It is derived from the wizard's itinerary detail once and stored alongside the itinerary,
 * because the full itinerary is not reachable at record time: the resolver reads this frozen
 * source instead. `@mountaya/studio` validates one arriving over the tool seam; this is the shape
 * it validates against.
 */
export interface ProfileSource {
  elevationPoints: RouteProfilePoint[];
  segmentSpans: SegmentSpan[];
  slopeBands: InfoBand<number>[];
  surfaceBands: InfoBand<string>[];
  waytypeBands: InfoBand<string>[];
}

/**
 * ProfileSample is the overlay's readout at one frame, aligned with the camera
 * pose and the itinerary marker at the same index: the cumulative `distanceKm` along
 * the itinerary, the `elevation` (m) and `slopeDeg` there, the running `ascentM` (total
 * positive climb, m, from the itinerary start to this point), the `surface` and
 * `waytype` categories under the flight position, the segment `speed` (m/s) and
 * `segmentName`, the categorized climb the frame sits on (`climbCategory`, its
 * average grade `climbAvgGradePercent`, and `climbEndKm`, the summit's distance,
 * so a renderer reads "to summit" as `climbEndKm - distanceKm`; all three null
 * off-climb), and `progress` (0..1 of the way through the flight, the frame's
 * fraction). Every channel except distance/progress is nullable: a 2D itinerary carries
 * no elevation (so no ascent and no climbs), a gap between bands carries no
 * category, and a segment may lack a speed. It is a hand-written interface (not
 * schema-derived) because it is a trusted in-process value the overlay renderer
 * reads per frame, never parsed at a boundary: the source it is built from carries
 * the Zod guard.
 */
export interface ProfileSample {
  ascentM: number | null;
  climbAvgGradePercent: number | null;
  climbCategory: ClimbCategory | null;
  climbEndKm: number | null;
  distanceKm: number;
  elevation: number | null;
  progress: number;
  segmentName: string | null;
  slopeDeg: number | null;
  speed: number | null;
  surface: string | null;
  waytype: string | null;
}

/**
 * buildAscentPrefix precomputes the cumulative positive ascent (m) up to each
 * elevation point: ascentPrefix[i] is the sum of every positive elevation delta from
 * the itinerary start through point i, so a single index read yields the running D+ at
 * that point. The points are one continuous head-to-tail axis (buildElevationPoints
 * walks the whole segment chain), so cross-segment deltas count too. Descents
 * contribute zero. Built once before the frame loop so the per-frame ascent is an
 * array read, not a re-walk of the series.
 */
const buildAscentPrefix = (points: RouteProfilePoint[]): number[] => {
  const prefix = new Array<number>(points.length);
  let total = 0;
  for (let index = 0; index < points.length; index += 1) {
    if (index > 0) {
      const delta = (points[index]?.elevation ?? 0) - (points[index - 1]?.elevation ?? 0);
      if (delta > 0) {
        total += delta;
      }
    }

    prefix[index] = total;
  }

  return prefix;
};

/**
 * resolveProfileSamples produces one ProfileSample per frame, index-aligned with
 * resolveCameraTrack and resolveRouteMarkers by consuming the same per-frame
 * fraction sequence (resolveFrameProgressions), so samples[i] is the overlay
 * readout for pose[i] and marker[i].
 *
 * Each frame's distance is read on the itinerary's axis, the one the source's points, bands
 * and spans stand on: the fraction of the flight line the frame has travelled, with the jumps
 * it has crossed left out ({@link groundMetersAt} over the route's `jumps`). A frame over a
 * jump holds the distance the line before it ended on, so the readout never runs past the end
 * of the curve. A route that states no jump reads the fraction times its length. It resolves
 * the nearest elevation index once per frame (nearestRoutePointIndexAt, a binary search) and
 * reads both the elevation and the running ascent (the precomputed ascentPrefix) from that
 * same index, so the two never disagree; slope / surface / way-type come from the bands at
 * that distance (bandValueAt), and speed and segment name from the segment span. The frame's
 * fraction rides along as `progress`, and ascent is null when the itinerary carries no
 * elevation points. Render-free and pure, so the live preview overlay and the recorder
 * composite read identical samples from (plan, itinerary, source).
 *
 * **Memoized as the poses are**, which is what makes that last sentence literal and not a claim
 * about two computations agreeing: on the route and the source by identity, and on the plan by
 * what it holds ({@link posePlanSignature}). The preview resolves the samples to draw the
 * overlay; the recorder resolves them again to composite the same overlay into the file, and
 * the two are the same array. Each resolve is a frame-count walk, thousands for a minute at
 * 60 fps, over a climb detection and an ascent prefix built per call.
 *
 * A plan edited in place is another flight, so it resolves another set, as
 * `resolveCameraTrack` resolves another track for it: keyed on the plan object, the samples of
 * its first resolve would stand beside the poses of its second. Two plans that differ only in
 * what an encoder reads fly one frame grid and share one set.
 *
 * **The memoized array is SHARED with the next caller, so treat it as read-only.** Copying it
 * would allocate a sample object per frame and give back what the memo saves. Every consumer
 * reads a frame out of it: the overlay draws one, the recorder composites one.
 *
 * @throws {MountayaElementsError} When the route holds a vertex whose longitude or latitude is
 * no finite number, naming it, as `resolveCameraTrack` and `resolveRouteMarkers` refuse the same
 * route: a readout over it would state a distance of `NaN` on every frame.
 */
export const resolveProfileSamples = (
  plan: CameraPlan,
  itinerary: RouteGeometry,
  source: ProfileSource,
): ProfileSample[] => {
  const bySource =
    profileSamples.get(itinerary) ?? new WeakMap<ProfileSource, Map<string, ProfileSample[]>>();
  const bySignature = bySource.get(source) ?? new Map<string, ProfileSample[]>();
  const signature = posePlanSignature(plan);
  const memoized = bySignature.get(signature);
  if (memoized !== undefined) {
    return memoized;
  }

  const samples = walkProfileSamples(plan, itinerary, source);

  bySignature.set(signature, samples);
  if (bySignature.size > CAMERA_TRACK_CAP) {
    const oldest = bySignature.keys().next().value;
    if (oldest !== undefined) {
      bySignature.delete(oldest);
    }
  }

  bySource.set(source, bySignature);
  profileSamples.set(itinerary, bySource);

  return samples;
};

/**
 * Resolved samples, by the itinerary, then the overlay source, then the plan's pose signature.
 *
 * All three change the answer: the itinerary gives the length every frame's distance is a
 * fraction of, the source carries the elevation points and the bands each frame reads, and the
 * plan sizes the frame grid. Weak on the two objects a caller holds in a store, so a route or a
 * source going out of scope takes what was resolved from it along. The signatures are bounded
 * by {@link CAMERA_TRACK_CAP}, the bound the pose tracks of one itinerary keep, so an afternoon
 * of nudging a shot holds as many sample sets as it holds tracks.
 */
const profileSamples = new WeakMap<
  RouteGeometry,
  WeakMap<ProfileSource, Map<string, ProfileSample[]>>
>();

/** The walk itself, which {@link resolveProfileSamples} memoizes. */
const walkProfileSamples = (
  plan: CameraPlan,
  itinerary: RouteGeometry,
  source: ProfileSource,
): ProfileSample[] => {
  refuseUnplannableRoute("resolveProfileSamples", itinerary);

  const fractions = resolveFrameProgressions(plan);
  // The flight's own length at each vertex, and the ground covered to reach it: the itinerary's
  // axis, which charges nothing for the jump between two lines.
  const cumulative = cumulativeMeters(itinerary.line);
  const ground = routeGroundMeters(itinerary, cumulative);
  const flightMeters = cumulative[cumulative.length - 1] ?? 0;

  // Precompute the cumulative-ascent prefix once so each frame reads the running D+
  // from the same index its elevation comes from, never recomputing the climb.
  const points = source.elevationPoints;
  const ascentPrefix = buildAscentPrefix(points);

  // Detect the categorized climbs once before the frame loop; each frame then
  // resolves its containing span with a cheap ordered scan, so the badge and the
  // "to summit" readout never re-walk the elevation series per frame.
  const climbs = detectClimbs(points);

  return fractions.map((fraction) => {
    const distanceKm =
      groundMetersAt(cumulative, ground, fraction * flightMeters) / METERS_PER_KILOMETER;
    const index = nearestRoutePointIndexAt(points, distanceKm);
    // The containment rule the bands are read by, so a segment's speed and name resolve under
    // the boundary handling the categories do.
    const span = stretchAt(source.segmentSpans, distanceKm);
    const climb = climbAt(climbs, distanceKm);

    return {
      // Elevation and ascent share the one resolved index so a frame's altitude and
      // its running climb are read from the same point; an itinerary with no elevation
      // points yields index -1, leaving both null.
      ascentM: index < 0 ? null : (ascentPrefix[index] ?? null),
      climbAvgGradePercent: climb?.avgGradePercent ?? null,
      climbCategory: climb?.category ?? null,
      climbEndKm: climb?.endKm ?? null,
      distanceKm,
      elevation: index < 0 ? null : (points[index]?.elevation ?? null),
      progress: fraction,
      segmentName: span?.name ?? null,
      slopeDeg: bandValueAt(source.slopeBands, distanceKm),
      speed: span?.speed ?? null,
      surface: bandValueAt(source.surfaceBands, distanceKm),
      waytype: bandValueAt(source.waytypeBands, distanceKm),
    };
  });
};
