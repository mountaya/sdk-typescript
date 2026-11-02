/**
 * The side navigation's own state.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 *
 * Every secondary sidenav body routes its back affordance through the one verb here, so the
 * chrome contract stays uniform however deep the surface is.
 */

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";

/** Every `studio.sidenav` verb a consumer can drive, keyed by the name the bus dispatches. */
export const sidenavToolContracts = {
  "studio.sidenav.back": {
    capability: "authenticated",
    description:
      "Go back from what the studio sidenav shows: close the zone, create, import or suggest surface and show what was behind it, or leave the open itinerary for the list. From an import or a suggestion that stages a draft it asks first, and a yes discards the draft; one that stages none keeps its session.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
} as const;
