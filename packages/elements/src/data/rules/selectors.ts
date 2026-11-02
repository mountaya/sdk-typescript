/**
 * Selecting part of an itinerary record: the segments a selection names, their leaf geometries,
 * and the same for waypoints.
 *
 * No store, no bus, no tool context, so a consumer holding an itinerary from `@mountaya/client`
 * and drawing their own map selects a segment the way the studio does, and the video camera's
 * route builder picks the chain it flies with the same function.
 */

import type { Geometry } from "geojson";

import { extractPoint, flattenGeometries } from "../../geo/rules/geometry.js";
import type { ItinerarySegment, ItineraryWaypoint, ItineraryWithDetails } from "./itinerary.js";

/**
 * inChainOrder answers entries of a chain in the order the API says the chain runs, by
 * `position`, rather than the order they arrived in: the entries themselves when they already
 * run in that order, and a sorted copy otherwise. A chain held in a store after a local edit can
 * arrive out of order, and a reader that walked it as it came would fly or draw it out of order.
 */
export const inChainOrder = <T extends { readonly position: number }>(entries: T[]): T[] =>
  entries.every(
    (entry, index) => index === 0 || (entries[index - 1]?.position ?? 0) <= entry.position,
  )
    ? entries
    : [...entries].sort((a, b) => a.position - b.position);

/**
 * segmentsForSelection returns the single selected segment, or every segment in chain order
 * ({@link inChainOrder}) when segmentId is null. Empty when the segment is not found or there is
 * no itinerary.
 */
export const segmentsForSelection = (
  itinerary: ItineraryWithDetails | null,
  segmentId: string | null,
): ItinerarySegment[] => {
  if (!itinerary) {
    return [];
  }

  return segmentId === null
    ? inChainOrder(itinerary.segments)
    : itinerary.segments.filter((segment) => segment.id === segmentId);
};

/**
 * segmentGeometries collects the leaf GeoJSON geometries of the given segments.
 * Segment geometry is a GeometryCollection, so it is flattened to its leaves
 * (the itinerary LineString plus any via MultiPoint of a directions segment): the
 * shape map fitting and other consumers expect.
 */
export const segmentGeometries = (segments: readonly ItinerarySegment[]): Geometry[] => {
  const geometries: Geometry[] = [];
  for (const segment of segments) {
    geometries.push(...flattenGeometries(segment.geojson));
  }

  return geometries;
};

/**
 * waypointsForSelection returns the single selected waypoint, or every waypoint in chain order
 * ({@link inChainOrder}) when waypointId is null. Empty when the waypoint is not found or there is
 * no itinerary.
 */
export const waypointsForSelection = (
  itinerary: ItineraryWithDetails | null,
  waypointId: string | null,
): ItineraryWaypoint[] => {
  if (!itinerary) {
    return [];
  }

  return waypointId === null
    ? inChainOrder(itinerary.waypoints)
    : itinerary.waypoints.filter((waypoint) => waypoint.id === waypointId);
};

/**
 * waypointGeometries collects the Point geometry of each given waypoint.
 * The API answers a waypoint's geometry as a bare Point. The Point is read through
 * extractPoint all the same, so a record a caller built with a collection holding one
 * reads alike; a waypoint with no Point contributes nothing.
 */
export const waypointGeometries = (waypoints: readonly ItineraryWaypoint[]): Geometry[] => {
  const geometries: Geometry[] = [];
  for (const waypoint of waypoints) {
    const point = extractPoint(waypoint.geojson);
    if (point) {
      geometries.push(point);
    }
  }

  return geometries;
};
