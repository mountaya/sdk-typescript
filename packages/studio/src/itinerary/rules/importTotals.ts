import type { ItineraryDraftSegment } from "./import.js";

/**
 * EMPTY_SEGMENTS is the one empty segment list a draft selector falls back to when no draft is
 * open.
 *
 * Shared rather than re-declared per reader, because a selector compared by reference (a shallow
 * store selector, a memo) reads a fresh `[]` on every call as a change. Every surface that reads
 * an absent draft's segments reads this same array, so an absent draft stays one identity.
 *
 * Frozen and typed `readonly`, because it is shared: a write through it would put an entity in
 * every absent draft at once. A write the type lets through (a cast, plain JavaScript) throws a
 * `TypeError` in a module, which is strict code.
 */
export const EMPTY_SEGMENTS: readonly ItineraryDraftSegment[] = Object.freeze([]);

/**
 * ImportSegmentCounts are the populations an import panel states about one draft, counted in one
 * pass.
 *
 * They overlap by construction: every segment is exactly one of `snapped` and `exact`, and
 * `unroutable` is the part of `exact` that had no choice. Counting them together is what keeps
 * two surfaces from disagreeing about the same draft.
 */
export interface ImportSegmentCounts {
  /**
   * The segments created from the recorded line, by choice or because routing could not follow it.
   */
  exact: number;
  /**
   * The segments the server produced a routed candidate for: the rows whose mode can be toggled.
   */
  routable: number;
  /**
   * The segments created on the trail network: in directions mode AND carrying a routed candidate.
   */
  snapped: number;
  /** Every segment in the draft. */
  total: number;
  /** The segments with no routed candidate at all, which have no second answer to offer. */
  unroutable: number;
}

/**
 * importSegmentCounts counts a draft's segments by what they are about to become.
 *
 * A segment follows the trail network when it is in directions mode AND carries a routed
 * candidate. Every other segment is created from the line that was recorded, whether by choice or
 * because routing could not follow it. `unroutable` isolates the second group: those segments
 * have no routed answer to offer, so a surface that counted them with a deliberate choice would
 * offer them something impossible.
 */
export const importSegmentCounts = (
  segments: readonly ItineraryDraftSegment[],
): ImportSegmentCounts => {
  let routable = 0;
  let snapped = 0;

  for (const segment of segments) {
    if (segment.directions === null) {
      continue;
    }

    routable += 1;
    if (segment.mode === "directions") {
      snapped += 1;
    }
  }

  return {
    exact: segments.length - snapped,
    routable,
    snapped,
    total: segments.length,
    unroutable: segments.length - routable,
  };
};
