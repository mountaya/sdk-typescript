/**
 * The `studio.itinerary` verb the chrome topic implements: reading the active itinerary.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The itinerary namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { emptyInput } from "../../bus/contracts/shared.js";
import { studioSnapshotSchema } from "./snapshot.js";

/** Every `itinerary` verb the chrome topic implements, keyed by the name the bus dispatches. */
export const itineraryChromeToolContracts = {
  "studio.itinerary.getActive": {
    capability: "authenticated",
    description:
      "Get the active itinerary: its id, name, the segments (id, name, mode, length in km, start/end [lng,lat], and the stored elevation profile: ascent/descent in m, altitude min/max in m, steepest up/down gradient in degrees), and the waypoints (id, name, position, mode). Read the start point from here rather than asking the user for it. The data always holds `itinerary`: `itinerary` is null when no itinerary is open.",
    input: emptyInput,
    // The summary `studio.state.get` answers under `itinerary`, read off the snapshot's own
    // schema so the two cannot differ. It is null when no itinerary is open, and the member is
    // there either way.
    output: z.strictObject({ itinerary: studioSnapshotSchema.shape.itinerary }),
  },
} as const;
