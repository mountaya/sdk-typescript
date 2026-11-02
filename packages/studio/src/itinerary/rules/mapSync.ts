import { ITINERARY_ENDPOINT_ICONS } from "@mountaya/elements/layers";
import type { ItineraryEmphasis } from "@mountaya/elements/map-client";

import type { ItinerarySelection } from "../stores/itinerary.js";

/**
 * ItinerarySpriteSource is what {@link itinerarySpriteIcons} reads of an itinerary: the colour
 * of each segment, and the glyph and colour of each waypoint.
 *
 * A persisted itinerary satisfies it as it stands, and so does a detail whose lists have not
 * landed: an absent list reads as an empty one.
 */
export interface ItinerarySpriteSource {
  /** The itinerary's segments, in any order. Only a segment with a colour contributes. */
  segments?: readonly { color?: string | null | undefined }[] | null | undefined;
  /** The itinerary's waypoints. Only a waypoint with both a glyph and a colour contributes. */
  waypoints?:
    | readonly { color?: string | null | undefined; icon?: string | null | undefined }[]
    | null
    | undefined;
}

/**
 * ItinerarySpriteIcon is one sprite an itinerary's tiles paint: a glyph in a colour.
 */
export interface ItinerarySpriteIcon {
  /** The colour the glyph is stamped in, as the entity carries it. */
  color: string;
  /** The glyph's name in the map's marker vocabulary. */
  icon: string;
}

/**
 * itinerarySpriteIcons lists the sprites an itinerary's tiles paint, for a map to register
 * before the tiles name them.
 *
 * The list is each waypoint's glyph in its colour, in the order given, then the start and
 * finish flags ({@link ITINERARY_ENDPOINT_ICONS}) in each segment's colour. A waypoint with no
 * glyph or no colour and a segment with no colour contribute nothing: the tiles paint those in
 * the defaults the map already holds. A pair is listed once per entity that carries it, never
 * deduplicated, and an itinerary with no entity answers an empty list.
 *
 * A layer that names a sprite the map has not registered logs a missing image for a frame, so
 * every map that draws an itinerary's tiles hands this list to
 * `MapClient.prewarmItineraryIcons` first. The rule is stated here so the studio's map and a
 * secondary one (a video preview, a mini-map) warm the same sprites.
 *
 * @example
 * ```ts
 * import { itinerarySpriteIcons } from "@mountaya/studio";
 *
 * declare const itinerary: { segments: { color: string | null }[]; waypoints: [] };
 * declare const map: { prewarmItineraryIcons: (icons: { color: string; icon: string }[]) => void };
 *
 * map.prewarmItineraryIcons(itinerarySpriteIcons(itinerary));
 * ```
 */
export const itinerarySpriteIcons = (itinerary: ItinerarySpriteSource): ItinerarySpriteIcon[] => {
  const [startIcon, endIcon] = ITINERARY_ENDPOINT_ICONS;
  const icons: ItinerarySpriteIcon[] = [];

  for (const waypoint of itinerary.waypoints ?? []) {
    if (waypoint.icon && waypoint.color) {
      icons.push({ color: waypoint.color, icon: waypoint.icon });
    }
  }

  for (const segment of itinerary.segments ?? []) {
    if (segment.color) {
      icons.push(
        { color: segment.color, icon: startIcon },
        { color: segment.color, icon: endIcon },
      );
    }
  }

  return icons;
};

/**
 * itineraryEmphasisFor answers which itinerary geometry a map keeps at full strength for what
 * a studio has selected and open.
 *
 * The selected segment or waypoint leads, whether or not an itinerary is open. With no
 * selection the open itinerary is emphasized whole, and with neither nothing is. The answer is
 * the input of `studio.itinerary.emphasis.set`.
 *
 * @param selection - The focused segment or waypoint, or null when nothing is selected.
 * @param itinerary - The open itinerary, read for its id, or null when none is open.
 */
export const itineraryEmphasisFor = (
  selection: ItinerarySelection | null,
  itinerary: { id: string } | null,
): ItineraryEmphasis => {
  if (selection !== null) {
    return { id: selection.id, mode: selection.kind };
  }

  return itinerary === null ? { mode: "none" } : { id: itinerary.id, mode: "itinerary" };
};
