/**
 * Narrowing the Data API's coordinate arrays into fixed tuples, and framing a viewport.
 *
 * Coordinates arrive over GraphQL as `[Float!]`: a list of unknown length, nullable at the
 * top. Every consumer of one wants a pair or a box, and the compiler cannot give it: a
 * `number[]` destructured into two names type-checks against an empty array and produces
 * `undefined` at runtime, where a camera call then flies to NaN and the map goes blank with
 * nothing raised. These narrow at the boundary instead, answering `undefined` for anything
 * that is not the shape: a box is exactly four finite numbers, and a point is the place a
 * position names, its first two.
 *
 * Pure arithmetic. Nothing here touches a renderer.
 */

import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { LATITUDE_LIMIT, LONGITUDE_LIMIT, wrapLongitude } from "./longitude.js";
import type { BoundingBox } from "./types.js";

/**
 * The widest and tallest box, in degrees, the Data API's search accepts as its `bbox`. A box
 * that breaks it is refused by the places, POIs and ways targets rather than searched.
 */
const SEARCH_BOX_MAX_SPAN_DEGREES = 90;

/** clamp bounds a value to [min, max]. */
const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), max);

/**
 * pointTuple narrows a coordinate list to the `[lng, lat]` pair it names, or `undefined` where it
 * names no place: the upstream omitted it, sent fewer than two values, or smuggled a null or a
 * non-finite number into either.
 *
 * A position is a place where its first two values are, so one that states an altitude after
 * them is still that place, and the pair is the longitude and the latitude alone.
 */
export const pointTuple = (
  input: readonly number[] | null | undefined,
): [number, number] | undefined => {
  if (input === null || input === undefined || input.length < 2) {
    return undefined;
  }

  const [a, b] = input;

  if (
    typeof a !== "number" ||
    typeof b !== "number" ||
    !Number.isFinite(a) ||
    !Number.isFinite(b)
  ) {
    return undefined;
  }

  return [a, b];
};

/**
 * boundsTuple narrows a coordinate list to a `[west, south, east, north]` box, or `undefined`
 * where the upstream omitted it, sent any length but four, or smuggled a null or a non-finite
 * number into it.
 */
export const boundsTuple = (
  input: readonly number[] | null | undefined,
): BoundingBox | undefined => {
  if (input?.length !== 4) {
    return undefined;
  }

  const [a, b, c, d] = input;

  if (
    typeof a !== "number" ||
    typeof b !== "number" ||
    typeof c !== "number" ||
    typeof d !== "number" ||
    !Number.isFinite(a) ||
    !Number.isFinite(b) ||
    !Number.isFinite(c) ||
    !Number.isFinite(d)
  ) {
    return undefined;
  }

  return [a, b, c, d];
};

/**
 * viewportBoundsFrom approximates the box a camera is looking at, from its centre and zoom,
 * as a box the Data API's search accepts.
 *
 * What a viewport-restricted search sends as its `bbox`. A camera reports a centre and a
 * zoom, not an extent, so the span comes from the Web Mercator identity (360 degrees over
 * 2^zoom tiles across the world), with the latitude span compressed by the cosine of the
 * centre's latitude, since a degree of longitude narrows toward the poles.
 *
 * The box is always one the search accepts: longitudes within [-180, 180], latitudes within
 * [-90, 90], each minimum below its maximum, and each axis at most 90 degrees.
 * - The centre's longitude is wrapped first, because a map panned across the antimeridian
 *   reports 197.5 for the place the wire writes as -162.5.
 * - Each axis is capped at 90 degrees, so a camera zoomed out past zoom 2 asks about the
 *   90-degree box around its centre rather than a wider one the search refuses.
 * - An edge running past the antimeridian or a pole is clamped there. The part of the view
 *   across the antimeridian is not searched: the search takes each minimum strictly below its
 *   maximum, so one box cannot cross the line.
 *
 * Deliberately approximate: it does not read the container's aspect ratio and does not need
 * to, because the box scopes a search rather than drawing a frame, and the camera's centre goes
 * beside it as the focus results are ranked around. The cosine is floored so a near-polar
 * camera still asks about a box with height in it.
 */
export const viewportBoundsFrom = (center: [number, number], zoom: number): BoundingBox => {
  const lng = wrapLongitude(center[0]);
  const lat = clamp(center[1], -LATITUDE_LIMIT, LATITUDE_LIMIT);
  const span = Math.min(DEGREES_PER_TURN / 2 ** zoom, SEARCH_BOX_MAX_SPAN_DEGREES);
  const latSpan = span * Math.max(0.05, Math.cos(lat * DEGREES_TO_RADIANS));

  return [
    clamp(lng - span / 2, -LONGITUDE_LIMIT, LONGITUDE_LIMIT),
    clamp(lat - latSpan / 2, -LATITUDE_LIMIT, LATITUDE_LIMIT),
    clamp(lng + span / 2, -LONGITUDE_LIMIT, LONGITUDE_LIMIT),
    clamp(lat + latSpan / 2, -LATITUDE_LIMIT, LATITUDE_LIMIT),
  ];
};
