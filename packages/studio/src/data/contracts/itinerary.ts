/**
 * The `studio.itinerary` verbs the data topic implements: the elevation profile's pace, its
 * bottom sheet and the marker that follows its cursor on the map.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The itinerary namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { lngLatSchema, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { profileSheetSnapSchema } from "../../chrome/stores/chrome.js";

/**
 * profileMarkerIconSchema is what fills the elevation follow-marker's head, in one of the two
 * forms the map renders.
 *
 * The `url` form carries a silhouette asset the consumer already ships (badge background,
 * glyph colour, and the asset url), so the marker reads as the itinerary's activity. The
 * `glyph` form names an entry in the map's generated marker-glyph table, which is how a
 * surface with no asset of its own paints a head without shipping a second copy of a glyph the
 * map already compiles.
 *
 * A union rather than one object with two optional sources: exactly one must be present, and
 * the boundary parse is where that is worth enforcing.
 *
 * `rotate` turns a glyph clockwise by that many degrees about its own centre. That is the
 * caller's business, not the glyph table's, since a compiled glyph is drawn at the angle the
 * icon set ships it. Only the `glyph` form takes it: a `url` silhouette is the consumer's own
 * asset, authored at the angle it wants.
 */
const profileMarkerIconSchema = z.union([
  z.object({ background: z.string(), color: z.string(), url: z.string() }),
  z.object({
    background: z.string(),
    color: z.string(),
    glyph: z.string(),
    rotate: z.number().optional(),
  }),
]);

/** Every `itinerary` verb the data topic implements, keyed by the name the bus dispatches. */
export const itineraryDataToolContracts = {
  "studio.itinerary.profile.pace.set": {
    capability: "embedding",
    description:
      "Set the reader's OWN travel pace for the open itinerary, in km/h on level ground, and re-time the profile's figures for it. Pass null to clear the override and return to the author's committed pace. Nothing is persisted: the itinerary's stored speeds are untouched and every other reader is served the author's figures.",
    input: z.object({ speedKmh: z.number().positive().nullable() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.profile.sheet.set": {
    capability: "embedding",
    description:
      "Open the elevation profile's bottom sheet to a snap point on a narrow viewport: 'peek' (the key figures alone), 'half' (plus the elevation chart), or 'full' (plus the surface and way-type analysis).",
    input: z.object({ snap: profileSheetSnapSchema }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.profileMarker.set": {
    capability: "embedding",
    description:
      "Show or clear a map marker at the elevation profile's hovered coordinate. Pass null to clear it.",
    input: z.object({
      // Omitted or null renders the plain white pin, so a caller that only wants the position
      // echoed never has to describe a head.
      icon: profileMarkerIconSchema.nullable().optional(),
      lngLat: lngLatSchema.nullable(),
    }),
    output: toolNoDataSchema,
  },
} as const;
