import { createContext, use } from "react";

import { MountayaElementsError } from "@mountaya/elements/errors";
import type { ProfileRange } from "@mountaya/elements/profile";

/** A position in the plot, as the two CSS percentages that place something there. */
export interface PlotPosition {
  readonly x: number;
  readonly y: number;
}

/**
 * The plot's scale and cursor, for anything drawn inside `<ItineraryProfile>`.
 *
 * Not the series, on purpose. What a child needs in order to draw over the curve is where a
 * distance and an elevation ARE, not the points they were resolved from, and handing over the array
 * would make every field of it a published shape the element could not change.
 */
export interface ProfilePlot {
  /**
   * The itinerary's total length in meters.
   *
   * The whole itinerary, always, never the stretch drawn. A child asking how long the itinerary is
   * means the itinerary, and a value that followed the window's width would change meaning the
   * first time someone zoomed.
   */
  readonly totalDistance: number;
  /**
   * The stretch of itinerary the plot is drawn over, in meters from its start.
   *
   * `{ from: 0, to: totalDistance }` on an unzoomed chart. `x` and `curveAt` project into it,
   * so a mark placed through them lands correctly at any zoom; a child that wants to hide
   * itself entirely when its distance is off-frame reads this and decides.
   */
  readonly range: ProfileRange;
  /** Where a distance sits horizontally, as a percentage of the plot. */
  readonly x: (distance: number) => number;
  /**
   * Where an elevation sits vertically, as a percentage of the plot.
   *
   * A CSS offset from the top, so it runs opposite to elevation. Neither end reaches the edge:
   * the plot reserves an inset so a point at the domain's limit is drawn rather than clipped.
   */
  readonly y: (elevation: number) => number;
  /**
   * Where a distance lands **on** the curve, or `null` where the curve has no sample.
   *
   * The one thing `x` and `y` together cannot answer, because the elevation at a distance is a
   * property of the series and a child is not given the series, on purpose. It reads the curve
   * between the two samples either side of the distance, exactly as the element's own pins do, so a
   * mark and a built-in pin at the same distance sit at the same height, on the stroke.
   *
   * `null` is the honest answer for a distance the itinerary does not reach, or for a 2D itinerary
   * with no curve at all. Place nothing there rather than falling back to the floor: a pin on the
   * baseline claims an elevation of zero, which is a different statement from silence.
   */
  readonly curveAt: (distance: number) => PlotPosition | null;
  /**
   * Moves the profile's cursor to a distance, or clears it with `null`.
   *
   * The same path a scrub takes, so a child's own hover updates the readout, the cursor dot and
   * `onHover`, rather than being a second cursor the rest of the element cannot see. The distance
   * resolves to the nearest sampled point, because the cursor is a point ON the curve and a mark
   * between two samples reads as the nearer of them.
   *
   * A disabled profile takes no scrub: the call moves nothing and reports nothing.
   */
  readonly scrubTo: (distance: number | null) => void;
}

const ProfilePlotContext = createContext<ProfilePlot | null>(null);

export const ProfilePlotProvider = ProfilePlotContext;

/**
 * useProfilePlot reads the plot a component is being drawn into.
 *
 * It is how a custom mark positions itself on the curve. The pins `<ItineraryProfile>` draws at the
 * itinerary's own waypoints cover the common case, a pin at a place, and stay thin on purpose; a
 * mark carrying more than that (a drop line to the baseline, a hover state, a hit target wider than
 * its glyph, a tooltip) is rendered as a child instead and places itself from here.
 *
 * It throws outside a profile rather than answering with a null plot. A mark that cannot position
 * itself has nowhere to go, and a silent identity scale would draw every one of them in the same
 * corner, which reads as a layout bug anywhere but here.
 *
 * @throws {MountayaElementsError} Outside an `<ItineraryProfile>`.
 *
 * @example
 * ```tsx
 * const Pin = ({ distance }: { readonly distance: number }) => {
 *   const { curveAt, scrubTo } = useProfilePlot();
 *   const at = curveAt(distance);
 *
 *   return at === null ? null : (
 *     <button
 *       aria-label="Refuge"
 *       onPointerEnter={() => scrubTo(distance)}
 *       style={{ insetBlockStart: `${at.y}%`, insetInlineStart: `${at.x}%` }}
 *       type="button"
 *     />
 *   );
 * };
 * ```
 */
export const useProfilePlot = (): ProfilePlot => {
  const plot = use(ProfilePlotContext);

  if (plot === null) {
    throw new MountayaElementsError("useProfilePlot must be called inside an <ItineraryProfile>.");
  }

  return plot;
};
