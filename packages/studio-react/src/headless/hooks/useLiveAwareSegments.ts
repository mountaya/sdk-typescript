import { useMemo } from "react";

import type { CollabPeerDraft, ItineraryViewSource } from "@mountaya/studio";
import {
  peerSegmentDraftsOf,
  selectCollabPeerDrafts,
  substituteLiveSegment,
} from "@mountaya/studio";

import { useActiveItineraryResource } from "./useCollabResources.js";
import { useUiStore } from "./useUiStore.js";

/** emptyPeerDrafts is the stable empty draft map read when no itinerary is open. */
const emptyPeerDrafts: Record<string, CollabPeerDraft> = Object.freeze({});

/**
 * useLiveAwareSegments overlays the in-flight segment edit onto a persisted segment chain so
 * the header totals, the segment rows and the elevation chart all read the same live-edit
 * metrics.
 *
 * While a segment edit is open the session's liveSegment carries the latest routed distance
 * and ascent (and the rest of the elevation summary); this hook swaps it in for the persisted
 * entry with the same id, or places it among them when no persisted entry exists yet: at the
 * tail for a from-scratch create, and in the gap it is bound for when the session carries an
 * insert anchor, so a segment being inserted is drawn where it will land rather than jumping
 * into position once the server renumbers the chain.
 *
 * When NO local edit is open it also folds in collaborators' live segment drafts: a peer
 * reshaping a segment of the open itinerary morphs the profile the same way a local edit does,
 * keyed by id onto the matching persisted segment. The LOCAL live segment always wins: while a
 * local edit session is active the peer drafts step aside entirely (the local preview owns the
 * elevation sink, the same contention rule the map ghost obeys), so a local edit is never
 * fought by a peer's substitution. Outside any edit AND with no peer draft, the passed chain
 * flows back by reference, so a memoised consumer sees no change.
 *
 * Each read is its own narrow subscription rather than one object selector. Each returns a
 * slot (a primitive or a stored reference), so none of them can allocate, which is the one way
 * a store selector goes wrong: React refuses a snapshot that never settles.
 *
 * @param segments - The persisted chain, as the open itinerary holds it.
 * @returns The chain with the live edit or the peers' drafts folded in, or `segments` itself
 * when there is nothing to fold.
 */
export const useLiveAwareSegments = (
  segments: ItineraryViewSource["segments"],
): ItineraryViewSource["segments"] => {
  const itineraryResource = useActiveItineraryResource();
  const editDirtyTick = useUiStore((state) => state.editDirtyTick);
  // Where an INSERT will land, read as a primitive so an unchanged anchor never churns the
  // memo. Undefined when the session is not an insert, which is what keeps an append at the tail.
  const insertAnchor = useUiStore(
    (state) => state.segmentEditSession?.insertAnchor?.afterSegmentId,
  );
  const liveSegment = useUiStore((state) => state.segmentEditSession?.liveSegment ?? null);
  const localEditActive = useUiStore((state) => state.segmentEditSession !== null);
  // The open itinerary's draft map by REFERENCE (stable until a peer set or clear), so the memo
  // re-runs on a peer draft change but not on every unrelated store write; the shared frozen
  // empty when no itinerary is open.
  const peerDrafts = useUiStore((state) =>
    itineraryResource === null ? emptyPeerDrafts : selectCollabPeerDrafts(itineraryResource)(state),
  );

  return useMemo(() => {
    // editDirtyTick is referenced so the bumpEditDirtyTick seam re-runs the swap even when the
    // source segments and liveSegment hold their identity: a routed-geometry change mutates
    // the liveSegment fields under the same id, so the bump is what signals an input change.
    void editDirtyTick;

    // A local edit owns the elevation sink: while one is active, substitute ONLY the local live
    // segment and suppress every peer draft (local always wins).
    if (localEditActive) {
      return substituteLiveSegment(segments, liveSegment, insertAnchor);
    }

    // No local edit: fold in every peer segment draft that targets a segment of the open
    // itinerary (an id the chain already carries; a peer's from-scratch new segment is left to
    // their own view, not appended here).
    const ids = new Set(segments.map((segment) => segment.id));
    let result = segments;
    for (const peerSegment of peerSegmentDraftsOf(peerDrafts)) {
      if (ids.has(peerSegment.id)) {
        result = substituteLiveSegment(result, peerSegment);
      }
    }

    return result;
  }, [editDirtyTick, insertAnchor, liveSegment, localEditActive, peerDrafts, segments]);
};
