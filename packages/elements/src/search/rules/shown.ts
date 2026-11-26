/**
 * What a result list shows for the query in its box while the search has not answered it yet.
 *
 * A round is asked once the typing pauses, and until then the engine's snapshot answers the query
 * the pause last settled. Drawn under the text now in the box, its rows would answer a question
 * nobody is asking, and a round of an earlier query still in flight can land inside the pause.
 * So a list draws the engine's snapshot only where it names the query in the box, and the skeleton
 * of the round that query is owed otherwise. Every binding of the engine makes this choice, so it
 * is stated once, here.
 */

import type { SearchSnapshot, SearchTargetName } from "./types.js";

/**
 * SearchOwed is what decides the stand-in for a query the search has not answered: whether it has
 * a transport to ask a round through, and the branches it asks.
 */
export interface SearchOwed {
  /** Whether the search has a transport, so a query that trims to something is owed a round. */
  readonly live: boolean;
  /**
   * The branches a round asks, one section each, in the order they render. A branch listed twice
   * is asked once, in the place it is first listed, and reads as one section there.
   */
  readonly targets: readonly SearchTargetName[];
}

/**
 * unansweredSearchSnapshot is what a query the search has not answered reads as: the skeleton of
 * the round it is owed, every section loading, where the search is live and the query trims to
 * something, and every section settled with nothing otherwise, a blank query or one with no
 * transport to ask it through owing no round. Either way no round is counted and no fall back is
 * noted, and it names the query trimmed as a round asks it.
 *
 * A new object on every call: a binding that hands it to a renderer comparing snapshots by
 * reference holds it for as long as what it is made of holds.
 *
 * @param query The text in the box.
 * @param owed Whether the search is live, and the branches it asks.
 * @returns The stand-in for the query.
 */
export const unansweredSearchSnapshot = (query: string, owed: SearchOwed): SearchSnapshot => {
  const asked = query.trim();
  const asks = owed.live && asked.length > 0;

  return {
    fallbackActive: false,
    isSearching: asks,
    query: asked,
    roundsSettled: 0,
    // The round asks a branch listed twice once, so its skeleton holds it once: a `Set` keeps the
    // order of first insertion.
    sections: [...new Set(owed.targets)].map((id) => ({
      id,
      results: [],
      state: asks ? { kind: "loading" } : { kind: "settled" },
    })),
  };
};

/**
 * shownSearchSnapshot is what a list shows for the query in its box: the engine's snapshot where
 * it names that query, trimmed as a round asks it, and `unanswered`, the stand-in for the query
 * ({@link unansweredSearchSnapshot}), otherwise. So rows answering another query are never drawn
 * under this one, whether they answer the query the typing pause last settled or a round of an
 * earlier one that landed inside the pause.
 *
 * @param snapshot The engine's snapshot.
 * @param query The text in the box.
 * @param unanswered The stand-in for the query, which the list shows until the engine answers it.
 * @returns The snapshot the list draws.
 */
export const shownSearchSnapshot = (
  snapshot: SearchSnapshot,
  query: string,
  unanswered: SearchSnapshot,
): SearchSnapshot => (snapshot.query === query.trim() ? snapshot : unanswered);
