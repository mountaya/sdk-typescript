import { describe, expect, it } from "vite-plus/test";

import { routeLengthMeters } from "../../geo/rules/geodesy.js";
import { followedRouteOf } from "./followedRoute.js";
import type { LngLat, NavigationStep } from "./types.js";

const LINE: LngLat[] = [
  [6.8652, 45.9237],
  [6.8752, 45.9287],
  [6.9271, 45.9682],
];

const step = (fromIndex: number, toIndex: number, maneuver: NavigationStep["maneuver"]) => ({
  distance: 100,
  duration: 60,
  exitNumber: null,
  fromIndex,
  maneuver,
  name: "Route Blanche",
  toIndex,
});

describe("followedRouteOf", () => {
  it("follows a route with no steps as a departure over its geometry and an arrival", () => {
    const followed = followedRouteOf({ duration: 6300, line: LINE, steps: [] });

    expect(followed?.line).toBe(LINE);
    expect(followed?.steps).toEqual([
      {
        distance: routeLengthMeters(LINE),
        duration: 6300,
        exitNumber: null,
        fromIndex: 0,
        maneuver: "depart",
        name: null,
        toIndex: 2,
      },
      {
        distance: 0,
        duration: 0,
        exitNumber: null,
        fromIndex: 2,
        maneuver: "goal",
        name: null,
        toIndex: 2,
      },
    ]);
  });

  it("departs with no duration where the route states none", () => {
    expect(
      followedRouteOf({ duration: null, line: LINE, steps: [] })?.steps[0]?.duration,
    ).toBeNull();
  });

  it("follows a route whose steps tile it by them, unchanged", () => {
    const steps = [step(0, 1, "depart"), step(1, 2, "goal")];

    expect(followedRouteOf({ duration: 120, line: LINE, steps })?.steps).toBe(steps);
  });

  it("follows a route whose steps do not tile it as one with none", () => {
    const followed = followedRouteOf({
      duration: 120,
      line: LINE,
      steps: [step(0, 1, "depart"), step(1, 3, "goal")],
    });

    expect(followed?.steps.map(({ maneuver }) => maneuver)).toEqual(["depart", "goal"]);
    expect(followed?.steps[0]?.toIndex).toBe(2);
  });

  it("departs and arrives on the one vertex of a route of one", () => {
    const followed = followedRouteOf({ duration: 0, line: [[6.8652, 45.9237]], steps: [] });

    expect(followed?.steps.map(({ fromIndex, toIndex }) => [fromIndex, toIndex])).toEqual([
      [0, 0],
      [0, 0],
    ]);
    expect(followed?.steps[0]?.distance).toBe(0);
  });

  it("measures a departure across a vertex that names no place", () => {
    const followed = followedRouteOf({
      duration: 120,
      line: [LINE[0] ?? [0, 0], [Number.NaN, 45.9], LINE[2] ?? [0, 0]],
      steps: [],
    });

    expect(followed?.steps[0]?.distance).toBe(
      routeLengthMeters([LINE[0] ?? [0, 0], LINE[2] ?? [0, 0]]),
    );
  });

  it("follows no route with no vertex", () => {
    expect(followedRouteOf({ duration: null, line: [], steps: [] })).toBeNull();
  });
});
