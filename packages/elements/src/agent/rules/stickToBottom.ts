/**
 * STICK_TO_BOTTOM_THRESHOLD_PX is the slack, in pixels, within which a scroll
 * viewport still counts as sitting at its bottom. A few pixels absorb sub-pixel
 * layout rounding and the gap between a new row mounting and its height settling,
 * so a reader parked on the latest turn is never misread as having scrolled up.
 */
export const STICK_TO_BOTTOM_THRESHOLD_PX = 24;

/**
 * ScrollViewportGeometry is the three measurements of a scroll viewport that
 * {@link isPinnedToBottom} reads: how tall the viewport is, how tall its content is,
 * and how far it has scrolled, all in pixels.
 *
 * Structural rather than a pick of the DOM's `HTMLElement`, so
 * `@mountaya/elements/agent` type-checks without the DOM library, and a binding
 * supplies the numbers from whatever it scrolls. A DOM element passes as it is.
 */
export interface ScrollViewportGeometry {
  readonly clientHeight: number;
  readonly scrollHeight: number;
  readonly scrollTop: number;
}

/**
 * isPinnedToBottom reports whether a scroll viewport is at (or within
 * `threshold` of) its bottom. The transcript follows new content to the bottom
 * only while this holds, so a streamed reply keeps the latest turn in view without
 * yanking a reader who has scrolled up to revisit earlier turns. It reads only the
 * three geometry fields, so it unit-tests against a plain object.
 *
 * @param threshold The slack, in pixels, within which the viewport still counts as
 *   at its bottom.
 * @default threshold {@link STICK_TO_BOTTOM_THRESHOLD_PX}
 */
export const isPinnedToBottom = (
  viewport: ScrollViewportGeometry,
  threshold: number = STICK_TO_BOTTOM_THRESHOLD_PX,
): boolean => viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight <= threshold;
