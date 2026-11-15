import type { StateCreator } from "zustand/vanilla";

/**
 * UnsavedForm names a form whose fields live in the surface that draws it rather than in the
 * store: the itinerary's own form (its create and its rename) and a waypoint's details. Each one
 * tells the store whether it holds something unsaved, so the question "would leaving lose work"
 * is answered in one place.
 */
type UnsavedForm = "itinerary" | "waypointDetails";

/**
 * FormsUnsavedSliceState is whether each form whose fields the store does not hold has something
 * leaving would lose.
 */
export interface FormsUnsavedSliceState {
  /**
   * Whether the itinerary's form holds something unsaved: a create whose fields moved off what it
   * opened with, or a name typed and not sent. False while no such form is mounted.
   */
  itineraryFormUnsaved: boolean;
  /**
   * Whether a waypoint's details hold an edit not saved. False while no details editor is mounted.
   */
  waypointDetailsUnsaved: boolean;
}

/** FormsUnsavedSliceActions is the one write a form makes, reached only through the tool bus. */
export interface FormsUnsavedSliceActions {
  /** setFormUnsaved records whether `form` holds something unsaved. */
  setFormUnsaved: (form: UnsavedForm, unsaved: boolean) => void;
}

/** formsUnsavedInitialState seeds every form as holding nothing unsaved. */
export const formsUnsavedInitialState: FormsUnsavedSliceState = {
  itineraryFormUnsaved: false,
  waypointDetailsUnsaved: false,
};

/** The store member each form's answer is kept in. */
const memberOf = {
  itinerary: "itineraryFormUnsaved",
  waypointDetails: "waypointDetailsUnsaved",
} as const satisfies { readonly [TForm in UnsavedForm]: keyof FormsUnsavedSliceState };

/** createFormsUnsavedSlice builds the write each form reports through. */
export const createFormsUnsavedSlice: StateCreator<
  FormsUnsavedSliceState & FormsUnsavedSliceActions,
  [],
  [],
  FormsUnsavedSliceActions
> = (set) => ({
  setFormUnsaved: (form, unsaved) =>
    set((state) => (state[memberOf[form]] === unsaved ? {} : { [memberOf[form]]: unsaved })),
});
