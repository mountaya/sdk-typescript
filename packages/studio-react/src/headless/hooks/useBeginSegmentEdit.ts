import { useCallback } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import { DEFAULT_SEGMENT_COLOR } from "@mountaya/elements/style";
import type { ToolResult } from "@mountaya/studio";
import { seedFromPersistedSegment } from "@mountaya/studio";

import { useStudioDispatch } from "./useStudioDispatch.js";
import { useUiStoreApi } from "./useUiStore.js";

/**
 * BeginSegmentEdit arms the geometry editor for one persisted segment of the open itinerary,
 * resolving everything the edit needs from the segment's id alone.
 *
 * It resolves to the dispatch's `ToolResult`, or to null when there is nothing to begin: no
 * itinerary is open, or the chain does not carry the id. A null answer means no dispatch
 * happened, so a caller that reports a refusal has nothing to report.
 */
export type BeginSegmentEdit = (segmentId: string) => Promise<ToolResult | null>;

/**
 * useBeginSegmentEdit is the ONE assembler of the segment geometry edit's begin payload, so
 * every surface that opens an edit (a list row, a click on the segment's line on the map) arms
 * the engine with byte-identical arguments.
 *
 * Every part of the payload is a place two copies would drift: the engine follows the
 * segment's OWN stored mode rather than the activity's default, so a freehand segment inside a
 * directions-capable activity reshapes as freehand; the seed comes from the right geometry leaf
 * for that mode; and the start is pinned only off the head of the chain, because the first
 * segment has no predecessor to stay continuous with.
 *
 * Everything is read AT DISPATCH TIME rather than subscribed: the chain comes off the store
 * handle, not off a selector. Nothing here renders its caller again: a row that rendered on
 * every chain write would pay for state it only reads inside a callback, and a map handler
 * sharing this hook must not bind its listeners again when an unrelated peer frame lands.
 *
 * The bus stays the authority on whether the edit may open at all: this resolves the arguments
 * and dispatches, and the handler owns the one-edit-at-a-time and collaboration-lock refusals.
 * A caller surfaces the refusal it cares about by branching on the returned result.
 *
 * @param activitySlug - The router's profile for the itinerary's activity, the one thing this
 * hook cannot resolve. A directions edit routes under it, and without it the edit draws no
 * line. Which activity an itinerary belongs to, and what the router calls it, is the host's
 * catalog to answer: `activityForId` in `@mountaya/studio` is the lookup.
 * @returns The {@link BeginSegmentEdit} callback, stable while the store and the slug are.
 */
export const useBeginSegmentEdit = (activitySlug?: string): BeginSegmentEdit => {
  const { dispatch } = useStudioDispatch();
  const store = useUiStoreApi();

  return useCallback(
    async (segmentId: string) => {
      const itinerary = store.getState().activeItinerary;
      if (!itinerary) {
        return null;
      }

      const index = itinerary.segments.findIndex((entry) => entry.id === segmentId);
      const segment = itinerary.segments[index];
      if (!segment) {
        return null;
      }

      // The edit opens in the segment's OWN stored engine, and the seed follows from that
      // same mode.
      const mode: SegmentEditMode = segment.mode;
      const seed = seedFromPersistedSegment(segment, mode);

      // The head of the chain has no predecessor to anchor to, so its start is left unpinned
      // (freely editable) while every later segment pins its start so the chain stays
      // continuous. The pin is the SEED's own head rather than a reach into the predecessor's
      // tail: the chain is continuous, so they are the same point, and the seed's head has
      // already been through the same precision clamp the seed vias carry. The freehand
      // head-lock guard compares the pin against the first via exactly, and an unclamped
      // predecessor tail would never equal the clamped head.
      const pinnedStart = index === 0 ? undefined : seed.pinnedStart;

      return await dispatch("studio.itinerary.segment.editBegin", {
        activitySlug,
        color: segment.color ?? DEFAULT_SEGMENT_COLOR,
        mode,
        pinnedStart,
        seedVias: seed.seedVias,
        segmentId,
      });
    },
    [activitySlug, dispatch, store],
  );
};
