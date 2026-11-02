import type { Position } from "geojson";

import {
  EARTH_RADIUS_METERS,
  longitudeDelta,
  wrapLongitudePastRange,
} from "@mountaya/elements/geo";
import { haversineMeters } from "@mountaya/elements/profile";
import { DEGREES_TO_RADIANS, RADIANS_TO_DEGREES } from "@mountaya/elements/units";

/**
 * lineLengthMeters sums the great-circle distance between successive [lng, lat]
 * pairs of a line, in meters. A freehand line carries no routed distance (the
 * server computes the authoritative value on commit), so the live preview
 * derives a length locally from the drawn vertices using the same haversine the
 * elevation utilities use. A line of fewer than two points has no length.
 */
export const lineLengthMeters = (line: Position[]): number => {
  let meters = 0;
  for (let index = 1; index < line.length; index += 1) {
    const previous = line[index - 1];
    const current = line[index];
    if (previous && current) {
      meters += haversineMeters(previous, current);
    }
  }

  return meters;
};

/**
 * LINESTRING_PROFILE_INTERVAL_METERS is the ground spacing the freehand elevation profile
 * samples a drawn line at, a point roughly every 50m, so the profile follows the terrain
 * between the drawn vias rather than interpolating flat across a sparse hand-drawn edge. The
 * segment-save path densifies the stored line at the same interval, so the live preview and the
 * persisted profile sample the terrain at matching points.
 */
export const LINESTRING_PROFILE_INTERVAL_METERS = 50;

/**
 * LINESTRING_PROFILE_MIN_SAMPLES is the floor on the densified sample count, so a
 * short line still gets a smooth profile rather than a handful of points.
 */
export const LINESTRING_PROFILE_MIN_SAMPLES = 400;

/**
 * LINESTRING_PROFILE_MAX_SAMPLES is the ceiling on the samples densification inserts between a
 * line's own vertices, so a long line cannot balloon the analyze request or the stored payload.
 * It bounds the insertions, never the vertices: a densified line holds at most its own vertex
 * count plus this many points (see {@link densifyLine}).
 */
export const LINESTRING_PROFILE_MAX_SAMPLES = 4000;

/**
 * profileSampleCap returns the densification budget for a line of the given length, scaling
 * with length so the displayed spacing stays near {@link LINESTRING_PROFILE_INTERVAL_METERS}
 * however long the line is.
 *
 * A flat cap would bound only the request's size, and the densified vertices are what the
 * elevation chart is drawn from: 400 points across a 100km line is one sample every 250m,
 * which erases whole climbs from the rendered profile.
 *
 * The server densifies a saved line by the same function, so a live preview and the persisted
 * profile sample the terrain at matching points. Changing one without the other makes a drawn
 * line's profile shift the moment it is saved. The budget a line is densified within is this
 * one shortened where the position ceiling asks it to be ({@link freehandInsertBudget}).
 *
 * The server simplifies a line before it measures or densifies it, to strip GPS jitter off a
 * recorded track, and feeds this function the simplified length where the preview feeds it the
 * drawn length. A hand-drawn line, or one seeded again from stored vias, carries no jitter, so
 * the two lengths agree. A raw recorded track fed through this function would not match, which
 * is why imports are computed server-side.
 *
 * @param lengthMeters - The length of the line, in meters.
 * @returns The number of points densification may insert: one per interval plus two, held
 *   between {@link LINESTRING_PROFILE_MIN_SAMPLES} and {@link LINESTRING_PROFILE_MAX_SAMPLES}. A
 *   length that is no number takes the floor.
 */
export const profileSampleCap = (lengthMeters: number): number => {
  const needed = Math.floor(lengthMeters / LINESTRING_PROFILE_INTERVAL_METERS) + 2;

  // Written as a negation so a length that is no number, which compares false both ways, reads
  // as a length that measures nothing and takes the floor.
  if (!(needed >= LINESTRING_PROFILE_MIN_SAMPLES)) {
    return LINESTRING_PROFILE_MIN_SAMPLES;
  }

  if (needed > LINESTRING_PROFILE_MAX_SAMPLES) {
    return LINESTRING_PROFILE_MAX_SAMPLES;
  }

  return needed;
};

/**
 * MAX_SEGMENT_POSITIONS is the most positions a segment's `geojson` holds as a write sends it:
 * the ceiling the contract states on a segment create and update. A freehand write counts every
 * member of a collection. A routed write counts only the MultiPoint of its vias, never the routed
 * LineString read beside it, so a routed segment is accepted back as read whatever its line's
 * length. The studio holds no routed write to it: every one it sends carries the vias alone
 * (`buildSegmentGeometry`), and the router's via ceiling bounds those.
 *
 * What the segment-save path stores for a freehand line is held to it, the resampled line and the
 * drawn vertices kept beside it together, so a freehand segment as read is accepted back
 * unchanged. {@link freehandInsertBudget} is where the densification makes room for it. A routed
 * line a draft holds as the freehand candidate of its segment is held to it too, since a confirm
 * in freehand counts every position of it: {@link fitFreehandLines} reduces one past it.
 */
export const MAX_SEGMENT_POSITIONS = 10_000;

/**
 * freehandInsertBudget returns how many positions densification may insert into a freehand line
 * of `drawnVertices` vertices whose sample budget is `sampleCap` ({@link profileSampleCap}), the
 * line stored beside a MultiPoint of those vertices when `keepsVias` says so. It is the sample
 * budget, shortened so that the line and the vertices kept beside it, or the bare line, fit
 * {@link MAX_SEGMENT_POSITIONS}.
 *
 * The segment-save path budgets a line by the same arithmetic, so a long line drawn with a few
 * thousand vertices is sampled as coarsely in the live preview as it will be once saved. The
 * drawn vertices are kept whatever it costs: the line is sampled more coarsely instead.
 *
 * @param drawnVertices - The number of vertices drawn.
 * @param sampleCap - The line's sample budget, {@link profileSampleCap} of its length.
 * @param keepsVias - Whether the drawn vertices are stored beside the line, which counts them
 *   twice against the ceiling.
 * @returns The number of points densification may insert. Zero or less inserts nothing, which
 *   only a line already holding the ceiling's worth of vertices, bare, reaches.
 */
export const freehandInsertBudget = (
  drawnVertices: number,
  sampleCap: number,
  keepsVias: boolean,
): number => {
  const held = keepsVias ? drawnVertices * 2 : drawnVertices;

  return Math.min(sampleCap, MAX_SEGMENT_POSITIONS - held);
};

/**
 * FREEHAND_FIT_FIRST_TOLERANCE_METERS is the first tolerance {@link fitFreehandLines} reduces
 * lines at: the 3 m the API cleans a freehand line at before it measures it.
 */
const FREEHAND_FIT_FIRST_TOLERANCE_METERS = 3;

/**
 * FREEHAND_FIT_ROUNDS bounds how many times {@link fitFreehandLines} doubles its tolerance. Forty
 * doublings of 3 m pass the width of the planet, where every line is down to its two ends.
 */
const FREEHAND_FIT_ROUNDS = 40;

/**
 * keptWithinTolerance runs Douglas-Peucker over the vertices of `line` that `indices` names, in
 * order, and answers the indices it keeps: the first and the last always, and every vertex
 * standing more than `toleranceMeters` off the stretch between the two kept around it. It walks
 * an explicit stack, so a dense line cannot overflow the call stack.
 *
 * Each stretch is measured on a plane local to its start, in meters: `metersPerDegree` of
 * latitude, that times the cosine of the start's latitude of longitude, and every longitude read
 * the short way from the start's, so a stretch across the antimeridian is measured as one beside
 * it. The stretch is bounded: a vertex that projects past an end is measured to that end, so the
 * turnaround of an out-and-back stands as far off it as the walk went, and is kept.
 *
 * The inner loop allocates nothing and compares squared distances. A zigzag splits every stretch
 * next to one of its ends, which makes the pass quadratic in the vertices, and it runs on the
 * main thread.
 */
const keptWithinTolerance = (
  line: readonly Position[],
  indices: readonly number[],
  toleranceMeters: number,
  metersPerDegree: number,
): number[] => {
  if (indices.length < 3) {
    return [...indices];
  }

  const toleranceSquared = toleranceMeters * toleranceMeters;
  const keep = new Uint8Array(indices.length);
  keep[0] = 1;
  keep[indices.length - 1] = 1;
  const stack: [number, number][] = [[0, indices.length - 1]];

  while (stack.length > 0) {
    const span = stack.pop();
    if (!span) {
      continue;
    }

    const [from, to] = span;
    const start = line[indices[from] ?? -1];
    const end = line[indices[to] ?? -1];
    if (to - from < 2 || !start || !end) {
      continue;
    }

    const [startLng = 0, startLat = 0] = start;
    const lngMeters = metersPerDegree * Math.cos(startLat * DEGREES_TO_RADIANS);
    const endX = longitudeDelta(startLng, end[0] ?? 0) * lngMeters;
    const endY = ((end[1] ?? 0) - startLat) * metersPerDegree;
    const lengthSquared = endX * endX + endY * endY;

    let farthest = -1;
    let farthestSquared = -1;
    for (let at = from + 1; at < to; at += 1) {
      const point = line[indices[at] ?? -1];
      if (!point) {
        continue;
      }

      const x = longitudeDelta(startLng, point[0] ?? 0) * lngMeters;
      const y = ((point[1] ?? 0) - startLat) * metersPerDegree;
      // Where the vertex projects along the stretch, held between its two ends. A stretch whose
      // ends coincide has no direction, and the vertex is measured to that one point.
      const along =
        lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, (x * endX + y * endY) / lengthSquared));
      const offX = x - along * endX;
      const offY = y - along * endY;
      const squared = offX * offX + offY * offY;
      if (squared > farthestSquared) {
        farthest = at;
        farthestSquared = squared;
      }
    }

    if (farthest !== -1 && farthestSquared > toleranceSquared) {
      keep[farthest] = 1;
      stack.push([from, farthest], [farthest, to]);
    }
  }

  return indices.filter((_index, at) => keep[at] === 1);
};

/**
 * fitFreehandLines answers which vertices of `lines` a routed line keeps as a freehand one, so
 * that it fits {@link MAX_SEGMENT_POSITIONS}, or null when the lines fit already and are kept
 * whole.
 *
 * A routed write counts only its vias, so a routed line is held at any length, while a freehand
 * write counts every position it sends. The API reduces a routed line it converts to freehand on
 * the same ladder: Douglas-Peucker at {@link FREEHAND_FIT_FIRST_TOLERANCE_METERS}, then again at
 * a tolerance doubled each round while the lines still pass the ceiling, which lands on the first
 * rung that fits: the most vertices any rung keeps within it, not the two ends. Each line keeps
 * its ends, so the chain stays connected, and its corners, so the length it is measured at stays
 * the route's. Lines held together share one tolerance and one ceiling, as one write counts them.
 * Each vertex is measured to the bounded stretch ({@link keptWithinTolerance}), so the turnaround
 * of an out-and-back is kept even where it stands on the line through the stretch's ends.
 *
 * It is not `simplifyToVias`, which strides a line to two thousand vertices before it looks at its
 * shape, and fits a via cap rather than a position ceiling.
 *
 * @param lines - The routed lines, as positions, in the order the segment holds them.
 * @returns For each line, the indices of its vertices kept, ascending; null when the lines hold
 *   no more positions than the ceiling between them. Lines whose ends alone pass the ceiling come
 *   back at their ends, which is as far as any reduction goes.
 */
export const fitFreehandLines = (lines: readonly (readonly Position[])[]): number[][] | null => {
  const positions = (sets: readonly (readonly unknown[])[]): number =>
    sets.reduce((sum, set) => sum + set.length, 0);
  if (positions(lines) <= MAX_SEGMENT_POSITIONS) {
    return null;
  }

  const metersPerDegree = EARTH_RADIUS_METERS * DEGREES_TO_RADIANS;
  let tolerance = FREEHAND_FIT_FIRST_TOLERANCE_METERS;
  let kept = lines.map((line) =>
    keptWithinTolerance(
      line,
      line.map((_position, index) => index),
      tolerance,
      metersPerDegree,
    ),
  );

  for (
    let round = 0;
    round < FREEHAND_FIT_ROUNDS && positions(kept) > MAX_SEGMENT_POSITIONS;
    round += 1
  ) {
    tolerance *= 2;
    kept = kept.map((indices, at) =>
      keptWithinTolerance(lines[at] ?? [], indices, tolerance, metersPerDegree),
    );
  }

  return kept;
};

/**
 * storedMeters rounds a length to the centimeter, as the segment-save path stores a freehand
 * line's distance. Whether the drawn vertices are kept beside the line is decided on that
 * stored length, so the preview decides it on the same figure.
 */
const storedMeters = (meters: number): number => Math.round(meters * 100) / 100;

/**
 * interpolateGreatCircle returns the [lng, lat] point `fraction` of the way from
 * `start` to `end` along their great circle (spherical linear interpolation). It
 * is the geodesic densifyLine inserts intermediate samples with, so an inserted
 * point sits on the same arc {@link haversineMeters} measures and the densified line's
 * summed length equals the original edge's. Coincident endpoints yield the start.
 */
const interpolateGreatCircle = (start: Position, end: Position, fraction: number): Position => {
  const latStart = (start[1] ?? 0) * DEGREES_TO_RADIANS;
  const lngStart = (start[0] ?? 0) * DEGREES_TO_RADIANS;
  const latEnd = (end[1] ?? 0) * DEGREES_TO_RADIANS;
  const lngEnd = (end[0] ?? 0) * DEGREES_TO_RADIANS;

  const delta =
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin((latEnd - latStart) / 2) ** 2 +
            Math.cos(latStart) * Math.cos(latEnd) * Math.sin((lngEnd - lngStart) / 2) ** 2,
        ),
      ),
    );
  if (delta === 0) {
    return [start[0] ?? 0, start[1] ?? 0];
  }

  const a = Math.sin((1 - fraction) * delta) / Math.sin(delta);
  const b = Math.sin(fraction * delta) / Math.sin(delta);
  const x = a * Math.cos(latStart) * Math.cos(lngStart) + b * Math.cos(latEnd) * Math.cos(lngEnd);
  const y = a * Math.cos(latStart) * Math.sin(lngStart) + b * Math.cos(latEnd) * Math.sin(lngEnd);
  const z = a * Math.sin(latStart) + b * Math.sin(latEnd);

  return [
    Math.atan2(y, x) * RADIANS_TO_DEGREES,
    Math.atan2(z, Math.hypot(x, y)) * RADIANS_TO_DEGREES,
  ];
};

/**
 * vertexWithinRange narrows a drawn vertex to [lng, lat] with its longitude within [-180, 180],
 * as a routed via is written. A vertex that states no ordinate reads as zero.
 */
const vertexWithinRange = (vertex: Position): Position => [
  wrapLongitudePastRange(vertex[0] ?? 0),
  vertex[1] ?? 0,
];

/**
 * densifyLine inserts intermediate points along a drawn line so no edge spans more
 * than `intervalMeters` of ground, keeping every original vertex in place. It is
 * the shaper the freehand elevation profile samples through: a hand-drawn line
 * carries only a few vias, so analyzing it as-is yields a profile that
 * interpolates flat across long edges, while densifying to a fixed spacing makes
 * the profile follow the terrain. Each edge splits into equal great-circle
 * sub-steps, and the inserted points ride the arc between the endpoints, so the
 * densified line's summed length equals the original's. When sampling at
 * `intervalMeters` would exceed `maxSamples` the interval coarsens to
 * `lineLength / maxSamples`. Output is 2D; a line of fewer than two points is returned
 * narrowed to [lng, lat] with no insertion.
 *
 * Every longitude it answers is within [-180, 180]. A sample on the great circle is in range by
 * its arithmetic, and a vertex drawn on a world copy is brought back by whole turns
 * ({@link vertexWithinRange}), so a vertex and the samples beside it never stand a turn apart.
 *
 * `maxSamples` bounds the points inserted BETWEEN the vertices, never the vertices themselves:
 * no original vertex is ever dropped, and each edge rounds its sub-steps up. The result
 * therefore holds at most `line.length + maxSamples` points, and exactly `line.length` when
 * every edge is already shorter than the interval. The segment-save path states the same bound
 * for the same reason, which is what keeps a live profile and the saved one sampling the
 * terrain at matching points.
 */
export const densifyLine = (
  line: Position[],
  intervalMeters: number,
  maxSamples: number,
): Position[] => {
  if (line.length < 2) {
    return line.map(vertexWithinRange);
  }

  const totalMeters = lineLengthMeters(line);
  // Coarsen the interval when sampling at intervalMeters would overflow the cap:
  // the budget for inserted samples is maxSamples, so the interval can be no finer than
  // totalMeters / maxSamples. A zero-length line keeps the requested interval.
  const interval =
    totalMeters > 0 ? Math.max(intervalMeters, totalMeters / maxSamples) : intervalMeters;

  const head = line[0];
  const densified: Position[] = head ? [vertexWithinRange(head)] : [];
  for (let index = 1; index < line.length; index += 1) {
    const start = line[index - 1];
    const end = line[index];
    if (!start || !end) {
      continue;
    }

    // Split the edge into equal sub-steps so no sub-edge exceeds the interval; the
    // intermediate points ride the great circle between the two endpoints.
    const edgeMeters = haversineMeters(start, end);
    const steps = interval > 0 ? Math.max(1, Math.ceil(edgeMeters / interval)) : 1;
    for (let step = 1; step < steps; step += 1) {
      densified.push(interpolateGreatCircle(start, end, step / steps));
    }

    // Keep the edge's end vertex: an original via always survives densification.
    densified.push(vertexWithinRange(end));
  }

  return densified;
};

/**
 * densifyFreehandLine densifies a drawn line as the segment-save path densifies the line it
 * stores, so a profile computed before the save samples the terrain at the points the saved one
 * will: at {@link LINESTRING_PROFILE_INTERVAL_METERS}, within {@link freehandInsertBudget}.
 *
 * The budget is decided step for step as the save path decides it. The drawn vertices are kept
 * beside the line when they number fewer than the sample budget of the length as stored, to the
 * centimeter; the sample budget is that of the length measured; and the line is densified within
 * what {@link MAX_SEGMENT_POSITIONS} leaves of it once the vertices kept are counted. A budget of
 * zero or less inserts nothing, and the line is answered as drawn, narrowed to [lng, lat] within
 * range, as {@link densifyLine} narrows every vertex.
 *
 * What it answers therefore never holds more than {@link MAX_SEGMENT_POSITIONS} positions for a
 * line drawn within that ceiling.
 *
 * @param line - The drawn line, as [lng, lat] positions.
 * @returns The densified line, every drawn vertex kept in order.
 */
export const densifyFreehandLine = (line: Position[]): Position[] => {
  const meters = lineLengthMeters(line);
  const keepsVias = line.length < profileSampleCap(storedMeters(meters));
  const budget = freehandInsertBudget(line.length, profileSampleCap(meters), keepsVias);

  // The save path inserts nothing when the ceiling leaves no room, and densifyLine is not asked:
  // a negative budget coarsens none of its interval, so it would sample the line at the full
  // spacing, which is the opposite.
  if (budget <= 0) {
    return line.map(vertexWithinRange);
  }

  return densifyLine(line, LINESTRING_PROFILE_INTERVAL_METERS, budget);
};
