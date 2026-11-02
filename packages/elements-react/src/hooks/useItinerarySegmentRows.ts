import { useMemo } from "react";

import {
  cumulativeElevation,
  type ElevationSeries,
  type ItinerarySegmentInput,
  type ItinerarySegmentRow,
  itinerarySegmentRows,
  profileAreaPath,
  profileDomain,
  profilePolyline,
} from "@mountaya/elements/profile";

/**
 * What {@link useItinerarySegmentRows} derives the rows from: the itinerary's elevation series
 * and its segments, in chain order.
 */
export interface UseItinerarySegmentRowsOptions {
  readonly series: ElevationSeries;
  readonly segments: readonly ItinerarySegmentInput[];
}

/**
 * What {@link useItinerarySegmentRows} answers: one row per segment, and the curve's line and
 * area that every row's sparkline lights part of.
 */
export interface UseItinerarySegmentRowsResult {
  readonly rows: readonly ItinerarySegmentRow[];
  /** The whole itinerary's curve, built ONCE and shared by every row's sparkline. */
  readonly polyline: string;
  readonly area: string;
}

/**
 * useItinerarySegmentRows derives a table's rows, and the one curve every row lights part of.
 *
 * Exported for the same reason `useElevationSeries` is: an application drawing its own table
 * wants the same numbers, derived the same way, without reimplementing the walk, and getting
 * the cumulative ascent wrong is a difference of a few hundred meters that nothing reports.
 *
 * The two strings are built here rather than per row. They are O(points) over up to five hundred
 * samples, and twenty rows rebuilding them on every hover is ten thousand coordinate formats a
 * frame; sharing them also guarantees every row lights part of the SAME curve, which is what the
 * column is for.
 *
 * **The series and the segments must describe the same itinerary**, and normally do because both
 * come from one resolved resource: `itineraryGeometry` concatenates the legs in chain order and
 * `itinerarySegments` lists them in that same order, so each row's span lands on the axis the
 * curve was drawn against. A caller assembling the two by hand owns that correspondence.
 */
export const useItinerarySegmentRows = ({
  series,
  segments,
}: UseItinerarySegmentRowsOptions): UseItinerarySegmentRowsResult =>
  useMemo(() => {
    const cumulative = cumulativeElevation(series.points);
    // The itinerary's own domain, never a window: a table shows the whole itinerary in every row.
    const domain = profileDomain(series);

    return {
      area: profileAreaPath(series.points, series.totalDistance, domain),
      polyline: profilePolyline(series.points, series.totalDistance, domain),
      rows: itinerarySegmentRows(series, cumulative, segments),
    };
  }, [series, segments]);
