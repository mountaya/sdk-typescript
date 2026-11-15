/**
 * Abandoning an authoring session without committing it.
 *
 * One namespace per module, assembled in {@link studioToolContracts}. The split is not filing: a
 * namespace is the unit a consumer adopts and the unit a reviewer reads, and a single table of
 * every verb in the studio is neither.
 *
 * The discard verb is cross-family on purpose. A segment edit, a waypoint session and a zone
 * reshape are three different engines with three different teardowns, and a caller leaving the
 * editor (a back button, a route guard) knows only that it is leaving. So it names the
 * intent and the studio resolves which session that means.
 */

import * as z from "zod";

import { emptyInput, toolNoDataSchema } from "../../bus/contracts/shared.js";

/** Every `studio.edit` verb a consumer can drive, keyed by the name the bus dispatches. */
export const editToolContracts = {
  "studio.edit.discardActive": {
    capability: "authenticated",
    description:
      "Discard whichever authoring edit is armed (segment, waypoint, or zone), let go of what the editor's forms held unsaved, and return to the clean no-edit state. A no-op when nothing is being edited.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.edit.formUnsaved.set": {
    capability: "authenticated",
    description:
      "Record whether a form whose fields the editor draws (the itinerary's form, or a waypoint's details) holds something unsaved, so leaving the editor asks first.",
    input: z.object({
      form: z.enum(["itinerary", "waypointDetails"]),
      unsaved: z.boolean(),
    }),
    output: toolNoDataSchema,
  },
} as const;
