import type { z } from "zod";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";
import { groundMetersPerPixel } from "@mountaya/elements/camera";
import { buildSegmentGeometry, DIRECTIONS_VIA_MAX, extractLines } from "@mountaya/elements/geo";
import { formatDistance, type UnitFormatOptions } from "@mountaya/elements/profile";
import { pickLivelyColor } from "@mountaya/elements/style";
import { convertProportion } from "@mountaya/elements/units";

import type { studioToolContracts } from "../../bus/contracts/studioTools.js";
import type { ConfirmationValues, ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { selectActiveEditEngine } from "../../chrome/rules/agentSelectors.js";
import { guardNoActiveDraft } from "../../data/handlers/mutationSink.js";
import { writeThrough } from "../../data/handlers/writeThrough.js";
import {
  editInProgressError,
  guardCollabLock,
  guardSplitPickBehindSurface,
} from "../../edit/handlers/editLock.js";
import { refuseReadOnlyItinerary } from "../../edit/handlers/editor.js";
import { showingDraft } from "../../itinerary/rules/draftSurface.js";
import { draftToView, type ItineraryDraft } from "../../itinerary/rules/import.js";
import { studioSeamAbsences } from "../../seams/rules/seams.js";
import type {
  StudioApi,
  StudioToolContext,
  StudioToolDefinition,
} from "../../viewer/rules/context.js";
import { refuseUngrantedItinerary } from "../../viewer/rules/ownership.js";
import { resolveViewerUnits } from "../../viewer/rules/viewerUnits.js";
import { clampSeedPoint } from "../rules/engine.js";
import { exceedsMergeViaCeiling } from "../rules/merge.js";
import {
  SPLIT_MIN_END_DISTANCE_METERS,
  SPLIT_PICK_TOLERANCE_PX,
  segmentLengthMeters,
} from "../rules/metrics.js";
import { defaultSegmentName, splitSegmentNames } from "../rules/naming.js";
import { isSplitOnEnd, splitPickVerdict } from "../rules/splitPick.js";
import {
  activeChain,
  guardNoArmedSegmentEdit,
  notHeldFailure,
  notOpenFailure,
} from "./chainGuards.js";
import { installItineraryEcho } from "./itineraryEcho.js";

/**
 * unitFormat resolves the viewer's distance/locale preferences from the viewer seam, so a confirm
 * prompt can state a distance in the units the rest of the editor shows. The handlers carry no
 * i18n, but the preference values themselves are plain data on the seam they already hold, and Intl
 * does the rendering, which is exactly how the sidenav's own formatter works.
 */
const unitFormat = (ctx: StudioToolContext): UnitFormatOptions =>
  resolveViewerUnits(ctx.viewer.getPreferences());

/**
 * missingPersistenceFailure is the refusal a chain-shaping verb answers a context that states no
 * persistence seam: the write it stands for has nowhere to go. One sentence for the write path
 * and for the two preconditions that read the seam before the reader is asked.
 */
const missingPersistenceFailure = (): ToolFailure => ({
  code: "no-api",
  error: "reshape segment chain: no persistence seam",
  ok: false,
});

/**
 * applyChainMutation is the single write path behind every verb that re-shapes the segment chain.
 * Those endpoints all answer with the WHOLE refreshed itinerary rather than one segment (a merge,
 * split, insert, or engine change renumbers every following position and can rewrite the adjoining
 * segments' geometry), so the answer is mirrored straight into the open editor and seeded into the
 * detail cache instead of being thrown away and refetched, unless the editor already shows a later
 * copy ({@link installItineraryEcho}). The itinerary tiles are then busted so the map repaints the
 * new chain at the current camera without a pan/zoom.
 *
 * The bust is the SETTLED one, the same seam every other geometry-changing write takes. These verbs
 * are reached from a gesture that is tearing down as they run (a split arms a point-pick engine
 * whose disarm and whose confirm dialog both unmount around the frame the write resolves on), and
 * MapLibre's setTiles evicts the cache but does not refetch the current-zoom tile until the view is
 * idle. A bust fired on that still-rendering frame is swallowed, leaving the pre-split feature in
 * the tiles: hover emphasis paints off the tile feature's segment_id, so both halves would light
 * the whole original line until a reload.
 *
 * A throw is normalized through the shared classifier, so a stale revision reads as `conflict` and
 * a refusal of the API (mismatched modes, a split at a boundary) reads as `invalid-input` rather
 * than an opaque internal error. A reader who holds no write grant on the open itinerary is
 * refused with `forbidden` before the request (`refuseUngrantedItinerary`).
 *
 * Every verb that reaches this path, and every gesture that arms one, is PERSISTED-ITINERARY-ONLY,
 * so each runs {@link guardNoActiveDraft} first and refuses as `draft-open` while an import or
 * suggestion draft owns the editor. A draft is a proposal held in memory: its segments carry client
 * ids these endpoints have never seen, and there is no stored chain to renumber. Without the guard
 * the write would land on the persisted itinerary the user is NOT looking at, or (since the draft
 * displaces the active itinerary {@link activeChain} reads) bottom out in a `not-found` naming an
 * itinerary that is simply not on screen. Re-shaping a draft is the draft sink's business (see
 * resolveMutationSink), and these verbs deliberately have no counterpart there.
 */
const applyChainMutation = async (
  ctx: StudioToolContext,
  itineraryId: string,
  persist: (api: StudioApi) => Promise<ItineraryWithDetails>,
  summary: (itinerary: ItineraryWithDetails) => string,
): Promise<ToolResult<undefined>> => {
  if (!ctx.api) {
    return missingPersistenceFailure();
  }

  const ungranted = refuseUngrantedItinerary(ctx, itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const api = ctx.api;

  const itinerary = await persist(api);
  installItineraryEcho(ctx, api, itineraryId, itinerary);
  ctx.map?.refreshItineraryTilesWhenSettled();

  return { ok: true, summary: summary(itinerary) };
};

/** MergeSegmentInput is the parsed input of `studio.itinerary.segment.merge`. */
type MergeSegmentInput = z.infer<
  (typeof studioToolContracts)["studio.itinerary.segment.merge"]["input"]
>;

/**
 * mergeSegmentNames resolves the pair of display names a merge confirm prompt reads (the segment
 * being merged and the successor it absorbs), so the body names the two rows the user is looking at
 * instead of describing them generically. A chain the store cannot resolve yields empty strings,
 * and the prompt then renders its placeholders verbatim rather than failing to open.
 */
const mergeSegmentNames = (ctx: StudioToolContext, input: MergeSegmentInput) => {
  const chain = activeChain(ctx, input.itineraryId) ?? [];
  const index = chain.findIndex((segment) => segment.id === input.segmentId);

  return {
    first: chain[index]?.name ?? "",
    second: chain[index + 1]?.name ?? "",
  } satisfies ConfirmationValues;
};

/**
 * mergeRefusal answers why a merge cannot be made, from what the studio holds, or null for one
 * that can be sent.
 *
 * It is every refusal the verb gives without a request, in the order a surface reads them: a
 * draft that shows, an itinerary that is not the one open, a reader who holds no write grant on
 * it (`forbidden`), a segment the open chain does not hold ({@link notHeldFailure}), a segment
 * with nothing after it, then
 * the reasons the chain model greys a merge out for (`buildSegmentChainMerges`: two engines,
 * a group boundary, the router's via ceiling, a collaborator's lock on either segment), with a
 * segment's geometry edit the reader has armed ({@link guardNoArmedSegmentEdit}) ahead of the
 * collaborator's lock, and last a context with no persistence seam, which has nowhere to send the
 * merge.
 *
 * It reads state and writes nothing, so it is both the verb's precondition, which the bus runs
 * before the reader is asked, and the first thing the handler does once they have answered: a
 * collaborator may take a segment, or the chain may change, while the prompt is on screen.
 */
const mergeRefusal = (ctx: StudioToolContext, input: MergeSegmentInput): ToolFailure | null => {
  const drafting = guardNoActiveDraft(ctx, "merge segment");
  if (drafting) {
    return drafting;
  }

  const chain = activeChain(ctx, input.itineraryId);
  if (!chain) {
    return notOpenFailure("merge segment", input.itineraryId);
  }

  // A reader who holds no write grant on the open itinerary is refused before any request.
  const ungranted = refuseUngrantedItinerary(ctx, input.itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const index = chain.findIndex((segment) => segment.id === input.segmentId);
  const head = chain[index];
  if (!head) {
    return notHeldFailure("merge segment", input.segmentId);
  }

  const tail = chain[index + 1];
  if (!tail) {
    return {
      code: "invalid-input",
      error: `merge segment: segment ${input.segmentId} has no following segment to merge with`,
      ok: false,
    };
  }

  // A merge re-derives ONE geometry from both halves, so a routed segment and a
  // freehand one have no single engine to re-derive under.
  if (head.mode !== tail.mode) {
    return {
      code: "invalid-input",
      error: "merge segment: the two segments use different engines",
      ok: false,
    };
  }

  // A group is a display run over a contiguous stretch of the chain, so fusing
  // across its edge would silently move ground in or out of it. Comparing the ids
  // covers the one-grouped-one-not case too, since an ungrouped segment carries a
  // null group rather than no group.
  if (head.group_id !== tail.group_id) {
    return {
      code: "invalid-input",
      error: "merge segment: the two segments belong to different groups",
      ok: false,
    };
  }

  // The fused route would ask the router for more waypoints than it accepts.
  // Refusing here is a sentence the caller reads instead of a round-trip 400.
  if (exceedsMergeViaCeiling(head, tail)) {
    return {
      code: "invalid-input",
      error: `merge segment: the two segments carry more than ${DIRECTIONS_VIA_MAX} combined vias`,
      ok: false,
    };
  }

  const editing = guardNoArmedSegmentEdit(ctx);
  if (editing) {
    return editing;
  }

  // Both segments are lock-guarded, not just the named one: the merge consumes
  // the successor's geometry too, so a peer editing EITHER of them blocks it.
  const blocked =
    guardCollabLock(ctx, "segment", input.segmentId) ?? guardCollabLock(ctx, "segment", tail.id);
  if (blocked) {
    return blocked;
  }

  return ctx.api ? null : missingPersistenceFailure();
};

/**
 * mergeSegment folds one segment into the one that FOLLOWS it, leaving a single segment where there
 * were two. The direction is fixed and takes no parameter: on an ordered chain, merging i with i-1
 * is the same operation as merging i-1 with its next, so a direction field would be a second way to
 * express one request. The gutter between two rows dispatches it on the upper one.
 *
 * Both segments are lock-guarded, not just the named one: the merge consumes the successor's
 * geometry too, so a peer editing EITHER of them must block it. The API re-routes the union of both
 * segments' vias in a single call and renumbers the chain, so the answer is the whole refreshed
 * itinerary.
 *
 * It is destructive (one of the two segments stops existing and its name goes with it), so it
 * confirms in the destructive tone. Persisted-itinerary-only (see {@link applyChainMutation}): an
 * open draft refuses as `draft-open`. It persists, so it needs the api seam. ctx is the first
 * positional parameter.
 *
 * Every refusal it can give without a request ({@link mergeRefusal}) is its `precondition`, so the
 * reader is never asked to approve a merge that the studio can already tell it refuses, and each is
 * read again once they have answered. The API can still turn an approved merge down: a freehand
 * pair whose joined line holds more drawn vertices than a segment stores is refused there, on a
 * count the studio cannot take (see `SegmentMergeRefusal`). That refusal answers `invalid-input`
 * with the API's own sentence, in the viewer's language, as its `detail`.
 */
export const mergeSegment: StudioToolDefinition<"studio.itinerary.segment.merge"> = {
  confirmation: {
    confirmLabel: "confirm.merge",
    descriptionLabel: "confirm.mergeSegments.body",
    titleLabel: "confirm.mergeSegments.title",
    tone: "destructive",
  },
  confirmationValues: mergeSegmentNames,
  handler: async (ctx, input) => {
    // Read again after the prompt: what the precondition read may have changed meanwhile.
    const refused = mergeRefusal(ctx, input);
    if (refused) {
      return refused;
    }

    return await applyChainMutation(
      ctx,
      input.itineraryId,
      (api) => api.persistence.mergeSegment(input.itineraryId, input.segmentId),
      () => `Merged segment ${input.segmentId} into the one that follows it.`,
    );
  },
  precondition: mergeRefusal,
  requiresConfirmation: true,
};

/** SplitSegmentInput is the parsed input of `studio.itinerary.segment.split`. */
type SplitSegmentInput = z.infer<
  (typeof studioToolContracts)["studio.itinerary.segment.split"]["input"]
>;

/**
 * splitSegmentValues resolves the name of the segment being cut and how far along
 * it the cut lands, in the viewer's units, so the confirm body states the actual
 * distance rather than a bare percentage. An unresolvable segment yields empty
 * strings and the prompt renders its placeholders verbatim.
 */
const splitSegmentValues = (ctx: StudioToolContext, input: SplitSegmentInput) => {
  const segment = (activeChain(ctx, input.itineraryId) ?? []).find(
    (entry) => entry.id === input.segmentId,
  );
  const meters = segment ? segmentLengthMeters(segment.geojson) * input.fraction : null;

  return {
    distance: formatDistance(meters, unitFormat(ctx)),
    name: segment?.name ?? "",
  } satisfies ConfirmationValues;
};

/**
 * SplitSubject is what a split that can be sent reads from the open chain: the chain, and the
 * segment of it the cut is made in.
 */
interface SplitSubject {
  readonly chain: readonly ItinerarySegment[];
  readonly segment: ItinerarySegment;
}

/**
 * readSplit answers what a split is made of, from what the studio holds, or why it cannot be made.
 *
 * A refusal is every one the verb gives without a request: a draft that shows, an itinerary that is
 * not the one open, a reader who holds no write grant on it (`forbidden`), a segment the open
 * chain does not hold, a segment's geometry edit the reader
 * has armed ({@link guardNoArmedSegmentEdit}), a collaborator's lock on the segment, the end
 * floor, since the API refuses a piece shorter than {@link SPLIT_MIN_END_DISTANCE_METERS}, and
 * last a context with no
 * persistence seam, which has nowhere to send the cut. The first two after the draft are the
 * merge's, with its code: `not-found` for the itinerary and for the segment.
 *
 * It reads state and writes nothing, so the verb reads it twice: as its precondition
 * ({@link splitRefusal}), which the bus runs before the reader is asked, and as the first thing the
 * handler does once they have answered. A collaborator may take the segment, or the segment may
 * leave the chain, while the prompt is on screen.
 */
const readSplit = (
  ctx: StudioToolContext,
  input: SplitSegmentInput,
): SplitSubject | ToolFailure => {
  const drafting = guardNoActiveDraft(ctx, "split segment");
  if (drafting) {
    return drafting;
  }

  const chain = activeChain(ctx, input.itineraryId);
  if (!chain) {
    return notOpenFailure("split segment", input.itineraryId);
  }

  // A reader who holds no write grant on the open itinerary is refused before any request.
  const ungranted = refuseUngrantedItinerary(ctx, input.itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const segment = chain.find((entry) => entry.id === input.segmentId);
  if (!segment) {
    return notHeldFailure("split segment", input.segmentId);
  }

  const blocked = guardNoArmedSegmentEdit(ctx) ?? guardCollabLock(ctx, "segment", input.segmentId);
  if (blocked) {
    return blocked;
  }

  // The end floor a pick is held to holds for a fraction given outright too.
  if (isSplitOnEnd(segment.geojson, input.fraction)) {
    return {
      code: "split-on-end",
      error: `split segment: a cut at ${input.fraction} of segment ${input.segmentId} leaves less than ${SPLIT_MIN_END_DISTANCE_METERS}m of it on one side`,
      ok: false,
    };
  }

  return ctx.api ? { chain, segment } : missingPersistenceFailure();
};

/**
 * splitRefusal answers why a split cannot be made, or null for one that can be sent: the refusal
 * half of {@link readSplit}, in the shape a verb's `precondition` takes.
 */
const splitRefusal = (ctx: StudioToolContext, input: SplitSegmentInput): ToolFailure | null => {
  const read = readSplit(ctx, input);

  return "segment" in read ? null : read;
};

/**
 * splitSegment cuts one segment into two consecutive segments at a fraction of its length. The
 * first half keeps the original identity; the second is created after it and the chain renumbers,
 * so the answer is the whole refreshed itinerary. The API projects the fraction onto the stored
 * geometry and makes the projected point the shared junction vertex of both halves, so the two stay
 * exactly connected and no neighbour recompute fires. Both halves are renamed from the original, so
 * the split never leaves two rows the user cannot tell apart.
 *
 * Nothing is lost (the same ground is still covered by two rows instead of one), so it confirms in
 * the cautionary tone rather than the destructive one, even though re-merging is a separate
 * deliberate act. Persisted-itinerary-only (see {@link applyChainMutation}): an open draft refuses
 * as `draft-open`. It persists, so it needs the api seam. ctx is the first positional parameter.
 *
 * Every refusal it can give without a request ({@link readSplit}) is its `precondition`, so the
 * reader is never asked to approve a cut that the studio can already tell it refuses, and each is
 * read again once they have answered. The API can still turn an approved cut down.
 */
export const splitSegment: StudioToolDefinition<"studio.itinerary.segment.split"> = {
  confirmation: {
    confirmLabel: "confirm.split",
    descriptionLabel: "confirm.splitSegment.body",
    titleLabel: "confirm.splitSegment.title",
    tone: "cautionary",
  },
  confirmationValues: splitSegmentValues,
  handler: async (ctx, input) => {
    // Read again after the prompt: what the precondition read may have changed meanwhile.
    const read = readSplit(ctx, input);
    if (!("segment" in read)) {
      return read;
    }

    const { chain, segment } = read;

    // The API copies the original name onto both halves, which would leave two rows of one name.
    // Naming a segment is a client concern here, as the `Segment #N` auto-name is, so the halves
    // are named on this side and sent along, against the names the chain's other rows carry: a half
    // cut again takes no name a sibling holds.
    const names = splitSegmentNames(
      segment.name,
      chain.filter((entry) => entry.id !== segment.id).map((entry) => entry.name),
    );

    return await applyChainMutation(
      ctx,
      input.itineraryId,
      (api) =>
        api.persistence.splitSegment(input.itineraryId, input.segmentId, {
          first_name: names[0],
          fraction: input.fraction,
          second_name: names[1],
        }),
      () =>
        `Split segment ${input.segmentId} at ${Math.round(convertProportion(input.fraction, "ratio", "percent"))}% of its length.`,
    );
  },
  precondition: splitRefusal,
  requiresConfirmation: true,
};

/**
 * splitPickBegin arms the map to pick where a segment is cut: it records which segment the next
 * click is measured against, so the pointer becomes a cross and the click handler knows what line
 * to project onto. It persists nothing: the split itself is {@link splitSegment}, which the pick
 * resolves into.
 *
 * It obeys the one-gesture-at-a-time invariant every other begin verb obeys, and it has to: the
 * pick mounts the same cursor lock, base-map block, and pointer tooltip an authoring edit does, and
 * none of those three is reference-counted, so a pick armed over an open edit would paint a second
 * tooltip and, on teardown, drop the edit's cursor lock. The map leaf cannot defend itself against
 * that (it just captures clicks), so the refusal belongs here, exactly as it does for the segment,
 * waypoint, and zone begins.
 *
 * It arms a gesture that resolves into {@link splitSegment}, so it carries that verb's contracts
 * too rather than locking the cursor for a cut that would be refused on the click: with a draft
 * open it refuses as `draft-open`, and for an itinerary that is not the one open or a segment the
 * open chain does not hold as `not-found`. It refuses as `draft-open` as well behind an import or a suggest surface that shows with no draft
 * staged, where the itinerary behind takes no begin. While a create's request is out it refuses as
 * `edit-in-progress: create`, since the itinerary that create makes takes the editor as it lands.
 *
 * Hidden from the LLM manifest: picking a point on the map is a human gesture. The agent expresses
 * the same intent directly as a fraction, which needs no pointer. Editing. ctx is the first
 * positional parameter.
 */
export const splitPickBegin: StudioToolDefinition<"studio.itinerary.segment.splitPickBegin"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    const drafting = guardNoActiveDraft(ctx, "begin split pick");
    if (drafting) {
      return drafting;
    }

    // A split writes the open itinerary, so one the reader may not edit refuses the pick.
    const readOnly = refuseReadOnlyItinerary(ctx);
    if (readOnly) {
      return readOnly;
    }

    const behindSurface = guardSplitPickBehindSurface(ctx.ui.getState());
    if (behindSurface) {
      return behindSurface;
    }

    // A create whose request is out holds the editor: the itinerary it creates takes the
    // editor as it lands, and a pick armed meanwhile would stand on an itinerary that leaves.
    const state = ctx.ui.getState();
    if (state.editorReservation !== null) {
      return editInProgressError(state.editorReservation.kind);
    }

    const engine = selectActiveEditEngine(state);
    if (engine) {
      return editInProgressError(engine.kind);
    }

    // The pick is judged against the open chain, so a pick of another itinerary or of a
    // segment the chain does not hold could only end in a refusal on its first click.
    const chain = activeChain(ctx, input.itineraryId);
    if (!chain) {
      return notOpenFailure("begin split pick", input.itineraryId);
    }

    if (!chain.some((segment) => segment.id === input.segmentId)) {
      return notHeldFailure("begin split pick", input.segmentId);
    }

    const blocked = guardCollabLock(ctx, "segment", input.segmentId);
    if (blocked) {
      return blocked;
    }

    ctx.ui.getState().setSegmentSplitPick({
      itineraryId: input.itineraryId,
      segmentId: input.segmentId,
    });

    return { ok: true, summary: `Picking a split point on segment ${input.segmentId}.` };
  },
};

/**
 * splitPickToleranceMeters converts the split pick's screen-pixel reach into the
 * ground distance it covers where the click landed, `groundMetersPerPixel` at the
 * map's zoom and the click's latitude, so "near enough to the line" means the same
 * thing to the eye at every zoom. Unbounded when no map is mounted: without a
 * viewport there is no scale to convert against, and a coordinate that arrived
 * without a pointer (an agent call, a render-free test) was never an aim that could
 * miss.
 */
const splitPickToleranceMeters = (ctx: StudioToolContext, latitude: number): number => {
  const viewport = ctx.map?.getViewport();

  return viewport
    ? SPLIT_PICK_TOLERANCE_PX * groundMetersPerPixel(viewport.zoom, latitude)
    : Number.POSITIVE_INFINITY;
};

/**
 * splitPickSet resolves a picked map coordinate into the split it stands for: it judges the click
 * against the armed segment with {@link splitPickVerdict}, disarms the pick, and chains into
 * {@link splitSegment}, which raises the confirm prompt and performs the write at the fraction the
 * click projects to. The click therefore never has to land exactly on the line, and no coordinate
 * ever reaches the API.
 *
 * A pick the verdict refuses is answered with the verdict's own code and leaves the pick ARMED, so
 * the user simply clicks again instead of re-opening the menu:
 * - `split-too-far`, a click further from the line than {@link SPLIT_PICK_TOLERANCE_PX} allows.
 *   The tolerance is a SCREEN distance converted to meters at the click's own latitude and the
 *   map's zoom, so the reach stays constant to the eye as the user zooms. With no map mounted (the
 *   agent path, a render-free test) there is no scale to convert against and no reach is judged: an
 *   explicitly-supplied coordinate was never a pointing gesture.
 * - `split-on-end`, a cut at an endpoint or within {@link SPLIT_MIN_END_DISTANCE_METERS} of one,
 *   which cuts nothing or a piece the API refuses.
 * - `invalid-input`, a segment with no line to split.
 *
 * Hidden from the LLM manifest for the same reason its begin is: it is the second half of a pointer
 * gesture. ctx is the first positional parameter.
 */
export const splitPickSet: StudioToolDefinition<"studio.itinerary.segment.splitPickSet"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const pick = ctx.ui.getState().segmentSplitPick;
    if (!pick) {
      return { code: "no-session", error: "set split point: no split pick is armed", ok: false };
    }

    const segment = (activeChain(ctx, pick.itineraryId) ?? []).find(
      (entry) => entry.id === pick.segmentId,
    );
    if (!segment) {
      ctx.ui.getState().setSegmentSplitPick(null);

      return {
        code: "not-found",
        error: `set split point: segment ${pick.segmentId} is no longer in the open itinerary`,
        ok: false,
      };
    }

    const verdict = splitPickVerdict(
      segment.geojson,
      input.lngLat,
      splitPickToleranceMeters(ctx, input.lngLat[1]),
    );

    // Every refusal returns above the disarm below, leaving the pick live so the next click just
    // works. The end floor in particular is refused BEFORE chaining into the split, which is what
    // raises the confirmation: the API enforces the same floor, but only after the user has
    // confirmed and the write has gone out, and by then the pick has been disarmed, so recovering
    // would mean reopening the row menu.
    if (verdict.ok === false && verdict.code === "invalid-input") {
      return {
        code: "invalid-input",
        error: `set split point: segment ${pick.segmentId} carries no line to split`,
        ok: false,
      };
    }

    if (verdict.ok === false && verdict.code === "split-too-far") {
      return {
        code: "split-too-far",
        error: `set split point: the picked point is ${Math.round(verdict.projection.distanceMeters)}m from the segment`,
        ok: false,
      };
    }

    if (verdict.ok === false) {
      return {
        code: "split-on-end",
        error: `set split point: the picked point is within ${SPLIT_MIN_END_DISTANCE_METERS}m of an end of the segment`,
        ok: false,
      };
    }

    const { fraction } = verdict;

    if (!ctx.bus) {
      return { code: "internal", error: "set split point: no tool bus available", ok: false };
    }

    // Disarm before chaining: the split raises a confirm prompt, and leaving the
    // pick armed underneath it would let a second click land while the user reads
    // the prompt.
    ctx.ui.getState().setSegmentSplitPick(null);

    return await ctx.bus.dispatch(ctx, "studio.itinerary.segment.split", {
      fraction,
      itineraryId: pick.itineraryId,
      segmentId: pick.segmentId,
    });
  },
};

/**
 * splitPickCancel disarms the split-point pick without splitting anything: the Escape path out of
 * the gesture. A no-op when no pick is armed, so any teardown site can call it defensively.
 *
 * Hidden from the LLM manifest alongside its begin/set siblings. ctx is the first positional
 * parameter.
 */
export const splitPickCancel: StudioToolDefinition<"studio.itinerary.segment.splitPickCancel"> = {
  agentHidden: true,
  handler: (ctx) => {
    ctx.ui.getState().setSegmentSplitPick(null);

    return { ok: true, summary: "Cancelled the split-point pick." };
  },
};

/**
 * resolveInsertBefore turns the human-shaped anchor ("after this segment", or null for the head)
 * into the wire's "before that segment". The two spellings describe the same gap, but the anchor
 * the UI has in hand is the row ABOVE the gutter, while the endpoint names the row below it.
 * Answers `tail` when the anchor names the tail of the chain: there is no row below it, and
 * appending is the create path's job, not the insert path's. Answers `unknown` for an anchor the
 * chain does not hold, which is no gap at all and never the tail. Answers `empty` for the head of a
 * chain that holds no segment: there is no row to land before, so the segment is the chain's first.
 */
const resolveInsertBefore = (
  chain: readonly ItinerarySegment[],
  afterSegmentId: string | null,
): { beforeSegmentId: string } | "empty" | "tail" | "unknown" => {
  if (afterSegmentId === null) {
    const head = chain[0];

    return head ? { beforeSegmentId: head.id } : "empty";
  }

  const index = chain.findIndex((segment) => segment.id === afterSegmentId);
  if (index === -1) {
    return "unknown";
  }

  const successor = chain[index + 1];

  return successor ? { beforeSegmentId: successor.id } : "tail";
};

/** InsertSegmentInput is the parsed input of `studio.itinerary.segment.insert`. */
type InsertSegmentInput = z.infer<
  (typeof studioToolContracts)["studio.itinerary.segment.insert"]["input"]
>;

/**
 * readInsert answers where an insert lands in the open chain, from what the studio holds, or why it
 * cannot be made.
 *
 * A refusal is every one the verb gives without a request, in the order a merge reads its own: a
 * draft that shows, a freehand line asked by the agent, an itinerary that is not the one open, a
 * reader who holds no write grant on it (`forbidden`), an anchor the chain does not hold or that
 * has no row after it, then a
 * segment's geometry edit the reader has armed ({@link guardNoArmedSegmentEdit}) and a
 * collaborator's lock on either side of the gap. Both neighbours are read: the API re-seats the
 * anchor's tail and the successor's head onto the new segment.
 */
const readInsert = (
  ctx: StudioToolContext,
  input: InsertSegmentInput,
):
  | {
      readonly anchor: { readonly beforeSegmentId: string } | "empty";
      readonly chain: readonly ItinerarySegment[];
    }
  | ToolFailure => {
  const drafting = guardNoActiveDraft(ctx, "insert segment");
  if (drafting) {
    return drafting;
  }

  // Refuse a freehand insert on the agent path, mirroring the append verb: the
  // user draws linestrings on the map, the agent proposes routed geometry only.
  if (input.mode === "linestring" && ctx.origin === "agent") {
    return {
      code: "invalid-input",
      error:
        "freehand (linestring) segments are drawn by the user in the studio, not created by the agent; propose a directions segment through routed vias instead",
      ok: false,
    };
  }

  const chain = activeChain(ctx, input.itineraryId);
  if (!chain) {
    return notOpenFailure("insert segment", input.itineraryId);
  }

  // A reader who holds no write grant on the open itinerary is refused before any request.
  const ungranted = refuseUngrantedItinerary(ctx, input.itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const anchor = resolveInsertBefore(chain, input.afterSegmentId);
  if (anchor === "unknown") {
    return notHeldFailure("insert segment", input.afterSegmentId ?? "");
  }

  if (anchor === "tail") {
    return {
      code: "invalid-input",
      error:
        "insert segment: no segment follows the given anchor, so there is no gap to insert into; append with studio.itinerary.segment.create instead",
      ok: false,
    };
  }

  const editing = guardNoArmedSegmentEdit(ctx);
  if (editing) {
    return editing;
  }

  const blocked =
    (input.afterSegmentId === null
      ? null
      : guardCollabLock(ctx, "segment", input.afterSegmentId)) ??
    (anchor === "empty" ? null : guardCollabLock(ctx, "segment", anchor.beforeSegmentId));
  if (blocked) {
    return blocked;
  }

  return { anchor, chain };
};

/**
 * insertRefusal answers why an insert cannot be made, or null for one that can be sent: the
 * refusal half of {@link readInsert}, in the shape a verb's `precondition` takes.
 */
const insertRefusal = (ctx: StudioToolContext, input: InsertSegmentInput): ToolFailure | null => {
  const read = readInsert(ctx, input);

  return "chain" in read ? null : read;
};

/**
 * insertSegment places a new segment INSIDE the chain rather than at its tail, and renumbers
 * everything after it: a create that names the segment it lands before. The API recomputes both
 * adjoining boundaries so the chain stays geometrically continuous, so the write reads the
 * itinerary again rather than mirroring the one created segment it answers.
 *
 * The freehand `linestring` branch is a HUMAN path, exactly as it is on the append verb: the user
 * draws the line on the map. The agent has no drawing surface, so an agent-origin dispatch is
 * refused before any write and `directions` is its only insert.
 *
 * Inserting after the LAST segment is refused: that gap is an append, which the create verb owns.
 * Keeping the two apart leaves exactly one way to express each. Over an itinerary that holds no
 * segment a null anchor names no gap either, and that insert appends: the segment is created as the
 * chain's first, through the create path the contract names as the append. It re-seats both
 * neighbours, so it refuses as `edit-in-progress`
 * while a segment's geometry edit is armed and as `collab-locked` while a collaborator holds either
 * neighbour, as a merge does. Persisted-itinerary-only (see {@link applyChainMutation}): an open
 * draft refuses as `draft-open`. It persists, so it needs the api seam. ctx is the first positional
 * parameter.
 *
 * Every refusal it can give without a request ({@link readInsert}) is its `precondition`, and the
 * handler reads them again before it writes.
 */
export const insertSegment: StudioToolDefinition<"studio.itinerary.segment.insert"> = {
  handler: async (ctx, input) => {
    const read = readInsert(ctx, input);
    if (!("chain" in read)) {
      return read;
    }

    const { anchor, chain } = read;

    // A fresh segment gets a vivid colour distinct from the one it now follows, the
    // same courtesy the append path extends: an omitted colour renders as the
    // uniform activity grey, which makes a chain unreadable on the map.
    const previous = input.afterSegmentId
      ? (chain.find((segment) => segment.id === input.afterSegmentId)?.color ?? null)
      : null;
    const drawn = {
      color: pickLivelyColor(previous),
      geojson: buildSegmentGeometry(
        input.mode,
        input.vias.map((via) => [...via]),
      ),
      mode: input.mode,
      name: input.name,
    };

    // The create answers the one segment it made and not the chain, so it goes through the write
    // that reads the itinerary again: ahead of the anchor's segment, the chain renumbers behind
    // it and both adjoining boundaries move server-side, which only the read shows. With no row
    // to land before, the segment is the chain's first and is appended.
    const inserting = anchor !== "empty";
    const result = await writeThrough(ctx, {
      itineraryId: input.itineraryId,
      optimistic: () => {},
      persist: (api) =>
        api.persistence.createSegment(
          input.itineraryId,
          inserting ? { ...drawn, before_segment_id: anchor.beforeSegmentId } : drawn,
        ),
      // An insert re-shapes the chain, so its tiles are busted on a settled frame, as every chain
      // reshape's are ({@link applyChainMutation}); an append's are busted with the write, as a
      // create's are.
      skipTileRefresh: inserting,
      summary: () => `Inserted segment “${input.name}”.`,
    });

    if (inserting && result.ok) {
      ctx.map?.refreshItineraryTilesWhenSettled();
    }

    return result;
  },
  precondition: insertRefusal,
};

/**
 * insertBegin opens a geometry draw for a segment that will land INSIDE the chain. It is the
 * gutter's Plus: it resolves everything the draw needs from the segments the new one lands between
 * (the boundary it grows out of, the next default `Segment #N` label, and a colour distinct from
 * the segment it follows), then arms the ordinary segment edit through the same editBegin every
 * other draw goes through. The insert anchor rides along on the session, so the commit writes an
 * insert rather than an append.
 *
 * EXACTLY ONE end is pinned, and it is always the one the chain already fixes:
 * - with a predecessor, the start is pinned to its tail and the END IS FREE. Two adjacent
 *   segments share their boundary, so pinning both ends would collapse the draw onto a single point
 *   with no length to draw and nothing to aim at. Leaving the end free is what makes an insert a
 *   real leg the user places, the mirror of drawing before the first segment;
 * - with no predecessor (a head insert) the end is pinned to the successor's head and the START
 *   is free: the same gesture read from the other side;
 * - past the tail neither neighbour exists on the far side, so the start is pinned and the end is
 *   free, which is the append it effectively is;
 * - on a chain that holds no segment there is nothing to pin: both ends are free, nothing is
 *   seeded, and the draw is the itinerary's first segment.
 *
 * So an append opens here as well as an insert: anchored on the tail, or on null over an empty
 * chain. Its commit goes through the create path, which is the contract's append, since no row
 * follows the gap when the save is asked.
 *
 * The free end is what the following segment is then re-seated onto: the create recomputes
 * the adjoining boundaries, snapping the successor's first point to wherever this draw ended and
 * re-routing it. That is the point of the gesture rather than a side effect of it: the new segment
 * takes over the head of the gap it was inserted into.
 *
 * While a staged draft shows, the one draw it opens is an append onto the draft's own chain
 * ({@link beginDraftAppend}), and any other anchor refuses as `draft-open`: a draft's chain is
 * reshaped by its own controls.
 *
 * Hidden from the LLM manifest: it opens an edit session, which the agent never drives; it proposes
 * routed geometry through the insert verb instead. Editing. ctx is the first positional parameter.
 */
export const insertBegin: StudioToolDefinition<"studio.itinerary.segment.insertBegin"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const draft = showingDraft(ctx.ui.getState());
    if (draft) {
      return await beginDraftAppend(ctx, draft, input);
    }

    if (!ctx.bus) {
      return { code: "internal", error: "begin segment insert: no tool bus available", ok: false };
    }

    // A draft is what a null id names, and none shows.
    if (input.itineraryId === null) {
      return {
        code: "not-found",
        error:
          "begin segment insert: itineraryId names no itinerary and no staged draft is showing; pass the id of the itinerary open in the editor",
        ok: false,
      };
    }

    const chain = activeChain(ctx, input.itineraryId);
    if (!chain) {
      return notOpenFailure("begin segment insert", input.itineraryId);
    }

    const anchorIndex = input.afterSegmentId
      ? chain.findIndex((segment) => segment.id === input.afterSegmentId)
      : -1;
    if (input.afterSegmentId !== null && anchorIndex === -1) {
      return notHeldFailure("begin segment insert", input.afterSegmentId);
    }

    // The predecessor the new segment grows out of, if any. A head insert
    // (anchorIndex -1) has none and takes chain[0] as its successor instead.
    const anchor = anchorIndex === -1 ? null : chain[anchorIndex];
    const successor = anchor === null ? (chain[0] ?? null) : null;

    // The one fixed boundary: the predecessor's tail when there is a predecessor, otherwise the
    // successor's head. The opposite end stays free for the user to place, and the API re-seats the
    // neighbour on that side onto it.
    const pinnedStart = anchor ? segmentTail(anchor) : null;
    const pinnedEnd = successor ? segmentHead(successor) : null;

    // The seed is that single pin, which the engines expand into a degenerate line so
    // the fixed handle is on the map from the first paint and the draw plainly starts
    // (or ends) where the chain says it must.
    const seedVias = [pinnedStart, pinnedEnd].filter((pin) => pin !== null);

    return await ctx.bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
      activitySlug: input.activitySlug,
      color: pickLivelyColor(anchor?.color ?? null),
      insertAnchor: { afterSegmentId: input.afterSegmentId },
      mode: input.mode,
      name: defaultSegmentName(chain.length),
      pinnedEnd: pinnedEnd ?? undefined,
      pinnedStart: pinnedStart ?? undefined,
      seedVias,
      segmentId: (ctx.ids ?? studioSeamAbsences.ids).next(),
    });
  },
};

/** InsertBeginInput is the parsed input of `studio.itinerary.segment.insertBegin`. */
type InsertBeginInput = z.infer<
  (typeof studioToolContracts)["studio.itinerary.segment.insertBegin"]["input"]
>;

/**
 * beginDraftAppend opens the draw of a segment appended to the chain of `draft`, the staged draft
 * that shows, and answers what the begin answered.
 *
 * It derives from the draft's chain what {@link insertBegin} derives from an itinerary's: the
 * next default `Segment #N` label, a colour distinct from the last segment's, that segment's end
 * as the pinned start and the one seed, and an id from the ids seam. Over a draft that holds no
 * segment nothing is pinned and nothing is seeded. The session it arms commits through the draft
 * sink, which appends the drawn segment to the draft.
 *
 * The anchor names the draft's last segment, or is null over a draft that holds none. Any other
 * is refused with `draft-open`: a gap inside a draft's chain is no place a draw lands, and a
 * segment of the itinerary behind the draft is not the draft's.
 */
const beginDraftAppend = async (
  ctx: StudioToolContext,
  draft: ItineraryDraft,
  input: InsertBeginInput,
): Promise<ToolResult<undefined>> => {
  const chain = draftToView(draft).segments;
  const tail = chain.at(-1) ?? null;
  if (input.afterSegmentId !== (tail?.id ?? null)) {
    return {
      code: "draft-open",
      error:
        "begin segment insert: a staged draft is showing, and the one draw it takes is an append after its last segment",
      ok: false,
    };
  }

  if (!ctx.bus) {
    return { code: "internal", error: "begin segment insert: no tool bus available", ok: false };
  }

  const pinnedStart = tail ? segmentTail(tail) : null;

  return await ctx.bus.dispatch(ctx, "studio.itinerary.segment.editBegin", {
    activitySlug: input.activitySlug,
    // A draft segment with no colour of its own holds the empty string.
    color: pickLivelyColor(tail?.color || null),
    insertAnchor: { afterSegmentId: input.afterSegmentId },
    mode: input.mode,
    name: defaultSegmentName(chain.length),
    pinnedStart: pinnedStart ?? undefined,
    seedVias: pinnedStart ? [pinnedStart] : [],
    segmentId: (ctx.ids ?? studioSeamAbsences.ids).next(),
  });
};

/** SetSegmentModeInput is the parsed input of `studio.itinerary.segment.setMode`. */
type SetSegmentModeInput = z.infer<
  (typeof studioToolContracts)["studio.itinerary.segment.setMode"]["input"]
>;

/**
 * setModeRefusal answers why a segment's engine cannot be changed, from what the studio holds, or
 * null for a change that can be sent: a draft that shows, an itinerary that is not the one open,
 * a reader who holds no write grant on it (`forbidden`), a segment the open chain does not hold
 * ({@link notHeldFailure}), the engine the segment already
 * uses (`invalid-input`, so the reader is never asked to approve a change that changes nothing), a
 * segment's geometry edit the reader has armed ({@link guardNoArmedSegmentEdit}), then a
 * collaborator's lock on the segment.
 *
 * The refusals ahead of the armed edit are the merge's and the split's, with their codes: the
 * answer is mirrored into the open editor, so a change of another itinerary's segment would
 * replace what the reader sees.
 *
 * It reads state and writes nothing, so it is both the verb's precondition, which the bus runs
 * before the reader is asked, and the first thing the handler does once they have answered.
 */
const setModeRefusal = (ctx: StudioToolContext, input: SetSegmentModeInput): ToolFailure | null => {
  const drafting = guardNoActiveDraft(ctx, "set segment mode");
  if (drafting) {
    return drafting;
  }

  const chain = activeChain(ctx, input.itineraryId);
  if (!chain) {
    return notOpenFailure("set segment mode", input.itineraryId);
  }

  // A reader who holds no write grant on the open itinerary is refused before any request.
  const ungranted = refuseUngrantedItinerary(ctx, input.itineraryId);
  if (ungranted) {
    return ungranted;
  }

  const segment = chain.find((held) => held.id === input.segmentId);
  if (!segment) {
    return notHeldFailure("set segment mode", input.segmentId);
  }

  if (segment.mode === input.mode) {
    return {
      code: "invalid-input",
      error: `set segment mode: segment ${input.segmentId} already uses the ${input.mode} engine`,
      ok: false,
    };
  }

  return guardNoArmedSegmentEdit(ctx) ?? guardCollabLock(ctx, "segment", input.segmentId);
};

/**
 * setSegmentMode switches which engine defines one segment's geometry and re-derives it. Routed →
 * freehand keeps the routed line as the drawn line, simplified and resampled as a line drawn on
 * creation is, and drops the turn-by-turn steps, which no longer describe anything visible. A
 * routed line of more positions than the 10,000 a segment write takes (`MAX_SEGMENT_POSITIONS`) is
 * simplified further until it fits, keeping its ends. The API does that fitting, so the studio
 * refuses no routed segment for its line's length and sends the mode alone. Freehand → routed
 * derives the vias to route through and can FAIL routing, which is exactly why this is its own
 * verb rather than a field on the metadata update. Both directions keep the segment's endpoints,
 * so neither neighbour changes; the answer is the whole itinerary, for the totals the API
 * recomputed.
 *
 * Nothing is deleted but the segment's shape may visibly change, so it confirms in the cautionary
 * tone. Persisted-itinerary-only (see {@link applyChainMutation}): an open draft refuses as
 * `draft-open`, since a draft segment's engine is chosen on the import staging rows, not re-derived
 * by the API. Persisting + editing, so it needs the api seam and the "editor" capability. ctx is
 * the first positional parameter.
 *
 * What it refuses from the studio's own state ({@link setModeRefusal}) is its `precondition`, so
 * the reader is never asked to approve a change the studio can already tell it refuses, and each is
 * read again once they have answered.
 */
export const setSegmentMode: StudioToolDefinition<"studio.itinerary.segment.setMode"> = {
  confirmation: {
    confirmLabel: "confirm.setSegmentMode.confirm",
    descriptionLabel: "confirm.setSegmentMode.body",
    titleLabel: "confirm.setSegmentMode.title",
    tone: "cautionary",
  },
  handler: async (ctx, input) => {
    // Read again after the prompt: what the precondition read may have changed meanwhile.
    const refused = setModeRefusal(ctx, input);
    if (refused) {
      return refused;
    }

    return await applyChainMutation(
      ctx,
      input.itineraryId,
      (api) =>
        api.persistence.convertSegment(input.itineraryId, input.segmentId, {
          mode: input.mode,
        }),
      () => `Set segment ${input.segmentId} to the ${input.mode} engine.`,
    );
  },
  precondition: setModeRefusal,
  requiresConfirmation: true,
};

/**
 * segmentTail is the last coordinate of a segment's line: the point a following segment's start is
 * pinned to so the chain stays continuous. Null when the segment carries no line to read a tail
 * from.
 *
 * Clamped through {@link clampSeedPoint} because the coordinate is handed to the engines BOTH as a
 * pin and as a seed via: the freehand guard compares the two exactly, and the engine clamps the
 * pin, so an unclamped seed via would not match the clamped pin and the draw would reject every
 * update.
 */
const segmentTail = (segment: ItinerarySegment): [number, number] | null => {
  const tail = extractLines(segment.geojson).at(-1)?.coordinates.at(-1);

  return tail ? clampSeedPoint(tail) : null;
};

/**
 * segmentHead is the first coordinate of a segment's line: the point a preceding segment's end is
 * pinned to, the mirror of {@link segmentTail}. Null when the segment carries no line to read a
 * head from. Clamped for the same reason.
 */
const segmentHead = (segment: ItinerarySegment): [number, number] | null => {
  const head = extractLines(segment.geojson).at(0)?.coordinates.at(0);

  return head ? clampSeedPoint(head) : null;
};
