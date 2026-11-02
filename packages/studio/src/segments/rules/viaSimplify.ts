import type { Position } from "geojson";

/**
 * chordDistance is the distance from `point` to the chord from `start` to `end`, in the
 * coordinate units of the positions. It is the deviation the Ramer–Douglas–Peucker pass keeps a
 * vertex for: a vertex far off the chord between its neighbours is a salient corner, one on the
 * chord is redundant.
 *
 * The chord is the stretch between the two ends and not the line through them. A vertex that
 * projects between the ends is measured at right angles to the chord, and one that projects
 * beyond an end is measured to that end, so the turnaround of an out-and-back is as far off the
 * chord as the walk went past its end. When `start` and `end` coincide it is the plain distance
 * to that shared point. Longitude is not scaled by latitude: the pass only compares deviations
 * with one another, and a uniform planar metric ranks them as a scaled one would over a line of
 * an editor's resolution.
 */
const chordDistance = (point: Position, start: Position, end: Position): number => {
  const [px = 0, py = 0] = point;
  const [sx = 0, sy = 0] = start;
  const [ex = 0, ey = 0] = end;

  const dx = ex - sx;
  const dy = ey - sy;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return Math.hypot(px - sx, py - sy);
  }

  // Where the point projects along the chord, held between its two ends.
  const along = Math.min(1, Math.max(0, ((px - sx) * dx + (py - sy) * dy) / lengthSq));

  return Math.hypot(px - (sx + along * dx), py - (sy + along * dy));
};

/**
 * douglasPeucker returns the indices of `line` to keep when simplified at the given epsilon: the
 * first and last index always, plus every vertex whose perpendicular distance to the chord of its
 * retained neighbours exceeds epsilon. It is the classic recursive Ramer–Douglas–Peucker split:
 * find the vertex farthest from the chord, and if it deviates by more than epsilon keep it and
 * recurse on both halves; otherwise drop the whole span between the endpoints. The returned indices
 * are ascending, so a caller maps them straight back onto positions. Implemented with an explicit
 * stack rather than recursion so a dense line cannot overflow the call stack.
 */
const douglasPeucker = (line: Position[], epsilon: number): number[] => {
  const lastIndex = line.length - 1;
  const keep = new Set<number>([0, lastIndex]);
  const stack: [number, number][] = [[0, lastIndex]];

  while (stack.length > 0) {
    const span = stack.pop();
    if (!span) {
      continue;
    }

    const [from, to] = span;
    if (to - from < 2) {
      continue;
    }

    const start = line[from];
    const end = line[to];
    if (!start || !end) {
      continue;
    }

    let farthest = -1;
    let farthestDistance = -1;
    for (let index = from + 1; index < to; index += 1) {
      const point = line[index];
      if (!point) {
        continue;
      }

      const distance = chordDistance(point, start, end);
      if (distance > farthestDistance) {
        farthest = index;
        farthestDistance = distance;
      }
    }

    if (farthest !== -1 && farthestDistance > epsilon) {
      keep.add(farthest);
      stack.push([from, farthest]);
      stack.push([farthest, to]);
    }
  }

  return [...keep].sort((a, b) => a - b);
};

/**
 * strideSlots answers `count` positions spread evenly over `length` slots, always the first and
 * the last, in ascending order. It is the stride both thinning passes take, computed rather than
 * read off a list, so a stride over a long line allocates the positions it keeps and no others.
 * Assumes `count >= 2` and `length > count` (the callers gate both).
 */
const strideSlots = (length: number, count: number): number[] => {
  const last = length - 1;
  const stride = last / (count - 1);
  const slots: number[] = [];
  for (let slot = 0; slot < count - 1; slot += 1) {
    slots.push(Math.round(slot * stride));
  }

  slots.push(last);

  return slots;
};

/**
 * decimateIndices evenly thins an ascending index list down to exactly `count` entries, always
 * keeping the first and last so the span is preserved. It is the hard fallback simplifyToVias
 * applies when even the coarsest Ramer–Douglas–Peucker pass leaves more vertices than the cap
 * allows: a uniform stride across the kept indices guarantees the result lands at the cap rather
 * than one above it. Assumes `count >= 2` and `indices.length > count` (the caller gates both).
 */
const decimateIndices = (indices: readonly number[], count: number): number[] =>
  strideSlots(indices.length, count)
    .map((slot) => indices[slot])
    .filter((index): index is number => index !== undefined);

/**
 * SIMPLIFY_EPSILON_STEPS is how many times simplifyToVias doubles the
 * Ramer–Douglas–Peucker tolerance while searching for a simplification that fits
 * the via cap. The search starts from a tolerance seeded off the line's own
 * extent (so it scales with the itinerary's size) and doubles each step; this bounds
 * the loop so a pathological line falls through to the even-decimation fallback
 * rather than looping unbounded.
 */
const SIMPLIFY_EPSILON_STEPS = 24;

/**
 * SIMPLIFY_INPUT_MAX is how many input vertices the tolerance search is allowed to see.
 *
 * Every other bound in this module is on the OUTPUT, and the output is not where the cost is: it is
 * two to forty-five vias however long the line is. The cost is on the input. Ramer–Douglas–Peucker
 * is O(n log n) on a balanced split and O(n²) on a pathological one, the search below runs it once
 * more than {@link SIMPLIFY_EPSILON_STEPS} times at most, and all of that is synchronous on the
 * main thread, so a line's LENGTH, not its shape, decides whether the browser stalls.
 *
 * That length is a consumer's file. A routed segment from the API is hundreds of coordinates and
 * cheap; an imported GPX track is a device's raw log, commonly tens of thousands of points and
 * occasionally hundreds of thousands, and it reaches here through the same call. The first symptom
 * is the tab freezing on drop, with no error and nothing to blame.
 *
 * Two thousand, because the relationship that matters is to the CAP rather than to the line: at
 * forty-five vias the sampled line is still oversampled by more than forty to one, so the salient
 * corners a via set is meant to land on are all present. Decimating further would start to cost
 * shape; not decimating at all costs a frozen tab for a file somebody exported from a watch.
 */
const SIMPLIFY_INPUT_MAX = 2_000;

/**
 * simplifyToVias reduces a dense routed line to a shape-preserving via set of at most `maxVias`
 * points, always keeping the first and last coordinate so the via set spans the whole itinerary. It
 * runs Ramer–Douglas–Peucker at a tolerance seeded off the line's bounding extent and doubles that
 * tolerance until the kept set fits the cap; if the coarsest pass in that search still exceeds the
 * cap, it falls back to an even decimation of the simplified set down to exactly the cap. The
 * result is always within `[2, maxVias]` for an input of two or more points: a straight line
 * collapses to its two endpoints, a zigzag keeps its salient corners up to the cap. An input
 * shorter than two points is returned unchanged (it cannot describe a line); a `maxVias` below two
 * is treated as two so the endpoints always survive. Pure (no side effects), so the suggest
 * hand-off can derive the seed vias deterministically from the chosen itinerary's coordinates.
 *
 * A line longer than {@link SIMPLIFY_INPUT_MAX} is evenly strided down to that length first, so the
 * tolerance search's cost is bounded by a constant rather than by whatever file a consumer dropped
 * on the map. The first and last coordinate survive the stride, so the via set still spans the
 * whole itinerary.
 */
export const simplifyToVias = (line: Position[], maxVias: number): Position[] => {
  // An input that cannot describe a line is returned as-is: the caller assumes two or more points,
  // and this is the defensive floor.
  if (line.length < 2) {
    return line;
  }

  // A cap below two, or one that is no number, reads as two: `Math.max(2, NaN)` is NaN, which
  // no length exceeds, and the search below would then bound nothing.
  const cap = maxVias >= 2 ? maxVias : 2;

  // Bound what the search sees, BEFORE the search. An even stride rather than a
  // simplification, deliberately: deciding which vertices matter is the tolerance
  // search's job and doing it twice with two metrics would make the result depend
  // on the input's length. A stride is shape-agnostic and costs one pass.
  const sampled =
    line.length <= SIMPLIFY_INPUT_MAX
      ? line
      : strideSlots(line.length, SIMPLIFY_INPUT_MAX)
          .map((index) => line[index])
          .filter((point): point is Position => point !== undefined);

  // First simplify at a zero tolerance: this keeps every genuine corner and drops
  // only vertices that lie exactly on the chord between their neighbours, so a
  // dead-straight line collapses to its two endpoints while a curved line under
  // the cap keeps all its shape. Only when even that exact-redundancy pass leaves
  // more vertices than the cap does the tolerance escalate.
  let indices = douglasPeucker(sampled, 0);
  if (indices.length > cap) {
    // Seed the escalation step off the line's extent so the doubling search
    // scales with the itinerary's size; a degenerate (zero-extent) line seeds a tiny
    // positive epsilon so the search still makes progress.
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const [x = 0, y = 0] of sampled) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }

    const extent = Math.hypot(maxX - minX, maxY - minY);
    let epsilon = extent > 0 ? extent / sampled.length : Number.EPSILON;

    for (let step = 0; step < SIMPLIFY_EPSILON_STEPS && indices.length > cap; step += 1) {
      indices = douglasPeucker(sampled, epsilon);
      epsilon *= 2;
    }
  }

  // If the coarsest tried tolerance still leaves more vertices than the cap,
  // evenly decimate the simplified set down to exactly the cap so the result is
  // guaranteed to be within [2, cap].
  const capped = indices.length > cap ? decimateIndices(indices, cap) : indices;

  return capped
    .map((index) => sampled[index])
    .filter((point): point is Position => point !== undefined);
};
