/**
 * Reading what is currently selected.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 */

import * as z from "zod";

import { emptyInput } from "../../bus/contracts/shared.js";
import { studioSnapshotSchema } from "./snapshot.js";

/** Every `studio.selection` verb a consumer can drive, keyed by the name the bus dispatches. */
export const selectionToolContracts = {
  "studio.selection.get": {
    capability: "authenticated",
    description:
      "Get the current studio selection: the focused segment or waypoint, by id and kind. The data always holds `selection`: `selection` is null when nothing is selected.",
    input: emptyInput,
    // The selection `studio.state.get` answers under `selection`, read off the snapshot's own
    // schema so the two cannot differ. It is null when nothing is selected, and the member is
    // there either way.
    output: z.strictObject({ selection: studioSnapshotSchema.shape.selection }),
  },
} as const;
