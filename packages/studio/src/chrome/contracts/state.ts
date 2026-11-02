/**
 * Reading the studio's state as a whole.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 */

import { emptyInput } from "../../bus/contracts/shared.js";
import { studioSnapshotSchema } from "./snapshot.js";

/** Every `studio.state` verb a consumer can drive, keyed by the name the bus dispatches. */
export const stateToolContracts = {
  "studio.state.get": {
    capability: "authenticated",
    description:
      "Get the current studio state: the active itinerary (segments + waypoints), the selection, any open edit session and its current draft, the enabled overlays, the map camera (center, zoom and bearing), the unit/locale preferences, and the available-overlay catalog. `view.bounds` is the open itinerary's extent, or the center point when none is open, never the box the map shows. Call it to refresh context after changing the workspace, or to read the live draft of an edit you proposed (segment vias, waypoint position, or zone geometry) so you can iterate on it before the user saves.",
    input: emptyInput,
    // The snapshot an agent run is seeded with, by the one schema that seed is held to.
    output: studioSnapshotSchema,
  },
} as const;
