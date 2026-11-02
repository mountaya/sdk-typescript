import type { ItineraryWithDetails } from "@mountaya/elements/data";

import { draftToView, type ItineraryDraft } from "./import.js";
import { type SuggestionCandidate, suggestionCandidateToView } from "./suggest.js";
import { type ItineraryView, persistedItineraryView } from "./view.js";

/**
 * EditorItineraryViewSources is the studio state {@link editorItineraryView} decides the editor's
 * view from: every source that can stand for the itinerary on the editor's surfaces.
 */
export interface EditorItineraryViewSources {
  /**
   * The staged draft that answers for the editor, an import's or a suggestion's, or null when
   * none does. It is the answer of `selectActiveDraft`, which holds a draft only while its
   * surface shows.
   */
  readonly draft: ItineraryDraft | null;
  /** The itinerary the editor has open, or null with none. */
  readonly itinerary: ItineraryWithDetails | null;
  /**
   * The candidate the suggest session has selected (`selectSelectedSuggestionCandidate`), or
   * null with no session or no selection.
   */
  readonly selectedCandidate: SuggestionCandidate | null;
  /** Whether the suggest surface is on screen. */
  readonly suggestSurfaceShows: boolean;
}

/**
 * The view of a studio with nothing open: a persisted view of no itinerary. One frozen object,
 * so a surface that reads it at every render is handed the same reference, and an id written to
 * it throws where it would otherwise show in every studio of the page.
 */
const emptyEditorView: ItineraryView = Object.freeze({
  mode: "persisted",
  source: Object.freeze({ activity_id: null, id: null, segments: [], waypoints: [] }),
});

/**
 * editorItineraryView answers which itinerary the editor's surfaces render (the segment list, the
 * waypoint list, the elevation panel), from every source that can stand for one. The first below
 * that holds something is rendered:
 *
 * 1. the staged draft that answers for the editor, as a `preview`: it is what the reader is
 *    working on, whichever itinerary stands behind its surface;
 * 2. the suggest session's selected candidate, as a `preview`, while the suggest surface shows.
 *    The preview is there to show a route before the reader starts from it. A session with no
 *    surface (the co-pilot's, whose candidates are a card in the conversation) leaves the open
 *    itinerary on the editor's surfaces: a candidate that outranked it there would write that
 *    itinerary's figures and profile over with the candidate's;
 * 3. the open itinerary, as `persisted`;
 * 4. with none of them, one empty persisted view, the same object at every call.
 *
 * The map's preview overlay answers a nearby question by its own rule, `previewProjection`: it
 * paints a candidate with or without the suggest surface, since the overlay draws beside the
 * open itinerary's tiles and replaces nothing.
 *
 * Every other answer is built at each call. A surface that needs a stable reference memoizes on
 * its sources, the candidate by its `seed`, which reproduces one route.
 *
 * @example
 * ```ts
 * import { editorItineraryView } from "@mountaya/studio";
 *
 * declare const sources: Parameters<typeof editorItineraryView>[0];
 *
 * const view = editorItineraryView(sources);
 * const writesToDraft = view.mode === "preview";
 * ```
 */
export const editorItineraryView = (sources: EditorItineraryViewSources): ItineraryView => {
  const { draft, itinerary, selectedCandidate, suggestSurfaceShows } = sources;

  if (draft !== null) {
    return { mode: "preview", source: draftToView(draft) };
  }

  if (selectedCandidate !== null && suggestSurfaceShows) {
    return { mode: "preview", source: suggestionCandidateToView(selectedCandidate) };
  }

  return itinerary === null ? emptyEditorView : persistedItineraryView(itinerary);
};
