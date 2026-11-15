import type { ItineraryWithDetails } from "@mountaya/client";

import type { StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { resolveMutationSink } from "../../data/handlers/mutationSink.js";
import { guardSegmentSelection, guardWaypointSelection } from "../../edit/handlers/editLock.js";
import type { StudioToolContext, StudioToolDefinition } from "../../viewer/rules/context.js";
import { showingDraft } from "../rules/draftSurface.js";
import type { ItineraryDraft } from "../rules/import.js";

/**
 * editorHolds reads whether what the editor shows holds one segment or one waypoint.
 *
 * What the editor shows is a staged draft and an itinerary, either or both: a draft's rows
 * carry the draft's own ids, and an itinerary may stand behind the surface that staged the
 * draft. A selection asks it of the itinerary that is open, and an activation of the one it is
 * about to open, so the two verbs keep a selection by one rule.
 *
 * @param draft - The staged draft that shows, or null when none does.
 * @param itinerary - The itinerary in the editor, or the one an activation puts there, or null.
 * @param kind - The kind of entity `id` names.
 * @param id - The entity's id.
 * @returns True when the draft or the itinerary holds the entity, false when one of the two is
 *   there and neither holds it, and null when there is no draft and no itinerary.
 */
export const editorHolds = (
  draft: ItineraryDraft | null,
  itinerary: ItineraryWithDetails | null,
  kind: "segment" | "waypoint",
  id: string,
): boolean | null => {
  if (draft === null && itinerary === null) {
    return null;
  }

  const entities =
    kind === "segment"
      ? [...(draft?.segments ?? []), ...(itinerary?.segments ?? [])]
      : [...(draft?.waypoints ?? []), ...(itinerary?.waypoints ?? [])];

  return entities.some((entity) => entity.id === id);
};

/**
 * dropDraftSelection clears the selection when it names a segment or a waypoint of `draft`, a
 * draft that stops showing: one that is dropped, or one whose session ends with its surface.
 *
 * The map's emphasis follows the selection, so one that names an entity of a draft nobody sees
 * dims every line of the itinerary shown in its place. A selection that names anything else (an
 * entity of the itinerary the reader works on) is not the draft's and stands.
 */
export const dropDraftSelection = (ctx: StudioToolContext, draft: ItineraryDraft | null): void => {
  const selection = ctx.ui.getState().selection;
  if (draft === null || selection === null) {
    return;
  }

  if (editorHolds(draft, null, selection.kind, selection.id) === true) {
    ctx.ui.getState().select(null);
  }
};

/**
 * selectEntity writes a segment or a waypoint selection and answers for it, by one rule for both
 * kinds.
 *
 * A selection is asked for by id, and the id may name nothing the editor shows. Who asks decides
 * what that means:
 *
 * - The co-pilot reads its ids off the open itinerary, so one it does not hold is a mistake.
 *   The verb answers `not-found`, writes nothing, and the selection that stood stands.
 * - Any other caller may name an entity of an itinerary that is not open yet, ahead of opening
 *   it. It is written, the activation keeps it by {@link editorHolds}, asked of the itinerary it
 *   opens, and drops it otherwise, and the summary says the open itinerary does not hold it. A
 *   reader's click on the map of an editing surface is never such a caller: it opens a closed
 *   itinerary with nothing selected, as picking it from the side panel does.
 *
 * The answer's `held` says which happened: true for a selection of an entity the editor shows,
 * and false for one that stands for the itinerary opened next, and for a cleared selection.
 */
const selectEntity = (
  ctx: StudioToolContext,
  kind: "segment" | "waypoint",
  id: string | null,
): ToolResult<StudioToolOutputs["studio.itinerary.segment.select"]> => {
  if (id === null) {
    ctx.ui.getState().select(null);

    return { data: { held: false }, ok: true, summary: "Cleared the selection." };
  }

  const state = ctx.ui.getState();
  const held = editorHolds(showingDraft(state), state.activeItinerary, kind, id);

  if (held !== true && ctx.origin === "agent") {
    return {
      code: "not-found",
      error:
        held === null
          ? `select ${kind}: no itinerary is open`
          : `select ${kind}: the open itinerary holds no ${kind} ${id}`,
      ok: false,
    };
  }

  ctx.ui.getState().select({ id, kind });

  if (held) {
    return { data: { held: true }, ok: true, summary: `Selected ${kind} ${id}.` };
  }

  return {
    data: { held: false },
    ok: true,
    summary:
      held === null
        ? `Selected ${kind} ${id} with no itinerary open: the selection stands for the itinerary opened next.`
        : `Selected ${kind} ${id}, which the open itinerary does not hold: the selection stands for the itinerary opened next.`,
  };
};

/**
 * setHover records which segment or waypoint the pointer is over ON THE MAP so the
 * editor list can light the matching row and scroll it into view. It is the mirror
 * of the list's own hover, which emphasizes the geometry on the map: together the
 * two make one surface out of the list and the map, each lighting the other. A hover of
 * the entity already recorded writes nothing, so no listener is told.
 *
 * The two directions ride SEPARATE channels on purpose. Emphasis is written by the
 * list and read by the map; this slot is written by the map and read by the list. A
 * single shared channel would have the map's every mouseleave clear the dim the list
 * had just asked for, so the ownership is kept one-way on each side.
 *
 * Purely presentational (it focuses nothing and opens no editor), so unlike
 * {@link selectSegment} it runs no edit guard: a pointer passing over a line while
 * another segment is being drawn is not an attempt to change what is being edited.
 *
 * Hidden from the LLM manifest: it echoes a pointer, which the agent does not have. The
 * read-only share surface renders the same list beside the same map. ctx is the first
 * positional parameter.
 */
export const setHover: StudioToolDefinition<"studio.itinerary.hover.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setHoveredEntity(input.hovered);

    return {
      ok: true,
      summary: input.hovered
        ? `Hovering ${input.hovered.kind} ${input.hovered.id}.`
        : "Cleared the map hover.",
    };
  },
};

/**
 * selectSegment focuses an itinerary segment for the elevation profile and map
 * highlight (null clears the selection, so the whole itinerary shows). It maps
 * onto the unified store selection as a segment-kind entry. The one-edit-at-a-time
 * guard runs first: while an authoring engine is armed, selecting a DIFFERENT
 * segment (or any waypoint) is refused with a structured `edit-in-progress`
 * result so the focus cannot drift off the entity under edit; re-selecting the
 * exact segment being edited and clearing the selection stay allowed. The gate
 * here is authoritative for both the human map-click path and an agent call. The
 * read-only share surface drives the same selection. ctx is the first positional
 * parameter.
 */
export const selectSegment: StudioToolDefinition<"studio.itinerary.segment.select"> = {
  handler: (ctx, input) => {
    const blocked = guardSegmentSelection(ctx.ui.getState(), input.segmentId);
    if (blocked) {
      return blocked;
    }

    return selectEntity(ctx, "segment", input.segmentId);
  },
};

/**
 * removeSegmentRefusal answers what `studio.itinerary.segment.remove` refuses before it asks, or
 * null to carry on.
 *
 * The write goes to the draft that shows, or to the persisted itinerary through the persistence
 * seam, which a context may not state (`no-api`). The chain shrinks from its ends only, so an
 * interior segment of the chain the studio holds (the showing draft's, or the open itinerary's
 * when it is the one named) is refused with `conflict`, the chain's state forbidding it, in the
 * words the draft sink uses. A chain the studio does not hold is left to the server, which
 * refuses the same way, with a 409. It reads
 * state and writes nothing, so it is the verb's precondition and the first thing its handler does
 * once the reader has answered.
 */
const removeSegmentRefusal = (
  ctx: StudioToolContext,
  input: { itineraryId: string; segmentId: string },
): ToolFailure | null => {
  const state = ctx.ui.getState();
  const draft = showingDraft(state);
  if (draft === null && !ctx.api) {
    return { code: "no-api", error: "remove segment: no persistence seam", ok: false };
  }

  const active = state.activeItinerary;
  const chain = draft?.segments ?? (active?.id === input.itineraryId ? active.segments : null);
  const index = chain?.findIndex((segment) => segment.id === input.segmentId) ?? -1;
  if (chain === null || index <= 0 || index === chain.length - 1) {
    return null;
  }

  return {
    code: "conflict",
    error: `remove segment: only the first or the last ${draft ? "draft segment" : "segment"} may be deleted`,
    ok: false,
  };
};

/**
 * removeWaypointRefusal answers what `studio.itinerary.waypoint.remove` refuses before it asks: a
 * context with no persistence seam while no draft shows, which has nowhere to send the delete.
 */
const removeWaypointRefusal = (ctx: StudioToolContext): ToolFailure | null =>
  showingDraft(ctx.ui.getState()) === null && !ctx.api
    ? { code: "no-api", error: "remove waypoint: no persistence seam", ok: false }
    : null;

/**
 * removeSegment deletes a segment from its itinerary, writing through to the server, or from
 * the staged draft that shows.
 *
 * Deletion is ends-only (segments run end to end, so the chain may shrink from its first or its
 * last but not from its middle): where the studio holds the chain, an interior segment is
 * refused before the reader is asked ({@link removeSegmentRefusal}), and a delete the server
 * turns down is refused with its own sentence, which the write-through helper surfaces as the
 * failure's detail. The optimistic patch drops the segment from the open itinerary at once and
 * renumbers every sibling still carrying the auto-assigned `Segment #N` label so the position
 * numbers stay continuous; user-customised names survive untouched. The refetch reconciles (and
 * restores the removed segment if the server rejected the delete).
 *
 * It is destructive, so it sets requiresConfirmation: the bus gate prompts through ctx.confirm
 * before the handler runs. It needs the api seam while no draft shows.
 */
export const removeSegment: StudioToolDefinition<"studio.itinerary.segment.remove"> = {
  // The delete demands the user tick "I understand…" before Confirm enables, and
  // carries its own title/body/confirm copy so the shared confirm dialog reads
  // "Delete segment" rather than the generic prompt.
  confirmation: {
    acknowledgeLabel: "confirm.removeSegmentAcknowledge",
    confirmLabel: "confirm.delete",
    descriptionLabel: "confirm.removeSegment.body",
    titleLabel: "confirm.removeSegment.title",
  },
  handler: async (ctx, input) => {
    // Read again after the prompt: the chain may have changed while the reader was asked.
    const refused = removeSegmentRefusal(ctx, input);
    if (refused) {
      return refused;
    }

    return resolveMutationSink(ctx).removeSegment(ctx, {
      itineraryId: input.itineraryId,
      segmentId: input.segmentId,
    });
  },
  precondition: (ctx, input) => removeSegmentRefusal(ctx, input),
  requiresConfirmation: true,
};

/**
 * renameSegment persists a new display name for one segment, then evicts that itinerary's
 * detail cache so a reopen reads the renamed segment again. When that itinerary is the one open
 * in the editor it also patches the matching segment's name in the active slot, so the segment
 * list updates at once. The segment name shows only in the itinerary detail, not in a
 * listing, so every listing is left untouched. Persisting, so it needs the api seam: absent,
 * it returns a failure. Editing the itinerary.
 */
export const renameSegment: StudioToolDefinition<"studio.itinerary.segment.rename"> = {
  handler: (ctx, input) =>
    resolveMutationSink(ctx).renameSegment(ctx, {
      itineraryId: input.itineraryId,
      name: input.name,
      segmentId: input.segmentId,
    }),
};

/**
 * selectWaypoint focuses an itinerary waypoint for the map highlight (null clears
 * the selection). It maps onto the unified store selection as a waypoint-kind
 * entry. The one-edit-at-a-time guard runs first, mirroring selectSegment: while
 * an authoring engine is armed, selecting a DIFFERENT waypoint (or any segment)
 * is refused with a structured `edit-in-progress` result; re-selecting the exact
 * waypoint being edited and clearing the selection stay allowed. The gate here
 * is authoritative for both the human map-click path and an agent call. The
 * read-only share surface drives the same selection.
 */
export const selectWaypoint: StudioToolDefinition<"studio.itinerary.waypoint.select"> = {
  handler: (ctx, input) => {
    const blocked = guardWaypointSelection(ctx.ui.getState(), input.waypointId);
    if (blocked) {
      return blocked;
    }

    return selectEntity(ctx, "waypoint", input.waypointId);
  },
};

/**
 * removeWaypoint deletes a waypoint from its itinerary, writing through to the server, or from
 * the staged draft that shows. Waypoints are standalone POIs (not part of the segment chain),
 * so any waypoint may be deleted. The optimistic patch drops it from the open itinerary at once
 * and renumbers the rest; the refetch reconciles.
 *
 * It is destructive, so it sets requiresConfirmation: the bus gate prompts through ctx.confirm
 * before the handler runs. It needs the api seam while no draft shows, and a context without
 * one is refused before the prompt ({@link removeWaypointRefusal}).
 */
export const removeWaypoint: StudioToolDefinition<"studio.itinerary.waypoint.remove"> = {
  // The delete demands the user tick "I understand…" before Confirm enables, and
  // carries its own title/body/confirm copy so the shared confirm dialog reads
  // "Delete waypoint" rather than the generic prompt.
  confirmation: {
    acknowledgeLabel: "confirm.removeWaypointAcknowledge",
    confirmLabel: "confirm.delete",
    descriptionLabel: "confirm.removeWaypoint.body",
    titleLabel: "confirm.removeWaypoint.title",
  },
  handler: async (ctx, input) =>
    removeWaypointRefusal(ctx) ??
    resolveMutationSink(ctx).removeWaypoint(ctx, {
      itineraryId: input.itineraryId,
      waypointId: input.waypointId,
    }),
  precondition: (ctx) => removeWaypointRefusal(ctx),
  requiresConfirmation: true,
};

/**
 * renameWaypoint persists a new display name for one waypoint, then evicts that itinerary's
 * detail cache so a reopen reads the renamed waypoint again. When that itinerary is the one open
 * in the editor it also patches the matching waypoint's name in the active slot, so the waypoint
 * list updates at once. The waypoint name shows only in the itinerary detail (and on the map
 * via tile sprites), not in a listing, so every listing is left untouched. Persisting,
 * so it needs the api seam: absent, it returns a failure. Editing the itinerary.
 *
 * A null name is the clear: it puts a point back on its automatic name, as a blank name of an
 * edit session's commit does. A point of interest is never unnamed, so the sink refuses a clear
 * of one with `invalid-input`.
 */
export const renameWaypoint: StudioToolDefinition<"studio.itinerary.waypoint.rename"> = {
  handler: (ctx, input) =>
    resolveMutationSink(ctx).renameWaypoint(ctx, {
      itineraryId: input.itineraryId,
      name: input.name,
      waypointId: input.waypointId,
    }),
};
