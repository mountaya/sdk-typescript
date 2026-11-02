import type { Geometry } from "geojson";

/**
 * draftPositionCount reads how many handle coordinates a stored segment draft carries. The store
 * edit session holds the draft as a single-leaf GeometryCollection (a MultiPoint of vias in
 * directions mode, a LineString in linestring mode, both exposing `coordinates: Position[]`), so
 * the count is that leaf's coordinate length.
 *
 * It is the render-time signal a Save reads to disable a commit below {@link SEGMENT_MIN_VIAS}. It
 * lives here rather than beside whatever builds the draft because a footer has to read it without
 * pulling in a renderer.
 *
 * Anything unexpected (a non-collection geometry, an empty collection, or a leaf that is neither a
 * MultiPoint nor a LineString) yields 0 so the Save stays disabled rather than committing an
 * unroutable draft.
 */
export const draftPositionCount = (geometry: Geometry): number => {
  const leaf = geometry.type === "GeometryCollection" ? geometry.geometries[0] : geometry;
  if (leaf && (leaf.type === "MultiPoint" || leaf.type === "LineString")) {
    return leaf.coordinates.length;
  }

  return 0;
};
