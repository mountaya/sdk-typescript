/**
 * The map's right-click menu: opening it on a point and dismissing it.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * Opening takes a coordinate and nothing else. The pixel the popup anchors at, the points of
 * interest under it, the zone it landed in and the active overlay's features there are all
 * resolved from the rendered map at dispatch time, so a caller opens the menu anywhere with a
 * coordinate alone, exactly as a right-click does.
 */

import * as z from "zod";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { namedLngLatSchema } from "../rules/coordinates.js";

/** Every `studio.contextmenu` verb a consumer can drive, keyed by the name the bus dispatches. */
export const contextMenuToolContracts = {
  "studio.contextmenu.close": {
    capability: "embedding",
    description: "Close the right-click context menu.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.contextmenu.open": {
    capability: "embedding",
    description: "Open the right-click context menu at a [lng, lat] coordinate.",
    input: z.object({ lngLat: namedLngLatSchema }),
    output: toolNoDataSchema,
  },
} as const;
