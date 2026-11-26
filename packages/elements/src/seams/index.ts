/**
 * `@mountaya/elements/seams`: the sockets an element is HANDED, rather than the ones it
 * reaches for.
 *
 * Each is the same kind of thing: a capability an element needs, declared as a shape, supplied
 * by whoever mounts the element. Locating a person is one: a browser answers it through a
 * permission prompt, a native shell through its own API, and a server render does not answer it
 * at all. Routing a line through vias is another: the default answers it over
 * `@mountaya/client`, and a host with its own router answers it themselves.
 *
 * Time is one too: the {@link Clock} a surface reads the moment and its delays from, the
 * platform's by default ({@link systemClock}), a host's own where it pins or replays time.
 *
 * Every seam here holds to the same three rules, which is what makes this one entry rather
 * than unrelated exports: it names no framework and no renderer, it has a DEFINED absence
 * (`inertGeolocation` is how a product states that it does not locate people, and a route
 * that cannot be formed is `null` rather than a throw), and it is total: a caller never has
 * to ask whether the seam is there.
 *
 * Renderer-free for the reason the seam exists at all. A panel projecting an elevation
 * preview and a store persisting a routed line both read these shapes and neither draws a
 * map, and a second language reimplements them before it has a renderer to attach them to.
 */

export {
  GeolocateControlEngine,
  type GeolocateControlEngineOptions,
  type GeolocateControlSnapshot,
  type GeolocateControlTarget,
} from "./engines/geolocateControl.js";
export { type Clock, manualClock, repeatEvery, systemClock } from "./rules/clock.js";
export {
  browserGeolocation,
  type GeolocationFix,
  type GeolocationFixOptions,
  type GeolocationPermission,
  type GeolocationSeam,
  inertGeolocation,
} from "./rules/geolocation.js";
export {
  SEGMENT_ROUTE_REFUSED,
  type SegmentAnalyzeFn,
  type SegmentRoute,
  type SegmentRouteAnalysis,
  type SegmentRouteAnalysisEntry,
  type SegmentRouteElevation,
  type SegmentRouteFn,
  type SegmentRouteOptions,
  type SegmentRouteResult,
} from "./rules/segmentRoute.js";
