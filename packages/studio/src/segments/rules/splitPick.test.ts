import type { Geometry } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { haversineMeters } from "@mountaya/elements/profile";

import { projectOnSegment, SPLIT_MIN_END_DISTANCE_METERS } from "./metrics.js";
import { isSplitOnEnd, splitPickVerdict } from "./splitPick.js";

/** A segment running due east from [6, 45] to [6.01, 45], about 786 m of line. */
const segment: Geometry = {
  coordinates: [
    [6, 45],
    [6.01, 45],
  ],
  type: "LineString",
};

/** The reach a pointer at zoom 14 has on latitude 45: 40 pixels of 3.378 m each. */
const REACH_METERS = 135;

describe("splitPickVerdict", () => {
  test("takes a point near the line and clear of both ends, at the fraction it projects to", () => {
    // About 11 m north of the line's midpoint: aimed at the line, and the cut lands on it.
    const verdict = splitPickVerdict(segment, [6.005, 45.0001], REACH_METERS);

    expect(verdict).toMatchObject({
      fraction: expect.closeTo(0.5, 6),
      ok: true,
      projection: {
        distanceMeters: expect.closeTo(11.12, 1),
        fraction: expect.closeTo(0.5, 6),
        point: [expect.closeTo(6.005, 9), expect.closeTo(45, 9)],
      },
    });
  });

  test("refuses a point beyond the reach, with the projection it would have cut at", () => {
    // About 1.1 km north of a line under a kilometer long. Every point projects onto some part
    // of every line, so only the distance can say this one was never aimed at it.
    expect(splitPickVerdict(segment, [6.005, 45.01], REACH_METERS)).toMatchObject({
      code: "split-too-far",
      ok: false,
      projection: { distanceMeters: expect.closeTo(1_112, 0), fraction: expect.closeTo(0.5, 6) },
    });
  });

  test("takes a point exactly at the reach and refuses one a hair past it", () => {
    const point: [number, number] = [6.005, 45.001];
    const distance = projectOnSegment(segment, point)?.distanceMeters ?? Number.NaN;

    expect(splitPickVerdict(segment, point, distance)).toMatchObject({ ok: true });
    expect(splitPickVerdict(segment, point, distance - 1e-6)).toMatchObject({
      code: "split-too-far",
      ok: false,
    });
  });

  test("refuses the fractions 0 and 1, which cut nothing off the segment", () => {
    expect(splitPickVerdict(segment, [6, 45], REACH_METERS)).toMatchObject({
      code: "split-on-end",
      ok: false,
      projection: { fraction: 0 },
    });
    expect(splitPickVerdict(segment, [6.01, 45], REACH_METERS)).toMatchObject({
      code: "split-on-end",
      ok: false,
      projection: { fraction: 1 },
    });
  });

  test("refuses a cut that leaves less than the server's floor on either side", () => {
    // The floor is ground along the line, so it is measured in the line's own meters: a meter
    // inside it is refused at either end, and a meter clear of it is taken.
    const metersPerDegree = haversineMeters([6, 45], [6.01, 45]) / 0.01;
    const inside = (SPLIT_MIN_END_DISTANCE_METERS - 1) / metersPerDegree;
    const clear = (SPLIT_MIN_END_DISTANCE_METERS + 1) / metersPerDegree;

    for (const lng of [6 + inside, 6.01 - inside]) {
      expect(splitPickVerdict(segment, [lng, 45], REACH_METERS), `${lng}`).toMatchObject({
        code: "split-on-end",
        ok: false,
      });
    }

    for (const lng of [6 + clear, 6.01 - clear]) {
      expect(splitPickVerdict(segment, [lng, 45], REACH_METERS), `${lng}`).toMatchObject({
        ok: true,
      });
    }
  });

  test("judges the reach before the ends, so a far point is too far rather than on an end", () => {
    // A point a kilometer west of the start projects onto the start itself. What is wrong with
    // it is where it was aimed, and that is what the refusal says.
    expect(splitPickVerdict(segment, [5.99, 45], REACH_METERS)).toMatchObject({
      code: "split-too-far",
      ok: false,
    });
  });

  test("judges no reach at an infinite tolerance, for a point that was never aimed", () => {
    // A coordinate that arrived without a pointer (an agent's, a test's) has no screen scale
    // to be too far on. It is still held to the ends.
    expect(splitPickVerdict(segment, [6.005, 46], Number.POSITIVE_INFINITY)).toMatchObject({
      ok: true,
    });
    expect(splitPickVerdict(segment, [6, 46], Number.POSITIVE_INFINITY)).toMatchObject({
      code: "split-on-end",
      ok: false,
    });
  });

  test("refuses every point as too far when the reach is not a number", () => {
    // An unknown reach is not an unbounded one: a scale that failed to resolve refuses the
    // click, where reading it as no limit would split wherever the pointer was.
    expect(splitPickVerdict(segment, [6.005, 45], Number.NaN)).toMatchObject({
      code: "split-too-far",
      ok: false,
    });
  });

  test("answers invalid-input for a segment with no line to split", () => {
    const degenerate: Geometry = {
      coordinates: [
        [6, 45],
        [6, 45],
      ],
      type: "LineString",
    };
    const point: Geometry = { coordinates: [6, 45], type: "Point" };

    for (const geometry of [null, undefined, point, degenerate]) {
      expect(splitPickVerdict(geometry, [6, 45], REACH_METERS)).toEqual({
        code: "invalid-input",
        ok: false,
      });
    }
  });
});

describe("isSplitOnEnd", () => {
  /** The fraction of the test segment that leaves the end floor, to the meter, on its near side. */
  const floor = SPLIT_MIN_END_DISTANCE_METERS / haversineMeters([6, 45], [6.01, 45]);

  test("reads a cut clear of both ends as a cut", () => {
    expect(isSplitOnEnd(segment, 0.5)).toBe(false);
    expect(isSplitOnEnd(segment, floor * 1.01)).toBe(false);
    expect(isSplitOnEnd(segment, 1 - floor * 1.01)).toBe(false);
  });

  test("reads a cut at an end, or inside the floor either side, as on the end", () => {
    expect(isSplitOnEnd(segment, 0)).toBe(true);
    expect(isSplitOnEnd(segment, 1)).toBe(true);
    expect(isSplitOnEnd(segment, floor * 0.99)).toBe(true);
    expect(isSplitOnEnd(segment, 1 - floor * 0.99)).toBe(true);
  });

  test("reads every fraction of a segment with no length as on its end", () => {
    expect(isSplitOnEnd(null, 0.5)).toBe(true);
    expect(isSplitOnEnd({ coordinates: [[6, 45]], type: "LineString" }, 0.5)).toBe(true);
  });
});
