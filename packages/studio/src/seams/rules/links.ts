/**
 * StudioLinks is where a link to somewhere ELSE comes from.
 *
 * One method (a place, by coordinate), and it is a seam rather than a template string
 * because of what the absence means. A link to Google Maps is a link OFF the host's product, to
 * a competitor in some markets and to a service blocked in others; an application shipping into
 * mainland China, a government intranet or a white-labelled deployment needs the affordance GONE
 * rather than pointing somewhere its users cannot reach.
 *
 * So the absence is defined and it is not an empty string: `placeAt` may answer `null`, and a
 * surface that gets null renders no row at all. A URL that opens nothing is a worse affordance
 * than one that was never offered.
 */

/** StudioLinks is the outbound-link capability, as everything above it sees it. */
export interface StudioLinks {
  /**
   * A link to this coordinate on an external map, or null when there is none to offer.
   *
   * `name` is what the place is called, when the surface knows: a search hit and a waypoint both
   * have one, a bare right-click on the map does not. A provider that can search by name uses
   * it; one that cannot ignores it.
   */
  readonly placeAt: (position: [number, number], name?: string) => string | null;
}

/** The zoom an external map opens at. Close enough to see the place, wide enough for context. */
const PLACE_ZOOM = 17;

/**
 * googleMapsLinks opens places on Google Maps.
 *
 * The studio's own default, because it is what the product's own users expect. A named place
 * uses the search form so the pin carries the name: the plain coordinate form drops it, and a
 * user who clicked "Refuge du Goûter" arrives at an unlabelled dot.
 */
export const googleMapsLinks: StudioLinks = {
  placeAt: ([longitude, latitude], name) =>
    name === undefined || name === ""
      ? `https://www.google.com/maps/@${latitude},${longitude},${PLACE_ZOOM}z`
      : `https://www.google.com/maps/search/${encodeURIComponent(name)}/@${latitude},${longitude},${PLACE_ZOOM}z`,
};

/**
 * openStreetMapLinks opens places on OpenStreetMap.
 *
 * Published beside the default because it is the answer for the deployments the default is wrong
 * for, and because it is the same data the studio's own base maps are built on: a user following
 * this link sees the map they were just looking at. OSM carries no search-by-name-at-coordinate
 * form, so `name` is deliberately unused.
 */
export const openStreetMapLinks: StudioLinks = {
  placeAt: ([longitude, latitude]) =>
    `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=${PLACE_ZOOM}/${latitude}/${longitude}`,
};

/**
 * inertStudioLinks offers nowhere to go.
 *
 * The stated absence, and the one a white-labelled or air-gapped deployment wires. Every surface
 * already handles it, because `placeAt` answering null is the same answer a provider gives for a
 * coordinate it cannot address.
 */
export const inertStudioLinks: StudioLinks = {
  placeAt: () => null,
};
