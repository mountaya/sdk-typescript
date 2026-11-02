/**
 * The `studio.overlay` verbs the chrome topic implements: reading which overlays are active and
 * which exist, and setting the instant the time-aware ones read at.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The overlay namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { overlayTimestampSchema } from "../../layers/contracts/overlay.js";
import { studioSnapshotSchema } from "./snapshot.js";

/**
 * Every `studio.overlay` verb the chrome topic implements, keyed by the name the bus dispatches.
 */
export const overlayChromeToolContracts = {
  "studio.overlay.getActive": {
    capability: "authenticated",
    description:
      "Get the currently active overlay, the stacked enrichment overlays, the base terrain, and the shared overlay timestamp.",
    input: emptyInput,
    // What `studio.state.get` answers under `overlays`, read off the members of the snapshot's
    // own schema so the two cannot differ, and strict: an answer holding a member more is one the
    // compiler takes, and the testing bus refuses it.
    output: z.strictObject(studioSnapshotSchema.shape.overlays.shape),
  },
  "studio.overlay.listAvailable": {
    capability: "authenticated",
    description:
      "List every available map overlay with its classification: kind (vector = sampleable feature properties; dem-surface = sample via the terrain tools; raster-visual = display only), whether it is timestamp-aware, and its zoom range. Use it to pick the right inspection tool for an overlay.",
    input: emptyInput,
    // The catalog `studio.state.get` answers under `catalog.overlays`, each entry classified by
    // the snapshot's own schema.
    output: z.strictObject({ overlays: studioSnapshotSchema.shape.catalog.shape.overlays }),
  },
  "studio.overlay.timestamp.set": {
    capability: "embedding",
    description:
      "Set the instant the time-aware overlays read at: the forecast tiles and the hillshade sun angle. An RFC 3339 date and time with its offset (2026-03-14T09:26:53Z); null clears it back to now.",
    input: z.object({ timestamp: overlayTimestampSchema.nullable() }),
    output: toolNoDataSchema,
  },
} as const;
