/**
 * The `studio.collection` verbs the zones topic implements: filing a zone into a collection and
 * taking it out.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The collection namespace is implemented by more than one topic, so each states
 * the verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one
 * table.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";

/** The two ids a zone's membership in a collection is keyed on. */
const zoneMembershipInput = z.object({
  collectionId: z.string(),
  zoneId: z.string(),
});

/**
 * Every `studio.collection` verb the zones topic implements, keyed by the name the bus dispatches.
 */
export const collectionZonesToolContracts = {
  "studio.collection.addZone": {
    capability: "editor",
    description: "Add a zone to a collection.",
    input: zoneMembershipInput,
    output: toolNoDataSchema,
  },
  "studio.collection.removeZone": {
    capability: "editor",
    description: "Remove a zone from a collection.",
    input: zoneMembershipInput,
    output: toolNoDataSchema,
  },
} as const;
