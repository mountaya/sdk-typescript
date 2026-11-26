/**
 * The one scale a profile and everything laid over it agree on.
 *
 * The chart is drawn in a fixed **0..100 unit space** and stretched into whatever box the
 * caller gave it, with `viewBox="0 0 100 100"` and `preserveAspectRatio="none"`. That is not
 * a stylistic choice: it is what removes measurement from the problem entirely.
 *
 * The alternative is to read the rendered element's width and convert pixels to distances,
 * and it fails three ways at once. It needs a `ResizeObserver` and a layout pass before the
 * first correct frame. It puts every overlaid pin's position downstream of a measurement, so
 * a chart and its markers can disagree for a frame after a resize. And under a DOM
 * implementation that reports every element as zero-sized (which is every headless test
 * environment worth using), it renders an empty box, so the tests that were supposed to
 * catch the first two problems pass vacuously instead.
 *
 * With a unit space the browser does the user-space-to-pixel mapping, and the same numbers
 * these functions return are **also CSS percentages**: a marker at `profileX(d, total)` is
 * `left: ${x}%`, a cursor dot at `profileY(e, domain)` is `top: ${y}%`. Pins, bands and curve
 * align by construction rather than through a shared constant that can drift.
 */

import { convertSlope } from "../../units/rules/conversions.js";
import {
  altitudeBand,
  type ElevationPoint,
  type ElevationSeries,
  GRADE_WINDOW_METERS,
  gradeAt,
  type ProfileRange,
} from "./elevation.js";
import { type ElevationDomain, extentDomain } from "./scaleFrame.js";

// Declared in `scaleFrame.ts`, which an entry that frames a curve of its own reaches without the
// series this module draws, and published from here beside the projections that read them.
export {
  type DistanceTick,
  distanceTicks,
  type ElevationDomain,
} from "./scaleFrame.js";

/** The width and height of the unit space. Both axes, because it is stretched on both. */
export const PROFILE_VIEWBOX = 100;

/** Headroom above the highest sample, so a summit is not flush against the frame. */
export const PROFILE_TOP_INSET = 6;

/** Room below the lowest sample, so a valley floor reads as a floor rather than a crop. */
export const PROFILE_BOTTOM_INSET = 4;

/** The unit-space y of the lowest sample. */
export const PROFILE_BASELINE = PROFILE_VIEWBOX - PROFILE_BOTTOM_INSET;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** Rounds a unit-space coordinate to a precision finer than any screen can resolve. */
const unit = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * profileDomain chooses the elevation range a series is drawn against.
 *
 * Anchored on the itinerary's own minimum rather than on sea level, because the shape of the
 * climb is what a profile is read for and a zero-based axis flattens exactly the itineraries
 * people most want to see: a ridge traverse between 2,400 m and 2,600 m is a ridge, not a
 * flat line four fifths of the way up an empty chart. The absolute altitudes are stated in
 * the stat strip, where a number belongs.
 *
 * A window frames the stretch it holds: the lowest and the highest the curve stands between the
 * window's two ends, read at each end on the line between the two samples either side of it and
 * at every sample between them. So a window narrower than the gap between two samples frames the
 * line that crosses it. A window that holds the whole curve is no zoom and reads the series'
 * stated extent, as no window does. A window the samples do not reach reads that extent too, so
 * the frame keeps its scale with no curve in it.
 *
 * A series with no elevation gets a nominal domain rather than a degenerate one, so a caller
 * that draws the frame before the data arrives gets the frame it will keep.
 *
 * @param series The series to frame. Its `minElevation` and `maxElevation` are the stated extent.
 * @param range The window the chart is drawn in, in meters from the start of the itinerary, its
 *   two ends in either order. Omitted, the domain frames the whole series.
 * @returns The domain in meters above sea level, rounded outward at both ends and never narrower
 *   than the floor a flat itinerary is drawn against.
 */
export const profileDomain = (series: ElevationSeries, range?: ProfileRange): ElevationDomain => {
  const { maxElevation, minElevation } = windowedExtent(series, range);

  return extentDomain(minElevation, maxElevation);
};

/**
 * What a chart's elevation scale is anchored on: the itinerary's own extent, sea level, or the
 * stretch the window drawn holds.
 */
export type ProfileAnchor = "route" | "sea-level" | "window";

/**
 * anchoredDomain chooses the elevation range a chart is drawn against, by what its scale is
 * anchored on.
 *
 * `route` frames the whole itinerary whatever the window, so a zoomed curve keeps the height it
 * had. `window` frames the stretch the window holds, as {@link profileDomain} reads a window, so
 * zooming into a section rescales to its own relief. `sea-level` moves only the floor, to zero:
 * the ceiling stays the one the itinerary's own extent was rounded to, so a sea-level scale is the
 * itinerary's scale extended downward rather than a second rounding rule.
 *
 * @param series The series the chart draws.
 * @param anchor What the scale is anchored on.
 * @param range The window drawn, its two ends in either order. Read only where the scale is
 *   anchored on it, and the whole itinerary where omitted.
 * @returns The domain in meters above sea level.
 */
export const anchoredDomain = (
  series: ElevationSeries,
  anchor: ProfileAnchor,
  range?: ProfileRange,
): ElevationDomain => {
  if (anchor === "sea-level") {
    return { max: profileDomain(series).max, min: 0 };
  }

  return anchor === "window" ? profileDomain(series, range) : profileDomain(series);
};

/**
 * domainTicks answers the elevations a chart's scale is labelled at, low to high: the domain's
 * floor, its middle and its ceiling.
 *
 * Three, because that is what a short plot holds without its labels touching, and enough to read
 * a curve against: the two bounds, and the halfway mark that says whether a climb is in the top
 * or the bottom half of its range. They need no rounded lattice the way the distance axis does,
 * because they are not a scale of chosen intervals: each states one of the frame's own bounds, so
 * an unround figure is the honest reading of a summit, and rounding it would move the frame.
 */
export const domainTicks = (domain: ElevationDomain): readonly [number, number, number] => [
  domain.min,
  (domain.min + domain.max) / 2,
  domain.max,
];

/**
 * windowedExtent reads a series' elevation range over the window a chart is drawn in.
 *
 * With no window the series' own stated extent is returned untouched, so the unwindowed path
 * costs nothing and cannot round differently from what `buildElevationSeries` recorded. A window
 * that holds the whole curve is no zoom, and reads that same extent: the samples are thinned and
 * the stated extent is not, so the two would otherwise frame one itinerary two ways.
 *
 * Any other window reads the band of the stretch it holds, at its own two ends and at the
 * samples between them, so a window narrower than the gap between two samples frames the line
 * that crosses it.
 */
const windowedExtent = (
  series: ElevationSeries,
  range: ProfileRange | undefined,
): Pick<ElevationSeries, "maxElevation" | "minElevation"> => {
  const whole = { maxElevation: series.maxElevation, minElevation: series.minElevation };
  if (range === undefined) {
    return whole;
  }

  const from = Math.min(range.from, range.to);
  const to = Math.max(range.from, range.to);
  const first = series.points[0];
  const last = series.points.at(-1);
  if (
    first === undefined ||
    last === undefined ||
    (from <= first.distance && to >= last.distance)
  ) {
    return whole;
  }

  // A window the samples do not reach holds none of the curve. Falling back to the whole
  // itinerary's extent draws the right frame with no curve in it, where a null extent would
  // swap in the nominal domain and rescale the chart mid-drag.
  const band = altitudeBand(series.points, from, to);

  return band === null ? whole : { maxElevation: band.max, minElevation: band.min };
};

/**
 * rangeOf resolves the window a projection is measured against.
 *
 * An omitted range is the whole itinerary, which is why `totalDistance` is still the parameter
 * every projection takes: the default window's end IS the itinerary's length, so a call site
 * that never zooms states no window.
 */
const rangeOf = (totalDistance: number, range: ProfileRange | undefined): ProfileRange =>
  range === undefined
    ? { from: 0, to: totalDistance }
    : { from: Math.min(range.from, range.to), to: Math.max(range.from, range.to) };

/**
 * projectX maps a distance into the unit space WITHOUT clamping it to the frame.
 *
 * Internal, and used only by the path builders. A curve zoomed into a window needs the sample
 * just outside each end to be projected honestly (off-frame, where the `<svg>` clips it), so
 * the line enters and leaves the frame at the slope the terrain actually has. Clamping those
 * two samples instead would stand them upright against the edges and draw a wall at each end
 * of every zoomed chart.
 */
const projectX = (meters: number, range: ProfileRange): number => {
  const span = range.to - range.from;

  return span > 0 ? unit(((meters - range.from) / span) * PROFILE_VIEWBOX) : 0;
};

/**
 * profileX maps a distance along the itinerary to the unit space, and to a CSS percentage.
 *
 * A zero-length itinerary collapses to the origin rather than dividing by zero.
 *
 * `range` narrows the frame to a stretch of the itinerary: the window's start becomes 0 and its
 * end becomes 100, which is the whole of what zooming a profile is. It is an optional trailing
 * parameter rather than a replacement for `totalDistance` because an omitted window IS the
 * whole itinerary, so a call that never zooms states no window, and the two paths cannot drift.
 *
 * The result stays clamped to the frame in both cases, so a pin placed outside the window
 * lands on the edge rather than off it. A caller that wants it truly gone filters the pin out;
 * a mark hidden by clipping would still be in the tab order.
 */
export const profileX = (meters: number, totalDistance: number, range?: ProfileRange): number => {
  const span = rangeOf(totalDistance, range);

  return span.to > span.from
    ? unit(clamp01((meters - span.from) / (span.to - span.from)) * PROFILE_VIEWBOX)
    : 0;
};

/**
 * profileY maps an elevation to the unit space, inverted, and to a CSS percentage.
 *
 * A domain with no span centres its samples instead of pinning them to the floor, so a
 * hand-built degenerate domain draws a line through the middle rather than along the edge.
 */
export const profileY = (elevation: number, domain: ElevationDomain): number => {
  const span = domain.max - domain.min;
  const fraction = span > 0 ? clamp01((elevation - domain.min) / span) : 0.5;

  return unit(PROFILE_TOP_INSET + (1 - fraction) * (PROFILE_BASELINE - PROFILE_TOP_INSET));
};

/**
 * drawn narrows a series to the samples a windowed curve has to draw.
 *
 * The window's own samples, plus the one immediately outside each end. Those two straddling
 * samples are what make the line enter and leave the frame at the terrain's real slope: the
 * `<svg>` clips whatever runs past its viewport, so drawing them costs nothing and omitting
 * them would cut the curve off vertically at both edges.
 *
 * With no window the array passes through by identity, so nothing that never zooms pays for
 * a copy.
 */
const drawn = (
  points: readonly ElevationPoint[],
  range: ProfileRange | undefined,
): readonly ElevationPoint[] => {
  if (range === undefined) {
    return points;
  }

  const from = Math.min(range.from, range.to);
  const to = Math.max(range.from, range.to);
  let first = points.findIndex((point) => point.distance >= from);
  if (first === -1) {
    return [];
  }

  let last = points.length - 1;
  while (last > first && (points[last]?.distance ?? 0) > to) {
    last -= 1;
  }

  // One straddling sample on each side, where there is one.
  first = Math.max(0, first - 1);
  last = Math.min(points.length - 1, last + 1);

  return points.slice(first, last + 1);
};

/**
 * profilePolyline renders a series as the `points` attribute of an SVG `<polyline>`.
 *
 * `range` draws only the stretch a zoomed chart shows. It projects through the unclamped
 * mapping so the curve runs off-frame at both ends and the `<svg>` clips it, rather than
 * standing every off-window sample upright against the edge.
 */
export const profilePolyline = (
  points: readonly ElevationPoint[],
  totalDistance: number,
  domain: ElevationDomain,
  range?: ProfileRange,
): string => {
  const span = rangeOf(totalDistance, range);

  return drawn(points, range)
    .map((point) => `${projectX(point.distance, span)},${profileY(point.elevation, domain)}`)
    .join(" ");
};

/** A stretch of the itinerary, drawn in a colour of its own. */
export interface CurveColor {
  /** Meters from the start of the itinerary. */
  readonly from: number;
  /** Meters from the start of the itinerary. */
  readonly to: number;
  /** Any CSS colour, painted as given. This is data, not a theme token. */
  readonly color: string;
}

/** One stop of the gradient a multi-coloured curve is painted with. */
export interface CurveStop {
  /** A 0..1 fraction of the itinerary, which is what an SVG `<stop offset>` takes. */
  readonly offset: number;
  /**
   * The caller's colour for the stretch, or null where the caller coloured nothing.
   *
   * Null rather than a colour of this module's choosing, because a stretch nobody coloured is
   * painted with the renderer's own accent, and a theme token is the renderer's to name: this
   * entry renders nothing. `@mountaya/elements-react` paints null with `var(--mtya-accent)`, so
   * an uncoloured stretch follows the theme it would have followed with no colours at all.
   */
  readonly color: string | null;
}

/**
 * A stretch of the itinerary the caller has classified: a colour, and the word it reads as.
 *
 * The label is what a tooltip's dot says. Deliberately untyped as to meaning, exactly like the
 * band strip: surface, way type, technicality, avalanche exposure, a sponsor's sectors. This
 * module paints `from` to `to` in `color` and hands the word back, and never learns the
 * taxonomy. A vocabulary baked in here would be Mountaya's imposed on every consumer, and
 * would need a release to extend.
 */
export interface ProfileClass extends CurveColor {
  readonly label: string;
}

/**
 * curveSpans normalizes stretches into distance order with no overlap.
 *
 * {@link curveStops} reads it, and so does the lookup, so the rule (where two stretches would
 * share ground, the EARLIER one keeps it) is stated once for the gradient and the tooltip. A
 * tooltip that resolved overlap the other way would name a colour the curve is not painted in,
 * which is a disagreement no type can catch.
 *
 * Generic, so a classified span keeps its label through the pass, and a table's row its own
 * members. A stretch given backwards is read in order, and one of no length is left out.
 */
export const curveSpans = <T extends ProfileRange>(stretches: readonly T[]): T[] => {
  const ordered = stretches
    .map((entry) => ({
      ...entry,
      from: Math.min(entry.from, entry.to),
      to: Math.max(entry.from, entry.to),
    }))
    .filter((span) => span.to > span.from)
    .sort((a, b) => a.from - b.from);

  const resolved: T[] = [];
  let cursor = Number.NEGATIVE_INFINITY;
  for (const span of ordered) {
    const from = Math.max(span.from, cursor);
    if (span.to <= from) {
      continue;
    }

    resolved.push({ ...span, from });
    cursor = span.to;
  }

  return resolved;
};

/**
 * classAt finds the stretch a distance falls in, or `null` where none does.
 *
 * Half-open at the top, so a distance exactly on a boundary reads as the stretch that starts
 * there rather than the one that ends there, the same way a cursor moving forward reads it.
 * Where no stretch starts on a boundary, the one that ends there keeps it: its own last meter
 * before a gap, and the last meter of the itinerary.
 *
 * The one reading of a distance against stretches: the word a hover card names, the colour it
 * shows and the leg a cursor lights on a map are each this answer, so two of them can never name
 * two neighbours at the meter they share. Read through {@link curveSpans}, so an overlap is
 * resolved as the curve is painted and a stretch of no length is never the answer.
 *
 * @param classes The stretches, in any order.
 * @param distance Meters from the start of the itinerary.
 * @returns The stretch, as {@link curveSpans} states it, or `null` in a gap, before the first
 *   stretch and past the last.
 */
export const classAt = <T extends ProfileRange>(
  classes: readonly T[],
  distance: number,
): T | null => {
  // The stretch that ends exactly here, kept for the case that none starts here.
  let ending: T | null = null;
  for (const span of curveSpans(classes)) {
    if (distance >= span.from && distance < span.to) {
      return span;
    }

    if (distance === span.to) {
      ending = span;
    }
  }

  // The final meter of a stretch nothing follows is not a gap: a cursor at the very end of the
  // itinerary still stands on the last stretch, and reading `null` there would blank the
  // tooltip at exactly one position.
  return ending;
};

/**
 * One bucket of the slope ramp: everything from `grade` up to the next stop, painted in
 * `color`.
 *
 * `key` rather than a label, because a label is a word and words belong to the renderer:
 * this entry point ships no strings runtime and must not grow one. `@mountaya/elements-react`
 * maps the key onto its own translatable table.
 */
export interface SlopeColorStop {
  /** Degrees. Signed, so a descent bucket is negative. */
  readonly grade: number;
  readonly color: string;
  readonly key: string;
}

/**
 * The default slope ramp: steep descent, descent, flat, ascent, steep ascent.
 *
 * Five buckets rather than a continuous gradient, because a reader compares a stretch against
 * a category and not against a hue. The boundaries are in degrees (roughly ±3° for the flat
 * band and ±10° for steep), which are the angles a walker feels the difference at, and the
 * colours run green through orange in the direction difficulty runs.
 */
export const SLOPE_COLOR_STOPS: readonly SlopeColorStop[] = [
  { color: "#e8590c", grade: Number.NEGATIVE_INFINITY, key: "steepDescent" },
  { color: "#f59f00", grade: -10, key: "descent" },
  { color: "#2f9e44", grade: -3, key: "flat" },
  { color: "#f59f00", grade: 3, key: "ascent" },
  { color: "#e8590c", grade: 10, key: "steepAscent" },
];

/**
 * bucketFor resolves which ramp stop a grade falls in.
 *
 * The last stop whose threshold the grade has reached, so the table reads top to bottom the
 * way it is written and a stop added in the middle needs no other edit.
 */
const bucketFor = (
  stops: readonly SlopeColorStop[],
  degrees: number,
): SlopeColorStop | undefined => {
  let found: SlopeColorStop | undefined;
  for (const stop of stops) {
    if (degrees >= stop.grade) {
      found = stop;
    }
  }

  return found ?? stops[0];
};

/**
 * stretchGrade reads the slope of the stretch that ends at a sample, in degrees.
 *
 * Where the sample before it stands at least {@link GRADE_WINDOW_METERS} back, the stretch is
 * one straight line and its slope is its own. That is most long itineraries:
 * `buildElevationSeries` thins to five hundred samples, so a 170 km course carries one every
 * 340 m, and the window `gradeAt` centres on a sample would straddle the stretch before it and
 * the one after, and paint a climb that tops out there as level ground.
 *
 * Where the samples are denser the window is the reading, for the reason it exists: two noisy
 * samples a few meters apart are no cliff.
 *
 * The first sample ends no stretch, so it reads the one it starts.
 */
const stretchGrade = (points: readonly ElevationPoint[], index: number): number | null => {
  const start = points[Math.max(0, index - 1)];
  const end = points[Math.max(1, index)];
  const point = points[index];
  if (start === undefined || end === undefined || point === undefined) {
    return null;
  }

  const run = end.distance - start.distance;

  return run >= GRADE_WINDOW_METERS
    ? convertSlope((end.elevation - start.elevation) / run, "ratio", "degrees")
    : gradeAt(points, point.distance);
};

/**
 * slopeColors buckets an itinerary's own steepness into coloured, labelled stretches.
 *
 * Grade is read with `gradeAt` where the sampling supports it, so a bucket boundary is a real
 * change in the terrain rather than a change between two adjacent DEM samples, and is the
 * sample interval's own where it does not: see {@link stretchGrade}. Adjacent samples in the
 * same bucket coalesce into one stretch, which is what keeps the gradient a handful of stops
 * rather than one per sample: a five-hundred-sample itinerary would otherwise mount a
 * thousand-stop gradient and repaint it on every hover.
 *
 * The result is a {@link ProfileClass} list, which is the same shape a caller's own
 * classification takes: one colouring pipeline, whether the stretches were computed or stated.
 *
 * @param points The series' samples, ascending by distance.
 * @param stops The ramp's buckets, ascending by grade.
 * @default stops {@link SLOPE_COLOR_STOPS}
 */
export const slopeColors = (
  points: readonly ElevationPoint[],
  stops: readonly SlopeColorStop[] = SLOPE_COLOR_STOPS,
): ProfileClass[] => {
  if (points.length < 2 || stops.length === 0) {
    return [];
  }

  const spans: ProfileClass[] = [];
  for (const [index, point] of points.entries()) {
    const grade = stretchGrade(points, index);
    if (grade === null) {
      continue;
    }

    const bucket = bucketFor(stops, grade);
    if (bucket === undefined) {
      continue;
    }

    const open = spans.at(-1);
    if (open !== undefined && open.label === bucket.key) {
      spans[spans.length - 1] = { ...open, to: point.distance };
      continue;
    }

    spans.push({
      color: bucket.color,
      // Butted against the stretch before it, so the ramp has no unpainted seams.
      from: open?.to ?? point.distance,
      label: bucket.key,
      to: point.distance,
    });
  }

  return spans.filter((span) => span.to > span.from);
};

/**
 * curveStops turns coloured stretches of itinerary into the gradient that paints the curve.
 *
 * A gradient rather than one path per stretch, for two reasons that both come down to the
 * joins. Separate paths meet at a seam that antialiases into a hairline of background at
 * every boundary, and each one needs its own clip in a space the caller can resize; a single
 * path filled with a gradient has no boundary to seam. **Every colour change is a hard edge**
 * (two stops at the same offset), because these are stretches of itinerary, not a blend.
 *
 * Stretches are taken in distance order and cannot overlap: where two would, the earlier one
 * keeps the shared ground. Overlap is the one case a gradient genuinely cannot express (a
 * stop offset can only move forward), so it is resolved here, in the open, rather than
 * emitting stops that go backwards and render as a colour nobody asked for.
 *
 * Ground no stretch covers is emitted as stops whose `color` is null, which the renderer paints
 * with its own accent. The stops never name a colour the caller did not pass.
 *
 * @returns The stops in offset order, or nothing at all when no stretch survives, which is the
 * signal to paint the curve with the plain CSS fill and mount no gradient: the common case,
 * and free.
 */
export const curveStops = (
  colors: readonly CurveColor[],
  totalDistance: number,
  range?: ProfileRange,
): CurveStop[] => {
  const spans = curveSpans(colors);

  const stops: CurveStop[] = [];
  let cursor = 0;

  for (const span of spans) {
    // Clamped to the cursor rather than skipped: a stretch that starts inside the previous
    // one still paints the ground the previous one did not reach.
    const start = Math.max(profileX(span.from, totalDistance, range), cursor);
    const end = profileX(span.to, totalDistance, range);
    if (end <= start) {
      continue;
    }

    if (start > cursor) {
      stops.push({ color: null, offset: cursor }, { color: null, offset: start });
    }

    stops.push({ color: span.color, offset: start }, { color: span.color, offset: end });
    cursor = end;
  }

  if (stops.length === 0) {
    return [];
  }

  if (cursor < PROFILE_VIEWBOX) {
    stops.push({ color: null, offset: cursor }, { color: null, offset: PROFILE_VIEWBOX });
  }

  return (
    stops
      // Two stretches of the same colour meeting at a boundary emit that boundary twice, which
      // is a hard edge between a colour and itself: nothing to see, and two stops a renderer
      // cannot tell apart. Dropping the repeat is what makes (offset, colour) an identity, with
      // null a colour of its own. Offsets only ever move forward, so a repeat is always adjacent.
      .filter((stop, index) => {
        const previous = stops[index - 1];

        return (
          previous === undefined || previous.color !== stop.color || previous.offset !== stop.offset
        );
      })
      .map((stop) => ({ color: stop.color, offset: stop.offset / PROFILE_VIEWBOX }))
  );
};

/**
 * profileAreaPath renders a series as the filled region under its curve.
 *
 * Closed against the bottom of the viewBox rather than against the baseline, so the fill
 * reads as ground under the itinerary rather than as a band floating above the frame.
 */
export const profileAreaPath = (
  points: readonly ElevationPoint[],
  totalDistance: number,
  domain: ElevationDomain,
  range?: ProfileRange,
): string => {
  const span = rangeOf(totalDistance, range);
  const visible = drawn(points, range);
  const first = visible[0];
  const last = visible.at(-1);
  if (first === undefined || last === undefined) {
    return "";
  }

  const body = visible
    .map((point) => `L${projectX(point.distance, span)},${profileY(point.elevation, domain)}`)
    .join("");

  return `M${projectX(first.distance, span)},${PROFILE_VIEWBOX}${body}L${projectX(
    last.distance,
    span,
  )},${PROFILE_VIEWBOX}Z`;
};
