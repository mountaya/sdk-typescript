import type { GeometryCollection, LineString, MultiPoint, Position } from "geojson";

import { buildGeometryCollection } from "./geometry.js";

/**
 * SEGMENT_MIN_VIAS is the fewest handle coordinates a segment draft needs to be committable,
 * whatever its mode: two points are the fewest that form a routed line (directions) or a
 * freehand line (linestring).
 *
 * It is the one floor the commit-side check ({@link DIRECTIONS_VIA_MIN}, and the linestring
 * minimum), the editing tooltip's "add a point / reshape" copy and the on-map Save's disabled
 * state all read, so the three cannot disagree.
 */
export const SEGMENT_MIN_VIAS = 2;

/**
 * DIRECTIONS_VIA_MIN and DIRECTIONS_VIA_MAX bound the vias a directions segment may carry.
 *
 * The Mountaya API routes between the vias and refuses a count outside 2 to 45 inclusive, so the
 * studio's bus holds a write to the same window before it is sent: a single via cannot form a
 * route, and the router caps the request at 45. The lower bound is the mode-neutral
 * {@link SEGMENT_MIN_VIAS}.
 */
export const DIRECTIONS_VIA_MIN = SEGMENT_MIN_VIAS;

/**
 * DIRECTIONS_VIA_MAX is the most vias a directions segment carries; {@link DIRECTIONS_VIA_MIN}
 * states the window.
 */
export const DIRECTIONS_VIA_MAX = 45;

/**
 * DIRECTIONS_VIA_COUNTER_THRESHOLD is the via count past which the editing tooltip
 * stops teaching the gesture and starts reporting headroom instead ("38 / 45
 * points"). Someone who has placed thirty points does not need to be told to click
 * to add one; what they cannot otherwise see is how close the draft is to the cap,
 * and reaching it unwarned is what makes a segment look like it silently stopped
 * drawing. Directions only: a freehand line has no maximum.
 */
export const DIRECTIONS_VIA_COUNTER_THRESHOLD = 30;

/**
 * buildSegmentGeometry builds the GeometryCollection a segment write sends for the given mode: a
 * collection of one member, which every segment write accepts in place of the bare geometry it
 * holds, and which the Mountaya API never answers.
 *
 * - directions: a single MultiPoint of the vias the router is asked to route through. The API
 *   computes the routed LineString and its metrics, so the client sends only the vias (2 to 45)
 *   and reconciles by fetching the routed geometry again. This is the shape of a create and of
 *   an update: the routed line is never sent. A read answers the routed LineString beside the
 *   MultiPoint of the vias, in a collection of two.
 * - linestring: a single LineString the user shaped freehand, never routed. The API simplifies
 *   it to remove GPS jitter and resamples it for its elevation profile. A read answers the bare
 *   LineString it keeps, or, where the resampling added positions, a collection of that line
 *   and a MultiPoint of the vertices drawn.
 *
 * The coordinates come straight from the edit draft, the handle coordinates the map
 * adapter reads back. Build on save: the loader flattens whatever shape a read answers
 * into its leaves, so a bare geometry and a collection read alike.
 *
 * @param mode Which of the two shapes the write takes.
 * @param coordinates The vias or the line's vertices, in order. The list is read and not kept,
 * so one held `readonly` is taken as it is.
 * @returns A collection whose one leaf holds a list of its own: a handle the draft gains
 * afterwards is no part of the geometry built. Each position is the caller's own.
 */
export const buildSegmentGeometry = (
  mode: "directions" | "linestring",
  coordinates: readonly Position[],
): GeometryCollection => {
  if (mode === "directions") {
    const vias: MultiPoint = { coordinates: [...coordinates], type: "MultiPoint" };

    return buildGeometryCollection([vias]);
  }

  const line: LineString = { coordinates: [...coordinates], type: "LineString" };

  return buildGeometryCollection([line]);
};
