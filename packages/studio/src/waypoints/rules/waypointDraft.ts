import type { WaypointEngineDraftChange } from "@mountaya/elements/map-client";

import type { StudioToolInputs, StudioToolOutputs } from "../../bus/contracts/studioTools.js";
import type { ToolBusDispatch } from "../../bus/rules/types.js";
import type { UiStoreApi } from "../../chrome/stores/uiStore.js";
import {
  type DraftChangeDisposition,
  draftChangeDisposition,
} from "../../segments/rules/draftDisposition.js";

/**
 * recordWaypointDraftChange moves the open waypoint edit's draft to one placement the map
 * reported, through `studio.itinerary.waypoint.editSetPosition`, and returns the
 * {@link draftChangeDisposition} it gave the placement.
 *
 * A placement is always a person's click, so it is recorded unless the co-pilot is driving, and
 * it is dropped with no waypoint edit open. The tool records the step and, for a captured point of
 * interest, re-seeds the draft's icon, colour and name from its category. The dispatch is not
 * awaited: a refused placement leaves the draft where it was, and so does one a bus rejects,
 * whose rejection is held so none is left unhandled. A rule rather than an engine: it holds no
 * timer and no state the store does not already hold.
 *
 * @example
 * ```ts
 * declare const map: MapClient;
 *
 * map.onWaypointDraftChange((change) => recordWaypointDraftChange(bus, ctx, change));
 * ```
 */
export const recordWaypointDraftChange = <TContext extends { readonly ui: UiStoreApi }>(
  bus: Pick<ToolBusDispatch<TContext, StudioToolInputs, StudioToolOutputs>, "dispatch">,
  context: TContext,
  change: WaypointEngineDraftChange,
): DraftChangeDisposition => {
  const state = context.ui.getState();
  const waypointId = state.waypointEditSession?.waypointId;
  if (waypointId === undefined) {
    return "drop";
  }

  const disposition = draftChangeDisposition({
    agentDriving: state.agentDriving,
    programmatic: false,
  });
  if (disposition !== "record") {
    return disposition;
  }

  // What the dispatch answered is read as a promise whatever it is: a bus that answers none, as a
  // double written over a bare spy does, is held the same way.
  void Promise.resolve(
    bus.dispatch(context, "studio.itinerary.waypoint.editSetPosition", {
      lngLat: change.lngLat,
      poiSeed: change.poiSeed,
      waypointId,
    }),
  ).then(undefined, () => {
    // Dropped: a placement the bus rejects is one it refused, and the draft stays where it was.
  });

  return disposition;
};
