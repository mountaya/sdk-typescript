import type { StateCreator } from "zustand/vanilla";

import { showingDraftSession } from "../../itinerary/rules/draftSurface.js";
import type { ItineraryDraft } from "../../itinerary/rules/import.js";
import type {
  ImportSessionSliceActions,
  ImportSessionSliceState,
} from "../../itinerary/stores/importSession.js";
import type {
  SuggestSessionSliceActions,
  SuggestSessionSliceState,
} from "../../itinerary/stores/suggestSession.js";
import type { ChromeSliceState } from "./chrome.js";

/**
 * ActiveDraftSliceActions are the neutral draft mutators: each writes the staged draft that
 * answers for the editor, which is the draft of the session whose surface shows (the import's
 * or the suggestion's).
 *
 * The surface that shows decides which draft answers, by the rule {@link showingDraftSession}
 * states, and a write never reaches a draft the reader is not looking at. The draft itself
 * lives on the session slices: this slice adds no state, only the actions that resolve the
 * session and write through its own setter, so a tool that edits a draft never names the flow
 * that staged it.
 */
export interface ActiveDraftSliceActions {
  /**
   * setActiveDraft replaces the draft of the session whose surface shows. It writes nothing
   * while neither draft surface shows, or the one that shows holds no draft.
   */
  setActiveDraft: (draft: ItineraryDraft | null) => void;
  /**
   * removeActiveDraftSegment drops one segment, matched by its client id, from the draft of the
   * session whose surface shows, as removeImportDraftSegment does for an import. It writes
   * nothing while no draft answers, and an id no segment carries leaves the list as it was.
   */
  removeActiveDraftSegment: (segmentId: string) => void;
  /**
   * setActiveDraftSegmentSpeed sets the suggested speed (km/h, null for the activity's default)
   * of one segment, matched by its client id, on the draft of the session whose surface shows,
   * as setImportDraftSegmentSpeed does for an import. It writes nothing while no draft answers,
   * or no segment matches.
   */
  setActiveDraftSegmentSpeed: (segmentId: string, speed: number | null) => void;
}

/**
 * ActiveDraftSliceDeps is the cross-slice surface this slice reads and writes through: the two
 * session slots, the body slot that says which surface shows, and the two sessions' draft
 * setters. It is the slices' combined shape, taken as the StateCreator's store type so `get()`
 * resolves the matching setter at call time without this slice importing the concrete store.
 */
type ActiveDraftSliceDeps = ImportSessionSliceState &
  ImportSessionSliceActions &
  SuggestSessionSliceState &
  SuggestSessionSliceActions &
  Pick<ChromeSliceState, "openContent"> &
  ActiveDraftSliceActions;

/**
 * createActiveDraftSlice builds the neutral draft mutators. Each reads the live store through
 * `get()` and resolves the session whose draft answers for the editor.
 *
 * Where that is the import session, the action forwards to the import session's own per-field
 * mutator, so the write is the one the import path makes. Where it is the suggest session, the
 * action computes the next draft the same way and writes it through setSuggestDraft: the suggest
 * session states no per-field draft mutator. The slice adds no state, so it never seeds the
 * store.
 */
export const createActiveDraftSlice: StateCreator<
  ActiveDraftSliceDeps,
  [],
  [],
  ActiveDraftSliceActions
> = (_set, get) => ({
  removeActiveDraftSegment: (segmentId) => {
    const state = get();
    const session = showingDraftSession(state);
    // The import session answers: its own mutator writes, so the store patch is the import
    // path's.
    if (session !== null && session === state.importSession) {
      state.removeImportDraftSegment(segmentId);

      return;
    }

    const draft = session?.draft;
    if (!draft) {
      return;
    }

    state.setSuggestDraft({
      ...draft,
      segments: draft.segments.filter((segment) => segment.id !== segmentId),
    });
  },
  setActiveDraft: (draft) => {
    const state = get();
    const session = showingDraftSession(state);
    if (session === null) {
      return;
    }

    if (session === state.importSession) {
      state.setImportDraft(draft);

      return;
    }

    state.setSuggestDraft(draft);
  },

  setActiveDraftSegmentSpeed: (segmentId, speed) => {
    const state = get();
    const session = showingDraftSession(state);
    if (session !== null && session === state.importSession) {
      state.setImportDraftSegmentSpeed(segmentId, speed);

      return;
    }

    const draft = session?.draft;
    if (!draft) {
      return;
    }

    state.setSuggestDraft({
      ...draft,
      segments: draft.segments.map((segment) =>
        segment.id === segmentId ? { ...segment, speed } : segment,
      ),
    });
  },
});
