/**
 * The floating panels the map's control stack opens.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import { studioPanelSchema } from "../stores/chrome.js";

/** Every `panel` verb a consumer can drive, keyed by the name the bus dispatches. */
export const panelToolContracts = {
  "studio.panel.close": {
    capability: "embedding",
    description: "Close whichever floating studio panel (layers or preferences) is open.",
    input: z.object({}),
    output: toolNoDataSchema,
  },
  "studio.panel.toggle": {
    capability: "embedding",
    description:
      "Toggle a floating studio panel (layers or preferences); opening one replaces whichever panel was open.",
    input: z.object({ panel: studioPanelSchema }),
    output: toolNoDataSchema,
  },
} as const;
