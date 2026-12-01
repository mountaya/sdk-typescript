import type { Geometry } from "geojson";
import { beforeEach, expect, test, vi } from "vite-plus/test";

import { haversineMeters } from "@mountaya/elements/geo";

import { segmentLengthMeters } from "./metrics.js";
import { splitPickVerdict } from "./splitPick.js";

/**
 * What a split pick measures again on each frame its preview is judged: nothing, for a segment
 * whose geometry it has walked before.
 */

vi.mock("@mountaya/elements/geo", async (original) => {
  const actual = await original<typeof import("@mountaya/elements/geo")>();

  return { ...actual, haversineMeters: vi.fn(actual.haversineMeters) };
});

// The measure of a leg is read from either entry that publishes it, so both count as one.
vi.mock("@mountaya/elements/profile", async (original) => {
  const actual = await original<typeof import("@mountaya/elements/profile")>();
  const geo = await import("@mountaya/elements/geo");

  return { ...actual, haversineMeters: geo.haversineMeters };
});

const measured = vi.mocked(haversineMeters);

beforeEach(() => {
  measured.mockClear();
});

/** A routed line of `count` coordinates running east along latitude 45. */
const routedLine = (count: number): Geometry => ({
  coordinates: Array.from({ length: count }, (_, index) => [6 + index * 0.0001, 45]),
  type: "LineString",
});

test("a second verdict over the same geometry measures no leg again, only the pointer's distance", () => {
  const segment = routedLine(500);

  splitPickVerdict(segment, [6.02, 45.0001], Number.POSITIVE_INFINITY);
  expect(measured.mock.calls.length).toBeGreaterThan(0);

  measured.mockClear();
  const again = splitPickVerdict(segment, [6.03, 45.0001], Number.POSITIVE_INFINITY);

  expect(again.ok).toBe(true);
  // The one measure a verdict makes of its own is how far the pointer is from the line.
  expect(measured).toHaveBeenCalledOnce();
});

test("a geometry of the same coordinates under another object is walked afresh", () => {
  splitPickVerdict(routedLine(50), [6.002, 45.0001], Number.POSITIVE_INFINITY);
  measured.mockClear();

  // A store replaces a geometry and never mutates it, so another object is another line.
  splitPickVerdict(routedLine(50), [6.002, 45.0001], Number.POSITIVE_INFINITY);

  expect(measured).toHaveBeenCalled();
});

test("the length of a walked segment is the walk's, and measures no leg again", () => {
  const segment = routedLine(200);
  splitPickVerdict(segment, [6.01, 45.0001], Number.POSITIVE_INFINITY);
  measured.mockClear();

  expect(segmentLengthMeters(segment)).toBeGreaterThan(0);
  expect(measured).not.toHaveBeenCalled();
});
