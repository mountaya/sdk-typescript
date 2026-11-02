/**
 * Finding the reader on the map, and the permission prompt that precedes it.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * The prompt is the studio's own, opened BEFORE the browser's permission UI, and that is why it
 * is several verbs rather than one. It gives the studio somewhere to say why it wants a fix, and
 * it gives a reader who already denied the permission somewhere to recover from: the browser
 * dialog has room for neither.
 */

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";

/** Every `studio.geolocate` verb a consumer can drive, keyed by the name the bus dispatches. */
export const geolocateToolContracts = {
  "studio.geolocate.confirm": {
    capability: "authenticated",
    description:
      "Confirm the geolocate prompt: close the modal, fetch the device location, and center the map on it. Returns `forbidden` when the permission to read the position is refused, and `unavailable` when the device gives no position or the page has no geolocation.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.geolocate.prompt.close": {
    capability: "authenticated",
    description: "Close the pre-prompt geolocate modal without requesting a location fix.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.geolocate.prompt.open": {
    capability: "authenticated",
    description: "Open the pre-prompt modal that asks the viewer to share their location.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
} as const;
