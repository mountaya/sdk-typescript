import type { Geometry, Position } from "geojson";
import { expect, expectTypeOf, test } from "vite-plus/test";

import { carriesElevation, type ProfileSpan, profileSpans } from "./axis.js";
import { buildElevationSeries, clampRange, type ProfileRange, profileLength } from "./elevation.js";

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** Three legs due north, each 0.002° of latitude: a little over 220 m apiece. */
const legA = line([
  [6, 45.0, 1000],
  [6, 45.002, 1100],
]);
const legB = line([
  [6, 45.002, 1100],
  [6, 45.004, 1200],
]);
const legC = line([
  [6, 45.004, 1200],
  [6, 45.006, 1300],
]);

test("the spans tile the axis end to end with no gap between them", () => {
  const spans = profileSpans([[legA], [legB], [legC]]);

  expect(spans).toHaveLength(3);
  expect(spans[0]?.from).toBe(0);
  expect(spans[1]?.from).toBe(spans[0]?.to);
  expect(spans[2]?.from).toBe(spans[1]?.to);
});

test("the last span ends exactly where the profile's own walk of the same route does", () => {
  // The assertion the whole module exists for. A colour boundary, a waypoint and the curve are
  // all placed on this axis, so a walk that merely agrees to within a percent puts every one
  // of them beside the thing it describes, which reads as a rendering bug and is not one.
  // Asserted against the SDK's own series rather than against a hand-computed number, because
  // "the same walk" is the contract, not "the same arithmetic I did today".
  const spans = profileSpans([[legA], [legB], [legC]]);
  const whole = buildElevationSeries({
    geometries: [legA, legB, legC],
    type: "GeometryCollection",
  });

  expect(spans.at(-1)?.to).toBe(whole.totalDistance);
});

test("the jump between two lines of one part costs no distance", () => {
  // legA ends at 45.002 and legC starts at 45.004, so there is a real 220 m gap between
  // them. Counting it would be counting ground nobody covered, and the profile leaves it out
  // too, so a segment stored as two lines measures the same on both sides.
  const oneGappyPart = profileSpans([[legA, legC]]);
  const twoParts = profileSpans([[legA], [legC]]);

  expect(oneGappyPart[0]?.to).toBe(twoParts.at(-1)?.to);
});

test("a part carrying no line still takes a span, so colours cannot slide by one", () => {
  // A caller zips colours or labels onto the result by index. A segment holding only a point
  // (a waypoint-shaped one, a draft with no geometry yet) must not drop out of that list.
  const spans = profileSpans([[legA], [{ coordinates: [6, 45], type: "Point" }], [legC]]);

  expect(spans).toHaveLength(3);
  expect(spans[1]?.from).toBe(spans[1]?.to);
  expect(spans[2]?.from).toBe(spans[1]?.to);
});

test("an empty route yields no spans rather than one of zero length", () => {
  expect(profileSpans([])).toEqual([]);
});

test("carriesElevation is true for a route with a third coordinate anywhere", () => {
  const partly = line([
    [6, 45.0],
    [6, 45.002, 1100],
  ]);

  expect(carriesElevation([[legA]])).toBe(true);
  expect(carriesElevation([[partly]])).toBe(true);
  // A partially 3D route counts: the profile bridges the gap with a straight line, which is
  // still a curve. Only a route with no elevation anywhere has nothing to plot.
  expect(carriesElevation([[{ coordinates: [6, 45], type: "Point" }], [partly]])).toBe(true);
});

test("carriesElevation is false for a flat route, and for no route at all", () => {
  const flat = line([
    [6, 45.0],
    [6, 45.002],
  ]);

  expect(carriesElevation([[flat]])).toBe(false);
  expect(carriesElevation([[{ coordinates: [6, 45], type: "Point" }]])).toBe(false);
  expect(carriesElevation([])).toBe(false);
});

test("a part holding a vertex that names no place is measured across it, as the series measures it", () => {
  // One walk for the axis and for the spans laid on it: a span summed by a loop of its own
  // reads NaN from the first such vertex on, and every part after it starts at NaN.
  const holed = line([
    [6, 45.0, 1000],
    [Number.NaN, 45.001, 1050],
    [6, 45.002, 1100],
  ]);
  const spans = profileSpans([[holed], [legB]]);
  const whole = buildElevationSeries({ geometries: [holed, legB], type: "GeometryCollection" });

  expect(spans[0]?.to).toBeCloseTo(profileLength(legA), 6);
  expect(spans[1]?.from).toBe(spans[0]?.to);
  expect(spans[1]?.to).toBe(whole.totalDistance);
});

test("carriesElevation asks what the series asks: a finite elevation on a vertex that names a place", () => {
  // A route whose only third coordinates are NaN, or sit on vertices the series leaves out,
  // has no sample to draw, and a chart told it carries a curve draws an empty one.
  const unreadable = line([
    [6, 45.0, Number.NaN],
    [6, 45.002, Number.NaN],
  ]);
  const unplaced = line([
    [Number.NaN, 45.0, 1000],
    [6, 45.002],
  ]);

  expect(buildElevationSeries(unreadable).hasElevation).toBe(false);
  expect(carriesElevation([[unreadable]])).toBe(false);
  expect(buildElevationSeries(unplaced).hasElevation).toBe(false);
  expect(carriesElevation([[unplaced]])).toBe(false);
  expect(carriesElevation([[unreadable, legA]])).toBe(true);
});

test("a span is a range of the axis: one shape, under the name a caller places parts by", () => {
  const [span] = profileSpans([[legA]]);
  const range: ProfileRange = span ?? { from: 0, to: 0 };

  expect(clampRange(range, 1_000)).toEqual({ from: 0, to: span?.to });
  expectTypeOf<ProfileSpan>().toEqualTypeOf<ProfileRange>();
});
