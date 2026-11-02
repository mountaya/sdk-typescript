/**
 * Overlays: the layers drawn over the base map, and reading what they say.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * Two shapes live here and the difference is worth naming, because a caller who mixes them up
 * gets nothing back and no error. A CLASSIC overlay is exclusive: one at a time, set through
 * `studio.overlay.set`. An ENRICHMENT stacks on top of whichever classic overlay is active, so
 * the store keeps a SET of them and they are toggled through `studio.overlay.enrichment.set`.
 * Both are named by the same kind of slug, and the manifest is what says which is which:
 * `studio.overlay.listAvailable` answers it.
 *
 * A `studio.overlay` verb another topic implements is stated in that topic's own contracts, in a
 * module of this name.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import { SAMPLES_MAX, SAMPLES_MIN } from "../../map/contracts/terrain.js";
import { worldLngLatSchema } from "../../map/rules/coordinates.js";
import { overlayFeatureSchema } from "../../map/rules/mapEvents.js";

/**
 * overlaySlugSchema is an overlay's identifier, resolved against the layers manifest.
 *
 * A free string rather than an enum, and that is a decision rather than laziness: the overlay
 * catalog is served, not compiled, so an organization's own overlays exist in the manifest and
 * in no union anywhere. `studio.overlay.listAvailable` is how a caller learns the valid set.
 */
const overlaySlugSchema = z.string().min(1);

/**
 * overlayTimestampSchema is the instant a forecast overlay is read at: an RFC 3339 date and
 * time with its offset (`2026-03-14T09:26:53Z`, `2026-03-14T10:26:53+01:00`).
 *
 * A string that names no instant is refused here and never reaches the store. The store's
 * readers take the value as an instant: a tile url is stamped with it and the zone layers are
 * filtered against it, and neither has an answer for "tomorrow".
 *
 * The server rounds it to the hour. The tiles are generated per hour, so a minute is not a
 * distinction the data can make.
 */
export const overlayTimestampSchema = z.string().datetime({ offset: true });

/**
 * overlayFeaturesSchema is the features a vector overlay renders under one point, each as its
 * display properties. It is empty where the overlay has no feature at the zoom it was read at.
 */
const overlayFeaturesSchema = z.array(overlayFeatureSchema);

/**
 * overlayPointSampleSchema is what `studio.overlay.sampleAt` answers: the point and the overlay
 * as named, the features under the point, and `covered`, which is whether there is any.
 */
const overlayPointSampleSchema = z.strictObject({
  covered: z.boolean(),
  lngLat: worldLngLatSchema,
  overlay: overlaySlugSchema,
  properties: overlayFeaturesSchema,
});

/**
 * overlaySegmentSamplesSchema is what `studio.overlay.sampleAlongSegment` answers: the overlay
 * as named, the segment's length in kilometers, and one sample per point in the order of the
 * line, each with its distance from the start in kilometers.
 *
 * `count` is how many points were read and `coveredCount` how many of them had a feature.
 */
const overlaySegmentSamplesSchema = z.strictObject({
  count: z.number().int(),
  coveredCount: z.number().int(),
  overlay: overlaySlugSchema,
  samples: z.array(z.strictObject({ distanceKm: z.number(), properties: overlayFeaturesSchema })),
  totalDistanceKm: z.number(),
});

/**
 * Every `studio.overlay` verb the layers topic implements, keyed by the name the bus dispatches.
 */
export const overlayToolContracts = {
  "studio.overlay.category.set": {
    capability: "embedding",
    description:
      "Set the active overlay category shown in the layers panel (null clears the explicit choice, so the panel falls back to the category owning the active overlay).",
    input: z.object({ slug: overlaySlugSchema.nullable() }),
    output: toolNoDataSchema,
  },
  "studio.overlay.enrichment.set": {
    capability: "embedding",
    description:
      "Toggle an enrichment overlay (e.g. hillshade or pois) on or off by its slug. Enrichment overlays stack on top of the active classic overlay; use this instead of studio.overlay.set for any overlay in the 'enrichment' category. Turning pois off hides every POI group, and turning it on with no group visible shows the default groups. Turning one on returns `upgrade-required` for a viewer the map draws it for nobody: `pois` needs `map-pois`, and every other enrichment `map-overlays`, each in the scope in view, whose answer follows the organization's agreement and, under a publishable key, its safety rules (the overlay allowlist). Turning one off is answered for every viewer.",
    input: z.object({ enabled: z.boolean(), overlay: overlaySlugSchema }),
    output: toolNoDataSchema,
  },
  "studio.overlay.sampleAlongSegment": {
    capability: "authenticated",
    description:
      "Enable a vector overlay, frame an itinerary segment, wait for the tiles to render, then sample the overlay's feature properties at evenly-spaced points along the segment. Returns each sample's distance from the start (km) and the overlay feature properties there. Omit `samples` to let the studio choose how closely to read the route. Returns `no-map` when the map has not drawn the overlay yet: ask again. Returns `upgrade-required` for a viewer who does not hold `map-overlays` in the scope in view, whose answer follows the organization's agreement and, under a publishable key, its safety rules (the overlay allowlist).",
    input: z.object({
      overlay: overlaySlugSchema,
      // Optional rather than defaulted: the handler reads its own count for an omitted one, so
      // the published schema states no number a model would take for the one to send.
      samples: z.number().int().min(SAMPLES_MIN).max(SAMPLES_MAX).optional(),
      segmentId: z.string(),
      timestamp: overlayTimestampSchema.optional(),
    }),
    output: overlaySegmentSamplesSchema,
  },
  "studio.overlay.sampleAt": {
    capability: "authenticated",
    description:
      "Read a vector overlay's feature properties at a single [lng, lat]. Enables the overlay, frames the point, waits for the tiles to render, then samples (e.g. the temperature or snow depth at a coordinate). Rejects raster and terrain overlays: use the terrain tools for surface analysis. Returns `no-map` when the map has not drawn the overlay yet: ask again. Returns `upgrade-required` for a viewer who does not hold `map-overlays` in the scope in view, whose answer follows the organization's agreement and, under a publishable key, its safety rules (the overlay allowlist).",
    input: z.object({
      // A sample point is a coordinate a caller named, so it is held to the world: a point
      // outside it would frame a camera and answer that the overlay has no feature there.
      lngLat: worldLngLatSchema,
      overlay: overlaySlugSchema,
      timestamp: overlayTimestampSchema.optional(),
    }),
    output: overlayPointSampleSchema,
  },
  "studio.overlay.set": {
    capability: "embedding",
    description:
      "Activate a map overlay by slug, or clear the active overlay (null). A slug returns `upgrade-required` for a viewer who does not hold `map-overlays` in the scope in view, whose answer follows the organization's agreement and, under a publishable key, its safety rules (the overlay allowlist). A clear is answered for every viewer.",
    input: z.object({ overlay: overlaySlugSchema.nullable() }),
    output: toolNoDataSchema,
  },
} as const;
