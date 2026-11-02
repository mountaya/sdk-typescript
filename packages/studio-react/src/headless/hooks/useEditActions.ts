import type { Position } from "geojson";
import { useCallback } from "react";

import { SEGMENT_MIN_VIAS } from "@mountaya/elements/geo";
import type { StudioToolOutputs, ToolResultOf } from "@mountaya/studio";
import { buildSegmentEditCommitInput, draftPositionCount } from "@mountaya/studio";

import { useStudioDispatch } from "./useStudioDispatch.js";
import { useUiStore, useUiStoreApi } from "./useUiStore.js";

/**
 * SegmentDraftSource is the one thing an open segment edit needs from whatever is drawing it:
 * the handles as they stand right now.
 *
 * A structural interface with a single method, the same technique the segment tools use for
 * their map surface. The draft lives on the canvas rather than in the store, because it changes
 * on every pointer move and a store write per frame is a render per frame; a Save reads it
 * once, at the moment it is pressed. The `MapClient` of `@mountaya/elements/map-client`
 * satisfies it by having the method.
 */
export interface SegmentDraftSource {
  /** The segment's handles as the drawing surface holds them now, or null where none is drawn. */
  readonly getSegmentDraft: () => Position[] | null;
}

/**
 * UseEditActionsOptions scope the save. `itineraryId` names the itinerary a commit saves to,
 * and the commit reads its own scope without it. `draftSource` is where a segment save reads
 * its handles; a waypoint save reads its draft from the store, so a surface that only authors
 * waypoints may omit it.
 */
export interface UseEditActionsOptions {
  /**
   * Runs before the commit is dispatched, and is awaited.
   *
   * The seam for anything a surface wants written ONTO the draft first (an auto-generated name,
   * a provenance tag), because it has to land before the commit reads it. The commit reads the
   * draft once this has resolved, for a segment as for a waypoint. It is a hook rather than
   * something this package does, since every such value is copy: a waypoint left unnamed wants
   * "Water #2", and both the word for the icon and how the number joins it are decisions a
   * translation runtime makes.
   */
  readonly beforeSave?: (() => Promise<void> | void) | undefined;
  /**
   * Where a segment save reads its handles. A surface that only authors waypoints omits it.
   *
   * @default null
   */
  readonly draftSource?: SegmentDraftSource | null | undefined;
  /**
   * The itinerary a commit saves to. Omitted or null, a commit saves to the itinerary open in
   * the editor, or to the staged draft that shows.
   *
   * @default null
   */
  readonly itineraryId?: string | null | undefined;
}

/**
 * EditActionsModel is the save surface for whichever authoring session is open.
 *
 * `family` is null when none is, which is what a footer branches on to render nothing. A
 * surface that renders a frame (a sticky bar, a divider) has to know BEFORE it draws one, which
 * is why this is a hook rather than only a component: an empty frame is chrome with nothing in
 * it.
 */
export interface EditActionsModel {
  /** Whether the open session may be committed: enough handles, or a placed coordinate. */
  readonly canSave: boolean;
  /** Which authoring session is open, or null when none is. */
  readonly family: "segment" | "waypoint" | null;
  /**
   * Commits the open session, and resolves to the answer of its family's commit verb, typed by
   * that verb.
   *
   * A commit that lands answers `data.closed`. It is false where the draft changed while the
   * save was out: the save landed and the session stays open on the change, to be saved again,
   * so a surface that reads it tells the reader the edit is still open. Resolves to null when no
   * session is open at the press, and when the session was left while `beforeSave` was awaited:
   * nothing is dispatched for a session that has gone, nor for one opened once it had, of
   * either family. A session is left by a store write in which its family's session reads null.
   * One swapped for another of its family in a single write, which no tool of the studio does,
   * is read as the adoption of its own and committed. A save commits the family it was pressed
   * for.
   */
  readonly save: () => Promise<ToolResultOf<
    StudioToolOutputs,
    "studio.itinerary.segment.editCommit" | "studio.itinerary.waypoint.editCommit"
  > | null>;
}

/**
 * useEditActions drives the Save for a segment geometry edit or a waypoint authoring session.
 *
 * Mutual exclusion is enforced at the tool layer, so at most one family is open at a time and
 * the surface reads as ONE control regardless of which. The two differ in three places, and
 * each is a place two copies would drift:
 *
 *  - **the tool dispatched**: `studio.itinerary.<family>.editCommit`;
 *  - **where the draft comes from**: a segment reads its handles off the drawing surface at
 *    press time; a waypoint's draft is already in the store, so the bus reads it there;
 *  - **the save-enabled predicate**: a waypoint Save waits for a coordinate to land, a segment
 *    Save for the draft to hold at least {@link SEGMENT_MIN_VIAS} handles.
 *
 * That last one is read as a BOOLEAN rather than a count, on purpose: the draft is written on
 * every interactive change, so subscribing to the number renders the footer on every pointer
 * move, while subscribing to whether it crosses the floor renders it on the single crossing.
 * Before the first change the draft is null, so an edit opened with its handles seeded reads
 * the seed count instead, already valid at two.
 *
 * The bus enforces the same floor on commit, so the render-time disable and the commit-side
 * guard agree rather than one of them being decorative.
 *
 * **This hook names nothing it saves.** A from-scratch waypoint left unnamed wants an
 * occurrence-aware label ("Water #2"), and both the word for the icon and the way the number
 * is joined to it are copy. A surface that wants one writes the name in `beforeSave`.
 *
 * @param options - The scope of the save and the source of a segment's draft; see
 * {@link UseEditActionsOptions}.
 * @returns The {@link EditActionsModel} of the open session.
 */
export const useEditActions = ({
  beforeSave,
  draftSource = null,
  itineraryId = null,
}: UseEditActionsOptions = {}): EditActionsModel => {
  const { dispatch } = useStudioDispatch();
  const store = useUiStoreApi();

  // Narrow reads per family: the footer renders again on a session opening or closing, on
  // the segment mode flip (the committed input's shape branches on it), and on the
  // saveability flip, never on every draft mutation.
  const segmentId = useUiStore((state) => state.segmentEditSession?.segmentId ?? null);
  const segmentMode = useUiStore((state) => state.segmentEditSession?.mode ?? null);
  const segmentCanSave = useUiStore((state) => {
    const session = state.segmentEditSession;
    if (!session) {
      return false;
    }

    const count = session.draft ? draftPositionCount(session.draft) : session.seedVias.length;

    return count >= SEGMENT_MIN_VIAS;
  });

  const waypointId = useUiStore((state) => state.waypointEditSession?.waypointId ?? null);
  const waypointCanSave = useUiStore(
    (state) =>
      state.waypointEditSession?.draft.lngLat !== null &&
      state.waypointEditSession?.draft.lngLat !== undefined,
  );

  // The segment family wins a double-armed state, which the tool layer refuses, in the
  // order the teardown union branches, so the two agree about which session they mean
  // whatever a host writes to the store.
  const family =
    segmentId !== null && segmentMode !== null
      ? "segment"
      : waypointId !== null
        ? "waypoint"
        : null;

  const save = useCallback<EditActionsModel["save"]>(async () => {
    // The family the Save is pressed for, in the order `family` reads a state that holds both.
    const pressed = store.getState();
    const pressedFamily =
      pressed.segmentEditSession !== null
        ? "segment"
        : pressed.waypointEditSession !== null
          ? "waypoint"
          : null;
    if (pressedFamily === null) {
      return null;
    }

    // The store is watched for as long as `beforeSave` is out. A session that is left reads null
    // in the write that leaves it, and another may stand in its place by the time the await
    // ends, of either family. A create that adopts its session writes the saved id in one write
    // and the session never reads null, so the two are told apart here.
    let left = false;
    const release = store.subscribe((state) => {
      const session =
        pressedFamily === "segment" ? state.segmentEditSession : state.waypointEditSession;
      if (session === null) {
        left = true;
      }
    });
    try {
      await beforeSave?.();
    } finally {
      release();
    }

    // A session that was left is committed by nobody, whatever was opened since: its reader
    // pressed Save on none of it, and the bus takes a commit with no session open as a write of
    // its own.
    if (left) {
      return null;
    }

    // The session as the store holds it NOW, once `beforeSave` has resolved: what it wrote onto
    // the draft is what the commit is for, and a session moves while it is awaited. One that
    // stands by then for the segment its create saved is committed under the saved id, as the
    // update it has become, where the values of the render that built this callback would
    // create that segment again.
    const { segmentEditSession, waypointEditSession } = store.getState();

    if (pressedFamily === "segment" && segmentEditSession !== null) {
      const vias = draftSource?.getSegmentDraft() ?? [];
      // A handle is a longitude and a latitude. One that holds no such pair is no handle.
      const coordinates = vias.flatMap((via): [number, number][] => {
        const [longitude, latitude] = via;

        return typeof longitude === "number" && typeof latitude === "number"
          ? [[longitude, latitude]]
          : [];
      });

      return await dispatch(
        "studio.itinerary.segment.editCommit",
        buildSegmentEditCommitInput({
          coordinates,
          draftColor: segmentEditSession.draftColor,
          draftName: segmentEditSession.draftName,
          itineraryId,
          mode: segmentEditSession.mode,
          segmentId: segmentEditSession.segmentId,
        }),
      );
    }

    if (pressedFamily === "waypoint" && waypointEditSession !== null) {
      return await dispatch("studio.itinerary.waypoint.editCommit", {
        // With no itinerary named the commit reads its own scope: the itinerary open in the
        // editor, or the staged draft that shows, whose sink keys on the waypoint's own id.
        itineraryId,
        waypointId: waypointEditSession.waypointId,
      });
    }

    return null;
  }, [beforeSave, dispatch, draftSource, itineraryId, store]);

  return {
    canSave:
      family === "segment" ? segmentCanSave : family === "waypoint" ? waypointCanSave : false,
    family,
    save,
  };
};
