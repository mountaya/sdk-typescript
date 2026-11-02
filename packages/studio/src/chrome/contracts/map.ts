/**
 * The `studio.map` verb the chrome topic implements: reading the live map view.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The map namespace is implemented by more than one topic, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { emptyInput, lngLatSchema } from "../../bus/contracts/shared.js";

/** Every `map` verb the chrome topic implements, keyed by the name the bus dispatches. */
export const mapChromeToolContracts = {
  "studio.map.getView": {
    capability: "authenticated",
    description: "Get the live map view: center [lng, lat], zoom, and bearing in degrees.",
    input: emptyInput,
    // The camera as the live map reports it. It holds no bounds: `studio.state.get` answers
    // those, and they are the open itinerary's extent.
    output: z.strictObject({ bearing: z.number(), center: lngLatSchema, zoom: z.number() }),
  },
} as const;
