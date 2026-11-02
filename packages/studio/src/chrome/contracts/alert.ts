/**
 * The map's own alert strip: raising a message on it and clearing it.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 *
 * The strip holds one message. Raising a second replaces the first rather than stacking, which
 * is why there is a single `show` and not an add/remove pair.
 */

import * as z from "zod";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { MAP_ALERT_MESSAGE_MAX } from "../rules/mapAlert.js";
import { mapAlertSchema } from "../stores/chrome.js";

/** Every `studio.alert` verb a consumer can drive, keyed by the name the bus dispatches. */
export const alertToolContracts = {
  "studio.alert.dismiss": {
    capability: "embedding",
    description: "Dismiss the map-level alert if one is visible.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.alert.show": {
    capability: "embedding",
    description:
      "Show a map-level alert (info, warning, or error) at the bottom of the studio map.",
    // The tool's input is the store's alert with both halves swapped round: no `code`, and a
    // REQUIRED `message`. The two raisers are not the same. The studio's own handlers classify a
    // refusal and carry a `StudioAlertCode` the surface resolves, because that package has no
    // language to write a sentence in. This is the other door: an agent, or a host raising its
    // own notice, has prose it already localized and no code it could name, and offering the
    // studio's internal alert codes in the model-facing schema would invite it to raise one of
    // the studio's own refusals as though it were a notice of its own.
    input: mapAlertSchema
      .omit({ code: true })
      .extend({ message: z.string().min(1).max(MAP_ALERT_MESSAGE_MAX) }),
    output: toolNoDataSchema,
  },
} as const;
