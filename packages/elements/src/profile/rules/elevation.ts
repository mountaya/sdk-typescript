/**
 * Turning GeoJSON into a curve of meters-along against meters-up.
 *
 * Elevation is the third coordinate of a position (`[lng, lat, elevation]`), so an itinerary
 * that carries one already carries its own profile, and reading it needs no request. That is
 * the whole premise of this module and of the element built on it: an elevation profile is a
 * projection of geometry a caller already holds, not a resource to fetch.
 *
 * Nothing here touches MapLibre. `@mountaya/elements-react` draws `<ItineraryProfile>` on
 * top of these functions with no map anywhere in the tree.
 */

import type { Feature, FeatureCollection, Geometry, LineString, Position } from "geojson";

import { haversineMeters, METERS_PER_DEGREE_MEAN_SPHERE } from "../../geo/rules/geodesy.js";
import { extractLines } from "../../geo/rules/geometry.js";
import { namesPlace, walkLine } from "../../geo/rules/lineWalk.js";
import { longitudeDelta, wrapLongitudePastRange } from "../../geo/rules/longitude.js";
import { convertSlope, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { nearestIndexAt } from "./axisLookup.js";

/** Every GeoJSON shape a profile accepts. */
export type ProfileInput = Feature | FeatureCollection | Geometry;

/**
 * One sample on the curve.
 *
 * The coordinate rides along with the measurements so a hover can place a map marker without
 * walking the geometry a second time, and `index` is the sample's position in the series it
 * came from, which is what a chart quantizes a pointer position down to.
 */
export interface ElevationPoint {
  /** Meters from the start of the itinerary, along the ground. */
  readonly distance: number;
  /** Meters above sea level. */
  readonly elevation: number;
  readonly lngLat: readonly [number, number];
  /** Position in the series. Stable for as long as the series is. */
  readonly index: number;
}

/**
 * An itinerary, read for its profile.
 *
 * `totalDistance` is the whole itinerary, whether or not it carried elevation, so a fully 2D
 * itinerary still states how long it is. `points` is only the part that had a third coordinate,
 * which is why the two can disagree and why `hasElevation` is worth asking separately.
 */
export interface ElevationSeries {
  readonly points: readonly ElevationPoint[];
  /** Meters, over every vertex walked, including ones that carried no elevation. */
  readonly totalDistance: number;
  readonly hasElevation: boolean;
  readonly minElevation: number | null;
  readonly maxElevation: number | null;
}

/**
 * A stretch of the itinerary, in meters from its start.
 *
 * Declared here rather than beside the projections that consume it, because a range is a fact
 * about an itinerary in the same category as an `ElevationPoint`, and because `scale.ts` already
 * imports this module, so declaring it there would make the pair a cycle.
 */
export interface ProfileRange {
  readonly from: number;
  readonly to: number;
}

/**
 * The narrowest window a chart is drawn over.
 *
 * A window of zero width divides by zero in every projection downstream, and a controlled
 * caller holding one in their own state has no way to see that they do: the chart simply
 * renders nothing. A floor is the only place that can be answered once.
 */
export const MIN_RANGE_SPAN_METERS = 100;

/** A marker projected onto the itinerary, at the distance the itinerary passes closest to it. */
export interface ProjectedMarker {
  readonly id: string;
  /** Meters from the start. */
  readonly distance: number;
}

/** A marker to project, given as a coordinate. */
export interface MarkerToProject {
  readonly id: string;
  readonly lngLat: readonly [number, number];
}

/**
 * How many samples a series is thinned to.
 *
 * A recorded track carries tens of thousands of vertices and a chart 800 pixels wide can
 * show a few hundred of them. Beyond that the extra points cost render time and change no
 * pixel, and the thinning is a uniform stride, so it changes the curve's resolution rather
 * than its shape.
 */
export const MAX_PROFILE_POINTS = 500;

/**
 * How close the itinerary must pass to a marker for that approach to count as a PASS.
 *
 * Tight, and tight on purpose: this is what separates one close pass from the next, so a
 * lollipop's junction is marked twice rather than smeared into one long approach. It is not
 * what decides whether a place belongs to the itinerary at all: {@link MARKER_BELONGING_METERS}
 * is.
 */
export const MARKER_PROXIMITY_METERS = 60;

/**
 * How far off the line a place may still be one of the itinerary's own.
 *
 * The two radii answer different questions, and one radius cannot answer both. On the Tour du
 * Mont-Blanc (a real, published itinerary), four of its seventeen aid stations sit 105 to 254
 * meters off the trail, because an aid station is a building in a village and the trail goes
 * past the village. Read at the tight radius alone, they are not "one pass or two", they are
 * *nothing*: no pin on the profile, no name under the axis, no row in the table, on every
 * surface, silently.
 *
 * So the tight radius decides how many passes, and this one decides belonging.
 * {@link resolveWaypoints} falls back to the single nearest point on the line for a place with no
 * pass, which is exactly where a reader looks for a hut beside the path. Two kilometers is well
 * past any plausible aid station and well short of a marker on the other side of the massif.
 */
export const MARKER_BELONGING_METERS = 2_000;

/**
 * The vertical movement a stretch must accumulate before it counts as climb or descent.
 *
 * Ascent summed straight from DEM-sampled coordinates is dominated by sampling noise: every
 * meter of error is counted once going up and once coming back down, so a flat road can
 * report hundreds of meters of climb. A hysteresis of a few meters removes almost all of it
 * at the cost of clipping the last few meters of each genuine climb, which is the better
 * trade in both directions.
 */
export const ELEVATION_NOISE_THRESHOLD_METERS = 5;

/**
 * The run over which a maximum grade is measured.
 *
 * A grade taken between two adjacent vertices is a ratio of two noisy numbers over a very
 * short run, and it reports absurd steepness on flat ground. Measuring over a fixed distance
 * makes the figure mean "the steepest hundred meters of this itinerary", which is a thing a
 * reader can act on.
 */
export const GRADE_WINDOW_METERS = 100;

/**
 * geometriesOf reduces any accepted input to the geometries inside it.
 *
 * `Feature` and `FeatureCollection` are unwrapped rather than rejected because both are what
 * a caller actually holds: an itinerary read from the API is a geometry, a track parsed from
 * a GPX file is usually a feature, and making one of them the caller's problem buys nothing.
 *
 * Exported within the package for `chainGeometry`, which concatenates a chain of these into the
 * one collection a profile walks. Not published: a caller wanting the lines wants
 * {@link profileLines}, which is the same walk carried through to coordinates.
 */
export const geometriesOf = (input: ProfileInput | null | undefined): Geometry[] => {
  if (!input) {
    return [];
  }

  if (input.type === "FeatureCollection") {
    return input.features.flatMap((feature) => (feature.geometry ? [feature.geometry] : []));
  }

  if (input.type === "Feature") {
    return input.geometry ? [input.geometry] : [];
  }

  return [input];
};

/**
 * profileLines returns every line in the input, in document order, as coordinate arrays.
 *
 * The lines are the ones {@link extractLines} answers for each geometry the input holds: a
 * `LineString` at any depth of a `GeometryCollection` and each line of a `MultiLineString`. An
 * itinerary stored as a `MultiLineString` is what most GPX-to-GeoJSON converters write for a
 * file of several tracks, and profiling it as empty would read as a blank chart.
 *
 * Anything that is no line is ignored, which is what lets a directions segment profile without
 * being unwrapped first: the `MultiPoint` of vias beside its routed line is no part of the
 * itinerary's shape.
 *
 * @param input The itinerary's geometry, or nothing.
 * @returns The lines, each one the input's own array and not a copy: it is typed `readonly`
 * because a position pushed onto it would be pushed onto the itinerary that was profiled. A
 * caller that edits a line copies it first.
 */
export const profileLines = (input: ProfileInput | null | undefined): (readonly Position[])[] => {
  const lines: (readonly Position[])[] = [];
  for (const geometry of geometriesOf(input)) {
    for (const line of extractLines(geometry)) {
      lines.push(line.coordinates);
    }
  }

  return lines;
};

// Published from here, where a profile's distances are, and declared in `geo/rules/geodesy.ts`
// beside the radius it measures with, so an entry that measures without profiling reaches it
// without this module.
export { haversineMeters } from "../../geo/rules/geodesy.js";

/**
 * downsampleElevation thins a series to at most `maxPoints` with a uniform stride.
 *
 * The last sample is appended explicitly rather than left to the stride, so the curve always
 * reaches the itinerary's true end distance: a profile that stops 200 m short of the summit is
 * wrong in exactly the place a reader is looking.
 *
 * Slot `k` of the others keeps the sample nearest `k × (count − 1) / (maxPoints − 1)`, and of two
 * equally near, the later: a slot standing halfway between two samples keeps the second. The
 * position is computed in whole numbers, so a half is a half: 504 samples thinned to 499 put slot
 * 249 at exactly 251.5, and it keeps sample 252.
 *
 * A cap under two keeps every sample, as `Infinity` does: a curve needs both its ends, so there is
 * no thinner series that still draws the itinerary. A cap that is no whole number is read as the
 * whole number under it, and one that is no number keeps every sample.
 *
 * @param points The series' samples, ascending by distance.
 * @param maxPoints The most samples to keep.
 * @returns A new list of samples, each re-indexed to its place in it.
 */
export const downsampleElevation = (
  points: readonly ElevationPoint[],
  maxPoints: number,
): ElevationPoint[] => {
  const ceiling = Math.floor(maxPoints);
  if (!(ceiling >= 2) || points.length <= ceiling) {
    return points.map((point, index) => ({ ...point, index }));
  }

  // The nearest whole index to `slot × last / slots`, a half up, is
  // floor((2 × slot × last + slots) / (2 × slots)). Every term is a whole number well under
  // 2^53, so the remainder is exact and the quotient is the floor itself: a stride in floating
  // point reads 249 × 503 / 498, which is 251.5, as 251.49999999999997 and keeps the earlier one.
  const last = points.length - 1;
  const slots = ceiling - 1;
  const denominator = 2 * slots;
  const sampled: ElevationPoint[] = [];
  for (let slot = 0; slot < slots; slot += 1) {
    const numerator = 2 * slot * last + slots;
    const point = points[(numerator - (numerator % denominator)) / denominator];
    if (point) {
      sampled.push({ ...point, index: sampled.length });
    }
  }

  const lastPoint = points[last];
  if (lastPoint) {
    sampled.push({ ...lastPoint, index: sampled.length });
  }

  return sampled;
};

/**
 * buildElevationSeries walks every line in the input and reads its third coordinate.
 *
 * Lines are walked head-to-tail in document order and concatenated onto one distance axis,
 * so an itinerary stored as several segments profiles as one curve. **The jump between two lines
 * contributes no distance**: the gap between where one segment ends and the next begins is
 * a seam in the storage, not ground anyone covers.
 *
 * A vertex without a third coordinate advances the distance but emits no sample, so a
 * partially 3D itinerary bridges its gap with a straight line rather than breaking in two: a
 * hole in the DEM is not a hole in the itinerary. A fully 2D itinerary emits no samples at all and
 * still reports its length, which is what lets a caller state the distance beside an empty
 * chart instead of an empty panel.
 *
 * A vertex that names no place, one whose longitude or latitude is missing or no finite number,
 * emits no sample and charges no distance: the line is measured across it, from the last vertex
 * that names a place to the next ({@link walkLine}). Read on, it would turn every later
 * distance, and the total, into `NaN`.
 *
 * **Memoized on the input's identity**, because the same geometry is profiled by more than one
 * surface at a time: an elevation chart, a segment table's sparkline column and a waypoint
 * table all read the same itinerary, each through its own `useMemo`, and a `useMemo` is per
 * component, so three components holding the same object would walk it three times. The walk
 * is a haversine per vertex over a recorded track of tens of thousands of them, so the third
 * walk costs as much as the first.
 *
 * **The input is read as a value that does not change under its identity**, with one exception
 * the memo sees for itself: a geometry that gains or loses a vertex or a line in place, as a
 * live recording does, is walked again. A position rewritten in place is not seen, because
 * comparing positions is the walk the memo exists to skip, so a caller that edits one hands a
 * new object.
 *
 * Safe to share because {@link ElevationSeries} is readonly at every level, which is what makes
 * one result answerable to several callers rather than something each of them can edit under
 * the others.
 *
 * @param input The itinerary's geometry, or nothing, which reads as an itinerary of no length.
 * @param maxPoints The most samples the series keeps ({@link downsampleElevation}).
 * @default maxPoints {@link MAX_PROFILE_POINTS}
 */
export const buildElevationSeries = (
  input: ProfileInput | null | undefined,
  maxPoints: number = MAX_PROFILE_POINTS,
): ElevationSeries => {
  const lines = profileLines(input);
  if (!input) {
    return walkElevationSeries(lines, maxPoints);
  }

  const shape = lines.map((coordinates) => coordinates.length).join(",");
  const byMaxPoints = elevationSeries.get(input);
  const memoized = byMaxPoints?.get(maxPoints);
  if (memoized !== undefined && memoized.shape === shape) {
    return memoized.series;
  }

  const series = walkElevationSeries(lines, maxPoints);

  if (byMaxPoints === undefined) {
    elevationSeries.set(input, new Map([[maxPoints, { series, shape }]]));
  } else {
    byMaxPoints.set(maxPoints, { series, shape });
  }

  return series;
};

/** A memoized series, with what its geometry held when it was walked. */
interface MemoizedSeries {
  readonly series: ElevationSeries;
  /** How many positions each line held, in order: what an append or a removal in place changes. */
  readonly shape: string;
}

/**
 * Series by the geometry they were read from, then by the sample cap.
 *
 * Weak on the geometry, which is the object a caller holds (a query cache entry, a store
 * field), so an itinerary that goes out of scope takes its series with it. The inner map is
 * keyed by `maxPoints` because it changes the result: a caller thinning to a sparkline's width
 * and one drawing a full chart ask the same question of the same geometry and must not receive
 * each other's answer.
 */
const elevationSeries = new WeakMap<ProfileInput, Map<number, MemoizedSeries>>();

/** The walk itself, which {@link buildElevationSeries} memoizes. */
const walkElevationSeries = (
  lines: readonly (readonly Position[])[],
  maxPoints: number,
): ElevationSeries => {
  const raw: ElevationPoint[] = [];
  let distance = 0;
  let minElevation: number | null = null;
  let maxElevation: number | null = null;

  for (const coordinates of lines) {
    distance = walkLine(coordinates, distance, haversineMeters, (at, vertex) => {
      const elevation = vertex?.[2];
      if (vertex === null || elevation === undefined || !Number.isFinite(elevation)) {
        return;
      }

      const [lng = 0, lat = 0] = vertex;
      raw.push({ distance: at, elevation, index: raw.length, lngLat: [lng, lat] });
      minElevation = minElevation === null ? elevation : Math.min(minElevation, elevation);
      maxElevation = maxElevation === null ? elevation : Math.max(maxElevation, elevation);
    });
  }

  return {
    hasElevation: raw.length > 0,
    maxElevation,
    minElevation,
    points: downsampleElevation(raw, maxPoints),
    totalDistance: distance,
  };
};

/**
 * profileLength measures what {@link buildElevationSeries} would walk, and nothing else.
 *
 * The rule it has to reproduce exactly is the one the series keeps: distance accumulates WITHIN
 * each line, and the jump from one line's end to the next line's start costs nothing. That is
 * what lets an itinerary stored as twelve legs profile as one curve, and it is also what makes
 * a leg's span on that curve computable from the leg's own geometry alone.
 *
 * Separate from the series because the two answer different questions: the series needs a
 * running distance per vertex, this needs one total. `elevation.test.ts` pins them equal over
 * every input shape, which is the only thing standing between them and a silent drift that
 * would slide every sparkline highlight off the curve it is drawn over.
 *
 * A vertex with no elevation still advances the distance, exactly as it does in the series, and
 * a vertex that names no place is measured across, as the series measures across it.
 *
 * @returns The length in meters, 0 for an input with no line.
 */
export const profileLength = (input: ProfileInput | null | undefined): number => {
  let distance = 0;

  for (const coordinates of profileLines(input)) {
    distance = walkLine(coordinates, distance, haversineMeters);
  }

  return distance;
};

/** Reads the distance a sample stands at, for {@link nearestIndexAt}. */
const sampleDistance = (point: ElevationPoint): number => point.distance;

/**
 * nearestPointIndexAt binary-searches the series for the sample closest to a distance.
 *
 * `-1` for an empty series. Ties favour the lower index, so a scrub that lands exactly
 * between two samples resolves the same way every time rather than flickering between them.
 * A distance before the first or past the last sample clamps to that endpoint.
 */
export const nearestPointIndexAt = (points: readonly ElevationPoint[], distance: number): number =>
  nearestIndexAt(points, distance, sampleDistance);

/** activePointAt returns the sample nearest a distance, or null for an empty series. */
export const activePointAt = (
  points: readonly ElevationPoint[],
  distance: number,
): ElevationPoint | null => {
  const index = nearestPointIndexAt(points, distance);

  return index < 0 ? null : (points[index] ?? null);
};

/**
 * firstIndexAtOrPast binary-searches the series for the first sample at or past a distance.
 *
 * `points.length` where every sample stands before it.
 */
const firstIndexAtOrPast = (points: readonly ElevationPoint[], distance: number): number => {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((points[mid]?.distance ?? 0) < distance) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return low;
};

/** The two samples a distance stands between, and how far from the first to the second. */
interface SampleBracket {
  readonly before: ElevationPoint;
  readonly after: ElevationPoint;
  /** From 0 at `before` to 1 at `after`. Always 0 where the two are one sample. */
  readonly ratio: number;
}

/**
 * bracketAt finds the two samples either side of a distance.
 *
 * The curve between two samples is the straight line a chart draws between them, so a reading
 * at a distance is a reading on that line. A distance that is a sample's own answers that sample
 * twice, which keeps its figures exact instead of sending them through an interpolation that
 * returns them a digit off. Outside the samples the nearer end answers, the clamp
 * {@link nearestPointIndexAt} keeps.
 *
 * `null` for an empty series and for a distance that is not a number.
 */
const bracketAt = (points: readonly ElevationPoint[], distance: number): SampleBracket | null => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined || Number.isNaN(distance)) {
    return null;
  }

  if (distance <= first.distance) {
    return { after: first, before: first, ratio: 0 };
  }

  if (distance >= last.distance) {
    return { after: last, before: last, ratio: 0 };
  }

  const index = firstIndexAtOrPast(points, distance);
  const after = points[index];
  const before = points[index - 1];
  if (after === undefined || before === undefined) {
    return null;
  }

  if (after.distance === distance) {
    return { after, before: after, ratio: 0 };
  }

  const run = after.distance - before.distance;

  return { after, before, ratio: run > 0 ? (distance - before.distance) / run : 0 };
};

/**
 * elevationAt reads the curve's altitude at a distance, in meters above sea level.
 *
 * Read on the straight line between the two samples either side of the distance, which is the
 * line a chart draws: a pin placed by this reading sits on the curve, where the nearest sample's
 * altitude sets it above or below a curve thinned to a sample every few hundred meters. A
 * distance before the first or past the last sample reads that end's altitude.
 *
 * It is the reading `placeOnCurve` sets a pin by and a waypoint row states its altitude with, so
 * a binding that draws its own mark at a distance reads this to stand it at the same height.
 * {@link activePointAt} answers the nearest sample instead, which is what a scrub resolves to.
 *
 * @param points The series' samples, ascending by distance.
 * @param distance Meters from the start of the itinerary.
 * @returns The altitude, or `null` for an empty series and for a distance that is not a number.
 */
export const elevationAt = (points: readonly ElevationPoint[], distance: number): number | null => {
  const bracket = bracketAt(points, distance);

  return bracket === null
    ? null
    : bracket.before.elevation +
        (bracket.after.elevation - bracket.before.elevation) * bracket.ratio;
};

/**
 * positionAt reads where the curve stands on the ground at a distance, as `[lng, lat]`.
 *
 * The same line {@link elevationAt} reads, followed the short way round where two samples stand
 * either side of the antimeridian.
 */
const positionAt = (points: readonly ElevationPoint[], distance: number): Position | null => {
  const bracket = bracketAt(points, distance);
  if (bracket === null) {
    return null;
  }

  const [fromLng, fromLat] = bracket.before.lngLat;
  const [toLng, toLat] = bracket.after.lngLat;
  if (bracket.ratio === 0) {
    return [fromLng, fromLat];
  }

  return [
    wrapLongitudePastRange(fromLng + longitudeDelta(fromLng, toLng) * bracket.ratio),
    fromLat + (toLat - fromLat) * bracket.ratio,
  ];
};

/**
 * startIndexAt finds the sample a stretch that starts at a distance sets out from: the last one
 * standing at that distance, or -1 where none stands there and the start is read between two.
 *
 * The jump between two lines adds no distance, so where two lines meet the earlier line's last
 * sample and the later line's first stand at one distance, at two places and two altitudes. A
 * stretch that ends there is on the earlier line, which is the sample {@link bracketAt} answers,
 * and one that starts there is on the later line.
 */
const startIndexAt = (points: readonly ElevationPoint[], distance: number): number => {
  let index = firstIndexAtOrPast(points, distance);
  if (points[index]?.distance !== distance) {
    return -1;
  }

  while (points[index + 1]?.distance === distance) {
    index += 1;
  }

  return index;
};

/** startElevationAt reads the altitude a stretch that starts at a distance sets out from. */
const startElevationAt = (points: readonly ElevationPoint[], distance: number): number | null =>
  points[startIndexAt(points, distance)]?.elevation ?? elevationAt(points, distance);

/** The lowest and highest altitude of a stretch, in meters above sea level. */
interface AltitudeBand {
  readonly min: number;
  readonly max: number;
}

/**
 * altitudeBand reads the lowest and highest altitude the curve reaches between two distances.
 *
 * The samples the stretch holds and the curve read at its two ends, so a stretch shorter than the
 * gap between two samples still has a band: the one between its ends. Only the part of the
 * stretch the samples reach is read, and a stretch that lies wholly before the first sample or
 * past the last has no band. Where two lines meet at an end of the stretch, the band holds the
 * sample of the line the stretch is on and not the other's.
 *
 * Folded, never spread into `Math.min` and `Math.max`: a series built with no sample cap keeps
 * every fix of a long recording, more than a call takes arguments.
 *
 * @param points The series' samples, ascending by distance.
 * @param from Where the stretch starts, in meters from the start of the itinerary.
 * @param to Where the stretch ends. At or past `from`.
 * @returns The band, or `null` where the stretch holds none of the curve.
 */
export const altitudeBand = (
  points: readonly ElevationPoint[],
  from: number,
  to: number,
): AltitudeBand | null => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }

  const low = Math.max(from, first.distance);
  const high = Math.min(to, last.distance);
  const start = startElevationAt(points, low);
  const end = elevationAt(points, high);
  if (!(high >= low) || start === null || end === null) {
    return null;
  }

  // From the sample the stretch sets out from, or the first past its start, to the first
  // standing at its end: the samples before and after those at the two ends are another line's.
  const setsOutFrom = startIndexAt(points, low);
  const firstHeld = setsOutFrom < 0 ? firstIndexAtOrPast(points, low) : setsOutFrom;
  const lastHeld = firstIndexAtOrPast(points, high);

  let min = Math.min(start, end);
  let max = Math.max(start, end);
  for (let index = firstHeld; index <= lastHeld; index += 1) {
    const point = points[index];
    if (point === undefined || point.distance > high) {
      break;
    }

    min = Math.min(min, point.elevation);
    max = Math.max(max, point.elevation);
  }

  return { max, min };
};

/**
 * lineBetween cuts the stretch of itinerary between two distances out of a series.
 *
 * What a hovered leg is, as a geometry: the same samples the chart drew and the same span the
 * sparkline lights, so a leg emphasised on a map is the leg stated in the row beside it rather
 * than a second answer that usually agrees.
 *
 * Off the SERIES rather than off the leg's own `geojson`, and the difference matters on a
 * collapsed group: a run of legs is one row with one span and no geometry of its own, and a
 * caller reassembling its members' lines would have to know which members it collapsed.
 *
 * The line starts and ends where the stretch does, each end read on the curve between the two
 * samples either side of it, with the samples the stretch holds between them. So a leg shorter
 * than the gap between two samples is still a line, and a longer one is not cut short at the
 * last sample inside it. A stretch that runs past the samples stops at the first or the last.
 * Where two lines meet at an end of the stretch, the line starts on the later of the two and
 * ends on the earlier.
 *
 * @param points The series' samples, ascending by distance.
 * @param from Where the stretch starts, in meters from the start of the itinerary.
 * @param to Where the stretch ends, in meters from the start of the itinerary.
 * @returns The stretch as a `LineString`, or `null` where it holds no length of the curve: an
 * empty series, a span that is inverted or collapsed, or one that lies wholly outside the
 * samples.
 */
export const lineBetween = (
  points: readonly ElevationPoint[],
  from: number,
  to: number,
): LineString | null => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }

  const low = Math.max(from, first.distance);
  const high = Math.min(to, last.distance);
  const setsOutFrom = points[startIndexAt(points, low)]?.lngLat;
  const start =
    setsOutFrom === undefined ? positionAt(points, low) : [setsOutFrom[0], setsOutFrom[1]];
  const end = positionAt(points, high);
  if (!(high > low) || start === null || end === null) {
    return null;
  }

  const coordinates: Position[] = [start];
  for (let index = firstIndexAtOrPast(points, low); index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined || point.distance >= high) {
      break;
    }

    if (point.distance > low) {
      coordinates.push([point.lngLat[0], point.lngLat[1]]);
    }
  }

  coordinates.push(end);

  return { coordinates, type: "LineString" };
};

/** One leg of the walked lines: its two ends, and where it stands on the distance axis. */
interface WalkedLeg {
  readonly previous: Position;
  readonly current: Position;
  /** Meters from the start of the itinerary to the leg's first end. */
  readonly start: number;
  /** The leg's own length. */
  readonly meters: number;
}

/**
 * walkLegs lists every leg of every line on the distance axis {@link buildElevationSeries}
 * draws against.
 *
 * Distance accumulates within a line. The jump from one line's end to the next line's start
 * costs none and is no leg: nothing travels it, so nothing can be near it. A vertex that names
 * no place ({@link namesPlace}) ends no leg: the leg runs from the vertex before it that names
 * one to the next that does.
 */
const walkLegs = (lines: readonly (readonly Position[])[]): WalkedLeg[] => {
  const legs: WalkedLeg[] = [];
  let distance = 0;

  for (const coordinates of lines) {
    let previous: Position | null = null;
    for (const current of coordinates) {
      if (!namesPlace(current)) {
        continue;
      }

      if (previous !== null) {
        const meters = haversineMeters(previous, current);
        legs.push({ current, meters, previous, start: distance });
        distance += meters;
      }

      previous = current;
    }
  }

  return legs;
};

/** The closest approach of one leg to a marker: how near it came, and where along the itinerary. */
interface LegApproach {
  readonly distance: number;
  readonly meters: number;
}

/**
 * legApproach projects a marker onto one leg in a local east/north metric frame.
 *
 * The frame's origin is the leg's start, and longitude is scaled by `cos(latitude)` there so a
 * degree east and a degree north are the same number of meters, which makes the projection
 * ordinary plane geometry. The approximation is exact enough over a leg (tens of meters) and
 * wrong only at a scale no leg reaches.
 *
 * Each longitude is read as the short way from the leg's start, so a marker written a whole
 * turn from the line, or across the antimeridian from it, measures the meters it stands off it.
 */
const legApproach = (leg: WalkedLeg, marker: Position): LegApproach => {
  const [aLng = 0, aLat = 0] = leg.previous;
  const [bLng = 0, bLat = 0] = leg.current;
  const [wLng = 0, wLat = 0] = marker;

  const toMeters = METERS_PER_DEGREE_MEAN_SPHERE;
  const lngToMeters = Math.cos(aLat * DEGREES_TO_RADIANS) * toMeters;
  const dx = longitudeDelta(aLng, bLng) * lngToMeters;
  const dy = (bLat - aLat) * toMeters;
  const wx = longitudeDelta(aLng, wLng) * lngToMeters;
  const wy = (wLat - aLat) * toMeters;

  const lengthSq = dx * dx + dy * dy;
  // A zero-length leg has no direction to project along, so the foot is its start point.
  const t = lengthSq === 0 ? 0 : Math.min(1, Math.max(0, (wx * dx + wy * dy) / lengthSq));

  return {
    distance: leg.start + leg.meters * t,
    meters: Math.hypot(wx - dx * t, wy - dy * t),
  };
};

/** One close pass of the itinerary by a marker: where its nearest point is, and how far off. */
export interface MarkerPass extends ProjectedMarker {
  /** Meters between the marker and the itinerary at the pass's nearest point. */
  readonly meters: number;
}

/**
 * markerPasses finds each close pass of the itinerary by each marker, with how near it came.
 *
 * What {@link projectMarkers} publishes without the last figure. Within the package it is how
 * {@link resolveWaypoints} tells a place's nearest pass from an earlier, wider one.
 *
 * @param input The itinerary's geometry.
 * @param markers The markers to place.
 * @param proximityMeters How near the itinerary must pass for the approach to count.
 * @returns One entry per marker per pass, grouped by marker in the order given, each marker's
 * passes in itinerary order.
 */
export const markerPasses = (
  input: ProfileInput | null | undefined,
  markers: readonly MarkerToProject[],
  proximityMeters: number,
): MarkerPass[] => {
  if (markers.length === 0) {
    return [];
  }

  const legs = walkLegs(profileLines(input));
  const passes: MarkerPass[] = [];
  for (const marker of markers) {
    const coordinate: Position = [marker.lngLat[0], marker.lngLat[1]];
    // The nearest approach seen since the itinerary last came within range. A leg out of range
    // closes the open pass and emits it.
    let best: LegApproach | null = null;
    for (const leg of legs) {
      const approach = legApproach(leg, coordinate);
      if (approach.meters <= proximityMeters) {
        if (!best || approach.meters < best.meters) {
          best = approach;
        }

        continue;
      }

      if (best) {
        passes.push({ distance: best.distance, id: marker.id, meters: best.meters });
        best = null;
      }
    }

    // A pass still open when the itinerary ends emits its closest point too.
    if (best) {
      passes.push({ distance: best.distance, id: marker.id, meters: best.meters });
    }
  }

  return passes;
};

/**
 * projectMarkers places each marker on the distance axis wherever the itinerary passes near it.
 *
 * A marker can yield **several** projections, and that is the interesting case: each
 * contiguous run of near legs is one close pass, collapsed to its single nearest point, so an
 * itinerary that doubles back past a hut marks it once per pass rather than once per leg, and a
 * lollipop itinerary marks its junction twice, which is what a reader scrubbing the chart
 * expects to find. A marker the itinerary never approaches yields nothing.
 *
 * The lines are walked exactly as {@link buildElevationSeries} walks them, so a projection's
 * distance lands on the same axis the curve was drawn against: the jump between two lines adds
 * no distance, and a marker beside that jump is near no leg of it.
 *
 * @param input The itinerary's geometry.
 * @param markers The markers to place.
 * @param proximityMeters How near the itinerary must pass for the approach to count as a pass.
 * @default proximityMeters {@link MARKER_PROXIMITY_METERS}
 * @returns One projection per marker per pass, grouped by marker in the order given.
 */
export const projectMarkers = (
  input: ProfileInput | null | undefined,
  markers: readonly MarkerToProject[],
  proximityMeters: number = MARKER_PROXIMITY_METERS,
): ProjectedMarker[] =>
  markerPasses(input, markers, proximityMeters).map(({ distance, id }) => ({ distance, id }));

/**
 * gradeAt reports how steep the itinerary is at a distance, in degrees.
 *
 * Measured over a {@link GRADE_WINDOW_METERS} run centred on the point rather than between
 * the two samples either side of it, for the same reason {@link profileTotals} measures its
 * maximum that way: a ratio of two noisy elevations over a ten-meter run reports a cliff on
 * flat ground, and a readout that does that is worse than no readout.
 *
 * Each end of the run is read on the curve between the two samples either side of it, so the
 * run is the same width whatever the samples' spacing: a long itinerary thinned to a sample
 * every few hundred meters reads the slope of the line between a sample's neighbours. Near
 * either end of the itinerary the run is the part of the window the curve holds.
 *
 * Signed, so a descent reads negative.
 *
 * @param points The series' samples, ascending by distance.
 * @param distance Meters from the start of the itinerary.
 * @returns The grade, or `null` where the window holds no length of the curve: fewer than two
 * samples, or a distance further from the curve than half the window.
 */
export const gradeAt = (points: readonly ElevationPoint[], distance: number): number | null => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }

  const half = GRADE_WINDOW_METERS / 2;
  const from = Math.max(first.distance, distance - half);
  const to = Math.min(last.distance, distance + half);
  const start = elevationAt(points, from);
  const end = elevationAt(points, to);
  if (!(to > from) || start === null || end === null) {
    return null;
  }

  return convertSlope((end - start) / (to - from), "ratio", "degrees");
};

/** Itinerary figures, in meters and degrees. Every field nullable: a 2D itinerary has no ascent. */
export interface ProfileTotals {
  readonly distance: number | null;
  readonly ascent: number | null;
  readonly descent: number | null;
  readonly elevationMin: number | null;
  readonly elevationMax: number | null;
  /**
   * The steepest ascending grade over a {@link GRADE_WINDOW_METERS} run, in degrees.
   *
   * Never negative: a stretch on which no run ascends answers 0, as its ascent does.
   */
  readonly gradeMax: number | null;
}

/**
 * profileTotals derives an itinerary's figures from its series.
 *
 * **Treat ascent and descent as estimates.** They are accumulated through a
 * {@link ELEVATION_NOISE_THRESHOLD_METERS} hysteresis, which removes almost all of the
 * double-counting that raw DEM samples produce and, in exchange, clips up to that many meters
 * off the end of each genuine climb. An application holding server-computed metrics should
 * state those instead: the element takes them through its `totals` prop for exactly this
 * reason.
 */
export const profileTotals = (series: ElevationSeries): ProfileTotals => {
  const { points } = series;
  const first = points[0];
  if (first === undefined) {
    return {
      ascent: null,
      descent: null,
      distance: series.totalDistance,
      elevationMax: null,
      elevationMin: null,
      gradeMax: null,
    };
  }

  // The one hysteresis scan, read at its last sample: a total summed by a loop of its own
  // would be a second statement of the threshold a stretch's figures are differences of.
  const cumulative = cumulativeElevation(points);

  return {
    ascent: cumulative.ascent.at(-1) ?? 0,
    descent: cumulative.descent.at(-1) ?? 0,
    distance: series.totalDistance,
    elevationMax: series.maxElevation,
    elevationMin: series.minElevation,
    gradeMax: steepestGrade(points, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY),
  };
};

/**
 * curveCursor reads the curve's altitude at distances asked in ascending order.
 *
 * One pass over the samples for a whole scan, where {@link elevationAt} searches for each
 * reading: the cursor only moves forward, from `startIndex`. A distance before the sample it
 * stands on reads that sample's altitude.
 */
const curveCursor = (
  points: readonly ElevationPoint[],
  startIndex: number,
): ((distance: number) => number) => {
  let index = Math.max(0, startIndex);

  return (distance) => {
    while (index + 1 < points.length && (points[index + 1]?.distance ?? 0) <= distance) {
      index += 1;
    }

    const before = points[index];
    const after = points[index + 1];
    if (before === undefined) {
      return 0;
    }

    if (after === undefined || distance <= before.distance) {
      return before.elevation;
    }

    return (
      before.elevation +
      ((after.elevation - before.elevation) * (distance - before.distance)) /
        (after.distance - before.distance)
    );
  };
};

/**
 * steepestGrade finds the steepest ascending {@link GRADE_WINDOW_METERS} of a stretch, in
 * degrees.
 *
 * Every run measured is the window's full width, each end read on the curve between the two
 * samples either side of it, so two samples closer together than the noise they carry never set
 * the figure. The curve is straight between samples, so the steepest run starts or ends on one,
 * or at an end of the stretch: those are the runs measured, in two forward passes.
 *
 * A stretch shorter than the window is measured end to end, the one run it has. A stretch on
 * which no run ascends answers 0. Where two lines meet at an end of the stretch, a run that
 * starts or ends there reads the line the stretch is on, so the step between the two lines is
 * no part of it.
 *
 * @param points The series' samples, ascending by distance.
 * @param from Where the stretch starts, in meters from the start of the itinerary.
 * @param to Where the stretch ends. At or past `from`.
 * @returns The grade, or `null` where the stretch holds no length of the curve.
 */
const steepestGrade = (
  points: readonly ElevationPoint[],
  from: number,
  to: number,
): number | null => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }

  const low = Math.max(from, first.distance);
  const high = Math.min(to, last.distance);
  const lowest = startElevationAt(points, low);
  const highest = elevationAt(points, high);
  if (!(high > low) || lowest === null || highest === null) {
    return null;
  }

  const run = Math.min(high - low, GRADE_WINDOW_METERS);
  const inside = firstIndexAtOrPast(points, low);

  // The runs that start at the stretch's own start and at each sample. One that reaches the
  // stretch's end reads the end's own altitude: the cursor answers the last sample at a
  // distance, which is the later line's where two lines meet there.
  const cursor = curveCursor(points, inside - 1);
  const ahead = (distance: number): number => (distance >= high ? highest : cursor(distance));
  let rise = ahead(low + run) - lowest;
  for (let index = inside; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined || point.distance > high - run) {
      break;
    }

    if (point.distance > low) {
      rise = Math.max(rise, ahead(point.distance + run) - point.elevation);
    }
  }

  // The runs that end at each sample and at the stretch's own end.
  const behind = curveCursor(points, inside - 1);
  for (let index = inside; index < points.length; index += 1) {
    const point = points[index];
    if (point === undefined || point.distance >= high) {
      break;
    }

    if (point.distance >= low + run) {
      rise = Math.max(rise, point.elevation - behind(point.distance - run));
    }
  }

  rise = Math.max(rise, highest - behind(high - run));

  return Math.max(0, convertSlope(rise / run, "ratio", "degrees"));
};

/**
 * clampRange narrows a requested window to one that can be drawn.
 *
 * Ordered, held inside the itinerary, and never narrower than {@link MIN_RANGE_SPAN_METERS}. A
 * caller dragging a handle past its partner gets the two swapped rather than an inverted
 * window, and a caller who states a range in their own state gets back the one the chart will
 * actually use, which is what lets a controlled window and an uncontrolled one behave the
 * same.
 *
 * An itinerary shorter than the minimum is its own whole width: the floor exists to stop a window
 * collapsing, not to invent itinerary that is not there.
 *
 * An end that is `NaN` (an unparsed input, a cleared state) is read as the itinerary's own end on
 * that side, `from` as its start and `to` as its finish, and an infinite end is held to the
 * itinerary like any other. A `totalDistance` that is `NaN` is an itinerary of no length.
 */
export const clampRange = (range: ProfileRange, totalDistance: number): ProfileRange => {
  const span = Number.isNaN(totalDistance) ? 0 : Math.max(0, totalDistance);
  if (span === 0) {
    return { from: 0, to: 0 };
  }

  const start = Number.isNaN(range.from) ? 0 : range.from;
  const end = Number.isNaN(range.to) ? span : range.to;
  const low = Math.max(0, Math.min(start, end));
  const high = Math.min(span, Math.max(start, end));
  const minimum = Math.min(MIN_RANGE_SPAN_METERS, span);
  if (high - low >= minimum) {
    return { from: low, to: high };
  }

  // Widened from whichever end has room. Anchoring on `from` and pushing `to` out would walk
  // a window dragged to the very end of the itinerary back off it.
  const from = Math.min(low, span - minimum);

  return { from: Math.max(0, from), to: Math.max(0, from) + minimum };
};

/**
 * Meters climbed and meters dropped from the itinerary's start to each sample, index-aligned with
 * the series' own points.
 */
export interface CumulativeElevation {
  readonly ascent: readonly number[];
  readonly descent: readonly number[];
}

/**
 * cumulativeElevation runs the {@link ELEVATION_NOISE_THRESHOLD_METERS} hysteresis once and
 * records it at every sample. {@link profileTotals} states its last reading.
 *
 * **This is the reason a stretch is measured as a DIFFERENCE of two readings rather than by
 * running the accumulator over that stretch alone.** The
 * {@link ELEVATION_NOISE_THRESHOLD_METERS} hysteresis carries a reference elevation forward
 * across samples; restarting it at a boundary resets that reference, so every stretch would
 * clip up to the threshold off each of its ends and the parts would not sum to the whole. An
 * itinerary cut into seven sections would report less climb across the seven than the same
 * itinerary reports as one: a few hundred meters of disagreement between a table and the chart
 * beside it, with nothing anywhere throwing.
 *
 * One scan, and the parts add up by construction.
 */
export const cumulativeElevation = (points: readonly ElevationPoint[]): CumulativeElevation => {
  const ascent: number[] = [];
  const descent: number[] = [];
  const first = points[0];
  if (first === undefined) {
    return { ascent, descent };
  }

  let climbed = 0;
  let dropped = 0;
  let reference = first.elevation;
  for (const point of points) {
    const delta = point.elevation - reference;
    if (delta >= ELEVATION_NOISE_THRESHOLD_METERS) {
      climbed += delta;
      reference = point.elevation;
    } else if (delta <= -ELEVATION_NOISE_THRESHOLD_METERS) {
      dropped -= delta;
      reference = point.elevation;
    }

    ascent.push(climbed);
    descent.push(dropped);
  }

  return { ascent, descent };
};

/**
 * readCumulative interpolates a cumulative reading at a distance that falls between samples.
 *
 * Linear between the two neighbours rather than snapped to the nearer one: a boundary placed
 * a few meters from a sample would otherwise attribute that sample's whole step to one side
 * of it, and two adjacent stretches would disagree with their sum by exactly that step.
 */
const readCumulative = (
  points: readonly ElevationPoint[],
  totals: readonly number[],
  distance: number,
): number => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return 0;
  }

  if (distance <= first.distance) {
    return totals[0] ?? 0;
  }

  if (distance >= last.distance) {
    return totals.at(-1) ?? 0;
  }

  const after = firstIndexAtOrPast(points, distance);
  if (after <= 0 || after >= points.length) {
    return totals.at(-1) ?? 0;
  }

  const start = points[after - 1];
  const end = points[after];
  const low = totals[after - 1] ?? 0;
  const high = totals[after] ?? low;
  if (start === undefined || end === undefined) {
    return high;
  }

  const run = end.distance - start.distance;

  return run <= 0 ? high : low + ((high - low) * (distance - start.distance)) / run;
};

/**
 * rangeTotals states one stretch of itinerary, read off the cumulative scan.
 *
 * `distance` is the stretch's own length, not the itinerary's: a section states how long it is,
 * and a caller wanting the itinerary's total already has {@link profileTotals}. Everything else
 * describes the window: its own lowest and highest point, and its own steepest hundred
 * meters.
 *
 * Every figure is read at the stretch's own two ends, on the curve between the two samples
 * either side of each, so a stretch shorter than the gap between two samples states a band and
 * a grade beside its climb. A stretch the samples do not reach states neither.
 *
 * Over the whole itinerary it answers exactly what {@link profileTotals} answers, which is the
 * property that keeps the two from drifting.
 */
export const rangeTotals = (
  series: ElevationSeries,
  cumulative: CumulativeElevation,
  range: ProfileRange,
): ProfileTotals => {
  const { points } = series;
  const from = Math.min(range.from, range.to);
  const to = Math.max(range.from, range.to);

  if (points.length === 0) {
    return {
      ascent: null,
      descent: null,
      distance: to - from,
      elevationMax: null,
      elevationMin: null,
      gradeMax: null,
    };
  }

  const ascent =
    readCumulative(points, cumulative.ascent, to) - readCumulative(points, cumulative.ascent, from);
  const descent =
    readCumulative(points, cumulative.descent, to) -
    readCumulative(points, cumulative.descent, from);

  // Rounded away from a floating-point tail: a difference of two large accumulations lands a
  // few billionths below zero often enough that a section would state `-0 m` of climb.
  const nonNegative = (value: number): number => (Math.abs(value) < 1e-6 ? 0 : Math.max(0, value));

  const band = altitudeBand(points, from, to);

  return {
    ascent: nonNegative(ascent),
    descent: nonNegative(descent),
    distance: to - from,
    elevationMax: band?.max ?? null,
    elevationMin: band?.min ?? null,
    gradeMax: steepestGrade(points, from, to),
  };
};
