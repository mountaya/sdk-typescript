import type { ProfileSample } from "../../../camera/rules/profileSamples.js";
import { type ElevationDomain, extentDomain } from "../../../profile/rules/scaleFrame.js";
import type { NormalizedPoint, ProfileCurve } from "./types.js";

/**
 * What this module takes from the published profile maths, and what it does not.
 *
 * TAKEN: the elevation domain. `profileDomain` decides the range a curve is drawn
 * against: a floor under the span so a route that climbs four meters over ten
 * kilometers is not drawn as a mountain, and ends rounded outward proportionally, so an
 * alpine profile gets hundred-meter gridlines and a coastal one gets ten-meter ones.
 * That is a reading decision rather than a rendering one, and the studio's profile panel
 * draws against it too, so a route exported to video and the same route on screen are
 * the same shape.
 *
 * NOT TAKEN, and each for a reason that would not survive being taken:
 *
 * - `profileX` maps a distance along the route onto an axis that spans the route. This axis
 *   spans the flight's extent, from the route's start to where the flight ends, which for a
 *   director flight is part of the route: {@link alongFlight} places a sample on it. An axis
 *   over the whole route would end a partial flight short of the frame's edge, beside a
 *   readout that says nothing is left to go. (`profileX` also returns unit-space hundredths
 *   where these vertices are 0..1 fractions.)
 * - `profilePolyline` and `profileAreaPath` emit SVG: a `points` attribute and a path
 *   `d`. Nothing here draws SVG: the recorder composites onto a 2D canvas at the output
 *   frame's pixel size, and it paints a slope-banded fill per vertex rather than one
 *   path. Both also key on `profileX`, so they carry the axis mismatch above with them.
 * - The distance axis's tick derivation stays in `contract.ts`: the published maths
 *   exports none.
 */

/**
 * elevationDomainFor asks the published maths which elevation range a flight's curve is
 * drawn against, from the band its samples measured.
 *
 * `extentDomain` is the rule `profileDomain` frames a series by, read here on the two bounds
 * alone: these samples are not the elevation points a series holds. It returns a range strictly
 * wider than a point, whatever the bounds, which is what lets the normalization below divide
 * without a zero-span branch.
 */
const elevationDomainFor = (minElevation: number, maxElevation: number): ElevationDomain =>
  extentDomain(minElevation, maxElevation);

/**
 * emptyCurve builds the curve of a flight with no sample: no vertex, and no bound.
 *
 * The graph renderer reads the empty `points` and skips the curve, falling back to its readout
 * band alone, and the band reads the null bounds as no elevation range to show.
 *
 * Each call answers a curve of its own. `points` is an array a caller may write to, so one
 * shared curve would hand the next flight whatever a renderer appended to the last.
 *
 * @returns A curve of no vertex, with every bound and total null.
 */
const emptyCurve = (): ProfileCurve => ({
  hasMultipleSegments: false,
  highPointX: null,
  maxElevation: null,
  minElevation: null,
  points: [],
  totalAscentM: null,
  totalKm: null,
});

/**
 * alongFlight is where a sample sits on the overlay's x axis: its distance over the flight's
 * extent, 0 at the route's start and 1 where the flight ends.
 *
 * The extent is the curve's `totalKm`, the figure the remaining distance is read against and the
 * one the axis ticks are laid over. So the curve's vertices, the riding dot, the progress percent
 * and the distance left all describe one extent: on a director flight that ends before its route
 * does, the last frame reads a whole flight with nothing left to go, at the curve's right edge. A
 * flight over the whole route reads as its progress does.
 *
 * With no extent to divide by (no sample, or a flight that never leaves the route's start) it
 * answers the sample's own progress.
 *
 * A renderer a host writes places its own cursor with it, on the curve
 * {@link buildProfileCurve} answers: the curve's vertices are placed by this rule, so a cursor
 * placed by another stands beside the curve and not on it.
 *
 * @param sample The frame's sample, read for its distance and its progress.
 * @param totalKm The flight's extent in kilometers, the curve's `totalKm`, or null for none.
 * @returns The fraction of the axis, never clamped: a renderer holds it to the panel.
 *
 * @example
 * ```ts
 * import { alongFlight, type ProfileRenderer } from "@mountaya/elements/video";
 *
 * const cursor: ProfileRenderer = (ctx, sample, curve, dims) => {
 *   const along = Math.min(1, Math.max(0, alongFlight(sample, curve.totalKm)));
 *   const x = along * dims.width;
 *   ctx.fillRect(x - 1, dims.height - 40, 2, 40);
 * };
 * ```
 */
export const alongFlight = (
  sample: Pick<ProfileSample, "distanceKm" | "progress">,
  totalKm: number | null,
): number => (totalKm !== null && totalKm > 0 ? sample.distanceKm / totalKm : sample.progress);

/**
 * buildProfileCurve derives the static curve metadata from the per-frame samples
 * once, before the frame loop. The samples ARE the curve: they are ordered by the
 * flight's progress (and so by cumulative distance, which advances monotonically
 * with progress), so the i-th sample is the i-th curve vertex. It walks the samples
 * to find the elevation band [min, max], the summit (`highPointX`, the x of
 * the first maximum, where the graph's summit marker sits), the flight's total climb
 * (`totalAscentM`, the largest running ascent, so the D+ readout can show
 * done / total), and the set of distinct segment names, then normalizes each sample
 * into the unit square: x by {@link alongFlight}, y by where its
 * elevation sits in the drawn domain (0 at the domain's floor, 1 at its ceiling).
 *
 * The domain is the published one, not the measured band, and the difference is what a
 * viewer sees: a summit and a valley floor get the same breathing room from the frame
 * that the studio's profile panel gives them, and a flat route sits near the mid-line
 * because the padded domain surrounds its one elevation rather than collapsing onto it.
 * The band the readout states stays RAW (`minElevation` and `maxElevation` are the
 * numbers the route actually reached), because a readout is a measurement and the domain
 * is a drawing choice.
 *
 * Each vertex carries its sample's `slopeDeg` so the slope-banded area fill is derivable
 * statically. Samples with a null elevation contribute no vertex (a partial 2D
 * stretch leaves a gap the renderer bridges by drawing between the vertices it
 * has). With no elevation anywhere it returns emptyCurve. Pure and
 * allocation-light so the recorder and the live preview can each call it once for
 * an identical curve.
 */
export const buildProfileCurve = (samples: ProfileSample[]): ProfileCurve => {
  if (samples.length === 0) {
    return emptyCurve();
  }

  let minElevation = Number.POSITIVE_INFINITY;
  let maxElevation = Number.NEGATIVE_INFINITY;
  // The flight's distance extent: the largest sample distanceKm. The samples advance
  // monotonically with progress (and so with distance), so this is the last sample's
  // distance, but a max keeps it robust to any ordering. The renderers subtract a
  // frame's distance from it for the "TO GO" readout.
  let totalKm = 0;
  // The summit: the sample of the FIRST maximum elevation (first wins a tie, so a
  // plateau summit marks its leading edge), and the flight's total climb: the
  // largest running ascent any sample carries (the ascent is monotone, so this is
  // the final sample's, but a max keeps it ordering-robust).
  let summit: ProfileSample | null = null;
  let totalAscentM: number | null = null;
  const names = new Set<string>();

  for (const sample of samples) {
    if (sample.elevation !== null) {
      if (sample.elevation < minElevation) {
        minElevation = sample.elevation;
      }
      if (sample.elevation > maxElevation) {
        maxElevation = sample.elevation;
        summit = sample;
      }
    }

    if (sample.ascentM !== null && (totalAscentM === null || sample.ascentM > totalAscentM)) {
      totalAscentM = sample.ascentM;
    }

    if (sample.distanceKm > totalKm) {
      totalKm = sample.distanceKm;
    }

    if (sample.segmentName !== null) {
      names.add(sample.segmentName);
    }
  }

  const hasMultipleSegments = names.size > 1;

  // No sample carried an elevation: there is no curve to plot, only the readout
  // band. Preserve the multi-segment flag so the band still shows the segment name,
  // and the distance extent so the band's "TO GO" readout still resolves.
  if (!Number.isFinite(minElevation) || !Number.isFinite(maxElevation)) {
    return {
      hasMultipleSegments,
      highPointX: null,
      maxElevation: null,
      minElevation: null,
      points: [],
      totalAscentM,
      totalKm,
    };
  }

  const domain = elevationDomainFor(minElevation, maxElevation);
  const span = domain.max - domain.min;
  const points: NormalizedPoint[] = [];

  for (const sample of samples) {
    if (sample.elevation === null) {
      continue;
    }

    // The domain surrounds the measured band on both sides, so this stays inside [0, 1]
    // and the divisor is never zero, a flat route included: its single elevation
    // lands near the mid-line because the padding is applied evenly around it.
    const y = (sample.elevation - domain.min) / span;
    points.push({ slopeDeg: sample.slopeDeg, x: alongFlight(sample, totalKm), y });
  }

  return {
    hasMultipleSegments,
    // Placed once the walk is over: the extent it is read against is the walk's own result.
    highPointX: summit ? alongFlight(summit, totalKm) : null,
    maxElevation,
    minElevation,
    points,
    totalAscentM,
    totalKm,
  };
};
