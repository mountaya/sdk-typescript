import { describe, expect, it } from "vite-plus/test";

import { cumulativeMeters } from "../../geo/rules/geodesy.js";
import { navigationProgressAt } from "./progress.js";
import type { FollowedRoute, LngLat, NavigationStep } from "./types.js";

/** Two legs east along the equator, then two north: a left turn at vertex 2. */
const LINE: LngLat[] = [
  [0, 0],
  [0.01, 0],
  [0.02, 0],
  [0.02, 0.01],
  [0.02, 0.02],
];

const MEASURED = cumulativeMeters(LINE);
const at = (vertex: number): number => MEASURED[vertex] ?? Number.NaN;

const step = (
  fromIndex: number,
  toIndex: number,
  maneuver: NavigationStep["maneuver"],
  duration: number | null,
): NavigationStep => ({
  distance: 0,
  duration,
  exitNumber: null,
  fromIndex,
  maneuver,
  name: null,
  toIndex,
});

const turning: FollowedRoute = {
  line: LINE,
  steps: [step(0, 2, "depart", 1200), step(2, 4, "turn-left", 900), step(4, 4, "goal", 0)],
};

describe("navigationProgressAt", () => {
  it("stands at the start of a route just received", () => {
    expect(navigationProgressAt(turning, [0, 0], 0)).toEqual({
      along: 0,
      next: 1,
      step: 0,
      toArrival: { distance: at(4), duration: 2100 },
      toManeuver: { distance: at(2), duration: 1200 },
    });
  });

  it("prorates the current step's duration by the share of it still ahead", () => {
    const progress = navigationProgressAt(turning, [0.005, 0.0001], 0);

    expect(progress.along).toBeCloseTo(at(1) / 2, 9);
    expect(progress.toManeuver.duration).toBeCloseTo(900, 9);
    expect(progress.toArrival.duration).toBeCloseTo(1800, 9);
  });

  it("tells a traveller on a maneuver's vertex that maneuver, with nothing left to it", () => {
    const progress = navigationProgressAt(turning, [0.02, 0], 0);

    expect(progress).toMatchObject({ along: at(2), next: 1, step: 0 });
    expect(progress.toManeuver).toEqual({ distance: 0, duration: 0 });
  });

  it("never moves back", () => {
    expect(navigationProgressAt(turning, [0.005, 0], 1000).along).toBe(1000);
  });

  it("projects onto no stretch already passed, so a loop's end is its end once come round", () => {
    const loop: FollowedRoute = {
      line: [
        [0, 0],
        [0.01, 0],
        [0.01, 0.01],
        [0, 0.01],
        [0, 0],
      ],
      steps: [step(0, 2, "depart", 600), step(2, 4, "turn-left", 600), step(4, 4, "goal", 0)],
    };

    expect(navigationProgressAt(loop, [0, 0], 0).along).toBe(0);
    expect(navigationProgressAt(loop, [0, 0], 3000)).toMatchObject({
      next: 2,
      step: 1,
      toArrival: { distance: 0, duration: 0 },
    });
  });

  it("stands at the end past the end, exactly", () => {
    expect(navigationProgressAt(turning, [0.02, 0.025], 3000)).toMatchObject({
      along: at(4),
      toArrival: { distance: 0, duration: 0 },
    });
  });

  it("states no time where a step it reads states none", () => {
    const route: FollowedRoute = {
      line: LINE,
      steps: [step(0, 2, "depart", 1200), step(2, 4, "turn-left", null), step(4, 4, "goal", 0)],
    };
    const progress = navigationProgressAt(route, [0.005, 0], 0);

    expect(progress.toManeuver.duration).toBeCloseTo(900, 9);
    expect(progress.toArrival.duration).toBeNull();
  });

  it("holds a previous progress past the route's length, or no number, within it", () => {
    expect(navigationProgressAt(turning, [0, 0], 1e9).along).toBe(at(4));
    expect(navigationProgressAt(turning, [0, 0], Number.NaN).along).toBe(0);
  });

  it("stands a traveller at 0 in the last step of a route of one vertex", () => {
    const route: FollowedRoute = {
      line: [[0, 0]],
      steps: [step(0, 0, "depart", 0), step(0, 0, "goal", 0)],
    };

    expect(navigationProgressAt(route, [0.001, 0], 0)).toEqual({
      along: 0,
      next: null,
      step: 1,
      toArrival: { distance: 0, duration: 0 },
      toManeuver: { distance: 0, duration: 0 },
    });
  });

  it("follows a route across the antimeridian the short way", () => {
    const route: FollowedRoute = {
      line: [
        [179.99, 0],
        [-179.99, 0],
      ],
      steps: [step(0, 1, "depart", 100), step(1, 1, "goal", 0)],
    };
    const progress = navigationProgressAt(route, [180, 0], 0);
    const length = cumulativeMeters(route.line)[1] ?? Number.NaN;

    expect(progress.along).toBeCloseTo(length / 2, 6);
    expect(progress.toManeuver.duration).toBeCloseTo(50, 6);
  });

  it("measures across a vertex that names no place, as a corridor is measured", () => {
    // The segment runs from the vertex before it to the vertex after, and every distance along
    // the route bridges it, so no figure after it is NaN.
    const bridged: FollowedRoute = {
      line: [LINE[0] ?? [0, 0], LINE[1] ?? [0, 0], [Number.NaN, Number.NaN], ...LINE.slice(2)],
      steps: [step(0, 3, "depart", 1200), step(3, 5, "turn-left", 900), step(5, 5, "goal", 0)],
    };
    const plain = navigationProgressAt(turning, [0.015, 0.0001], 0);
    const read = navigationProgressAt(bridged, [0.015, 0.0001], 0);

    expect(read.along).toBeCloseTo(plain.along, 9);
    expect(read.toArrival.distance).toBeCloseTo(plain.toArrival.distance, 9);
    expect(read.toManeuver.distance).toBeCloseTo(plain.toManeuver.distance, 9);
    expect(read.toManeuver.duration).toBeCloseTo(plain.toManeuver.duration ?? Number.NaN, 9);
    expect(read.step).toBe(0);
    // Past the turn, in the step the bridged segment's first vertex begins.
    expect(navigationProgressAt(bridged, [0.02, 0.015], 0).step).toBe(1);
  });

  it("reads a route along the line it holds, once grown in place or handed another", () => {
    // A route the host holds as a value of its own, whose members it may write. Read once, so
    // its measure is kept.
    const route = {
      line: LINE.slice(0, 3),
      steps: [step(0, 2, "depart", 1200), step(2, 2, "goal", 0)],
    };

    expect(navigationProgressAt(route, [0, 0], 0).toArrival.distance).toBe(at(2));

    // A vertex added in place, as a host growing the line it handed over writes it.
    route.line.push(LINE[3] ?? [0, 0]);
    expect(navigationProgressAt(route, [0, 0], 0).toArrival.distance).toBe(at(3));

    // Another line of as many vertices, and five times as long, handed to the same route.
    const farther: LngLat[] = [
      [0, 0],
      [0.05, 0],
      [0.1, 0],
      [0.15, 0],
    ];
    route.line = farther;
    expect(navigationProgressAt(route, [0, 0], 0).toArrival.distance).toBe(
      cumulativeMeters(farther)[3],
    );
  });

  it("reads no number for a position that names no place, in the first step ahead", () => {
    // No foot is measured from a place nobody named. An engine refuses such a position first.
    const nowhere = navigationProgressAt(turning, [Number.NaN, 0], 0);

    expect(nowhere.along).toBeNaN();
    expect(nowhere.toArrival.distance).toBeNaN();
    expect(nowhere.toManeuver.duration).toBeNaN();
    expect(nowhere.step).toBe(0);
    expect(navigationProgressAt(turning, [Number.NaN, 0], at(3)).step).toBe(1);
  });
});
