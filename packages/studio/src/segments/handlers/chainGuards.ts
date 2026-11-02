import type { ItinerarySegment } from "@mountaya/client";

import type { ToolFailure } from "../../bus/rules/types.js";
import { selectActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import { editInProgressError } from "../../edit/handlers/editLock.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * activeChain returns the open itinerary's ordered segments when the given id IS
 * the one open in the editor, and null otherwise. Every chain-shaping verb needs
 * the chain (merge to find the successor it folds into, insert to turn an
 * "after this one" anchor into the wire's "before that one") and the chain lives
 * only in the active slot, so an id that is not the open itinerary has no chain to
 * read and the verb refuses rather than guessing.
 */
export const activeChain = (
  ctx: StudioToolContext,
  itineraryId: string,
): readonly ItinerarySegment[] | null => {
  const itinerary = ctx.ui.getState().activeItinerary;

  return itinerary?.id === itineraryId ? itinerary.segments : null;
};

/**
 * notOpenFailure is the shared refusal a chain-shaping verb returns when the named
 * itinerary is not the one open in the editor. The chain is what these verbs
 * re-shape, and it is only in the store for the open itinerary, so acting on any
 * other one would be acting blind.
 */
export const notOpenFailure = (verb: string, itineraryId: string): ToolFailure => ({
  code: "not-found",
  error: `${verb}: itinerary ${itineraryId} is not open in the editor`,
  ok: false,
});

/**
 * notHeldFailure is the shared refusal a chain-shaping verb returns for a segment the open chain
 * does not hold: `not-found`, the one code for that fact whichever verb reads it (a merge, a
 * split, an insert, a draw's begin, a split pick).
 */
export const notHeldFailure = (verb: string, segmentId: string): ToolFailure => ({
  code: "not-found",
  error: `${verb}: segment ${segmentId} is not in the open itinerary`,
  ok: false,
});

/**
 * guardNoArmedSegmentEdit refuses a verb that reshapes the chain while a segment's geometry edit is
 * armed, and answers null when none is.
 *
 * A merge, a split, an insert and an engine change each answer with the whole chain, and an armed
 * session reads that chain: the segment it edits, the rows its ends are pinned to, the row a draw
 * lands after. So the refusal holds for an edit of the segment the verb names, for an edit of
 * another segment of the chain, and for a segment being drawn into it. A waypoint's or a zone's
 * edit reads no chain and is refused nothing here.
 *
 * The answer is the one a split pick's begin gives over an armed edit: `edit-in-progress`, with
 * the kind of the engine that is armed.
 */
export const guardNoArmedSegmentEdit = (ctx: StudioToolContext): ToolFailure | null => {
  const engine = selectActiveEditEngine(ctx.ui.getState());

  return engine?.kind === "directions" || engine?.kind === "linestring"
    ? editInProgressError(engine.kind)
    : null;
};
