import { useMemo } from "react";

import type { CollabResource, ItineraryViewSource } from "@mountaya/studio";
import { synthesizeDraftWaypoint } from "@mountaya/studio";

import { usePeerLockHolderIds } from "./useCollabResources.js";
import { useUiStore } from "./useUiStore.js";

/**
 * WaypointListModel is what {@link useWaypointList} hands a waypoint list: the rows to render,
 * the draft among them, who holds which row, and whether a run holds them all.
 */
export interface WaypointListModel {
  /** True while a run drives the workspace: every entry point into a new edit stands down. */
  readonly agentDriving: boolean;
  /**
   * Who holds each locked waypoint, keyed by waypoint id. Absent means free.
   *
   * Resolved for the whole list in one subscription rather than per row: asking per row is a
   * subscription per row, and turning an id into a NAME is a directory read the host would then
   * issue once for every row to answer a question that matters for one.
   */
  readonly lockHolderIds: ReadonlyMap<string, string>;
  /**
   * The saved waypoints, plus the in-flight create draft when one is open.
   *
   * The draft appears at the TAIL, which is where a newly-created waypoint lands, so the row a
   * user is naming does not jump position the moment it commits.
   */
  readonly rows: ItineraryViewSource["waypoints"];
  /** The id of the row standing for the open create session, or null. */
  readonly draftWaypointId: string | null;
}

/**
 * UseWaypointListOptions name the itinerary a waypoint list renders, and its saved waypoints.
 */
export interface UseWaypointListOptions {
  /** The itinerary whose waypoints the list renders. */
  readonly itineraryId: string;
  /** The SAVED waypoints, in position order. */
  readonly waypoints: ItineraryViewSource["waypoints"];
}

/**
 * useWaypointList is the list's own derivations: what to render, and who holds what.
 *
 * **The draft row is synthesised, and only for a create session the chain does not already
 * carry.** A user authoring a waypoint from scratch picks its icon, colour and name before the
 * first map click lands, and without a row to show that on they would be editing something
 * invisible. An `update` session always targets a saved row, so synthesising for one would
 * render the same waypoint twice.
 *
 * The session reads are narrow and separate rather than one object selector. Each returns a
 * slot (a primitive or a stored reference), so none of them can allocate, which is the one way
 * a store selector goes wrong: React refuses a snapshot that never settles.
 *
 * @param options - The itinerary and its saved waypoints; see {@link UseWaypointListOptions}.
 * @returns The {@link WaypointListModel}, whose `rows` is `waypoints` itself while no create
 * draft is open.
 */
export const useWaypointList = ({
  itineraryId,
  waypoints,
}: UseWaypointListOptions): WaypointListModel => {
  const agentDriving = useUiStore((state) => state.agentDriving);
  const sessionIntent = useUiStore((state) => state.waypointEditSession?.intent ?? null);
  const sessionWaypointId = useUiStore((state) => state.waypointEditSession?.waypointId ?? null);
  const sessionDraft = useUiStore((state) => state.waypointEditSession?.draft ?? null);
  const itineraryResource = useMemo<CollabResource>(
    () => ({ id: itineraryId, kind: "itineraries" }),
    [itineraryId],
  );
  const lockHolderIds = usePeerLockHolderIds(itineraryResource, "waypoint", waypoints);

  const { draftWaypointId, rows } = useMemo(() => {
    const isFromScratch =
      sessionIntent === "create" &&
      sessionWaypointId !== null &&
      sessionDraft !== null &&
      !waypoints.some((waypoint) => waypoint.id === sessionWaypointId);

    if (!isFromScratch || sessionWaypointId === null || sessionDraft === null) {
      // The saved chain flows back BY REFERENCE when no draft is open, so a memoised consumer
      // sees no change on every unrelated session field that moves.
      return { draftWaypointId: null, rows: waypoints };
    }

    const draft = synthesizeDraftWaypoint({
      draft: {
        color: sessionDraft.color,
        icon: sessionDraft.icon,
        lngLat: sessionDraft.lngLat,
        name: sessionDraft.name === "" ? null : sessionDraft.name,
      },
      itineraryId,
      waypointId: sessionWaypointId,
    });

    return { draftWaypointId: sessionWaypointId, rows: [...waypoints, draft] };
  }, [itineraryId, sessionDraft, sessionIntent, sessionWaypointId, waypoints]);

  return useMemo(
    () => ({ agentDriving, draftWaypointId, lockHolderIds, rows }),
    [agentDriving, draftWaypointId, lockHolderIds, rows],
  );
};
