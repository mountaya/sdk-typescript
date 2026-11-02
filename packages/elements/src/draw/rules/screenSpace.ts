/**
 * screenSpace owns the pixel-coordinate primitives the magnet snap and the
 * mid-edge insertion helpers share. The math lives here so both callers read
 * the same routine — a fix to the projection math lands in one place, and a
 * new screen-space pass (the click-route-insert affordance, say) opts in by
 * importing rather than rolling its own copy.
 *
 * Everything in this file is pure: no map state is touched, no listener is
 * attached. The Pixel pair is the structural shape MapLibre's project() /
 * unproject() round-trips through, so a caller drives it with a real map or a
 * test fake interchangeably.
 */

/**
 * Pixel names a screen-space coordinate pair: the `{x, y}` shape MapLibre's
 * project() returns and unproject() consumes. Keeping it structural rather
 * than reaching for the SDK's `Point` class means the helpers stay testable
 * against a fake map that returns plain object literals.
 */
export interface Pixel {
  x: number;
  y: number;
}

/**
 * projectPointToSegmentPx returns the foot of the perpendicular from `p` onto
 * the segment `a`→`b`, clamped to the segment's endpoints. Operates entirely
 * in screen-space pixels — every input is a Pixel pair — so a 40px threshold
 * reads identically at every zoom: zooming in tightens the geographic magnet
 * naturally through the meters-per-pixel relationship.
 *
 * Math: parametrise the segment as `a + t*(b - a)`, solve for the t where
 * `(p - segment(t)) · (b - a) = 0`, clamp t to `[0, 1]`. A degenerate
 * zero-length segment (a === b) collapses to the segment's endpoint, so the
 * caller never sees a NaN.
 */
export const projectPointToSegmentPx = (p: Pixel, a: Pixel, b: Pixel): Pixel => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) {
    return { x: a.x, y: a.y };
  }

  const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  const clamped = Math.max(0, Math.min(1, t));

  return { x: a.x + clamped * dx, y: a.y + clamped * dy };
};

/**
 * sqDist returns the squared euclidean distance between two pixel pairs.
 * Squared because the magnet and the insertion helper compare against a
 * threshold-squared bound — the actual distance never needs to surface, and
 * skipping the square root keeps every per-segment loop tight.
 */
export const sqDist = (a: Pixel, b: Pixel): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;

  return dx * dx + dy * dy;
};
