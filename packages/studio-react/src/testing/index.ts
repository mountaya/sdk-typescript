/**
 * The fixtures a consumer needs to test their own surfaces against the assembled studio.
 *
 * Where `@mountaya/elements/testing` doubles the map and the client the map hooks drive, this
 * publishes the two things a consumer actually needs in front of a Mantine surface: RECORDS
 * shaped like the wire, and PROVIDERS that stand a component up without a studio around it.
 *
 * **The builders return the generated record in FULL**, and that is what makes them safe to hand
 * out rather than merely convenient. A partial fixture compiles today and rots the day the
 * contract gains a field, silently, because the hole only shows up in whichever surface happens
 * to read the missing key. A full literal over `Itinerary`, `ItinerarySegment` or `Collection`
 * fails to compile the moment the contract moves.
 *
 * **`makeLineSegment` and `makePoiWaypoint` publish beside the whole-itinerary builder**, and
 * not only because `makeItineraryFixture` composes them. A suite for one segment row or one
 * waypoint row wants exactly one record, and building it by spreading a whole itinerary and
 * reaching into `segments[0]` couples that suite to a fixture's shape rather than to the
 * contract's.
 *
 * **`WithViewer` and `WithStudioHostRegistry` stand up what no surface renders without**, and
 * both exist because their absence is a THROW rather than a blank:
 * `useStudioEntitlement` and `useStudioHostRegistry` refuse to answer outside a host, on
 * purpose, so that a map published into the void is a mount-time error and not a studio that
 * quietly stopped responding. A consumer testing one row should not have to mount
 * `MountayaStudioHost` to get past that.
 *
 * **`WithMountayaClient` stands a surface's reads up over the transport**: a client whose every
 * request is answered from a table the suite hands, and a 404 for anything else, under a query
 * cache of its own, so a suite's reads stay on the contract and no request leaves the machine.
 *
 * **`viewerWith` states both halves of a viewer** (the features they hold and the ceilings that
 * apply), because an entitlement names a feature and implies no ceiling, so neither half implies
 * the other. `unsettledViewer` is the third state, a viewer who has answered nothing yet, which
 * is what a surface renders against for the first frame and is the state most likely to be
 * forgotten.
 *
 * Opt-in and off the root barrel: a consumer who never writes a test against this package never
 * resolves any of it.
 */

export { makeCollection } from "./collections.js";
export {
  fakeStudioHostRegistry,
  WithStudioHostRegistry,
  type WithStudioHostRegistryProps,
} from "./hostRegistry.js";
export {
  itineraryFixture,
  makeItinerary,
  makeItineraryFixture,
  makeLineSegment,
  makePoiWaypoint,
} from "./itinerary.js";
export {
  type MountayaClientAnswers,
  WithMountayaClient,
  type WithMountayaClientProps,
} from "./mountayaClient.js";
export {
  unsettledViewer,
  type ViewerFixture,
  viewerWith,
  WithViewer,
  type WithViewerProps,
} from "./viewer.js";
