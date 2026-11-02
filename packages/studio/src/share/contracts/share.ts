/**
 * The share sheet: opening it and closing it.
 *
 * One namespace per module, assembled in `studioToolContracts` (`bus/contracts/studioTools.ts`).
 * The split is not filing: a namespace is the unit a consumer adopts and the unit a reviewer
 * reads, and a single table of every verb in the studio is neither.
 *
 * Both verbs are `authenticated` rather than `editor`, and the sheet needs no entitlement: any
 * itinerary or collection an organization owns is shareable through an "anyone with the link"
 * token. A personal resource holds no link, so `studio.share.open` refuses one with `forbidden`.
 *
 * The open takes the same `{ kind, id }` target the `studio.shareLink` verbs take, so one verb
 * opens the sheet for an itinerary and for a collection.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import { shareLinkTargetSchema } from "../rules/link.js";

/** studioShareCloseInput takes no fields: closing the modal clears its slot. */
const studioShareCloseInput = z.object({});

/** Every `studio.share` verb a consumer can drive, keyed by the name the bus dispatches. */
export const shareToolContracts = {
  "studio.share.close": {
    capability: "authenticated",
    description: "Close the share-link modal.",
    input: studioShareCloseInput,
    output: toolNoDataSchema,
  },
  "studio.share.open": {
    capability: "authenticated",
    description:
      "Open the share-link modal for an itinerary or a collection (`kind` and `id`), to see its read-only link anyone can open, create one where none is set, and copy it. Opening creates no link: an itinerary's link reaches that itinerary, a collection's reaches the collection and everything filed in it. Refused for a personal itinerary or collection: only an organization's resources can be shared by link.",
    input: shareLinkTargetSchema,
    output: toolNoDataSchema,
  },
} as const;
