/**
 * ItineraryCeiling is where a number of itineraries stands against the viewer's itinerary
 * ceiling in one scope.
 *
 * It answers `full` alone: an itinerary is created one at a time, so the only question a surface
 * asks is whether another one fits.
 */
export interface ItineraryCeiling {
  /** Whether the count has reached the ceiling. Always false when no ceiling is in force. */
  readonly full: boolean;
  /** The ceiling in force, in itineraries, or null when there is none. */
  readonly limit: number | null;
}

/**
 * itineraryCeiling answers where `count` itineraries stand against the ceiling `limit`.
 *
 * `limit` is the viewer seam's answer, `StudioViewer.getItineraryLimit(organizationId)`: how many
 * itineraries the viewer may own in the scope a create targets, or null when no ceiling is in
 * force there (none applies, or the session has not said yet). A negative number or a value that is not a finite number also answers "no
 * ceiling": `Infinity` is how a host commonly spells "unlimited", and reading it as a ceiling
 * would make every surface that counts against it fetch a listing whose answer cannot change
 * anything.
 *
 * Every surface asking is a PROACTIVE gate: the server's `limit-reached` refusal is the enforcement behind it, so
 * refusing a create while the ceiling is unknown or unreadable would be wrong in the direction
 * that costs the reader something.
 *
 * @example
 * ```ts
 * declare const viewer: StudioViewer;
 * declare const ownedCount: number;
 * declare const showLimitNotice: (limit: number | null) => void;
 *
 * // The reader's own space, which a create that names no organization writes in.
 * const { full, limit } = itineraryCeiling(viewer.getItineraryLimit(null), ownedCount);
 *
 * if (full) {
 *   showLimitNotice(limit);
 * }
 * ```
 */
export const itineraryCeiling = (limit: number | null, count: number): ItineraryCeiling => {
  if (limit === null || !Number.isFinite(limit) || limit < 0) {
    return { full: false, limit: null };
  }

  return { full: count >= limit, limit };
};
