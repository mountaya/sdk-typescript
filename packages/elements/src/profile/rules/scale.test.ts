import type { Geometry, Position } from "geojson";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import { convertLength } from "../../units/rules/conversions.js";
import type { UnitLength } from "../../units/rules/preferences.js";
import { buildElevationSeries, type ElevationSeries } from "./elevation.js";
import {
  anchoredDomain,
  type CurveStop,
  classAt,
  curveSpans,
  curveStops,
  distanceTicks,
  domainTicks,
  PROFILE_BASELINE,
  PROFILE_TOP_INSET,
  PROFILE_VIEWBOX,
  profileAreaPath,
  profileDomain,
  profilePolyline,
  profileX,
  profileY,
  slopeColors,
} from "./scale.js";

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** One international mile, in the meters a tick carries. */
const MILE = convertLength(1, "mile", "meter");

/**
 * untyped states a system its published union rules out, which a JavaScript caller or a stale
 * stored preference can still hand the scale.
 */
const untyped = (value: string): UnitLength => value as UnitLength;

const seriesOf = (coordinates: Position[]): ElevationSeries =>
  buildElevationSeries(line(coordinates));

const RIDGE: Position[] = [
  [6, 45.0, 2400],
  [6, 45.001, 2500],
  [6, 45.002, 2600],
];

describe("the distance axis", () => {
  it("spans the unit space", () => {
    expect(profileX(0, 1000)).toBe(0);
    expect(profileX(500, 1000)).toBe(50);
    expect(profileX(1000, 1000)).toBe(PROFILE_VIEWBOX);
  });

  it("clamps rather than running off the frame", () => {
    expect(profileX(-100, 1000)).toBe(0);
    expect(profileX(2000, 1000)).toBe(PROFILE_VIEWBOX);
  });

  it("collapses a zero-length itinerary to the origin instead of dividing by zero", () => {
    expect(profileX(0, 0)).toBe(0);
    expect(Number.isFinite(profileX(100, 0))).toBe(true);
  });
});

describe("the elevation axis", () => {
  const domain = { max: 200, min: 0 };

  it("is inverted, and sits inside the insets", () => {
    expect(profileY(200, domain)).toBe(PROFILE_TOP_INSET);
    expect(profileY(0, domain)).toBe(PROFILE_BASELINE);
    expect(profileY(100, domain)).toBeCloseTo((PROFILE_TOP_INSET + PROFILE_BASELINE) / 2, 3);
  });

  it("clamps a sample outside the domain", () => {
    expect(profileY(-500, domain)).toBe(PROFILE_BASELINE);
    expect(profileY(5000, domain)).toBe(PROFILE_TOP_INSET);
  });

  it("centres a degenerate domain rather than pinning it to the floor", () => {
    const flat = profileY(1200, { max: 1200, min: 1200 });

    expect(flat).toBeGreaterThan(PROFILE_TOP_INSET);
    expect(flat).toBeLessThan(PROFILE_BASELINE);
  });
});

describe("choosing the domain", () => {
  it("anchors on the itinerary's own floor, not on sea level", () => {
    // A ridge traverse between 2,400 m and 2,600 m is a ridge. A zero-based axis would draw
    // it as a flat line four fifths of the way up an empty chart.
    const domain = profileDomain(seriesOf(RIDGE));

    expect(domain.min).toBeGreaterThan(2000);
    expect(domain.min).toBeLessThanOrEqual(2400);
    expect(domain.max).toBeGreaterThanOrEqual(2600);
  });

  it("gives a nearly flat itinerary a floor, so its noise is not drawn as a mountain", () => {
    const domain = profileDomain(
      seriesOf([
        [6, 45.0, 100],
        [6, 45.001, 102],
        [6, 45.002, 104],
      ]),
    );

    expect(domain.max - domain.min).toBeGreaterThanOrEqual(50);
  });

  it("never returns a span of zero", () => {
    const single = profileDomain(seriesOf([[6, 45, 1000]]));

    expect(single.max).toBeGreaterThan(single.min);
  });

  it("gives an itinerary with no elevation a frame it will keep", () => {
    const empty = profileDomain(
      seriesOf([
        [6, 45.0],
        [6, 45.001],
      ]),
    );

    expect(empty.max).toBeGreaterThan(empty.min);
  });
});

describe("rendering the curve", () => {
  const series = seriesOf(RIDGE);
  const domain = profileDomain(series);

  it("emits one finite pair per sample, all inside the unit space", () => {
    const pairs = profilePolyline(series.points, series.totalDistance, domain).split(" ");

    expect(pairs).toHaveLength(RIDGE.length);
    for (const pair of pairs) {
      const [x, y] = pair.split(",").map(Number);
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(PROFILE_VIEWBOX);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(PROFILE_VIEWBOX);
    }
  });

  it("closes the filled area against the bottom of the frame", () => {
    const path = profileAreaPath(series.points, series.totalDistance, domain);

    expect(path.startsWith(`M0,${PROFILE_VIEWBOX}`)).toBe(true);
    expect(path.endsWith(`,${PROFILE_VIEWBOX}Z`)).toBe(true);
    expect(path).not.toContain("NaN");
  });

  it("renders nothing for an empty series rather than an invalid path", () => {
    expect(profilePolyline([], 0, domain)).toBe("");
    expect(profileAreaPath([], 0, domain)).toBe("");
  });

  it("stays finite for a zero-length itinerary", () => {
    const degenerate = seriesOf([
      [6, 45, 1000],
      [6, 45, 1000],
    ]);

    expect(
      profilePolyline(degenerate.points, degenerate.totalDistance, profileDomain(degenerate)),
    ).not.toContain("NaN");
  });
});

describe("curveStops", () => {
  const TOTAL = 1000;

  it("emits nothing when no stretch is coloured, so no gradient is mounted", () => {
    expect(curveStops([], TOTAL)).toEqual([]);
  });

  it("paints one stretch spanning the itinerary as a single colour end to end", () => {
    expect(curveStops([{ color: "#f00", from: 0, to: TOTAL }], TOTAL)).toEqual([
      { color: "#f00", offset: 0 },
      { color: "#f00", offset: 1 },
    ]);
  });

  it("changes colour on a hard edge: two stops share the boundary offset", () => {
    const stops = curveStops(
      [
        { color: "#f00", from: 0, to: 500 },
        { color: "#00f", from: 500, to: TOTAL },
      ],
      TOTAL,
    );

    expect(stops).toEqual([
      { color: "#f00", offset: 0 },
      { color: "#f00", offset: 0.5 },
      { color: "#00f", offset: 0.5 },
      { color: "#00f", offset: 1 },
    ]);
  });

  it("marks an uncoloured stretch with a null colour for the renderer to paint", () => {
    // A stretch the caller did not colour carries no colour at all rather than a CSS token:
    // this entry renders nothing, and each binding paints null with its own accent.
    const stops = curveStops([{ color: "#f00", from: 250, to: 500 }], TOTAL);

    expect(stops).toEqual([
      { color: null, offset: 0 },
      { color: null, offset: 0.25 },
      { color: "#f00", offset: 0.25 },
      { color: "#f00", offset: 0.5 },
      { color: null, offset: 0.5 },
      { color: null, offset: 1 },
    ]);
  });

  it("names no colour of its own: every stop is the caller's colour or null", () => {
    const colors = ["#f00", "#00f"];
    const stops = curveStops(
      [
        { color: "#f00", from: 100, to: 300 },
        { color: "#00f", from: 600, to: 700 },
      ],
      TOTAL,
    );

    expect(stops.length).toBeGreaterThan(0);
    for (const stop of stops) {
      expect(stop.color === null || colors.includes(stop.color)).toBe(true);
    }
    expectTypeOf<CurveStop["color"]>().toEqualTypeOf<string | null>();
  });

  it("sorts stretches given out of order rather than emitting a backwards gradient", () => {
    const stops = curveStops(
      [
        { color: "#00f", from: 500, to: TOTAL },
        { color: "#f00", from: 0, to: 500 },
      ],
      TOTAL,
    );

    expect(stops.map((stop) => stop.color)).toEqual(["#f00", "#f00", "#00f", "#00f"]);
  });

  it("normalises a stretch given end-first", () => {
    expect(curveStops([{ color: "#f00", from: TOTAL, to: 0 }], TOTAL)).toEqual(
      curveStops([{ color: "#f00", from: 0, to: TOTAL }], TOTAL),
    );
  });

  it("drops a zero-length stretch instead of emitting a stop pair that paints nothing", () => {
    expect(curveStops([{ color: "#f00", from: 400, to: 400 }], TOTAL)).toEqual([]);
  });

  it("does not repeat a boundary between two stretches of the same colour", () => {
    // An edge between a colour and itself renders nothing, and two identical stops are two
    // list entries a renderer cannot tell apart. It is also what keeps (offset, colour) an
    // identity, which is what the chart keys its stops on.
    const stops = curveStops(
      [
        { color: "#f00", from: 0, to: 500 },
        { color: "#f00", from: 500, to: TOTAL },
      ],
      TOTAL,
    );

    expect(new Set(stops.map((stop) => `${stop.offset}:${stop.color}`)).size).toBe(stops.length);
    expect(stops.at(0)).toEqual({ color: "#f00", offset: 0 });
    expect(stops.at(-1)).toEqual({ color: "#f00", offset: 1 });
  });

  it("keeps (offset, colour) unique when a stretch is painted in the accent explicitly", () => {
    // A caller's own accent is a colour like any other, and the uncoloured stretch beside it
    // stays null: the two meet at a stop pair a renderer paints alike, and neither repeats.
    const stops = curveStops(
      [
        { color: "var(--mtya-accent)", from: 400, to: 600 },
        { color: "#f00", from: 600, to: 800 },
      ],
      TOTAL,
    );

    expect(new Set(stops.map((stop) => `${stop.offset}:${stop.color}`)).size).toBe(stops.length);
    expect(stops.at(0)).toEqual({ color: null, offset: 0 });
    expect(stops.at(-1)).toEqual({ color: null, offset: 1 });
  });

  it("gives an overlapped stretch to the earlier one and keeps the offsets moving forward", () => {
    const stops = curveStops(
      [
        { color: "#f00", from: 0, to: 700 },
        { color: "#00f", from: 300, to: TOTAL },
      ],
      TOTAL,
    );

    expect(stops).toEqual([
      { color: "#f00", offset: 0 },
      { color: "#f00", offset: 0.7 },
      { color: "#00f", offset: 0.7 },
      { color: "#00f", offset: 1 },
    ]);
  });

  it("drops a stretch swallowed whole by an earlier one", () => {
    const stops = curveStops(
      [
        { color: "#f00", from: 0, to: TOTAL },
        { color: "#00f", from: 200, to: 400 },
      ],
      TOTAL,
    );

    expect(stops.map((stop) => stop.color)).toEqual(["#f00", "#f00"]);
  });

  it("never emits a decreasing offset, whatever it is handed", () => {
    const stops = curveStops(
      [
        { color: "#0f0", from: 900, to: 200 },
        { color: "#f00", from: -500, to: 400 },
        { color: "#00f", from: 350, to: 5000 },
        { color: "#ff0", from: 100, to: 100 },
      ],
      TOTAL,
    );

    for (const [index, stop] of stops.entries()) {
      expect(stop.offset).toBeGreaterThanOrEqual(stops[index - 1]?.offset ?? 0);
      expect(stop.offset).toBeLessThanOrEqual(1);
    }
  });

  it("paints nothing on a zero-length itinerary, which has no curve to colour", () => {
    expect(curveStops([{ color: "#f00", from: 0, to: 100 }], 0)).toEqual([]);
  });
});

describe("a windowed projection", () => {
  const LONG: Position[] = Array.from({ length: 11 }, (_, step) => [
    6,
    45 + step * 0.001,
    1000 + step * 50,
  ]);

  it("is identical to the unwindowed one when the window is the whole itinerary", () => {
    // The identity that stops the two paths drifting. Everything that never zooms goes
    // through the same arithmetic as everything that does.
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const whole = { from: 0, to: total };

    for (const fraction of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const meters = total * fraction;
      expect(profileX(meters, total, whole)).toBe(profileX(meters, total));
    }
  });

  it("maps the window's own ends onto the frame's", () => {
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const window = { from: total * 0.25, to: total * 0.75 };

    expect(profileX(window.from, total, window)).toBe(0);
    expect(profileX(window.to, total, window)).toBe(PROFILE_VIEWBOX);
    expect(profileX(total * 0.5, total, window)).toBeCloseTo(PROFILE_VIEWBOX / 2, 2);
  });

  it("clamps a mark outside the window to the frame's edge rather than losing it", () => {
    // A pin that landed off-frame would still be in the tab order. Filtering one out is the
    // caller's decision; placing it on the edge is this function's honest answer.
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const window = { from: total * 0.25, to: total * 0.75 };

    expect(profileX(0, total, window)).toBe(0);
    expect(profileX(total, total, window)).toBe(PROFILE_VIEWBOX);
  });

  it("reads the domain from the window's samples, and leaves the unwindowed domain alone", () => {
    const series = seriesOf(LONG);
    const total = series.totalDistance;

    expect(profileDomain(series, { from: 0, to: total })).toEqual(profileDomain(series));

    const low = profileDomain(series, { from: 0, to: total * 0.2 });
    const high = profileDomain(series, { from: total * 0.8, to: total });
    expect(high.min).toBeGreaterThan(low.min);
  });

  it("frames the stretch of curve a window holds between two samples, read at its two ends", () => {
    // Between the samples at 1,200 m and 1,250 m of altitude. The curve crosses the window as
    // the straight line between them, and the frame is the one that line fills: the whole
    // itinerary's would draw it as a flat stroke partway up an empty chart.
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const sliver = { from: total * 0.42, to: total * 0.48 };
    const domain = profileDomain(series, sliver);

    expect(domain).not.toEqual(profileDomain(series));
    expect(domain.min).toBeLessThanOrEqual(1210);
    expect(domain.min).toBeGreaterThan(1150);
    expect(domain.max).toBeGreaterThanOrEqual(1240);
    expect(domain.max).toBeLessThan(1300);
  });

  it("moves the frame by a rounding step at most as the last sample leaves a closing window", () => {
    // No jump to the whole itinerary's frame: the band is read at the window's own ends
    // whether or not a sample stands inside it.
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const holdingOne = profileDomain(series, { from: total * 0.38, to: total * 0.48 });
    const holdingNone = profileDomain(series, { from: total * 0.41, to: total * 0.48 });

    expect(Math.abs(holdingNone.min - holdingOne.min)).toBeLessThanOrEqual(10);
    expect(Math.abs(holdingNone.max - holdingOne.max)).toBeLessThanOrEqual(10);
  });

  it("keeps the whole itinerary's domain for a window the samples do not reach", () => {
    // The first vertices carry no elevation, so the curve starts partway along. A window
    // before it holds none of the curve, and the nominal domain would rescale the chart.
    const series = seriesOf([
      [6, 45.0],
      [6, 45.001],
      [6, 45.002, 1200],
      [6, 45.003, 1300],
    ]);

    expect(profileDomain(series, { from: 0, to: 100 })).toEqual(profileDomain(series));
  });

  it("frames a window over the whole of a thinned series as no window does", () => {
    // Thinned to five samples, the series keeps the summit the walk recorded and loses the
    // sample that stood on it. A window that holds the whole curve is no zoom at all.
    const peaked: Position[] = Array.from({ length: 41 }, (_, step) => [
      6,
      45 + step * 0.001,
      step === 7 ? 3000 : 1000 + step,
    ]);
    const series = buildElevationSeries(line(peaked), 5);

    expect(series.points.some((point) => point.elevation === 3000)).toBe(false);
    expect(profileDomain(series, { from: 0, to: series.totalDistance })).toEqual(
      profileDomain(series),
    );
  });

  it("draws only the window, plus the sample straddling each end", () => {
    // The straddling samples are what make the line enter and leave the frame at the
    // terrain's real slope. Without them the curve is cut off vertically at both edges.
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const domain = profileDomain(series);
    const window = { from: total * 0.42, to: total * 0.58 };

    const points = profilePolyline(series.points, total, domain, window).split(" ");
    const xs = points.map((pair) => Number(pair.split(",")[0]));

    expect(xs.some((x) => x < 0)).toBe(true);
    expect(xs.some((x) => x > PROFILE_VIEWBOX)).toBe(true);
    expect(xs.length).toBeLessThan(series.points.length);
  });

  it("closes a windowed area path against the frame's floor, like the unwindowed one", () => {
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const domain = profileDomain(series);
    const path = profileAreaPath(series.points, total, domain, {
      from: total * 0.42,
      to: total * 0.58,
    });

    expect(path.startsWith("M")).toBe(true);
    expect(path.endsWith(`,${PROFILE_VIEWBOX}Z`)).toBe(true);
  });

  it("leaves both path builders byte-identical with no window", () => {
    const series = seriesOf(LONG);
    const total = series.totalDistance;
    const domain = profileDomain(series);

    expect(profilePolyline(series.points, total, domain, { from: 0, to: total })).toBe(
      profilePolyline(series.points, total, domain),
    );
    expect(profileAreaPath(series.points, total, domain, { from: 0, to: total })).toBe(
      profileAreaPath(series.points, total, domain),
    );
  });
});

describe("curveSpans", () => {
  it("orders by distance and lets the earlier stretch keep shared ground", () => {
    // The rule curveStops resolved inline. Stated once so the gradient and the lookup cannot
    // disagree about which colour a meter of itinerary is painted in.
    expect(
      curveSpans([
        { color: "b", from: 400, to: 900 },
        { color: "a", from: 0, to: 600 },
      ]),
    ).toEqual([
      { color: "a", from: 0, to: 600 },
      { color: "b", from: 600, to: 900 },
    ]);
  });

  it("drops a stretch entirely swallowed by an earlier one", () => {
    expect(
      curveSpans([
        { color: "a", from: 0, to: 1000 },
        { color: "b", from: 200, to: 400 },
      ]),
    ).toEqual([{ color: "a", from: 0, to: 1000 }]);
  });

  it("keeps a label through the pass", () => {
    expect(
      curveSpans([{ color: "a", from: 0, to: 10, label: "Mountain trail" }]).at(0)?.label,
    ).toBe("Mountain trail");
  });
});

describe("classAt", () => {
  const CLASSES = [
    { color: "a", from: 0, to: 500, label: "Path" },
    { color: "b", from: 800, to: 1200, label: "Mountain trail" },
  ];

  it("finds the stretch a distance stands on", () => {
    expect(classAt(CLASSES, 100)?.label).toBe("Path");
    expect(classAt(CLASSES, 1000)?.label).toBe("Mountain trail");
  });

  it("answers null in a gap between stretches", () => {
    expect(classAt(CLASSES, 600)).toBeNull();
  });

  it("reads a boundary as the stretch that starts there", () => {
    expect(classAt(CLASSES, 800)?.label).toBe("Mountain trail");
  });

  it("reads a boundary two stretches share as the one that starts there, not the one that ends", () => {
    // Every colour change of a slope ramp is such a boundary, and a sample stands on each.
    const butted = [
      { color: "a", from: 0, to: 500, label: "Path" },
      { color: "b", from: 500, to: 1200, label: "Trail" },
    ];

    expect(classAt(butted, 500)?.label).toBe("Trail");
    expect(classAt(butted, 499.999)?.label).toBe("Path");
    expect(classAt(butted, 1200)?.label).toBe("Trail");
  });

  it("keeps a stretch at its own final meter where a gap follows it", () => {
    expect(classAt(CLASSES, 500)?.label).toBe("Path");
  });

  it("keeps the last stretch at its own final meter", () => {
    // A cursor at the very end still stands on the itinerary. Reading null there would blank a
    // tooltip at exactly one position, which reproduces in no test that samples the middle.
    expect(classAt(CLASSES, 1200)?.label).toBe("Mountain trail");
  });

  it("reads any stretch of the axis, keeping the members it carries", () => {
    // A table's rows are stretches too, and a cursor reads them by the same rule.
    const legs = [
      { from: 0, id: "first", to: 500 },
      { from: 500, id: "second", to: 900 },
    ];

    expect(classAt(legs, 500)).toEqual({ from: 500, id: "second", to: 900 });
    expect(classAt(legs, 900)?.id).toBe("second");
  });

  it("reads past a stretch of no length", () => {
    const legs = [
      { from: 0, id: "first", to: 500 },
      { from: 500, id: "empty", to: 500 },
      { from: 500, id: "second", to: 900 },
    ];

    expect(classAt(legs, 500)?.id).toBe("second");
    expect(classAt([{ from: 500, id: "empty", to: 500 }], 500)).toBeNull();
  });
});

describe("anchoredDomain", () => {
  // A climb whose first two kilometers hold 1000 m to 1300 m and whose summit stands at 1900 m.
  const climb: ElevationSeries = {
    hasElevation: true,
    maxElevation: 1900,
    minElevation: 1000,
    points: [
      { distance: 0, elevation: 1000, index: 0, lngLat: [6, 45] },
      { distance: 1000, elevation: 1100, index: 1, lngLat: [6, 45.009] },
      { distance: 2000, elevation: 1500, index: 2, lngLat: [6, 45.018] },
      { distance: 3000, elevation: 1900, index: 3, lngLat: [6, 45.027] },
    ],
    totalDistance: 3000,
  };

  it("frames the route whatever the window", () => {
    expect(anchoredDomain(climb, "route", { from: 0, to: 1500 })).toEqual(profileDomain(climb));
  });

  it("frames the stretch the window holds where anchored on it", () => {
    // 1000 m at the start, 1300 m read half way between the second and third samples.
    expect(anchoredDomain(climb, "window", { from: 0, to: 1500 })).toEqual({
      max: 1300,
      min: 1000,
    });
    expect(anchoredDomain(climb, "window", { from: 1500, to: 0 })).toEqual({
      max: 1300,
      min: 1000,
    });
  });

  it("frames the route where anchored on a window it is handed none of", () => {
    expect(anchoredDomain(climb, "window")).toEqual(profileDomain(climb));
  });

  it("moves only the floor to sea level, the route's ceiling kept under any window", () => {
    expect(anchoredDomain(climb, "sea-level", { from: 0, to: 1500 })).toEqual({
      max: profileDomain(climb).max,
      min: 0,
    });
  });

  it("frames no elevation from 0 to 50 m under every anchor", () => {
    const flat: ElevationSeries = {
      ...climb,
      hasElevation: false,
      maxElevation: null,
      minElevation: null,
      points: [],
    };

    for (const anchor of ["route", "sea-level", "window"] as const) {
      expect(anchoredDomain(flat, anchor, { from: 0, to: 1500 })).toEqual({ max: 50, min: 0 });
    }
  });
});

describe("domainTicks", () => {
  it("labels the floor, the middle and the ceiling, low to high", () => {
    expect(domainTicks({ max: 1850, min: 1000 })).toEqual([1000, 1425, 1850]);
    expect(domainTicks({ max: 50, min: 0 })).toEqual([0, 25, 50]);
  });
});

describe("slopeColors", () => {
  it("coalesces adjacent samples in the same bucket into one stretch", () => {
    // A five-hundred-sample itinerary would otherwise mount a thousand-stop gradient and repaint
    // it on every hover.
    const series = seriesOf(
      Array.from({ length: 30 }, (_, step) => [6, 45 + step * 0.001, 1000 + step * 5]),
    );

    const spans = slopeColors(series.points);
    expect(spans.length).toBeGreaterThan(0);
    expect(spans.length).toBeLessThan(series.points.length);
  });

  it("labels a climb and a descent differently", () => {
    const climb = slopeColors(
      seriesOf(Array.from({ length: 12 }, (_, s) => [6, 45 + s * 0.001, 1000 + s * 60])).points,
    );
    const drop = slopeColors(
      seriesOf(Array.from({ length: 12 }, (_, s) => [6, 45 + s * 0.001, 1000 - s * 60])).points,
    );

    // A 60 m rise over a ~111 m step is a 28-degree slope: the steep bucket at both ends of
    // the ramp, and the two must not share a label.
    expect(climb.at(-1)?.label).toBe("steepAscent");
    expect(drop.at(-1)?.label).toBe("steepDescent");
  });

  it("gives a flat itinerary one stretch", () => {
    const flat = seriesOf(Array.from({ length: 12 }, (_, s) => [6, 45 + s * 0.001, 1000]));
    const spans = slopeColors(flat.points);

    expect(spans).toHaveLength(1);
    expect(spans[0]?.label).toBe("flat");
  });

  it("answers nothing for a series too short to have a slope", () => {
    expect(slopeColors([])).toEqual([]);
  });

  it("paints a stretch between two samples further apart than the grade window in its own slope", () => {
    // A long itinerary thinned to a sample every 340 m: up a hundred meters, then down them.
    // The window centred on the summit straddles both sides and reads flat, which would paint
    // the whole climb as level ground. A stretch this long is one straight line with one slope.
    const points = [0, 100, 0].map((rise, index) => ({
      distance: index * 340,
      elevation: 1000 + rise,
      index,
      lngLat: [6, 45 + index * 0.003] as const,
    }));

    expect(slopeColors(points).map((span) => [span.label, span.from, span.to])).toEqual([
      ["steepAscent", 0, 340],
      ["steepDescent", 340, 680],
    ]);
  });

  it("reads samples closer together than the grade window over the window, not pair by pair", () => {
    // Ten meters apart on level ground, one sample two meters high: eleven degrees between it
    // and its neighbour, and no slope a walker would feel.
    const points = Array.from({ length: 41 }, (_, index) => ({
      distance: index * 10,
      elevation: index === 20 ? 1002 : 1000,
      index,
      lngLat: [6, 45 + index * 0.0001] as const,
    }));

    expect(slopeColors(points).map((span) => span.label)).toEqual(["flat"]);
  });

  it("feeds curveStops unchanged, so all three colourings share one pipeline", () => {
    const series = seriesOf(
      Array.from({ length: 12 }, (_, s) => [6, 45 + s * 0.001, 1000 + s * 60]),
    );
    const stops = curveStops(slopeColors(series.points), series.totalDistance);

    expect(stops.length).toBeGreaterThan(0);
    for (const stop of stops) {
      expect(stop.offset).toBeGreaterThanOrEqual(0);
      expect(stop.offset).toBeLessThanOrEqual(1);
    }
  });
});

describe("distanceTicks", () => {
  const metric = { length: "metric" } as const;
  const imperial = { length: "imperial" } as const;

  it("lands on a 1/2/5 step", () => {
    const ticks = distanceTicks({ from: 0, to: 100_000 }, metric);
    expect(ticks.length).toBeGreaterThan(2);
    for (const tick of ticks) {
      expect(tick.meters % 20_000).toBe(0);
    }
  });

  it("stays inside the range it was given", () => {
    const ticks = distanceTicks({ from: 30_000, to: 70_000 }, metric);
    for (const tick of ticks) {
      expect(tick.meters).toBeGreaterThanOrEqual(30_000);
      expect(tick.meters).toBeLessThanOrEqual(70_000);
    }
  });

  it("refines when the window narrows", () => {
    const wide = distanceTicks({ from: 0, to: 100_000 }, metric);
    const zoomed = distanceTicks({ from: 0, to: 10_000 }, metric);

    expect((zoomed[1]?.meters ?? 0) - (zoomed[0]?.meters ?? 0)).toBeLessThan(
      (wide[1]?.meters ?? 0) - (wide[0]?.meters ?? 0),
    );
  });

  it("answers nothing for a window with no width", () => {
    expect(distanceTicks({ from: 5, to: 5 }, metric)).toEqual([]);
  });

  // The whole reason the unit reaches this function. A lattice laid in meters gives an
  // imperial reader 0.62, 1.24, 1.86, 2.49, 3.11 miles, which a whole-number label renders
  // as 1, 1, 2, 2, 3: a scale that skips a number and repeats two others while every one
  // of its labels is individually correct. Asserted as the whole array, because the defect
  // is the sequence rather than any single stop in it.
  it("lays whole miles for an imperial reader", () => {
    const ticks = distanceTicks({ from: 0, to: 5_000 }, imperial);

    expect(ticks.map((tick) => tick.value)).toEqual([0, 1, 2, 3]);
    expect(ticks.map((tick) => tick.meters)).toEqual([0, MILE, 2 * MILE, 3 * MILE]);
    expect(ticks.every((tick) => tick.fractionDigits === 0)).toBe(true);
  });

  it("asks for a digit when the imperial step is half a mile", () => {
    const ticks = distanceTicks({ from: 0, to: 2 * MILE }, imperial);

    expect(ticks.map((tick) => tick.value)).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(ticks.every((tick) => tick.fractionDigits === 1)).toBe(true);
  });

  // The metric half of the same defect: a window this narrow steps below a kilometer, and a
  // whole-number label collapses four stops onto "0 km, 0 km, 0 km, 1 km".
  it("asks for a digit when a metric window steps below a kilometer", () => {
    const ticks = distanceTicks({ from: 0, to: 700 }, metric);

    expect(ticks.map((tick) => tick.meters)).toEqual([0, 200, 400, 600]);
    expect(ticks.map((tick) => tick.value)).toEqual([0, 0.2, 0.4, 0.6]);
    expect(ticks.every((tick) => tick.fractionDigits === 1)).toBe(true);
  });

  it("keeps an exact endpoint on the scale", () => {
    // 6 × 0.1 km is 0.6000000000000001 by repeated multiplication and 0.6 by division, and
    // the difference decides whether the stop at the end of the window is drawn at all.
    expect(distanceTicks({ from: 0, to: 600 }, metric).at(-1)?.meters).toBe(600);
  });

  // A system outside the union, which a JavaScript caller or a stale stored preference can still
  // pass, reads as metric here as in every formatter. The labels and the meters each stop carries
  // come from that one reading, so a stop in this narrow window lands on 0.06 m, the round meter
  // count a metric stop carries, rather than on 0.060000000000000005.
  it("reads a system outside its union as metric, labels and meters alike", () => {
    const range = { from: 0.0339, to: 0.079 };
    const unknownSystem = { length: untyped("nautical") };

    expect(distanceTicks(range, unknownSystem, 8)).toEqual(distanceTicks(range, metric, 8));
  });
});
