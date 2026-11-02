/**
 * Street View: opening it on a point, moving it, closing it.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * `open` and `move` take the same position because they are the same write: the panorama's
 * position is one slot, and a walker stepping forward is the Maps SDK reporting a new value
 * for it. They are two verbs so that a consumer can tell the two apart in a transcript.
 */

import * as z from "zod";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { streetviewPositionSchema } from "../../chrome/stores/chrome.js";

/** Every `streetview` verb a consumer can drive, keyed by the name the bus dispatches. */
export const streetViewToolContracts = {
  "studio.streetview.close": {
    capability: "embedding",
    description: "Close the Street View panorama.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.streetview.corridor.set": {
    capability: "embedding",
    description: "Draw or clear the Street View droppable-corridor band on the map.",
    input: z.object({
      lines: z.array(z.array(z.tuple([z.number(), z.number()]))).nullable(),
      radiusMeters: z.number().positive(),
    }),
    output: toolNoDataSchema,
  },
  "studio.streetview.coverage.set": {
    capability: "embedding",
    description: "Show or hide the Street View coverage overlay on the map.",
    input: z.object({ visible: z.boolean() }),
    output: toolNoDataSchema,
  },
  "studio.streetview.move": {
    capability: "embedding",
    description: "Update the Street View open position as the walker steps forward.",
    input: streetviewPositionSchema,
    output: toolNoDataSchema,
  },
  "studio.streetview.open": {
    capability: "embedding",
    description: "Open the Street View panorama at a [lng, lat] coordinate.",
    input: streetviewPositionSchema,
    output: toolNoDataSchema,
  },
} as const;
