import { useMemo } from "react";

import {
  cumulativeElevation,
  type ElevationSeries,
  type ItineraryWaypointRow,
  itineraryWaypointRows,
  type ProfileInput,
  profileAreaPath,
  profileDomain,
  profilePolyline,
  type Waypoint,
} from "@mountaya/elements/profile";

interface UseItineraryWaypointRowsOptions {
  readonly geojson: ProfileInput | null | undefined;
  readonly series: ElevationSeries;
  readonly waypoints: readonly Waypoint[];
}

interface UseItineraryWaypointRowsResult {
  readonly rows: readonly ItineraryWaypointRow[];
  /** The whole itinerary's curve, built ONCE and shared by every row's sparkline. */
  readonly polyline: string;
  readonly area: string;
}

/**
 * useItineraryWaypointRows derives a waypoint-first table's rows, and the curve they light.
 *
 * The twin of {@link useItinerarySegmentRows}, and it shares that hook's two reasons for
 * existing: an application drawing its own table wants the same numbers derived the same way,
 * and the two curve strings are O(points) work that twenty rows must not each repeat.
 *
 * It takes the GEOMETRY as well as the series, which the segment hook does not. A waypoint is a
 * coordinate that has to be projected onto the itinerary before it has a distance at all, and
 * the projection walks the geometry rather than the sampled series, so a caller passes the same
 * value they profiled.
 */
export const useItineraryWaypointRows = ({
  geojson,
  series,
  waypoints,
}: UseItineraryWaypointRowsOptions): UseItineraryWaypointRowsResult =>
  useMemo(() => {
    const cumulative = cumulativeElevation(series.points);
    // The itinerary's own domain, never a window: a table shows the whole itinerary in every row.
    const domain = profileDomain(series);

    return {
      area: profileAreaPath(series.points, series.totalDistance, domain),
      polyline: profilePolyline(series.points, series.totalDistance, domain),
      rows: itineraryWaypointRows(geojson, series, cumulative, waypoints),
    };
  }, [geojson, series, waypoints]);
