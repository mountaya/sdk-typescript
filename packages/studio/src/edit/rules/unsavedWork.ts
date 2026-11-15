import type { UiState } from "../../chrome/stores/uiStore.js";
import { showingDraft } from "../../itinerary/rules/draftSurface.js";
import { isSegmentDraftDirty } from "../../segments/rules/draft.js";
import { isWaypointDraftDirty } from "../../waypoints/rules/draftDirty.js";
import { isZoneGeometryDirty } from "../../zones/rules/zoneForm.js";

/**
 * UnsavedWorkState is the part of the studio's state that says whether leaving would lose work:
 * the edits it holds, the forms that report to it, and the draft a staging surface shows.
 */
export type UnsavedWorkState = Pick<
  UiState,
  | "importSession"
  | "itineraryFormUnsaved"
  | "openContent"
  | "segmentEditSession"
  | "suggestSession"
  | "waypointDetailsUnsaved"
  | "waypointEditSession"
  | "zoneEditSession"
  | "zoneFormUnsaved"
>;

/**
 * isZoneWorkUnsaved is whether the zone surface holds work leaving it would lose: a shape moved
 * off the one saved, or a form field the reader changed and has not saved.
 */
export const isZoneWorkUnsaved = (
  state: Pick<UiState, "zoneEditSession" | "zoneFormUnsaved">,
): boolean => isZoneGeometryDirty(state.zoneEditSession) || state.zoneFormUnsaved;

/**
 * selectUnsavedWork is whether leaving the editor now would lose something: the one condition
 * the in-app "Unsaved changes" prompt and the browser's close-tab prompt both ask on.
 *
 * Work is a change, never an open editor: a segment whose handles moved off the ones saved, a
 * waypoint placed, moved, renamed or restyled, a zone reshaped or its form changed, the itinerary's
 * form or a waypoint's details holding what the reader typed, or a staged import or suggestion. An
 * editor opened and left untouched holds none, and neither does one undone back to its start, so
 * leaving it asks nothing and closes it. A co-pilot's proposal is a change from the moment it
 * opens, since nothing of it is saved.
 *
 * @example
 * ```ts
 * declare const store: UiStoreApi;
 *
 * window.addEventListener("beforeunload", (event) => {
 *   if (selectUnsavedWork(store.getState())) {
 *     event.preventDefault();
 *   }
 * });
 * ```
 */
export const selectUnsavedWork = (state: UnsavedWorkState): boolean =>
  isSegmentDraftDirty(state.segmentEditSession) ||
  isWaypointDraftDirty(state.waypointEditSession) ||
  isZoneWorkUnsaved(state) ||
  state.itineraryFormUnsaved ||
  state.waypointDetailsUnsaved ||
  showingDraft(state) !== null;
