import type { StudioToolDefinition } from "../../viewer/rules/context.js";
import { teardownActiveEditSession } from "./editLock.js";

/**
 * discardActive discards whichever authoring session is armed (segment, waypoint, OR
 * zone) and leaves the studio in the clean, no-edit state. It is the cross-family
 * discard verb the router-back guard dispatches to drop the current edit before
 * navigating away. It delegates to teardownActiveEditSession, which branches on the
 * open session and runs the matching engine teardown + store-session clear (the
 * waypoint branch also restores the pre-session POI view). A no-op when nothing is
 * armed, so a defensive dispatch is safe. ctx is the first positional parameter.
 *
 * It also lets go of what the editor's forms held unsaved (the itinerary's form, a waypoint's
 * details): the reader chose to discard, so a departure the guard let through is not asked about
 * again by a form that stays on screen.
 *
 * agentHidden because the co-pilot's edit contract is propose-and-hand-back:
 * editPropose opens a draft the USER adjusts and saves, and the agent must
 * leave it open. editCommit, editCancel, and updateGeometry are withheld for
 * the same reason, and this verb closes the draft as they do, which the prompt's
 * "never cancel or commit it yourself" forbids. The human-origin callers (the
 * router-back guard, UI buttons) are unaffected: agentHidden only filters the LLM
 * manifest.
 */
export const discardActive: StudioToolDefinition<"studio.edit.discardActive"> = {
  agentHidden: true,
  handler: (ctx, _input) => {
    teardownActiveEditSession(ctx);
    ctx.ui.getState().setFormUnsaved("itinerary", false);
    ctx.ui.getState().setFormUnsaved("waypointDetails", false);

    return { ok: true, summary: "Discarded the active edit." };
  },
};
