import { useEffect, useRef, useState } from "react";

import { useStudioObserve } from "../../headless/hooks/useStudioObserve.js";
import { useUiStore, useUiStoreApi } from "../../headless/hooks/useUiStore.js";
import { useWaypointDetailsDialog } from "../../headless/hooks/useWaypointDetailsDialog.js";
import { useStudioDispatchSlice } from "../../headless/providers/studio.js";

/**
 * PendingCreate is the create this hook is waiting on: the session's own waypoint id, the ids
 * the open itinerary held when the session opened, and that itinerary's id.
 *
 * Both ids, because the id the new place ends up with depends on where it was saved. A DRAFT sink
 * keys on the client-minted id the session was opened with, and a persisted create does NOT: the
 * REST create posts the draft's attributes and the SERVER assigns the id, so the session's id is
 * never seen again. The snapshot is what identifies the place in that second case: the one id in
 * the itinerary that was not there before. The itinerary's id says where that holds: the place is
 * awaited in the itinerary it was created in and in no other.
 */
interface PendingCreate {
  before: ReadonlySet<string>;
  itineraryId: string | null;
  waypointId: string;
}

/** The verb whose answer says a waypoint session's draft is saved. */
const WAYPOINT_COMMIT = "studio.itinerary.waypoint.editCommit";

/**
 * useWaypointCreateFollowUp opens the details dialog on a waypoint as soon as it is created.
 *
 * **It exists because "drop a pin" and "say what is there" are one errand.** A place only
 * becomes useful once it declares something (water, a cut-off, opening hours), and without
 * this the route to any of that is to find the new row, open its `…` menu and pick an item
 * most authors never see. Creating is exactly the moment an author knows what they just
 * marked, so it is the moment to ask.
 *
 * It follows the CREATE intent alone. A move re-opens a session on a place that already says
 * what it says, and interrupting a reposition with a form would be answering a question nobody
 * asked.
 *
 * **It waits for the waypoint to LAND rather than for the session to close**, and the two are not
 * the same instant: the commit closes the session and the itinerary refetch brings the saved
 * place, in that order, so a dialog opened on the session closing would resolve nothing and
 * render null.
 *
 * **It follows a create whose commit it saw answer `ok`, and no other.** A commit and a cancel
 * close the session the same way, so the store cannot tell them apart, and after a cancel the
 * next place to appear in the itinerary is somebody else's. The hook observes the bus: the
 * session's snapshot is kept aside while the session is the latest one opened, and it becomes
 * the awaited create when `studio.itinerary.waypoint.editCommit` answers `ok`. A cancelled
 * create, and one torn down on the way out of the editor, is never awaited. Over a bus that
 * cannot be observed the hook has no such report, and awaits every create session as it opens.
 *
 * A peer creating a waypoint in the same itinerary in the same few seconds could be the id this
 * picks up. That is accepted rather than guarded: the cost is a dialog opening on their place
 * instead of yours, the session's own id is preferred whenever the itinerary holds it, and the
 * alternative is a create id the REST layer does not hand back.
 */
export const useWaypointCreateFollowUp = (): void => {
  const { open } = useWaypointDetailsDialog();
  const store = useUiStoreApi();
  const observable = useStudioDispatchSlice().bus?.observe !== undefined;

  // Narrow reads: the session's identity and its intent, so this re-renders on a session opening
  // or closing rather than on every placement inside one.
  const sessionWaypointId = useUiStore((state) => state.waypointEditSession?.waypointId ?? null);
  const sessionIntent = useUiStore((state) => state.waypointEditSession?.intent ?? null);

  // The create the latest session opened stands for, kept aside until its commit answers. A
  // ref: nothing is drawn from it, and the observer below reads it when a dispatch completes.
  const candidateRef = useRef<PendingCreate | null>(null);
  const [pending, setPending] = useState<PendingCreate | null>(null);

  useEffect(() => {
    // A closed session keeps its candidate: the commit that closed it reports after the close.
    if (sessionWaypointId === null) {
      return;
    }

    // A move's commit answers under the same verb, so a session that creates nothing clears the
    // candidate an abandoned create left behind.
    if (sessionIntent !== "create") {
      candidateRef.current = null;

      return;
    }

    if (candidateRef.current?.waypointId === sessionWaypointId) {
      return;
    }

    // Read imperatively rather than subscribed: this is a SNAPSHOT of the moment the
    // session opened, and subscribing to the list would move it every time the itinerary
    // changed, including on the very write being waited for.
    const itinerary = store.getState().activeItinerary;
    const candidate: PendingCreate = {
      before: new Set((itinerary?.waypoints ?? []).map((waypoint) => waypoint.id)),
      itineraryId: itinerary?.id ?? null,
      waypointId: sessionWaypointId,
    };
    candidateRef.current = candidate;

    // A create that opens replaces the one still awaited, and over a bus that reports no
    // dispatch it is awaited from here.
    setPending(observable ? null : candidate);
  }, [observable, sessionIntent, sessionWaypointId, store]);

  useStudioObserve((event) => {
    if (event.name !== WAYPOINT_COMMIT || !event.ok || candidateRef.current === null) {
      return;
    }

    setPending(candidateRef.current);
    candidateRef.current = null;
  });

  // The awaited place's id, or null while it has not arrived. A PRIMITIVE selector rather than
  // the waypoint list: this re-runs on every itinerary write in the studio, and what is being
  // waited for is one id appearing once.
  const landed = useUiStore((state) => {
    if (pending === null || (state.activeItinerary?.id ?? null) !== pending.itineraryId) {
      return null;
    }

    const waypoints = state.activeItinerary?.waypoints ?? [];

    return (
      waypoints.find((waypoint) => waypoint.id === pending.waypointId)?.id ??
      waypoints.find((waypoint) => !pending.before.has(waypoint.id))?.id ??
      null
    );
  });

  // Whether the editor has left the itinerary the awaited place was created in.
  const left = useUiStore(
    (state) => pending !== null && (state.activeItinerary?.id ?? null) !== pending.itineraryId,
  );

  useEffect(() => {
    if (pending === null) {
      return;
    }

    // The place is awaited where it was created. Another itinerary's places are not it.
    if (left) {
      setPending(null);

      return;
    }

    if (sessionWaypointId !== null || landed === null) {
      return;
    }

    open(landed);
    setPending(null);
  }, [landed, left, open, pending, sessionWaypointId]);
};
