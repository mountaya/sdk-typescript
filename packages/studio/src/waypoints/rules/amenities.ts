import * as z from "zod";

import { WAYPOINT_AMENITIES, WAYPOINT_PROPERTY_FORMATS } from "@mountaya/elements/icons";

/**
 * The waypoint amenity vocabulary as the mutation boundary reads it.
 *
 * Both schemas, and neither declares a vocabulary. The lists live in `@mountaya/elements/icons`,
 * beside the glyph rule that draws each one, and `z.enum()` is applied to them here: the direction
 * the tie-break rule names, and the reason `./icons` ships no schema library.
 *
 * The pin to the generated enum lives with the LIST rather than on a `satisfies z.ZodType<…>` over
 * the schema: the tuples are `satisfies readonly WireAmenity[]`, so a drift between what this
 * validates and what the contract admits fails at the declaration rather than at the schema.
 */

/**
 * waypointAmenitySchema validates one amenity a waypoint states: a fact about the PLACE rather than
 * the picture on its pin, so a hut drawn with `hut` may serve `water`, `hot-meal` and
 * `accommodation` at once.
 */
export const waypointAmenitySchema = z.enum(WAYPOINT_AMENITIES);

/**
 * waypointPropertyFormatSchema validates how a customer-defined field says what its value IS.
 *
 * A closed set rather than a free string, because it exists to stop a renderer guessing from the
 * digits: `3600` is a duration, a distance or a plain number depending on what the author meant.
 */
export const waypointPropertyFormatSchema = z.enum(WAYPOINT_PROPERTY_FORMATS);
