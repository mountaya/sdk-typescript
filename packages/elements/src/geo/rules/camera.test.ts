import { describe, expect, test } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import {
  accuracyBounds,
  boundingBoxSpanMeters,
  boundsWithPixelPadding,
  EFFECTIVE_MIN_ZOOM_FLOOR,
  EFFECTIVE_ZOOM_MIN_SPAN,
  effectiveZoomBounds,
  LOCATE_MAX_ZOOM,
  MAX_BOUNDS_MIN_PAD_DEG,
  MAX_BOUNDS_PAD_FRACTION,
  maxBoundsLongitudes,
  normalizeBoundingBox,
  paddedMaxBounds,
  quoteMaxBounds,
  refuseMaxBoundsWithNoArea,
  specificationBounds,
  WEB_MERCATOR_MAX_LAT,
  ZOOM_BUFFER,
} from "./camera.js";
import { haversineMeters, METERS_PER_DEGREE_MEAN_SPHERE } from "./geodesy.js";
import type { BoundingBox } from "./types.js";

test("effectiveZoomBounds clamps the minimum up to the floor and buffers the maximum", () => {
  expect(effectiveZoomBounds({ zoomMax: 18, zoomMin: 0 })).toEqual({
    maxZoom: 18 - ZOOM_BUFFER,
    minZoom: EFFECTIVE_MIN_ZOOM_FLOOR,
  });
});

test("effectiveZoomBounds keeps an organization's tighter minimum above the floor", () => {
  expect(effectiveZoomBounds({ zoomMax: 16, zoomMin: 8 })).toEqual({ maxZoom: 15, minZoom: 8 });
});

test("effectiveZoomBounds keeps maxZoom strictly above minZoom for a collapsed range", () => {
  // An org that locks both ends to the same zoom (zoom_min == zoom_max) would, with the
  // raw buffer, invert to maxZoom < minZoom (7 - 1 = 6 < 7), which MapLibre's setMaxZoom
  // rejects (maxZoom must be greater than the current minZoom) and would break the map.
  // The floored min is honored and the max is lifted a usable span above it.
  const bounds = effectiveZoomBounds({ zoomMax: 7, zoomMin: 7 });

  expect(bounds).toEqual({ maxZoom: 7 + EFFECTIVE_ZOOM_MIN_SPAN, minZoom: 7 });
  expect(bounds.maxZoom).toBeGreaterThan(bounds.minZoom);
});

test("effectiveZoomBounds yields a valid range for a one-level org range the buffer would collapse", () => {
  // A one-level range (zoom_max - zoom_min == ZOOM_BUFFER) also collapses under the raw
  // buffer to an equal pair (14 - 1 == 13 == floored min), which MapLibre rejects; the
  // span floor lifts the max back to the org ceiling.
  const bounds = effectiveZoomBounds({ zoomMax: 14, zoomMin: 13 });

  expect(bounds).toEqual({ maxZoom: 14, minZoom: 13 });
  expect(bounds.maxZoom).toBeGreaterThan(bounds.minZoom);
});

test("paddedMaxBounds grows an itinerary box by the span fraction on each axis", () => {
  // A 2°×1° box pads by half the span per side: ±1° lng (2 * 0.5) and ±0.5° lat
  // (1 * 0.5), both comfortably above the degree floor.
  expect(paddedMaxBounds([6, 45, 8, 46])).toEqual([
    6 - 2 * MAX_BOUNDS_PAD_FRACTION,
    45 - 1 * MAX_BOUNDS_PAD_FRACTION,
    8 + 2 * MAX_BOUNDS_PAD_FRACTION,
    46 + 1 * MAX_BOUNDS_PAD_FRACTION,
  ]);
});

test("paddedMaxBounds floors the padding for a degenerate (near-zero span) itinerary", () => {
  // A single-point-ish box (zero span) would pad to nothing by fraction, so the
  // per-side floor takes over and yields a usable box around the point.
  expect(paddedMaxBounds([6.88, 45.85, 6.88, 45.85])).toEqual([
    6.88 - MAX_BOUNDS_MIN_PAD_DEG,
    45.85 - MAX_BOUNDS_MIN_PAD_DEG,
    6.88 + MAX_BOUNDS_MIN_PAD_DEG,
    45.85 + MAX_BOUNDS_MIN_PAD_DEG,
  ]);
});

test("paddedMaxBounds clamps a near-pole itinerary at the Web Mercator latitude limit", () => {
  // An itinerary at a high latitude pads past the latitude the projection, and so `maxBounds`,
  // is defined to. Latitude is clamped there, so MapLibre never receives an out-of-range bound.
  const [west, south, east, north] = paddedMaxBounds([179, 84, 179.98, 85.03]);

  expect(north).toBe(WEB_MERCATOR_MAX_LAT);
  expect(south).toBeCloseTo(84 - 1.03 * MAX_BOUNDS_PAD_FRACTION, 9);
  expect(west).toBeCloseTo(179 - 0.98 * MAX_BOUNDS_PAD_FRACTION, 9);
  expect(east).toBeCloseTo(179.98 + 0.98 * MAX_BOUNDS_PAD_FRACTION, 9);
});

test("paddedMaxBounds keeps a lock across the antimeridian for an itinerary that crosses it", () => {
  // `boundsOf` frames an itinerary straddling the antimeridian with its east edge past 180. A
  // lock clamped at 180 would exclude the half east of the line, and MapLibre would pull the
  // framing back into the half it kept.
  const [west, south, east, north] = paddedMaxBounds([179.5, -17, 180.5, -16]);

  expect(west).toBeCloseTo(179, 9);
  expect(south).toBeCloseTo(-17.5, 9);
  expect(east).toBeCloseTo(181, 9);
  expect(north).toBeCloseTo(-15.5, 9);
});

test("paddedMaxBounds pads an itinerary beside the antimeridian across it, in either direction", () => {
  // Padding runs across the line rather than stopping at it, so a lock beside the antimeridian
  // still contains the framing. West of -180 is written a turn east, as the box's canonical
  // form: its west edge within [-180, 180] and its east edge past 180.
  const [eastWest, , eastEast] = paddedMaxBounds([179, 10, 179.98, 11]);
  const [westWest, , westEast] = paddedMaxBounds([-179.98, 10, -179, 11]);

  expect(eastWest).toBeCloseTo(178.51, 9);
  expect(eastEast).toBeCloseTo(180.47, 9);
  expect(westWest).toBeCloseTo(179.53, 9);
  expect(westEast).toBeCloseTo(181.49, 9);
});

test("paddedMaxBounds writes the whole world as a lock a hair under a turn wide, centred on the box", () => {
  // MapLibre's `maxBounds` wraps both edges into one world before it measures a lock, so the
  // edges of a lock exactly a turn wide meet, and MapLibre 6.10 throws on it. Half a turn pads to
  // a whole turn, so the lock stops just short of one, with its seam opposite the box.
  const [west, south, east, north] = paddedMaxBounds([0, 0, 180, 1]);

  expect(east - west).toBeLessThan(360);
  expect(east - west).toBeGreaterThan(360 - 1e-6);
  expect((west + east) / 2).toBeCloseTo(90, 9);
  expect(south).toBeCloseTo(-0.5, 9);
  expect(north).toBeCloseTo(1.5, 9);
});

test("paddedMaxBounds keeps the seam of a whole-world lock off an itinerary that crosses the antimeridian", () => {
  // Centred on 180, the lock's seam falls on the prime meridian, so the itinerary sits inside the
  // lock rather than astride its edges.
  const [west, , east] = paddedMaxBounds([90, 0, 270, 1]);

  expect(east - west).toBeLessThan(360);
  expect(west).toBeLessThan(90);
  expect(east).toBeGreaterThan(270);
});

test("paddedMaxBounds writes a box with an infinite edge as the whole world, centred on the prime meridian", () => {
  // An edge at an infinity leaves no centre to read, so the seam falls on the antimeridian.
  const [west, , east] = paddedMaxBounds([Number.NEGATIVE_INFINITY, 0, 5, 1]);

  expect(east - west).toBeLessThan(360);
  expect(east - west).toBeGreaterThan(360 - 1e-6);
  expect((west + east) / 2).toBeCloseTo(0, 9);
});

test("paddedMaxBounds keeps a whole-world lock short of a turn for a box written far from the range", () => {
  // The centre is brought back within [-180, 180] before the lock is written around it, so the
  // hair between the edges survives rounding however many turns out the box is written.
  const [west, , east] = paddedMaxBounds([1e7, 0, 1e7 + 400, 1]);

  expect(east - west).toBeLessThan(360);
  expect(east - west).toBeGreaterThan(360 - 1e-6);
  expect((west + east) / 2).toBeCloseTo(120, 6);
});

test("a pan lock grown from a framed view that crosses the antimeridian runs across it", () => {
  // The view a camera on the antimeridian shows on an 800 by 480 canvas at zoom 8, padded into a
  // lock: it has to run past 180 on the east, or the framing is pulled back into its western half.
  const view = boundsWithPixelPadding(
    [180, -16.5, 180, -16.5],
    { bottom: 240, left: 400, right: 400, top: 240 },
    8,
    -16.5,
  );
  const [west, south, east, north] = paddedMaxBounds(view);

  expect(west).toBeLessThan(view[0]);
  expect(south).toBeLessThan(view[1]);
  expect(east).toBeGreaterThan(view[2]);
  expect(east).toBeGreaterThan(180);
  expect(north).toBeGreaterThan(view[3]);
});

test("paddedMaxBounds always contains the original itinerary extent", () => {
  const itinerary: [number, number, number, number] = [6, 45, 8, 46];
  const [west, south, east, north] = paddedMaxBounds(itinerary);

  // The padded box must strictly enclose the itinerary on every side, so the fitted
  // view never butts against the bound.
  expect(west).toBeLessThan(itinerary[0]);
  expect(south).toBeLessThan(itinerary[1]);
  expect(east).toBeGreaterThan(itinerary[2]);
  expect(north).toBeGreaterThan(itinerary[3]);
});

test("paddedMaxBounds orders a box written from its north-east corner before it pads it", () => {
  const ordered = paddedMaxBounds([5, 45, 7, 46]);

  // The same box drawn from each of its other three corners pads to the same lock, west below
  // east and south below north.
  expect(paddedMaxBounds([7, 46, 5, 45])).toEqual(ordered);
  expect(paddedMaxBounds([7, 45, 5, 46])).toEqual(ordered);
  expect(paddedMaxBounds([5, 46, 7, 45])).toEqual(ordered);
  expect(ordered).toEqual([4, 44.5, 8, 46.5]);
});

test("paddedMaxBounds orders a box whose inverted edge is at an infinity into the whole world", () => {
  const [west, south, east, north] = paddedMaxBounds([5, 1, Number.NEGATIVE_INFINITY, 0]);

  expect(east - west).toBeLessThan(360);
  expect(east - west).toBeGreaterThan(360 - 1e-6);
  expect(south).toBeLessThan(0);
  expect(north).toBeGreaterThan(1);
});

test.each([
  ["the west edge at the eastern infinity", Number.POSITIVE_INFINITY, 5],
  ["the east edge at the western infinity", 5, Number.NEGATIVE_INFINITY],
  [
    "both edges at opposite infinities, east first",
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ],
])("maxBoundsLongitudes places a lock written east first with %s nowhere", (_label, west, east) => {
  // Written in the order given, the pair would read as one finite edge beside an infinite or
  // absent one: a lock no renderer takes and no refusal names as a whole.
  expect(maxBoundsLongitudes(west, east)).toEqual([Number.NaN, Number.NaN]);
});

test("maxBoundsLongitudes keeps a finite lock written east first in the order it is given", () => {
  // A renderer reads a pair of corners written east first as a lock across the antimeridian.
  expect(maxBoundsLongitudes(170, -170)).toEqual([170, -170]);
});

test("maxBoundsLongitudes keeps a lock narrower than a turn at the width it is written", () => {
  expect(maxBoundsLongitudes(5, 7)).toEqual([5, 7]);
  // A lock across the antimeridian keeps its east edge past 180, which is how `maxBounds` locks
  // across the line.
  expect(maxBoundsLongitudes(179.5, 180.5)).toEqual([179.5, 180.5]);
});

test("maxBoundsLongitudes brings a lock written outside the range back by whole turns", () => {
  expect(maxBoundsLongitudes(365, 367)).toEqual([5, 7]);
  expect(maxBoundsLongitudes(-180.5, -179.5)).toEqual([179.5, 180.5]);
});

test.each([
  ["the whole world as normalizeBoundingBox writes it", -180, 180, 0],
  ["a turn written from the prime meridian", 0, 360, 180],
  ["more than a turn", -200, 200, 0],
  ["a turn written far from the range", 1e7, 1e7 + 400, 120],
])(
  "maxBoundsLongitudes writes a lock a turn or more wide a hair under a turn, centred on the lock: %s",
  (_label, lockWest, lockEast, centre) => {
    // `maxBounds` wraps both edges of a lock into one world before it measures the lock, so the
    // edges of a lock exactly a turn wide meet, and MapLibre 6.10 throws on it.
    const [west, east] = maxBoundsLongitudes(lockWest, lockEast);

    expect(east - west).toBeLessThan(360);
    expect(east - west).toBeGreaterThan(360 - 1e-6);
    expect(west).toBeGreaterThanOrEqual(-180);
    expect(west).toBeLessThanOrEqual(180);
    expect(((((west + east) / 2 - centre) % 360) + 360) % 360).toBeCloseTo(0, 6);
  },
);

test("maxBoundsLongitudes centres a lock with an edge at an infinity on the prime meridian", () => {
  // An edge at an infinity leaves no centre to read, so the seam falls on the antimeridian.
  const pinned = [-179.9999999999, 179.9999999999];

  expect(maxBoundsLongitudes(Number.NEGATIVE_INFINITY, 5)).toEqual(pinned);
  expect(maxBoundsLongitudes(5, Number.POSITIVE_INFINITY)).toEqual(pinned);
  expect(maxBoundsLongitudes(Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY)).toEqual(pinned);
});

test("maxBoundsLongitudes places a lock with an edge at no longitude nowhere", () => {
  expect(maxBoundsLongitudes(Number.NaN, 5)).toEqual([Number.NaN, Number.NaN]);
  expect(maxBoundsLongitudes(5, Number.NaN)).toEqual([Number.NaN, Number.NaN]);
  expect(maxBoundsLongitudes(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toEqual([
    Number.NaN,
    Number.NaN,
  ]);
});

test("paddedMaxBounds writes its longitudes through maxBoundsLongitudes", () => {
  // The lock pinned in the map's suite and in the editor client's too: each writes the whole
  // world from this one rule, so every one of them answers the same edges for it.
  const [worldWest, , worldEast] = paddedMaxBounds([-200, -60, 200, 70]);

  expect([worldWest, worldEast]).toEqual(maxBoundsLongitudes(-200, 200));
  expect([worldWest, worldEast]).toEqual([-179.9999999999, 179.9999999999]);

  // A narrower lock is the padded box's own two edges, read by the same rule.
  const [west, , east] = paddedMaxBounds([179, 0, 181, 1]);

  expect([west, east]).toEqual(maxBoundsLongitudes(178, 182));
});

describe("refuseMaxBoundsWithNoArea", () => {
  test("lets a lock with an area through", () => {
    expect(() => refuseMaxBoundsWithNoArea([5, 45, 7, 46], [5, 45, 7, 46])).not.toThrow();
    // A lock across the antimeridian, written with its east edge west of its west edge, as a
    // pair of corners reads.
    expect(() =>
      refuseMaxBoundsWithNoArea([170, -10, -170, 10], "[[170,-10],[-170,10]]"),
    ).not.toThrow();
  });

  test.each([
    [
      "no width",
      [5, 45, 5, 46],
      [5, 45, 5, 46],
      "The maxBounds [5,45,5,46] has no width: its west and east edges are one meridian. " +
        "A pan lock needs an area to hold the camera in: give it two finite longitudes that " +
        "differ and two finite latitudes that differ, or pass null to lift the lock.",
    ],
    [
      "edges a whole turn apart, which fall on one meridian",
      [-180, 45, 180, 46],
      [-180, 45, 180, 46],
      "The maxBounds [-180,45,180,46] has no width: its west and east edges are one meridian. ",
    ],
    [
      "no height",
      [5, 45, 7, 45],
      [5, 45, 7, 45],
      "The maxBounds [5,45,7,45] has no height: its south and north edges are one parallel. ",
    ],
    [
      "latitudes held onto one parallel",
      [5, 85.051129, 6, 85.051129],
      [5, 91, 6, 95],
      "The maxBounds [5,91,6,95] has no height: held within the latitudes a map draws, its " +
        "south and north edges are one parallel, 85.051129. ",
    ],
    [
      "an edge at no finite coordinate",
      [Number.NaN, 45, Number.NaN, 46],
      [Number.NaN, 45, 6, 46],
      "The maxBounds [NaN,45,6,46] has an edge at no finite coordinate. ",
    ],
  ] as const)("refuses a lock with %s, quoted as it is written", (_label, edges, written, said) => {
    const refused = (): void => refuseMaxBoundsWithNoArea(edges, [...written]);

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow(said);
  });

  test("quotes a lock written in another shape by the quote it is handed", () => {
    expect(() => refuseMaxBoundsWithNoArea([5, 45, 5, 46], "[[5,45],[5,46]]")).toThrow(
      "The maxBounds [[5,45],[5,46]] has no width: its west and east edges are one meridian. ",
    );
  });
});

test("quoteMaxBounds spells out the numbers JSON writes as null", () => {
  expect(quoteMaxBounds([5, 45, 7, 46])).toBe("[5,45,7,46]");
  expect(quoteMaxBounds([Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY, 46])).toBe(
    "[NaN,-Infinity,Infinity,46]",
  );
  expect(
    quoteMaxBounds([
      { lat: 45, lng: Number.NaN },
      { lat: 46, lng: 6 },
    ]),
  ).toBe('[{"lat":45,"lng":NaN},{"lat":46,"lng":6}]');
});

test("quoteMaxBounds quotes a lock no JSON can be made of, and never throws", () => {
  const ring: unknown[] = [];
  ring.push(ring);

  expect(quoteMaxBounds([5n, 45, 7, 46])).toBe("[5n,45,7,46]");
  expect(quoteMaxBounds(ring)).toBe("[a value that holds itself]");
});

test("boundsWithPixelPadding leaves the box unchanged for zero padding", () => {
  expect(boundsWithPixelPadding([6, 45, 8, 46], 0, 12, 45.5)).toEqual([6, 45, 8, 46]);
});

test("boundsWithPixelPadding grows the box outward on every edge for a uniform inset", () => {
  const itinerary: [number, number, number, number] = [6, 45, 8, 46];
  const [west, south, east, north] = boundsWithPixelPadding(itinerary, 100, 12, 45.5);

  // The insets reserve ground beyond the fitted box, so every edge moves outward.
  expect(west).toBeLessThan(itinerary[0]);
  expect(south).toBeLessThan(itinerary[1]);
  expect(east).toBeGreaterThan(itinerary[2]);
  expect(north).toBeGreaterThan(itinerary[3]);
});

test("boundsWithPixelPadding expands each edge by its own inset", () => {
  // A heavy bottom inset (the docked elevation panel) extends the south edge far more
  // than the top edge, mirroring the embed's asymmetric fit padding.
  const [, south, , north] = boundsWithPixelPadding(
    [6, 45, 8, 46],
    { bottom: 250, left: 56, right: 56, top: 56 },
    12,
    45.5,
  );

  expect(45 - south).toBeGreaterThan(north - 46);
});

test("boundsWithPixelPadding pads by the ground a pixel covers on MapLibre's 512-pixel world", () => {
  // A MapLibre zoom counts 512-pixel tiles, so at zoom 12 on latitude 45.5 a pixel spans
  // groundMetersPerPixel(12, 45.5) meters: 100 pixels are 0.017166 degrees of longitude and
  // 0.012032 of latitude. The 256-pixel scale would pad by twice that, more ground than the
  // insets cover.
  const padded = boundsWithPixelPadding([6, 45, 8, 46], 100, 12, 45.5);
  const expected = [5.982834, 44.987968, 8.017166, 46.012032];

  padded.forEach((edge, index) => {
    expect(edge).toBeCloseTo(expected[index] ?? Number.NaN, 6);
  });
});

test("boundsWithPixelPadding pads nothing at a zoom that is not a number", () => {
  // `groundMetersPerPixel` answers no ground for a non-finite zoom, so the box comes back as it
  // went in rather than as four NaNs a lock would pass straight to MapLibre.
  expect(boundsWithPixelPadding([6, 45, 8, 46], 100, Number.NaN, 45.5)).toEqual([6, 45, 8, 46]);
});

test("boundsWithPixelPadding grown from a camera's centre by half the canvas spans the canvas", () => {
  // The view a camera shows: its centre grown by half an 800 by 480 canvas each way. On
  // MapLibre's 512-pixel world, 800 pixels at zoom 10 span 800 * 360 / (512 * 2 ** 10) degrees of
  // longitude, and 480 pixels span that times cos(latitude) degrees of latitude.
  const [west, south, east, north] = boundsWithPixelPadding(
    [6.5, 45.5, 6.5, 45.5],
    { bottom: 240, left: 400, right: 400, top: 240 },
    10,
    45.5,
  );
  const lngPerPixel = 360 / (512 * 2 ** 10);

  expect(east - west).toBeCloseTo(800 * lngPerPixel, 4);
  expect(north - south).toBeCloseTo(480 * lngPerPixel * Math.cos((45.5 * Math.PI) / 180), 4);
});

test("boundsWithPixelPadding halves the degree expansion when the zoom steps up a level", () => {
  // One zoom level in halves the ground each pixel covers, so the same pixel padding adds
  // half the degrees: the framed viewport tracks the zoom the fit lands on.
  const near = boundsWithPixelPadding([6, 45, 8, 46], 200, 10, 45.5);
  const far = boundsWithPixelPadding([6, 45, 8, 46], 200, 11, 45.5);

  expect(far[2] - 8).toBeCloseTo((near[2] - 8) / 2, 6);
});

test("normalizeBoundingBox orders a box drawn from any corner", () => {
  // A box drawn from its north-east corner towards the south-west arrives inverted on
  // both axes; every consumer downstream assumes min/max ordering.
  expect(normalizeBoundingBox([7, 46, 5, 45])).toEqual([5, 45, 7, 46]);
  expect(normalizeBoundingBox([7, 45, 5, 46])).toEqual([5, 45, 7, 46]);
  expect(normalizeBoundingBox([5, 45, 7, 46])).toEqual([5, 45, 7, 46]);
});

test("normalizeBoundingBox clamps past the projection limits", () => {
  const [west, south, east, north] = normalizeBoundingBox([-200, -90, 200, 90]);

  expect(west).toBe(-180);
  expect(east).toBe(180);
  expect(south).toBe(-WEB_MERCATOR_MAX_LAT);
  expect(north).toBe(WEB_MERCATOR_MAX_LAT);
});

test("normalizeBoundingBox keeps a box that crosses the antimeridian with its east edge past 180", () => {
  // The form `boundsOf` answers for a set straddling the antimeridian. MapLibre frames such a
  // box across the line; clamped at 180 it would frame only the half west of it.
  expect(normalizeBoundingBox([179.5, -17, 180.5, -16])).toEqual([179.5, -17, 180.5, -16]);
  expect(normalizeBoundingBox([180.5, -16, 179.5, -17])).toEqual([179.5, -17, 180.5, -16]);
});

test("normalizeBoundingBox brings a box written a turn away back into range rather than clamping it", () => {
  // A longitude is an angle, so a box past -180 or wholly past 180 is the same ground a turn
  // away. Clamping it would squash it onto the antimeridian instead.
  expect(normalizeBoundingBox([-180.5, -17, -179.5, -16])).toEqual([179.5, -17, 180.5, -16]);
  expect(normalizeBoundingBox([185, 10, 190, 11])).toEqual([-175, 10, -170, 11]);
});

test("normalizeBoundingBox reads a box a turn or more wide as the whole world", () => {
  // A box a turn or more wide covers every longitude. Brought back a turn at a time, a box 400
  // degrees wide would read as a narrow one, so the whole world is written once, as [-180, 180].
  expect(normalizeBoundingBox([0, 0, 360, 1])).toEqual([-180, 0, 180, 1]);
  expect(normalizeBoundingBox([-190, 0, 190, 1])).toEqual([-180, 0, 180, 1]);
});

test("normalizeBoundingBox reads an infinite longitude as the whole world and a NaN one as none", () => {
  // An edge at an infinity reaches round the world, so the box covers every longitude. NaN, or
  // both edges at the same infinity, places the box at no longitude, and both edges answer NaN.
  const [negative, positive] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];

  expect(normalizeBoundingBox([negative, 0, 5, 1])).toEqual([-180, 0, 180, 1]);
  expect(normalizeBoundingBox([positive, 1, negative, 0])).toEqual([-180, 0, 180, 1]);
  expect(normalizeBoundingBox([positive, 0, positive, 1])).toEqual([Number.NaN, 0, Number.NaN, 1]);
  expect(normalizeBoundingBox([Number.NaN, 0, 5, 1])).toEqual([Number.NaN, 0, Number.NaN, 1]);
});

test("boundingBoxSpanMeters reads a box at human scale", () => {
  // One degree of latitude is very nearly constant; a degree of longitude shortens
  // towards the poles, so the width is measured across the box's mid-latitude.
  const { height, width } = boundingBoxSpanMeters([5, 45, 7, 46]);

  expect(height / 1000).toBeCloseTo(111, 0);
  expect(width / 1000).toBeCloseTo(156, 0);
});

test.each([
  ["on the equator", 0],
  ["at 60 degrees north", 60],
])("boundingBoxSpanMeters measures ground meters on the mean sphere %s", (_label, south) => {
  // The sphere a route's length is measured on, so the span a label states and the distance
  // beside it are the same meters: a degree of latitude is the great circle's 111,194.93 m, where
  // the Web Mercator degree would read 111,319.49 m.
  const { height, width } = boundingBoxSpanMeters([5, south, 6, south + 1]);

  expect(height).toBeCloseTo(haversineMeters([5, south], [5, south + 1]), 6);
  expect(height).toBeCloseTo(METERS_PER_DEGREE_MEAN_SPHERE, 6);
  expect(width).toBeCloseTo(
    METERS_PER_DEGREE_MEAN_SPHERE * Math.cos((south + 0.5) * DEGREES_TO_RADIANS),
    6,
  );
});

test("boundingBoxSpanMeters measures a box that crosses the antimeridian across it", () => {
  // One degree of longitude either side of the line, the same ground as one degree anywhere
  // else on the equator.
  const across = boundingBoxSpanMeters([179.5, 0, 180.5, 1]);
  const beside = boundingBoxSpanMeters([5, 0, 6, 1]);

  expect(across.width).toBeCloseTo(beside.width, 6);
  expect(across.height).toBeCloseTo(beside.height, 6);
});

test("boundingBoxSpanMeters narrows the same longitude span nearer the pole", () => {
  const equatorial = boundingBoxSpanMeters([5, 0, 7, 1]);
  const northern = boundingBoxSpanMeters([5, 60, 7, 61]);

  expect(northern.width).toBeLessThan(equatorial.width);
  expect(northern.height).toBeCloseTo(equatorial.height, 6);
});

describe("specificationBounds", () => {
  test("writes a box the API answers west past east with its east edge past 180", () => {
    // RFC 7946 section 5.2: itineraries near 179.8 and -179.9 degrees, 0.3 degrees apart.
    expect(specificationBounds([179.8, -17, -179.9, -16])).toEqual([179.8, -17, 180.1, -16]);
  });

  test("hands normalizeBoundingBox a box it frames the short way, never the whole world", () => {
    const [west, , east] = normalizeBoundingBox(
      specificationBounds([179.8, -17, -179.9, -16]) ?? [0, 0, 0, 0],
    );
    const [westAsWritten, , eastAsWritten] = normalizeBoundingBox([179.8, -17, -179.9, -16]);

    expect(east - west).toBeCloseTo(0.3, 9);
    // What the same answer becomes when it is not read first: a box drawn from its east corner.
    expect(eastAsWritten - westAsWritten).toBeCloseTo(359.7, 9);
  });

  test("answers a box with west at or below east as it came", () => {
    const ordinary: [number, number, number, number] = [5.9, 45.8, 10.5, 47.8];
    const point: [number, number, number, number] = [7, 46, 7, 46];

    expect(specificationBounds(ordinary)).toBe(ordinary);
    expect(specificationBounds(point)).toBe(point);
    expect(specificationBounds([-180, -10, 180, 10])).toEqual([-180, -10, 180, 10]);
  });

  test("keeps null, the box of a collection with nothing to fit to", () => {
    expect(specificationBounds(null)).toBeNull();
  });
});

describe("accuracyBounds", () => {
  test("spans the radius as an arc of the Web Mercator circumference, wider in longitude", () => {
    const [west, south, east, north] = accuracyBounds([-73.9749, 40.7736], 100);
    // 360 times 100 m over 40,075,016.686 m, in latitude, and that over cos(40.7736) in longitude.
    const latitude = (360 * 100) / 40_075_016.686;
    const longitude = latitude / Math.cos(40.7736 * DEGREES_TO_RADIANS);

    expect(north - 40.7736).toBeCloseTo(latitude, 12);
    expect(40.7736 - south).toBeCloseTo(latitude, 12);
    expect(east + 73.9749).toBeCloseTo(longitude, 12);
    expect(-73.9749 - west).toBeCloseTo(longitude, 12);
  });

  test("frames a fix of no accuracy as its position, and keeps an east edge past 180", () => {
    expect(accuracyBounds([6.86, 45.83], 0)).toEqual([6.86, 45.83, 6.86, 45.83]);
    expect(accuracyBounds([179.9995, -16.5], 100)[2]).toBeGreaterThan(180);
  });

  test("frames a fix at zoom 16 at most", () => {
    expect(LOCATE_MAX_ZOOM).toBe(16);
  });
});

test("normalizeBoundingBox reads a box that is not four numbers as no box, every edge NaN", () => {
  // The six numbers of a box that states its altitudes, which a destructuring of the first four
  // would read as a box from 6.86 to 1000 degrees.
  const withAltitudes = [6.86, 45.8, 1000, 6.9, 45.92, 2500] as unknown as BoundingBox;

  expect(normalizeBoundingBox(withAltitudes)).toEqual([
    Number.NaN,
    Number.NaN,
    Number.NaN,
    Number.NaN,
  ]);
});
