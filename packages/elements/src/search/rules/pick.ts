/**
 * What picking a search result does to a map: where the camera goes, and what is marked.
 *
 * Every surface that shows a result on a map answers the same two questions, and answered beside
 * a widget each is the next surface's to rediscover: an extent is framed whole, a bare point is
 * flown to at a zoom close enough to read it, and the result is then marked by the map's search
 * highlight, a collection, which has no place of its own, moving nothing.
 */

import { POINT_ZOOM } from "../../camera/rules/zoom.js";
import type { BoundingBox } from "../../geo/rules/types.js";
import type { SearchHighlight, SearchRowPayload } from "./types.js";

/**
 * SearchPickCamera is how the camera moves onto a picked result: it frames an extent (`fit`), or
 * it flies to a point at a zoom (`fly`).
 */
export type SearchPickCamera =
  | { readonly bounds: BoundingBox; readonly kind: "fit" }
  | { readonly center: [number, number]; readonly kind: "fly"; readonly zoom: number };

/**
 * SearchPick is what picking a result does: the camera move, or null where the camera stays, and
 * what the map's search highlight draws, or null where nothing is marked.
 */
export interface SearchPick {
  readonly camera: SearchPickCamera | null;
  readonly mark: SearchHighlight | null;
}

/** placeMark marks a point as a place is marked: the pin carrying a point. */
const placeMark = (point: readonly [number, number] | undefined): SearchHighlight | null =>
  point === undefined ? null : { kind: "place", point: [...point] };

/**
 * pickTarget answers what picking a result does: it frames the result's extent where it states
 * one and otherwise flies to its point at {@link POINT_ZOOM}, then marks it. A place, a point of
 * interest and a way are marked as themselves; an itinerary is marked at its start and a zone at its
 * point, as a place is. A result with neither an extent nor a point, which a collection always is,
 * moves nothing and marks nothing.
 *
 * The mark is what the map's search highlight is handed, so a surface that marks every pick hands
 * it even where it is null, which takes the mark of the pick before down.
 *
 * @param payload What the picked row hands back.
 * @returns The camera move and the mark.
 */
export const pickTarget = (payload: SearchRowPayload): SearchPick => {
  const pick = (
    bounds: BoundingBox | undefined,
    point: readonly [number, number] | undefined,
    mark: SearchHighlight | null,
  ): SearchPick => ({
    camera:
      bounds !== undefined
        ? { bounds: [...bounds], kind: "fit" }
        : point !== undefined
          ? { center: [...point], kind: "fly", zoom: POINT_ZOOM }
          : null,
    mark,
  });

  switch (payload.kind) {
    case "place":
      return pick(payload.bounds, payload.point, placeMark(payload.point));
    case "poi":
      return pick(undefined, payload.point, {
        category: payload.category,
        kind: "poi",
        point: [...payload.point],
      });
    case "way":
      return pick(payload.bounds, payload.anchor, {
        anchor: [...payload.anchor],
        ...(payload.bounds === undefined ? {} : { bounds: [...payload.bounds] }),
        ...(payload.coordinates === undefined
          ? {}
          : { coordinates: payload.coordinates.map((position) => [...position]) }),
        kind: "way",
      });
    case "itinerary":
      return pick(payload.bounds, payload.start, placeMark(payload.start));
    case "zone":
      return pick(payload.bounds, payload.point, placeMark(payload.point));
    case "collection":
      // A collection is a bag of itineraries with no extent of its own: framing one would mean
      // picking a member, which is the application's decision.
      return pick(undefined, undefined, null);
  }
};
