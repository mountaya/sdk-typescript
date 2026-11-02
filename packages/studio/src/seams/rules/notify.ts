/**
 * How a studio surface says something happened that the reader did not ask to be told twice.
 *
 * A seam like the rest of this directory: framework-free, with a defined absence. It is declared
 * here rather than beside its React provider in `@mountaya/studio-react`, where a port reading
 * {@link StudioSeams}'s checklist would not find it, and a port that misses it ships a studio
 * where a rotated share link, a refused membership and a blocked navigation all happen silently.
 *
 * Not on `StudioSeams` itself, and that is a deliberate difference from the clock and the
 * storage. Those are read by rules; this is read by SURFACES, and a surface in a React tree
 * reaches it through context rather than through a seams object threaded down by hand. The type
 * belongs here so a port has the list; the delivery is each binding's own.
 */

/**
 * StudioNotify is the host's notification surface.
 *
 * Three tones and nothing else. A toast is for an outcome that has already landed (a share link
 * rotated, a collection membership refused, a navigation blocked while an agent drives), where
 * the surface that caused it may no longer be on screen. It is NOT the way a form reports a
 * failure: a form shows its own alert where the reader typed, because that is where the
 * correction happens.
 *
 * Every message arrives resolved. The studio holds its own copy bundle, so it has the sentence
 * before it calls; what it does not have is the host's notification chrome, its stacking, or how
 * long a toast should sit on that host's surfaces.
 */
export interface StudioNotify {
  /** Reports something that failed. */
  error(message: string): void;
  /** Reports something that landed. */
  success(message: string): void;
  /** Reports something that landed in part, or that the reader should know before going on. */
  warning(message: string): void;
}

/**
 * inertStudioNotify is what a studio mounted without a host binding reads.
 *
 * The right defined absence rather than a fallback. A toast is a REPORT of something that has
 * already happened, so dropping one loses information and never loses an action, where a
 * built-in surface would draw chrome in whatever corner this package guessed at, over a host
 * whose own notifications live somewhere else entirely.
 */
export const inertStudioNotify: StudioNotify = {
  error: () => {},
  success: () => {},
  warning: () => {},
};
