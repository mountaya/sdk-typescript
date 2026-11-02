/**
 * The `studio.overlay` verbs the search topic implements: showing and hiding the POI groups on
 * the map.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The overlay namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import { POI_GROUP_IDS } from "../rules/poiGroups.js";

/**
 * poiGroupIdSchema validates one POI group id against the canonical set in
 * `search/rules/poiGroups.ts`. Zod-first because the value crosses the bus boundary from a
 * human toggle or an agent call into the store's grouped POI state; deriving the enum from
 * {@link POI_GROUP_IDS} keeps the accepted vocabulary in lockstep with the group set, so a
 * group added there is accepted here with no second edit.
 */
export const poiGroupIdSchema = z.enum(POI_GROUP_IDS);

/**
 * setPoiGroupInput validates a single-group toggle: the group to flip and
 * whether it should be enabled. Shared with the per-group POI tool so the bus
 * rejects an unknown group id before the handler reaches the store.
 */
export const setPoiGroupInput = z.object({
  enabled: z.boolean(),
  group: poiGroupIdSchema,
});

/**
 * SetPoiGroupInput is the validated single-group toggle payload, derived from
 * setPoiGroupInput.
 */
export type SetPoiGroupInput = z.infer<typeof setPoiGroupInput>;

/**
 * setPoiDisplayInput validates the all-groups POI display toggle: whether every
 * group should be enabled (true) or every group hidden (false). Shared with the
 * POI display tool, the show-all / hide-all switch the overlay menu's header
 * drives.
 */
export const setPoiDisplayInput = z.object({
  enabled: z.boolean(),
});

/**
 * SetPoiDisplayInput is the validated all-groups display toggle payload, derived
 * from setPoiDisplayInput.
 */
export type SetPoiDisplayInput = z.infer<typeof setPoiDisplayInput>;

/**
 * Every `studio.overlay` verb the search topic implements, keyed by the name the bus dispatches.
 */
export const overlaySearchToolContracts = {
  "studio.overlay.pois.display.set": {
    capability: "authenticated",
    description:
      "Show or hide every POI group on the map at once. Hiding all removes the POI overlay; showing all re-adds it with every group visible. Returns `upgrade-required` on a show for a viewer who does not hold `map-pois`, for whom the map draws no point of interest.",
    input: setPoiDisplayInput,
    output: toolNoDataSchema,
  },
  "studio.overlay.pois.group.set": {
    capability: "authenticated",
    description:
      "Show or hide a single POI group on the map (water, toilets, parking, health, lodging, food, or viewpoints). Hiding the last visible group removes the POI overlay; showing one re-adds it. Returns `upgrade-required` on a show for a viewer who does not hold `map-pois`, for whom the map draws no point of interest.",
    input: setPoiGroupInput,
    output: toolNoDataSchema,
  },
} as const;
