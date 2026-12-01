import { describe, expect, it } from "vite-plus/test";

import {
  NAVIGATION_EVENTS,
  NAVIGATION_STATUSES,
  type NavigationEvent,
  type NavigationStatus,
  navigationStatusAfter,
  navigationTransitions,
} from "./status.js";

/** The statuses a fold of `events` from `idle` passes through. */
const walk = (events: readonly NavigationEvent[]): NavigationStatus[] => {
  let status: NavigationStatus = "idle";

  return events.map((event) => {
    status = navigationStatusAfter(status, event);

    return status;
  });
};

describe("the status table", () => {
  it("names every status and every event, and a status for each pair", () => {
    expect(Object.keys(navigationTransitions).sort()).toEqual([...NAVIGATION_STATUSES].sort());

    for (const status of NAVIGATION_STATUSES) {
      expect(Object.keys(navigationTransitions[status]).sort(), status).toEqual(
        [...NAVIGATION_EVENTS].sort(),
      );
      for (const event of NAVIGATION_EVENTS) {
        expect(NAVIGATION_STATUSES, `${status} on ${event}`).toContain(
          navigationStatusAfter(status, event),
        );
      }
    }
  });

  it("moves every status to routing on a start, and to idle on a stop", () => {
    for (const status of NAVIGATION_STATUSES) {
      expect(navigationStatusAfter(status, "start")).toBe("routing");
      expect(navigationStatusAfter(status, "stop")).toBe("idle");
    }
  });

  it("fails a first route that fails, and keeps a traveller off route on one that fails again", () => {
    expect(walk(["start", "route-failed"])).toEqual(["routing", "failed"]);
    expect(walk(["start", "route-received", "off-route", "reroute", "route-failed"])).toEqual([
      "routing",
      "navigating",
      "off-route",
      "rerouting",
      "off-route",
    ]);
  });

  it("moves nothing on a position while a new route is awaited", () => {
    expect(walk(["start", "route-received", "off-route", "reroute", "on-route"]).at(-1)).toBe(
      "rerouting",
    );
  });

  it("takes a reroute only off the route", () => {
    for (const status of NAVIGATION_STATUSES) {
      const after = navigationStatusAfter(status, "reroute");

      expect(after, status).toBe(status === "off-route" ? "rerouting" : status);
    }
  });
});
