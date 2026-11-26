/**
 * Placing stretches of the itinerary under a chart: the band strip and the section chips.
 *
 * Both lay a list of stretches along the chart's distance axis, and both are read aloud as a list,
 * so one rule decides which of them a chart draws and where, and the two cannot disagree about a
 * stretch at the edge of a zoomed window. It renders nothing: the positions it answers are the
 * chart's 0..100 unit space, which is also a CSS percentage.
 */

import type { ProfileRange } from "./elevation.js";
import { profileX } from "./scale.js";

/** A stretch placed under a chart, with where it stands in the chart's unit space. */
export interface PlacedSpan<T> {
  /** The stretch as the caller gave it. */
  readonly span: T;
  /** Its place in the list the caller gave, from zero. */
  readonly index: number;
  /** Where the stretch starts, in meters from the start of the itinerary: the lower of its ends. */
  readonly from: number;
  /** Where the stretch ends: the higher of its ends. */
  readonly to: number;
  /** Unit-space x of its start, held to the frame, which is also a CSS percentage. */
  readonly start: number;
  /** Unit-space x of its end, held to the frame. Always past {@link PlacedSpan.start}. */
  readonly end: number;
}

/**
 * placeSpans answers the stretches a chart draws under itself, each where it stands.
 *
 * A stretch is drawn only where it overlaps the window, and cut at the window's ends, so a band
 * stays under the stretch of curve it describes at any zoom. A stretch the window does not reach
 * is left out rather than clamped onto the window's edge, and so is one of no length, given or
 * cut: a sliver of no width is still announced to a screen reader, as a stretch that is not there.
 *
 * The stretches keep the order they are given in, since that is the order a renderer paints and a
 * reader hears them, and a stretch given backwards is read in order.
 *
 * @param spans The stretches, each its two ends in meters from the start of the itinerary.
 * @param totalDistance The itinerary's length, in meters.
 * @param range The window the chart is drawn over. Omitted, the whole itinerary.
 * @returns The stretches drawn, in the order given.
 */
export const placeSpans = <T extends ProfileRange>(
  spans: readonly T[],
  totalDistance: number,
  range?: ProfileRange,
): PlacedSpan<T>[] => {
  const low = range === undefined ? 0 : Math.min(range.from, range.to);
  const high = range === undefined ? totalDistance : Math.max(range.from, range.to);

  return spans.flatMap((span, index) => {
    const from = Math.min(span.from, span.to);
    const to = Math.max(span.from, span.to);
    if (to <= low || from >= high) {
      return [];
    }

    const start = profileX(from, totalDistance, range);
    const end = profileX(to, totalDistance, range);

    return end > start ? [{ end, from, index, span, start, to }] : [];
  });
};
