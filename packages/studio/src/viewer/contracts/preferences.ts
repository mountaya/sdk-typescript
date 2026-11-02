/**
 * The reader's own display preferences, as the studio applies them.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * These are display state, never a server write, which is why the one verb here is `embedding`: an
 * anonymous iframe visitor switches its own units and language through it.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import {
  languageSchema,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
  unitTemperatureSchema,
} from "../../search/rules/params.js";

/** Every `studio.preferences` verb a consumer can drive, keyed by the name the bus dispatches. */
export const preferencesToolContracts = {
  "studio.preferences.set": {
    capability: "embedding",
    description:
      "Update the viewer's display preferences (length, pace, slope, temperature units, language). `pace` chooses the FORM a travel rate is stated in: `per-time` is a speed (km/h or mph), `per-distance` is its reciprocal (min/km or min/mi), and the unit system still follows `length`. Only the units are available to the agent: the display language is switched by the user from the studio's own preferences control. Returns `unavailable` when the studio's viewer keeps no preferences.",
    // Every field is optional, so a caller changes only the units or language it means to, and
    // each reuses the shared enum that mirrors its backend value domain.
    input: z.object({
      language: languageSchema.optional(),
      length: unitLengthSchema.optional(),
      pace: unitPaceSchema.optional(),
      slope: unitSlopeSchema.optional(),
      temperature: unitTemperatureSchema.optional(),
    }),
    output: toolNoDataSchema,
  },
} as const;
