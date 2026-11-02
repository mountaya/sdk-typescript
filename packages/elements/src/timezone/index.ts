/**
 * `@mountaya/elements/timezone` is where a timezone puts you on the map.
 *
 * One function over one table: an IANA zone in, the viewport a map should open at out. It is an
 * entry of its own because it is a table of DATA (regional centroids for the multi-zone countries,
 * then a country centroid for everything else), and data is the thing a consumer takes whole or
 * not at all.
 *
 * Renderer-free, zod-free, and free of the environment: it reads no clock and no browser, so the
 * caller supplies the zone. `@mountaya/studio-react` reads it from `Intl` once, at the one site
 * its boundary rule allows; a host that already knows its user's region passes that instead.
 */

export { type MapViewport, timezoneViewport } from "./rules/viewport.js";
