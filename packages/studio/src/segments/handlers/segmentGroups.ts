import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";

import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { guardNoActiveDraft } from "../../data/handlers/mutationSink.js";
import { guardCollabLock } from "../../edit/handlers/editLock.js";
import type {
  StudioApi,
  StudioToolContext,
  StudioToolDefinition,
} from "../../viewer/rules/context.js";
import { refuseUngrantedItinerary } from "../../viewer/rules/ownership.js";
import { isContiguousRun } from "../rules/chain.js";
import { installItineraryEcho } from "./itineraryEcho.js";

/**
 * activeSegments returns the open itinerary's ordered segments when the given id IS the one open in
 * the editor, and null otherwise. Group membership is a property of the chain (contiguity, and
 * which run a segment sits in) and the chain lives only in the active slot, so an id that is not
 * the open itinerary has nothing to validate against and the verb refuses rather than guessing.
 */
const activeSegments = (
  ctx: StudioToolContext,
  itineraryId: string,
): readonly ItinerarySegment[] | null => {
  const itinerary = ctx.ui.getState().activeItinerary;

  return itinerary?.id === itineraryId ? itinerary.segments : null;
};

/**
 * notOpenFailure is the shared refusal a group verb returns when the named itinerary
 * is not the one open in the editor.
 */
const notOpenFailure = (verb: string, itineraryId: string): ToolFailure => ({
  code: "not-found",
  error: `${verb}: itinerary ${itineraryId} is not open in the editor`,
  ok: false,
});

/**
 * guardContiguousRun refuses a membership that is not one unbroken run of the open chain. It is the
 * client twin of the rule the API enforces (`max(pos) - min(pos) + 1 == count`), so an impossible
 * request is answered instantly and locally instead of costing a round-trip. Because the range
 * picker can only ever express "extend or shrink by one at an end", reaching it at all means
 * something other than that picker built the payload (an agent call, a stale chain).
 */
const guardContiguousRun = (
  verb: string,
  segments: readonly ItinerarySegment[],
  segmentIds: readonly string[],
): ToolFailure | null => {
  if (isContiguousRun(segments, segmentIds)) {
    return null;
  }

  return {
    code: "invalid-input",
    error: `${verb}: the segments must form an unbroken run of the itinerary's chain`,
    ok: false,
  };
};

/**
 * applyGroupMutation is the single write path behind every group verb. The group endpoints all
 * answer with the WHOLE refreshed itinerary rather than the group (creating, re-ranging, or
 * dissolving a group rewrites the `group_id` of every segment entering or leaving the run), so the
 * answer is mirrored straight into the open editor and seeded into the detail cache instead of
 * being thrown away and refetched, unless the editor already shows a later copy
 * ({@link installItineraryEcho}).
 *
 * The map is NOT repainted: a group changes nothing a tile carries. Its whole effect is on the
 * elevation profile and the segment list, both of which read the store.
 *
 * A throw is normalized through the shared classifier, so a stale revision, and a segment the API
 * holds in another group, read as `conflict`, and a refusal of the request (a non-contiguous run)
 * reads as `invalid-input` rather than an opaque internal error. A reader who holds no write grant on the open itinerary
 * is refused with `forbidden` before the request (`refuseUngrantedItinerary`).
 */
const applyGroupMutation = async (
  ctx: StudioToolContext,
  itineraryId: string,
  persist: (api: StudioApi) => Promise<ItineraryWithDetails>,
  summary: (itinerary: ItineraryWithDetails) => string,
): Promise<ToolResult<undefined>> => {
  if (!ctx.api) {
    return { code: "no-api", error: "write segment group: no persistence seam", ok: false };
  }

  const ungranted = refuseUngrantedItinerary(ctx, itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const api = ctx.api;

  const itinerary = await persist(api);
  installItineraryEcho(ctx, api, itineraryId, itinerary);

  return { ok: true, summary: summary(itinerary) };
};

/**
 * createGroup groups a contiguous run of segments so they read as one leg ("Day 1", "Stage 3") on
 * the elevation profile and in the segment chooser.
 *
 * The segments are unchanged. A group overrides ONLY the name, colour, and (when set) the speed
 * shown for the run; every member keeps its own geometry, metrics, position, and revision history,
 * and every member stays individually selectable and editable. Nothing about grouping touches the
 * route.
 *
 * It takes no member lock: a group contends on its OWN entity, so grouping segments a collaborator
 * is editing the geometry of is legal and expected. There is no group entity to contend on yet at
 * creation, so the only local guard is that the itinerary is the one open in the editor, which is
 * also what supplies the chain the contiguity check reads.
 *
 * It is persisted-itinerary-only, like every verb in this module: a group is an entity of the API
 * with its own id, revision, and lock, while an import or suggestion draft is a proposal held in
 * memory whose segments carry client ids the group endpoints have never seen. With a draft open it
 * refuses as `draft-open`. It persists, so it needs the api seam. ctx is the first positional
 * parameter.
 */
export const createGroup: StudioToolDefinition<"studio.itinerary.group.create"> = {
  handler: async (ctx, input) => {
    // Ahead of the not-open check: a draft displaces the active itinerary that check
    // reads, so without this the answer would be a `not-found` naming an itinerary
    // that is simply not what is on screen.
    const drafting = guardNoActiveDraft(ctx, "create segment group");
    if (drafting) {
      return drafting;
    }

    const segments = activeSegments(ctx, input.itineraryId);
    if (!segments) {
      return notOpenFailure("create segment group", input.itineraryId);
    }

    const broken = guardContiguousRun("create segment group", segments, input.segmentIds);
    if (broken) {
      return broken;
    }

    // The wire type spells membership as a non-empty pair-or-more tuple, which the
    // boundary schema already guarantees; destructure so the tuple is built from
    // checked values rather than asserted.
    const [head, next, ...rest] = input.segmentIds;
    if (head === undefined || next === undefined) {
      return {
        code: "invalid-input",
        error: "create segment group: at least two segments are required",
        ok: false,
      };
    }

    return await applyGroupMutation(
      ctx,
      input.itineraryId,
      (api) =>
        api.persistence.createSegmentGroup(input.itineraryId, {
          color: input.color,
          name: input.name,
          segment_ids: [head, next, ...rest],
          // A create never carries null: a group with no speed override leaves the field
          // out, and each member keeps using its own speed.
          ...(input.speed === undefined || input.speed === null ? {} : { speed: input.speed }),
        }),
      () => `Grouped ${input.segmentIds.length} segments as “${input.name}”.`,
    );
  },
};

/**
 * updateGroup changes what a group DISPLAYS: its name, its colour, and the speed the run's duration
 * is computed at. It never touches membership (that is {@link setGroupRange}) and it never touches
 * a member segment.
 *
 * The lock it contends on is the group's own, never its members': renaming a group while a
 * collaborator edits one of its members' geometry is legal. Persisted-itinerary only, like every
 * verb in this module: a draft carries no group to update, so an open one refuses as `draft-open`.
 * It persists, so it needs the api seam. ctx is the first positional parameter.
 */
export const updateGroup: StudioToolDefinition<"studio.itinerary.group.update"> = {
  handler: async (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "update segment group");
    if (drafting) {
      return drafting;
    }

    const blocked = guardCollabLock(ctx, "segment-group", input.groupId);
    if (blocked) {
      return blocked;
    }

    return await applyGroupMutation(
      ctx,
      input.itineraryId,
      (api) =>
        api.persistence.updateSegmentGroup(input.itineraryId, input.groupId, {
          color: input.color,
          name: input.name,
          // A speed left out of the input is untouched; an explicit null clears the
          // override. Spelling both through one optional-nullable field keeps the two
          // apart without a second verb.
          ...(input.speed === undefined ? {} : { speed: input.speed }),
        }),
      () => `Updated segment group ${input.groupId}.`,
    );
  },
};

/**
 * setGroupRange replaces which segments a group covers. The array is the new membership in full: a
 * segment dropped from it is un-grouped, and one added to it joins. The run must stay unbroken,
 * which is checked here against the open chain before any request fires.
 *
 * Dissolving a group is NOT expressible here (an empty range is refused by the two-member floor),
 * because dissolving is its own deliberate act ({@link deleteGroup}). Contends on the group's own
 * lock, and is persisted-itinerary-only like every verb in this module: an open draft refuses as
 * `draft-open`. Persisting + editing, so it needs the api seam and the "editor" capability. ctx is
 * the first positional parameter.
 */
export const setGroupRange: StudioToolDefinition<"studio.itinerary.group.setRange"> = {
  handler: async (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "set segment group range");
    if (drafting) {
      return drafting;
    }

    const segments = activeSegments(ctx, input.itineraryId);
    if (!segments) {
      return notOpenFailure("set segment group range", input.itineraryId);
    }

    const broken = guardContiguousRun("set segment group range", segments, input.segmentIds);
    if (broken) {
      return broken;
    }

    const blocked = guardCollabLock(ctx, "segment-group", input.groupId);
    if (blocked) {
      return blocked;
    }

    const [head, next, ...rest] = input.segmentIds;
    if (head === undefined || next === undefined) {
      return {
        code: "invalid-input",
        error: "set segment group range: at least two segments are required",
        ok: false,
      };
    }

    return await applyGroupMutation(
      ctx,
      input.itineraryId,
      (api) =>
        api.persistence.updateSegmentGroup(input.itineraryId, input.groupId, {
          segment_ids: [head, next, ...rest],
        }),
      () => `Set segment group ${input.groupId} to cover ${input.segmentIds.length} segments.`,
    );
  },
};

/**
 * deleteGroup dissolves a group. Every member is un-grouped and otherwise untouched: each keeps its
 * own name, colour, speed, geometry, metrics, and position, and the profile goes back to showing
 * them as separate bands. No segment is ever deleted.
 *
 * It carries NO confirmation, and that is deliberate: nothing about the route is destroyed, and the
 * surface that offers it already makes the choice explicit (the group form's Ungroup button). A
 * confirm prompt on top of that would be a second question about the same click. Contends on the
 * group's own lock, and is persisted-itinerary-only like every verb in this module: an open draft
 * refuses as `draft-open`. Persisting + editing, so it needs the api seam and the "editor"
 * capability. ctx is the first positional parameter.
 */
export const deleteGroup: StudioToolDefinition<"studio.itinerary.group.delete"> = {
  handler: async (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "delete segment group");
    if (drafting) {
      return drafting;
    }

    const blocked = guardCollabLock(ctx, "segment-group", input.groupId);
    if (blocked) {
      return blocked;
    }

    return await applyGroupMutation(
      ctx,
      input.itineraryId,
      (api) => api.persistence.deleteSegmentGroup(input.itineraryId, input.groupId),
      () => `Dissolved segment group ${input.groupId}.`,
    );
  },
};

/**
 * openGroupModal opens the group form: in create mode with a proposed run when `groupId` is null,
 * on an existing group otherwise. It persists nothing; the form's Save dispatches
 * {@link createGroup}, {@link updateGroup}, or {@link setGroupRange}.
 *
 * It refuses with an open draft for the same reason its verbs do: a form that can only dispatch
 * persisted-itinerary verbs must not open over a proposal, or the user fills it in and meets the
 * refusal at Save instead of at the click.
 *
 * Hidden from the LLM manifest: a form is a human surface. The agent expresses the same intent
 * directly through the verbs above, which need no dialog. Editing. ctx is the first positional
 * parameter.
 */
export const openGroupModal: StudioToolDefinition<"studio.itinerary.group.modal.open"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "open the group form");
    if (drafting) {
      return drafting;
    }

    ctx.ui.getState().setSegmentGroupEdit({
      groupId: input.groupId,
      itineraryId: input.itineraryId,
      seedSegmentIds: input.seedSegmentIds,
    });

    return {
      ok: true,
      summary: input.groupId
        ? `Opened the group form for ${input.groupId}.`
        : "Opened the group form to create a group.",
    };
  },
};

/**
 * closeGroupModal closes the group form without writing anything. A no-op when no
 * form is open, so any teardown site can call it defensively.
 *
 * Hidden from the LLM manifest alongside its open. ctx is the first positional
 * parameter.
 */
export const closeGroupModal: StudioToolDefinition<"studio.itinerary.group.modal.close"> = {
  agentHidden: true,
  handler: (ctx) => {
    ctx.ui.getState().setSegmentGroupEdit(null);

    return { ok: true, summary: "Closed the group form." };
  },
};
