import type { ZoneDraft } from "@mountaya/elements/map-client";

import type { UiStoreApi } from "../../chrome/stores/uiStore.js";
import {
  type DraftChangeDisposition,
  draftChangeDisposition,
} from "../../segments/rules/draftDisposition.js";
import { wrapZoneGeometryPastRange } from "./geometry.js";

/**
 * recordZoneDraftChange writes one zone draft the map reported into the open zone edit session,
 * by its {@link draftChangeDisposition} and its phase, and returns the disposition.
 *
 * A recorded `live` frame moves the draft through `setZoneEditLiveDraft` and a recorded `settled`
 * draft records one undo step through `pushZoneDraft`, so a drag of any length is one step. A
 * dropped or previewed draft writes nothing. The caller sends every draft that is not dropped to
 * its collaborators. A rule rather than an engine: it holds no timer and no state the store does
 * not already hold.
 *
 * The shape written is the map's own answer, but for a ring dragged whole past the antimeridian,
 * which is written inside -180 and 180 ({@link wrapZoneGeometryPastRange}).
 *
 * @example
 * ```ts
 * declare const map: MapClient;
 * declare const sendToPeers: (geometry: ZoneDraft["geometry"]) => void;
 *
 * map.onZoneDraftChange((draft) => {
 *   if (recordZoneDraftChange(ctx.ui, draft) !== "drop") {
 *     sendToPeers(draft.geometry);
 *   }
 * });
 * ```
 */
export const recordZoneDraftChange = (ui: UiStoreApi, draft: ZoneDraft): DraftChangeDisposition => {
  const state = ui.getState();
  const disposition = draftChangeDisposition({
    agentDriving: state.agentDriving,
    programmatic: draft.programmatic,
  });

  if (disposition !== "record") {
    return disposition;
  }

  const geometry = wrapZoneGeometryPastRange(draft.geometry);
  if (draft.phase === "live") {
    state.setZoneEditLiveDraft(geometry);
  } else {
    state.pushZoneDraft(geometry);
  }

  return disposition;
};
