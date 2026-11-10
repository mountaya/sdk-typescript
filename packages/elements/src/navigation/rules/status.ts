/**
 * The status a navigation is in, and the closed table that moves it.
 *
 * This is the contract's `geo.navigation.status`. The statuses and the events are two closed sets,
 * and the table is stated whole, so a renderer can draw every status and a test can name every
 * transition. A `start` moves every status to `routing` and a `stop` every status to `idle`. A
 * first route that fails is `failed`, since there is nothing to follow, while a new route that
 * fails leaves the traveller `off-route`, still on the route they hold: a reroute fails where the
 * signal does, which is where a traveller most needs the route they already have. While a new
 * route is awaited a position on or off the route moves nothing, so the answer decides, and an
 * answer the navigation is not awaiting moves nothing either.
 */

/**
 * NAVIGATION_STATUSES is every status a navigation is in, from `idle`: asking for a first route
 * (`routing`), following one (`navigating`), off it (`off-route`), asking for a new one from there
 * (`rerouting`), at its end (`arrived`), and with no route to follow after a first request failed
 * (`failed`).
 */
export const NAVIGATION_STATUSES = [
  "idle",
  "routing",
  "navigating",
  "off-route",
  "rerouting",
  "arrived",
  "failed",
] as const;

/** NavigationStatus is the status a navigation is in: one of {@link NAVIGATION_STATUSES}. */
export type NavigationStatus = (typeof NAVIGATION_STATUSES)[number];

/**
 * NAVIGATION_EVENTS is everything a navigation is told: a route asked for (`start`), the answer to
 * the request it acts on (`route-received`, `route-failed`), a position read against the route
 * followed (`on-route`, `off-route`), a new route asked for from the traveller's position
 * (`reroute`), the arrival (`arrived`), and the end (`stop`).
 */
export const NAVIGATION_EVENTS = [
  "start",
  "route-received",
  "route-failed",
  "on-route",
  "off-route",
  "reroute",
  "arrived",
  "stop",
] as const;

/** NavigationEvent is what a navigation is told: one of {@link NAVIGATION_EVENTS}. */
export type NavigationEvent = (typeof NAVIGATION_EVENTS)[number];

/**
 * navigationTransitions is the whole table: for each status, the status each event moves it to.
 * Written out cell by cell rather than derived, so it reads as the contract states it.
 */
export const navigationTransitions: Readonly<
  Record<NavigationStatus, Readonly<Record<NavigationEvent, NavigationStatus>>>
> = {
  arrived: {
    arrived: "arrived",
    "off-route": "arrived",
    "on-route": "arrived",
    reroute: "arrived",
    "route-failed": "arrived",
    "route-received": "arrived",
    start: "routing",
    stop: "idle",
  },
  failed: {
    arrived: "failed",
    "off-route": "failed",
    "on-route": "failed",
    reroute: "failed",
    "route-failed": "failed",
    "route-received": "failed",
    start: "routing",
    stop: "idle",
  },
  idle: {
    arrived: "idle",
    "off-route": "idle",
    "on-route": "idle",
    reroute: "idle",
    "route-failed": "idle",
    "route-received": "idle",
    start: "routing",
    stop: "idle",
  },
  navigating: {
    arrived: "arrived",
    "off-route": "off-route",
    "on-route": "navigating",
    reroute: "navigating",
    "route-failed": "navigating",
    "route-received": "navigating",
    start: "routing",
    stop: "idle",
  },
  "off-route": {
    arrived: "arrived",
    "off-route": "off-route",
    "on-route": "navigating",
    reroute: "rerouting",
    "route-failed": "off-route",
    "route-received": "off-route",
    start: "routing",
    stop: "idle",
  },
  rerouting: {
    arrived: "arrived",
    "off-route": "rerouting",
    "on-route": "rerouting",
    reroute: "rerouting",
    "route-failed": "off-route",
    "route-received": "navigating",
    start: "routing",
    stop: "idle",
  },
  routing: {
    arrived: "routing",
    "off-route": "routing",
    "on-route": "routing",
    reroute: "routing",
    "route-failed": "failed",
    "route-received": "navigating",
    start: "routing",
    stop: "idle",
  },
};

/**
 * navigationStatusAfter answers the status an event moves a navigation to, as
 * {@link navigationTransitions} states it.
 *
 * @param status The status the navigation is in.
 * @param event What it is told.
 */
export const navigationStatusAfter = (
  status: NavigationStatus,
  event: NavigationEvent,
): NavigationStatus => navigationTransitions[status][event];
