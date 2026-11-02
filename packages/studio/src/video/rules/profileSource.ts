import type { ProfileSource } from "@mountaya/elements/camera";
import { type ItineraryWithDetails, segmentsForSelection } from "@mountaya/elements/data";
import { buildElevationPoints, buildInfoBands } from "@mountaya/elements/profile";

import { videoRouteSpans } from "./routeSpans.js";

/**
 * videoProfileSource assembles the analysis a recording's profile overlay samples at every
 * frame, from the itinerary the recording is of.
 *
 * It is the `profileSource` that `studio.video.route.set` stores beside the route. A caller
 * builds both from one itinerary and one selection, the route with `itineraryToRouteGeometry`,
 * so the flight and its readout describe the same ground.
 *
 * Every channel is read over that one selection and stands on one distance axis, in kilometers
 * from the selection's first vertex: the elevation points (`buildElevationPoints`), the slope,
 * surface and way-type bands (`buildInfoBands`), and the span each segment covers with its name
 * and its speed ({@link videoRouteSpans}). A single-segment recording therefore starts every
 * channel at kilometer 0. The source holds nothing of the camera plan, so a plan edit resolves
 * new samples from the same source.
 *
 * @param itinerary The itinerary the recording is of.
 * @param segmentId The one segment recorded, or null for the whole itinerary.
 * @returns The source. Every channel is empty for a selection the itinerary does not hold, and
 * `elevationPoints` is empty for an itinerary whose vertices carry no elevation.
 *
 * @example
 * ```ts
 * declare const itinerary: ItineraryWithDetails;
 * declare const dispatch: (name: string, input: object) => Promise<ToolResult>;
 *
 * await dispatch("studio.video.route.set", {
 *   profileSource: videoProfileSource(itinerary, null),
 *   route: itineraryToRouteGeometry(itinerary, null),
 * });
 * ```
 */
export const videoProfileSource = (
  itinerary: ItineraryWithDetails,
  segmentId: string | null,
): ProfileSource => {
  const segments = segmentsForSelection(itinerary, segmentId);

  return {
    elevationPoints: buildElevationPoints(segments),
    segmentSpans: videoRouteSpans(itinerary, segmentId),
    slopeBands: buildInfoBands(segments, (segment) => segment.slope_info),
    surfaceBands: buildInfoBands(segments, (segment) => segment.surface_info),
    waytypeBands: buildInfoBands(segments, (segment) => segment.way_type_info),
  };
};
