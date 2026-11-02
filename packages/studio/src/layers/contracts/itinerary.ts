/**
 * The `studio.itinerary` verb the layers topic implements: refetching the itinerary's tiles, with
 * the one declaration of the token those tiles are requested by.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The itinerary namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";

/** TILE_REVISION_MAX_LENGTH is the longest `revision` token the itinerary tiles accept. */
const TILE_REVISION_MAX_LENGTH = 64;

/**
 * tileRevisionShape is the syntax of the itinerary tiles' `revision` token: one integer, or two
 * joined by a hyphen, which is a change stream's id.
 */
const tileRevisionShape = /^[0-9]+(-[0-9]+)?$/;

/**
 * tileRevisionSchema is the itinerary tiles' `revision` query parameter: a change frame's stream
 * id, at most {@link TILE_REVISION_MAX_LENGTH} characters of {@link tileRevisionShape}.
 *
 * The one declaration of the token's syntax. The tile refresh verb takes it, and the change feed's
 * cache-bust token is the same parameter, so both read it rather than each writing the pattern.
 */
export const tileRevisionSchema = z.string().max(TILE_REVISION_MAX_LENGTH).regex(tileRevisionShape);

/** Every `itinerary` verb the layers topic implements, keyed by the name the bus dispatches. */
export const itineraryLayersToolContracts = {
  "studio.itinerary.tiles.refresh": {
    capability: "editor",
    description:
      "Refetch the itinerary vector tiles in place. Use it after a server-side import or rebake lands, so the client paints the persisted geometry without panning the camera.",
    input: z.object({
      // A change frame's stream id: one integer, or two joined by a hyphen. Riding it lets the
      // refetch resolve to a token-scoped immutable cache entry, so every peer busting for the
      // same change lands on one deterministic URL instead of one wall-clock URL each.
      revision: tileRevisionSchema.optional(),
    }),
    output: toolNoDataSchema,
  },
} as const;
