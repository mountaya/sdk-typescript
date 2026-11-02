import type { StateCreator } from "zustand/vanilla";

import type { DraftSurface } from "../../itinerary/rules/draftSurface.js";

/**
 * EditorReservation is the mark a create writes for the span of its request: the itinerary it
 * creates takes the editor as it lands, so nothing else may be put there, or armed, meanwhile.
 *
 * The mark is the request's own object. A create clears the reservation only while it still holds
 * that object, so a create that ends never releases the hold of another.
 */
export interface EditorReservation {
  /** What holds the editor: a create, whether of an itinerary shell or of a staged draft. */
  readonly kind: "create";
  /**
   * The surface whose staged draft the create commits, or absent for a create of an itinerary
   * shell. While it stands that session is held: a back, a discard, an open of another surface
   * over it, a verb that stages another draft in it, a setter of the session and a write to its
   * draft answer `conflict`, so the itinerary the create makes always lands on the session it was
   * sent for, and nothing is written that the create did not send.
   */
  readonly session?: DraftSurface | undefined;
}

/**
 * EditorReservationSliceState is the create whose request holds the editor.
 */
export interface EditorReservationSliceState {
  /**
   * The mark of the create whose request is out, or null when none is. While it stands, a
   * segment, waypoint or zone edit begin, a split pick and every verb that puts an itinerary in
   * the editor answer `edit-in-progress: create`.
   */
  editorReservation: EditorReservation | null;
}

/**
 * EditorReservationSliceActions are the two writes a create makes around its request, reached
 * only through the tool bus.
 */
export interface EditorReservationSliceActions {
  /**
   * releaseEditor clears the reservation when it is the mark handed, and leaves another mark as
   * it stands.
   */
  releaseEditor: (mark: EditorReservation) => void;
  /** reserveEditor holds the editor for the create that hands its mark. */
  reserveEditor: (mark: EditorReservation) => void;
}

/**
 * editorReservationInitialState seeds the editor free of any create.
 */
export const editorReservationInitialState: EditorReservationSliceState = {
  editorReservation: null,
};

/**
 * createEditorReservationSlice builds the reservation's two writes.
 */
export const createEditorReservationSlice: StateCreator<
  EditorReservationSliceState & EditorReservationSliceActions,
  [],
  [],
  EditorReservationSliceActions
> = (set) => ({
  releaseEditor: (mark) =>
    set((state) => (state.editorReservation === mark ? { editorReservation: null } : {})),
  reserveEditor: (mark) => set({ editorReservation: mark }),
});
