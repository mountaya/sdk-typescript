import {
  type ActiveEditEngine,
  selectActiveEditEngine,
} from "../../chrome/rules/agentSelectors.js";
import type { UiState } from "../../chrome/stores/uiStore.js";

/**
 * SPLIT_PICK_GESTURE is the kind an `edit-in-progress` refusal names when what is armed is a split
 * pick and no authoring engine.
 */
export const SPLIT_PICK_GESTURE = "split-pick";

/**
 * EditorTakenBy names what holds the editor: the kind of the armed edit engine, `split-pick` for a
 * split pick armed with no engine, or `create` while a create's request is out.
 */
export type EditorTakenBy = ActiveEditEngine["kind"] | typeof SPLIT_PICK_GESTURE | "create";

/**
 * selectEditorTakenBy names what holds the editor, or answers null when a verb may put another
 * itinerary in it.
 *
 * It is the one-edit rule as a read: an edit engine armed on a segment, a waypoint or a zone, a
 * split pick, and a create whose request is out each hold the editor, and a verb that would put
 * another itinerary there is refused with `edit-in-progress` and the kind this answers
 * (`guardEditorTaken` of the edit handlers). A control that would dispatch such a verb reads it to say why it is
 * disabled.
 *
 * @example
 * ```ts
 * import { createUiStore, selectEditorTakenBy } from "@mountaya/studio";
 *
 * const store = createUiStore();
 * const takenBy = selectEditorTakenBy(store.getState());
 * const createDisabled = takenBy !== null;
 * ```
 */
export const selectEditorTakenBy = (state: UiState): EditorTakenBy | null => {
  const active = selectActiveEditEngine(state);
  if (active) {
    return active.kind;
  }

  if (state.segmentSplitPick !== null) {
    return SPLIT_PICK_GESTURE;
  }

  return state.editorReservation?.kind ?? null;
};
