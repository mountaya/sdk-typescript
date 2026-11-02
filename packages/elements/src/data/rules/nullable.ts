/**
 * Folds over metrics that may be absent, where absent is `null` and not zero.
 *
 * Every measurement a segment carries (distance, duration, ascent, an altitude bound) is
 * nullable, because a segment drawn as a bare line has no elevation and a segment that was
 * never routed has no duration. Folding those with `+`, `Math.min` or `Math.max` is wrong in
 * a way that renders rather than throws: `null` coerces to `0`, so a chain whose members
 * carry no ascent reports an ascent of 0 m (a number a reader will believe), and
 * `Math.min(null, 1200)` answers 0 meters of altitude for an itinerary that never leaves 1200.
 *
 * So the semantics are the contract, not the arithmetic: two absents stay absent, one absent
 * yields the other, and two present values combine. They are exported rather than kept
 * private because a consumer folding their own chain has to agree with us: an aggregate
 * computed with a different absent rule disagrees with the one beside it on the same screen.
 */

/**
 * minOrNull returns the smaller of two nullable numbers, treating null as absent:
 * two nulls stay null, one null yields the other. Used to fold an altitude minimum
 * across segments where any segment's metric may be missing.
 */
export const minOrNull = (a: number | null, b: number | null): number | null => {
  if (a === null) {
    return b;
  }

  if (b === null) {
    return a;
  }

  return Math.min(a, b);
};

/** maxOrNull is the maximum counterpart of minOrNull, folding an altitude/slope maximum. */
export const maxOrNull = (a: number | null, b: number | null): number | null => {
  if (a === null) {
    return b;
  }

  if (b === null) {
    return a;
  }

  return Math.max(a, b);
};

/**
 * sumOrNull adds two nullable numbers, treating null as absent: two nulls stay
 * null, one null yields the other, two numbers add. Used to fold a total distance
 * or ascent across segments so the aggregate stays null only when no segment
 * carried the metric at all.
 */
export const sumOrNull = (a: number | null, b: number | null): number | null => {
  if (a === null) {
    return b;
  }

  if (b === null) {
    return a;
  }

  return a + b;
};
