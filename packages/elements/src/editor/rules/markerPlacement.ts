import type { MarkerOptions } from "../../compose/rules/types.js";

/**
 * The façade's marker registry, as the two calls a renderer of the map client makes.
 *
 * A callback pair rather than the map itself, for the reason `LayerPlacement` is one: the
 * renderers that draw markers are constructed alongside the façade rather than after it, and
 * handing each of them the whole map would put every method of it within reach of a class that
 * needs two.
 *
 * The registry is what makes a marker survive a style swap and what lets `removeMarker` and
 * `clearMarkers` find it. A `Marker` constructed directly and added to the raw map is a second
 * lifecycle beside it: invisible to all three, and gone the next time the base map changes.
 *
 * **The markers in this tree that build their own share one reason.** The profile hover pin,
 * the mini-map bearing arrow and the video focus dot are MUTATED between frames (moved,
 * rotated, re-anchored) and read back for it. The published `render` factory covers a marker
 * the façade can stand up and leave alone; driving one of these through it would rebuild the
 * DOM node on every heading update, which is worse than the second lifecycle it would remove.
 * They also need `anchor`, which the published options do not carry. The place pin below needs
 * none of that, so it goes through the registry.
 */
export interface MarkerPlacement {
  readonly add: (marker: MarkerOptions) => void;
  readonly remove: (id: string) => void;
}

/**
 * The id the transient search place pin is registered under.
 *
 * One id rather than one per result: the pin is a singleton by construction (the next
 * selection replaces the previous one) and adding a marker under an id already in use
 * replaces it, which is exactly that behaviour without a bookkeeping map to keep in step.
 */
export const PLACE_PIN_MARKER_ID = "search-place-pin";
