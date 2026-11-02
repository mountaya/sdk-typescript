/**
 * The coordinates a caller names, and the bounds they are held to.
 *
 * A tool takes a coordinate from one of two places, and the two are bounded differently. A pair
 * that arrives from a projection the caller already trusts (a via, a dragged handle) takes the
 * bus's shared, unbounded `lngLatSchema`. A pair a caller NAMES (a point to read, a place to
 * frame, a right-click to open a menu at) is held to the world here, because a named pair
 * outside it is a typo: `[45.9, 106.8]` is a pair written latitude first, and a renderer handed
 * it throws where a boundary would have said which member is wrong.
 *
 * The world's two limits are the ones `@mountaya/elements/geo` publishes (`LONGITUDE_LIMIT`,
 * the antimeridian, and `LATITUDE_LIMIT`, a pole), and this package declares neither. The
 * schemas over them are declared once, in this module, and every map, terrain and overlay
 * contract reads them from here. It sits under `rules/` and not beside those contracts: a
 * `contracts/` directory holds one tool-contract table per namespace module, and these are
 * schemas the tables are built from.
 */

import * as z from "zod";

import { LATITUDE_LIMIT, LONGITUDE_LIMIT } from "@mountaya/elements/geo";

/** A latitude inside the world, the poles included. */
const worldLatitudeSchema = z.number().min(-LATITUDE_LIMIT).max(LATITUDE_LIMIT);

/** A longitude inside one copy of the world, the antimeridian included. */
const worldLongitudeSchema = z.number().min(-LONGITUDE_LIMIT).max(LONGITUDE_LIMIT);

/**
 * worldLngLatSchema is a `[longitude, latitude]` inside one copy of the world.
 *
 * For a point a caller names to READ something at (a terrain sample, an overlay sample), where
 * a longitude past the antimeridian is as much a typo as a latitude past a pole, and is worth
 * refusing at the boundary over answering that nothing is loaded there.
 */
export const worldLngLatSchema = z.tuple([worldLongitudeSchema, worldLatitudeSchema]);

/**
 * worldBoundingBoxSchema is a `[west, south, east, north]` box inside one copy of the world.
 * Whether its corners are in order is the contract's own question, asked where the box is used.
 */
export const worldBoundingBoxSchema = z.tuple([
  worldLongitudeSchema,
  worldLatitudeSchema,
  worldLongitudeSchema,
  worldLatitudeSchema,
]);

/**
 * namedLngLatSchema is a `[longitude, latitude]` a caller names for the camera or the pointer:
 * its latitude is inside the world and its longitude is any finite number.
 *
 * The longitude is left unbounded on purpose. A map shows the world more than once, and a
 * right-click on a copy past the antimeridian names a longitude past 180, which a renderer
 * wraps. No latitude wraps, so one past a pole is refused.
 */
export const namedLngLatSchema = z.tuple([z.number(), worldLatitudeSchema]);

/**
 * namedBoundingBoxSchema is a `[west, south, east, north]` box a caller names for the camera:
 * its latitudes are inside the world and its longitudes are any finite numbers.
 *
 * A box whose west is east of its east is taken: it is the canonical form of a box across the
 * antimeridian, and the map client reads it by its corners.
 */
export const namedBoundingBoxSchema = z.tuple([
  z.number(),
  worldLatitudeSchema,
  z.number(),
  worldLatitudeSchema,
]);
