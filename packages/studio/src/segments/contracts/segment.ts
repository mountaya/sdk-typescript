/**
 * Segment verbs that are not scoped to one itinerary.
 *
 * One namespace per module, assembled into `studioToolContracts` (`bus/contracts/studioTools.ts`).
 * The split is not filing: a namespace is the unit a consumer adopts and the unit a reviewer reads,
 * and a single table of every verb in the studio is neither.
 *
 * Both verbs are geometry reads against the segment the studio already holds: no map, no network,
 * no itinerary id. That is what separates them from the `studio.itinerary.segment.*` family, which
 * writes and therefore names the itinerary it writes to.
 */

import * as z from "zod";

import { lngLatSchema } from "../../bus/contracts/shared.js";

/** Every `studio.segment` verb a consumer can drive, keyed by the name the bus dispatches. */
export const segmentToolContracts = {
  "studio.segment.length": {
    capability: "authenticated",
    description:
      "Measure the length in meters of an itinerary segment's line, read from its stored geometry. Deterministic: no map or network needed.",
    input: z.object({ segmentId: z.string() }),
    output: z.strictObject({ meters: z.number() }),
  },
  "studio.segment.pointAtFraction": {
    capability: "authenticated",
    description:
      "Return the [lng, lat] at a fraction (0–1) along an itinerary segment's length, measured along the path (e.g. 0.33 for the first third). Deterministic: no map or network needed.",
    // The fraction is range-checked at the boundary so an out-of-range value is refused before
    // the geometry walk: 0 is the start, 0.5 the midpoint, 1 the end.
    input: z.object({ fraction: z.number().min(0).max(1), segmentId: z.string() }),
    output: z.strictObject({ lngLat: lngLatSchema }),
  },
} as const;
