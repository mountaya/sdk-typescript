/**
 * `@mountaya/elements/navigation`: following a route, with no renderer attached.
 *
 * Navigation is telling a traveller what to do next, how far and how long is left, and when they
 * have left the route. Every number and every word of it is a rule of the contract's, stated here
 * as data and pure functions: the steps a route is read into from the surface that wrote them, the
 * steps a route with none is followed by, the copy key an instruction is said with (never a
 * sentence), and the progress a position reads. Nothing here calls the network and nothing draws,
 * so a consumer drawing their own screen reads the numbers and the words a Mountaya map shows, and
 * two SDKs following one route tell a traveller the same thing.
 *
 * `NavigationEngine` is the machine above the rules: the route requests, the status, the arrival.
 * It names no framework and reaches the network only through the route source a host hands it,
 * so a React binding over it is a binding rather than a second implementation.
 *
 * **Opt-in, and renderer-free.** The root barrel does not mirror it: a consumer drawing a map has
 * no use for a route-following machine, and one following a route needs no map.
 */

export {
  NavigationEngine,
  type NavigationEngineOptions,
  type NavigationRouteSource,
  type NavigationSnapshot,
} from "./engines/navigation.js";
export { followedRouteOf } from "./rules/followedRoute.js";
export {
  NAVIGATION_INSTRUCTION_KEYS,
  type NavigationInstruction,
  type NavigationInstructionKey,
  stepInstruction,
} from "./rules/instructions.js";
export { readItineraryRoute } from "./rules/itineraryRoute.js";
export {
  type NavigationProgress,
  type NavigationRemainder,
  navigationProgressAt,
} from "./rules/progress.js";
export { NAVIGATION_STATUSES, type NavigationStatus } from "./rules/status.js";
export {
  type NavigationStepsReading,
  readDirectionsSteps,
  readItineraryDirectionsSteps,
} from "./rules/steps.js";
export type {
  FollowedRoute,
  LngLat,
  ManeuverType,
  NavigationRoute,
  NavigationStep,
} from "./rules/types.js";
