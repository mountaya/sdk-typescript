import type { MapViewport } from "../../geo/rules/types.js";
import type { SearchViewport } from "../engines/search.js";

// Published from here, where a search reads the viewport it is biased to, and declared in
// `geo/rules/types.ts` with the other camera shapes.
export type { MapViewport } from "../../geo/rules/types.js";

/**
 * SearchCameraSource is the pair of camera methods a search round reads its area from: the
 * camera as it stands, and the stream of its moves. Every `MapClient` of
 * `@mountaya/elements/map-client` is one, `MapLibreClient` of `@mountaya/elements/editor` among
 * them.
 *
 * Stated as its own shape rather than as a slice of the map client, so a program that reads
 * `@mountaya/elements/search` alone compiles with no DOM library, and a test drives the adapter
 * with a two-method literal.
 */
export interface SearchCameraSource {
  /** getViewport answers the camera's current centre and zoom. */
  readonly getViewport: () => MapViewport;
  /**
   * onViewportChange calls `listener` on every move of the camera, and returns the unsubscribe
   * that removes it.
   */
  readonly onViewportChange: (listener: () => void) => () => void;
}

/**
 * createSearchViewport builds the camera seam a `SearchEngine` reads an area-scoped round's area
 * from, over a map client: the current centre and zoom, and the move stream that tells the engine
 * when they changed.
 *
 * `read` answers the client's live camera on every call. The engine treats the pair as a ranking
 * focus whether or not the round is scoped, so it reads it on every round.
 *
 * `subscribe` hands the move stream on with the camera dropped, and returns the client's own
 * unsubscribe. The engine needs to know only that the camera moved: it reads the current one
 * when it acts and debounces the burst one gesture emits, so the values of each frame in between
 * are state nobody reads.
 */
export const createSearchViewport = (client: SearchCameraSource): SearchViewport => ({
  read: () => client.getViewport(),
  subscribe: (listener: () => void) => client.onViewportChange(() => listener()),
});
