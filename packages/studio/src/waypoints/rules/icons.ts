import * as z from "zod";

import { USER_WAYPOINT_ICONS, WAYPOINT_GLYPHS } from "@mountaya/elements/icons";

/**
 * The waypoint icon vocabulary as the mutation boundary reads it.
 *
 * Two schemas, and neither declares a vocabulary. The lists live in `@mountaya/elements/icons`,
 * beside the marker set that has to be able to DRAW each one, and `z.enum()` is applied to them
 * here: the direction the tie-break rule names, and the reason `./icons` ships no schema library.
 *
 * So the rendering family states its own glyph vocabulary without a dependency on the studio, and a
 * port reads a list rather than a zod schema: a vocabulary that exists only inside a schema is a
 * vocabulary every other language retypes by hand.
 */

/**
 * waypointIconSchema is the full renderer / sprite contract: every icon the generated
 * `WaypointIcon` enum carries, including the auto-emitted `flag-start` / `flag-end` endpoint
 * glyphs, so a sprite an itinerary tile references is always one the sprite generator can render.
 */
export const waypointIconSchema = z.enum(WAYPOINT_GLYPHS);

/**
 * userWaypointIconSchema is the subset a USER may claim, and it is the one every waypoint create /
 * recolor / icon tool validates against.
 *
 * `flag-start` and `flag-end` are excluded because the API auto-emits them at the head and tail of
 * a segment chain, so the bus rejects an attempt to claim an endpoint icon before any write goes
 * out, and the API applies the same rule as defence in depth.
 */
export const userWaypointIconSchema = z.enum(USER_WAYPOINT_ICONS);
