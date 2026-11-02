import type { SegmentSpan } from "@mountaya/elements/camera";
import {
  type ItinerarySegment,
  type ItineraryWithDetails,
  segmentsForSelection,
} from "@mountaya/elements/data";
import { buildInfoBands } from "@mountaya/elements/profile";
import { convertSpeed } from "@mountaya/elements/units";

/**
 * videoRouteSpans places each segment a recording flies over on the itinerary's distance axis:
 * its name, its travel speed, and the stretch of the axis it covers.
 *
 * `segmentId` is the recording's selection, as `itineraryToRouteGeometry` reads it: null for
 * the whole itinerary, or one segment's id. The spans walk the selected segments head to tail,
 * so a single-segment recording has one span that starts at kilometer 0, the origin its route
 * and its analysis bands share. A selection the itinerary does not hold answers no span.
 *
 * - **Stretch.** `startKm` and `endKm` are in kilometers along the selection, on the axis the
 *   elevation points and the analysis bands stand on. A span is the band a whole segment makes
 *   there: it is read off `buildInfoBands`, so it covers every line the segment holds, the
 *   tracks of a `MultiLineString` included, each measured by itself. The jump from one line to
 *   the next costs nothing, as it costs nothing between two segments, and a vertex that names
 *   no place is measured across. A flight's own line charges those jumps, which is why a route
 *   states them (`RouteGeometry.jumps`) and a frame's distance is read with them left out.
 * - **A segment with no length.** A segment with no usable line takes no length and keeps its
 *   place, so the spans stay one per selected segment.
 * - **Speed.** A segment states its speed in kilometers per hour, and a span carries it in
 *   meters per second, the unit the profile overlay reads. A segment with no speed of its own
 *   keeps null, which the overlay draws as absent and never as zero.
 *
 * The result is the `segmentSpans` of the `ProfileSource` a recording is stored with, which
 * {@link videoProfileSource} assembles.
 *
 * @param itinerary The itinerary the recording is of.
 * @param segmentId The one segment recorded, or null for the whole itinerary.
 * @returns One span per selected segment, in the order the itinerary holds them.
 *
 * @example
 * ```ts
 * declare const itinerary: ItineraryWithDetails;
 *
 * // The whole itinerary, then its first segment alone, which starts at kilometer 0.
 * const spans = videoRouteSpans(itinerary, null);
 * const first = videoRouteSpans(itinerary, itinerary.segments[0]?.id ?? null);
 * ```
 */
export const videoRouteSpans = (
  itinerary: ItineraryWithDetails,
  segmentId: string | null,
): SegmentSpan[] => {
  const segments = segmentsForSelection(itinerary, segmentId);
  // One band over every vertex of each segment, valued by the segment so two neighbours never
  // merge. An index past a segment's last vertex is read as the last one, and a segment with
  // no length yields no band.
  const stretches = new Map(
    buildInfoBands<ItinerarySegment>(segments, (segment) => [
      { from_index: 0, to_index: Number.MAX_SAFE_INTEGER, value: segment },
    ]).map((band) => [band.value, band]),
  );

  const spans: SegmentSpan[] = [];
  let startKm = 0;
  for (const segment of segments) {
    const endKm = stretches.get(segment)?.endKm ?? startKm;
    spans.push({
      endKm,
      name: segment.name,
      speed:
        segment.speed === null
          ? null
          : convertSpeed(segment.speed, "kilometer-per-hour", "meter-per-second"),
      startKm,
    });
    startKm = endKm;
  }

  return spans;
};
