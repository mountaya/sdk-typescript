import type { Polygon, Position } from "geojson";

import { LONGITUDE_LIMIT } from "../../geo/rules/longitude.js";
import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { clampCoordinatePrecision } from "./insertVertex.js";

/**
 * The frame of an edit: where on the globe TerraDraw's own range of longitudes is laid.
 *
 * TerraDraw holds a longitude from -180 to 180 and nothing else: it refuses a programmatic write
 * past either end, and its select mode refuses a drag that would carry a position there. A zone
 * astride the antimeridian is one continuous ring whose longitudes run past 180, so written as it
 * is, the library never holds it. Cut at the line it would be two shapes, and wrapped position by
 * position it would be a ring around the rest of the planet.
 *
 * So an engine lays the library's range around the shape. The frame is the world longitude the
 * library's zero stands for: a position is written into the library as its longitude less the
 * frame, read back as its longitude plus the frame, and drawn and hit-tested through an adapter
 * that does the same ({@link FramedMapLibreAdapter}). With the frame at 180 the ring from 179.4 to
 * 180.6 is held as -0.6 to 0.6, well inside the range, and is read back as the continuous ring it
 * was written as. A longitude shift moves no distance, no bearing and no Web Mercator length, so
 * every measurement the library makes inside the frame is the one it would make on the globe.
 *
 * Pure arithmetic. Nothing here touches a renderer or the library.
 */

/**
 * DrawFrame is the frame one edit is held in, shared by the engine that writes and reads the
 * shape and by the adapter that draws it.
 *
 * It is one object the engine changes in place, so the adapter built over it reads the frame of
 * the moment on every projection and every render.
 */
export interface DrawFrame {
  /**
   * The world longitude the drawing library's zero stands for, in degrees: a whole number of half
   * turns, 0 for a shape nearer the prime meridian than the antimeridian.
   */
  longitude: number;
}

/**
 * frameLongitudeFor answers the frame that holds a set of longitudes best: the whole number of
 * half turns nearest the middle of their span.
 *
 * The middle of the span is then at most a quarter turn from the frame, so a span of half a turn
 * or less lies whole inside the range the library holds, with at least a quarter turn of room on
 * each side of its middle for a drag.
 *
 * @param longitudes World longitudes in degrees, continuous: a ring astride the antimeridian
 * runs past 180 and never jumps a turn.
 * @returns The frame's longitude in degrees, a multiple of 180. 0 for no longitude at all and for
 * a set that holds one that is not finite, which the library then refuses for what it is.
 */
export const frameLongitudeFor = (longitudes: readonly number[]): number => {
  let west = Number.POSITIVE_INFINITY;
  let east = Number.NEGATIVE_INFINITY;
  for (const longitude of longitudes) {
    if (!Number.isFinite(longitude)) {
      return 0;
    }

    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
  }

  if (west > east) {
    return 0;
  }

  // The sum with zero writes a negative zero as zero, so a frame compares and prints as one value.
  return LONGITUDE_LIMIT * Math.round((west + east) / 2 / LONGITUDE_LIMIT) + 0;
};

/**
 * polygonFrameLongitude answers the frame a polygon is held in: {@link frameLongitudeFor} over
 * the longitudes of every ring.
 */
export const polygonFrameLongitude = (geometry: Polygon): number =>
  frameLongitudeFor(geometry.coordinates.flatMap((ring) => ring.map(([lng = 0]) => lng)));

/**
 * intoFrame writes a world position as the library holds it inside a frame: its longitude less
 * the frame and its latitude, alone, at the nine decimals the library takes.
 *
 * @param position A world position, `[longitude, latitude]` in degrees. A third ordinate is left
 * out.
 * @param frameLongitude The frame's longitude, in degrees.
 */
export const intoFrame = (position: Position, frameLongitude: number): [number, number] =>
  clampCoordinatePrecision([(position[0] ?? 0) - frameLongitude, position[1] ?? 0]);

/**
 * outOfFrame reads a position the library holds inside a frame as the world position it stands
 * for: its longitude plus the frame, at nine decimals.
 *
 * It is the inverse of {@link intoFrame}: a position of nine decimals or fewer written into a
 * frame and read out of it is the position that was written, digit for digit, since the rounding
 * at each step absorbs what the sum loses.
 *
 * @param position A position as the library holds it, `[longitude, latitude]` in degrees.
 * @param frameLongitude The frame's longitude, in degrees.
 */
export const outOfFrame = (position: Position, frameLongitude: number): [number, number] =>
  clampCoordinatePrecision([(position[0] ?? 0) + frameLongitude, position[1] ?? 0]);

/**
 * shownCopyOffset answers which copy of the world a map shows, measured from a frame: the whole
 * number of turns, in degrees, that brings the frame's middle nearest the map's centre.
 *
 * A map that renders copies of the world keeps its centre within one turn and draws every
 * feature on each copy, so the shape a frame holds is on screen at its world longitude plus this
 * offset, and a pointer over it reads that longitude too. Added on the way to the screen and
 * taken off on the way back, it keeps a shape astride the antimeridian under the pointer whichever
 * side of the line the centre sits.
 *
 * @param frameLongitude The frame's longitude, in degrees.
 * @param centerLongitude The longitude of the map's centre, in degrees.
 * @returns A multiple of 360, in degrees. 0 while the centre is less than half a turn from the
 * frame.
 */
export const shownCopyOffset = (frameLongitude: number, centerLongitude: number): number =>
  DEGREES_PER_TURN * Math.round((centerLongitude - frameLongitude) / DEGREES_PER_TURN) + 0;
