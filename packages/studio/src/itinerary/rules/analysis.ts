import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";

/**
 * withSegmentAnalysis collapses a segment's index-ranged analysis arrays (slope_info, steps,
 * surface_info, trail_difficulty_info, way_type_info) from the wire's nullable form to an empty
 * array. It is the ONE place the collapse happens, so no reader downstream of a fetch ever has to
 * spell "absent" twice.
 *
 * This DISCARDS a distinction the wire makes on purpose. The API returns null both when a metric
 * was never computed and when the caller is not entitled to see it: a reader whose agreement does
 * not include the analysis, an anonymous share-link visitor, and an embedded visitor whose
 * organization disables profile analysis all read null for surface_info, trail_difficulty_info and
 * way_type_info even though the analysis exists. Every consumer treats both cases identically, as
 * "no bands to paint", so keeping the distinction alive would mean threading a nullable field
 * through the elevation panel, the video profile overlay, the group projection and the export path
 * for a signal none of them read.
 *
 * If a surface ever has to say the analysis is withheld from the reader rather than absent, this
 * function is the seam to reverse: the entitlement signal is intact on the way in and gone on the
 * way out, and nowhere else can tell the difference. Such a sentence names no single cause: the
 * organization's agreement can withhold the analysis, and under a publishable key so can its
 * safety rules (`with_profile_analysis`).
 */
export const withSegmentAnalysis = (segment: ItinerarySegment): ItinerarySegment => ({
  ...segment,
  slope_info: segment.slope_info ?? [],
  steps: segment.steps ?? [],
  surface_info: segment.surface_info ?? [],
  trail_difficulty_info: segment.trail_difficulty_info ?? [],
  way_type_info: segment.way_type_info ?? [],
});

/**
 * withItineraryAnalysis normalizes every segment of an itinerary read. Segments arrive
 * either nested in an itinerary (the read, and every write that echoes the whole itinerary
 * back) or on their own (a segment create/update), which is why the two normalizers are
 * separate rather than one walking a union.
 */
export const withItineraryAnalysis = (itinerary: ItineraryWithDetails): ItineraryWithDetails => ({
  ...itinerary,
  segments: itinerary.segments.map(withSegmentAnalysis),
});
