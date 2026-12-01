import type { Geometry, Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { buildElevationSeries, cumulativeElevation, profileTotals } from "./elevation.js";
import { itineraryWaypointRows, type Waypoint } from "./sections.js";

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** Up 400 m, then down 300 m, so both running figures are non-zero and differ. */
const route = line([
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
  [6, 45.004, 1300],
  [6, 45.005, 1150],
  [6, 45.006, 1100],
]);

const series = buildElevationSeries(route);
const cumulative = cumulativeElevation(series.points);

const rowsFor = (waypoints: readonly Waypoint[]) =>
  itineraryWaypointRows(route, series, cumulative, waypoints);

describe("itineraryWaypointRows", () => {
  test("makes one row per place, in placed order", () => {
    const rows = rowsFor([
      { distance: 500, id: "col", name: "Col" },
      { distance: 200, id: "hut", name: "Hut" },
    ]);

    // Placed order, not the order the caller listed them in: a table's rows run along the
    // itinerary, and a caller listing places by name would otherwise get a table that jumps.
    expect(rows.map((row) => row.name)).toEqual(["Hut", "Col"]);
    expect(rows.map((row) => row.index)).toEqual([0, 1]);
  });

  test("the last row's running ascent equals the itinerary's own", () => {
    // The headline property, and the reason both row builders read `rangeTotals` off ONE
    // cumulative scan rather than measuring each stretch alone. Summing independently-measured
    // stretches over-reports, because a hysteresis walk restarted at every boundary counts the
    // noise either side of it twice.
    const rows = rowsFor([
      { distance: 150, id: "a", name: "A" },
      { distance: 400, id: "b", name: "B" },
      { distance: series.totalDistance, id: "c", name: "C" },
    ]);

    const totals = profileTotals(series);
    const last = rows.at(-1);

    expect(last?.metrics.ascent).toBe(totals.ascent);
    expect(last?.metrics.descent).toBe(totals.descent);
    expect(last?.metrics.distance).toBeCloseTo(series.totalDistance, 6);
  });

  test("the reaching stretch starts where the previous row ended, and the first at zero", () => {
    const rows = rowsFor([
      { distance: 200, id: "a", name: "A" },
      { distance: 500, id: "b", name: "B" },
    ]);

    expect(rows[0]?.from).toBe(0);
    expect(rows[0]?.to).toBeCloseTo(200, 6);
    expect(rows[1]?.from).toBeCloseTo(200, 6);
    expect(rows[1]?.to).toBeCloseTo(500, 6);
    expect(rows[1]?.metrics.sectionDistance).toBeCloseTo(300, 6);
  });

  test("states one altitude at the place, not a band over the stretch", () => {
    // A place is a point. "How high is the refuge" has one answer, where a segment row's
    // min/max pair answers a different question about the leg that reaches it.
    const rows = rowsFor([{ distance: 300, id: "a", name: "A" }]);
    const metrics = rows[0]?.metrics;

    expect(metrics?.altitude).toBeGreaterThan(1000);
    expect(metrics).not.toHaveProperty("altitudeMin");
  });

  test("gives a loop's two passes two rows, by pass rather than by radius", () => {
    // `resolveWaypoints` keys a placement `${id}#${pass}`, so a place the itinerary doubles
    // back past yields two rows with no proximity threshold to tune, which is what would put a
    // loop's start and finish at the same meter.
    const loop = line([
      [6, 45.0, 1000],
      [6, 45.002, 1200],
      [6, 45.004, 1000],
      [6, 45.002, 1200],
      [6, 45.0, 1000],
    ]);
    const loopSeries = buildElevationSeries(loop);

    const rows = itineraryWaypointRows(loop, loopSeries, cumulativeElevation(loopSeries.points), [
      { id: "start", lngLat: [6, 45.0], name: "Chamonix" },
    ]);

    expect(rows.length).toBeGreaterThanOrEqual(2);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    expect(new Set(rows.map((row) => row.id))).toEqual(new Set(["start"]));
  });

  test("carries the place's own enrichment onto the row", () => {
    const rows = rowsFor([
      {
        details: { amenities: ["water"], timing: { stopDuration: 5400 } },
        distance: 200,
        id: "a",
        name: "A",
      },
    ]);

    expect(rows[0]?.details?.amenities).toEqual(["water"]);
    expect(rows[0]?.details?.timing?.stopDuration).toBe(5400);
  });

  test("includes a place that does not divide the itinerary", () => {
    // A table whose rows ARE the places has no second class of place to hide. `dividesRoute`
    // answers which of them cut the SEGMENT chain, which is a different question.
    const rows = rowsFor([
      { distance: 200, divides: false, id: "service", name: "Water point" },
      { distance: 400, id: "unnamed" },
    ]);

    expect(rows).toHaveLength(2);
  });

  test("answers with no rows for an itinerary that has no places", () => {
    expect(rowsFor([])).toEqual([]);
  });

  test("reads a place's altitude on the curve between two samples, not off the nearer one", () => {
    // 300 m along stands between the samples at 1,250 m and 1,400 m of altitude, nearer the
    // second. The curve between them is a straight line, and the place stands on it.
    const [, , before, after] = series.points;
    const rows = rowsFor([{ distance: 300, id: "a", name: "A" }]);
    const ratio =
      (300 - (before?.distance ?? 0)) / ((after?.distance ?? 0) - (before?.distance ?? 0));

    expect(rows[0]?.metrics.altitude).toBeCloseTo(1250 + 150 * ratio, 6);
    expect(rows[0]?.metrics.altitude).not.toBe(1400);
  });
});

describe("the figures a waypoint states", () => {
  test("reach its row, field by field, over the derived ones", () => {
    // An official climb for the section that ends at the col, and nothing else stated.
    const derived = rowsFor([{ distance: 300, id: "col", name: "Col" }])[0]?.metrics;
    const stated = rowsFor([
      { distance: 300, id: "col", metrics: { sectionAscent: 595 }, name: "Col" },
    ])[0]?.metrics;

    expect(stated?.sectionAscent).toBe(595);
    expect(stated?.ascent).toBe(595);
    expect(stated?.sectionDistance).toBe(derived?.sectionDistance);
    expect(stated?.sectionDescent).toBe(derived?.sectionDescent);
    expect(stated?.distance).toBe(derived?.distance);
    expect(stated?.altitude).toBe(derived?.altitude);
  });

  test("carry into the running totals of the rows after it", () => {
    const places: readonly Waypoint[] = [
      { distance: 150, id: "a", name: "A" },
      { distance: 300, id: "b", name: "B" },
      { distance: 500, id: "c", name: "C" },
    ];
    const derived = rowsFor(places);
    const rows = rowsFor([
      places[0] ?? { distance: 0, id: "a" },
      {
        distance: 300,
        id: "b",
        metrics: { sectionAscent: 595, sectionDescent: 12, sectionDistance: 4200 },
        name: "B",
      },
      places[2] ?? { distance: 0, id: "c" },
    ]);

    // The row before the stated one reads the scan, digit for digit.
    expect(rows[0]?.metrics).toEqual(derived[0]?.metrics);

    expect(rows[1]?.metrics.distance).toBeCloseTo((derived[0]?.metrics.distance ?? 0) + 4200, 6);
    expect(rows[1]?.metrics.ascent).toBeCloseTo((derived[0]?.metrics.ascent ?? 0) + 595, 6);
    expect(rows[1]?.metrics.descent).toBeCloseTo((derived[0]?.metrics.descent ?? 0) + 12, 6);

    // The row after it adds its own derived stretch to the stated totals: a cumulative column
    // is the sum of the sections printed beside it.
    expect(rows[2]?.metrics.sectionAscent).toBe(derived[2]?.metrics.sectionAscent);
    expect(rows[2]?.metrics.ascent).toBeCloseTo(
      (rows[1]?.metrics.ascent ?? 0) + (derived[2]?.metrics.sectionAscent ?? 0),
      6,
    );
    expect(rows[2]?.metrics.distance).toBeCloseTo(
      (rows[1]?.metrics.distance ?? 0) + (derived[2]?.metrics.sectionDistance ?? 0),
      6,
    );
    // Where the row is drawn never moves: a stated figure is what a cell prints.
    expect(rows.map((row) => [row.from, row.to])).toEqual(derived.map((row) => [row.from, row.to]));
  });

  test("reset the running totals from a stated cumulative", () => {
    const rows = rowsFor([
      { distance: 150, id: "a", metrics: { ascent: 1000, distance: 10_000 }, name: "A" },
      { distance: 300, id: "b", name: "B" },
    ]);
    const derived = rowsFor([
      { distance: 150, id: "a", name: "A" },
      { distance: 300, id: "b", name: "B" },
    ]);

    expect(rows[0]?.metrics.ascent).toBe(1000);
    expect(rows[0]?.metrics.distance).toBe(10_000);
    expect(rows[1]?.metrics.ascent).toBeCloseTo(1000 + (derived[1]?.metrics.sectionAscent ?? 0), 6);
    expect(rows[1]?.metrics.distance).toBeCloseTo(
      10_000 + (derived[1]?.metrics.sectionDistance ?? 0),
      6,
    );
  });

  test("are ignored on a place that does not divide the itinerary", () => {
    const stated = rowsFor([{ distance: 300, id: "pin", metrics: { sectionAscent: 595 } }]);
    const derived = rowsFor([{ distance: 300, id: "pin" }]);

    expect(stated[0]?.metrics).toEqual(derived[0]?.metrics);
  });

  test("leave the row as the scan reads it where a figure has no cell on a place's row", () => {
    // A place has one altitude and neither a duration nor a grade of its own.
    const stated = rowsFor([
      {
        distance: 300,
        id: "col",
        metrics: { altitudeMax: 9000, difficulty: "T4", duration: 3600 },
        name: "Col",
      },
    ]);
    const derived = rowsFor([{ distance: 300, id: "col", name: "Col" }]);

    expect(stated[0]?.metrics).toEqual(derived[0]?.metrics);
  });
});

describe("the figures of a place the route passes twice", () => {
  /** Out along a line and back beside it, so a place on the way out is passed again. */
  const outAndBack = line([
    [6, 45, 1000],
    [6.01, 45, 1100],
    [6.02, 45, 1200],
    [6.03, 45, 1300],
    [6.02, 45.0001, 1200],
    [6.01, 45.0001, 1100],
    [6, 45.0001, 1000],
  ]);
  const outAndBackSeries = buildElevationSeries(outAndBack);
  const outAndBackRows = (waypoints: readonly Waypoint[]) =>
    itineraryWaypointRows(
      outAndBack,
      outAndBackSeries,
      cumulativeElevation(outAndBackSeries.points),
      waypoints,
    );

  /** The hut stands between the two lines, the top at the turn, the end where the route began. */
  const places = (
    stated: Partial<Record<"end" | "hut", NonNullable<Waypoint["metrics"]>>>,
  ): readonly Waypoint[] => [
    {
      id: "hut",
      lngLat: [6.01, 45.00005],
      name: "Hut",
      ...(stated.hut === undefined ? {} : { metrics: stated.hut }),
    },
    { id: "top", lngLat: [6.03, 45], name: "Top" },
    {
      id: "end",
      lngLat: [6, 45.0001],
      name: "End",
      ...(stated.end === undefined ? {} : { metrics: stated.end }),
    },
  ];

  test("are stated on one row, and the later pass follows the totals", () => {
    const rows = outAndBackRows(places({ hut: { distance: 800 } }));
    const distances = rows.map((row) => row.metrics.distance);

    expect(rows.map((row) => row.key)).toEqual(["end#0", "hut#0", "top#0", "hut#1", "end#1"]);
    expect(distances[1]).toBe(800);
    // The second pass adds its own stretch to the row before it: a running column never runs
    // backwards, and the official figure is the first pass's alone.
    expect(distances[3]).toBeCloseTo(
      (distances[2] ?? 0) + (rows[3]?.metrics.sectionDistance ?? 0),
      6,
    );
    expect(distances[3]).not.toBe(800);
    for (let index = 1; index < distances.length; index += 1) {
      expect(distances[index]).toBeGreaterThanOrEqual(distances[index - 1] ?? 0);
    }
  });

  test("are stated on the pass the authored order gives the place, not on the first the route makes", () => {
    // The end is listed last, so its own pass is the finish. The start it shares a place with is
    // a pass no waypoint claimed, and an official total printed there would read as the first
    // row's distance.
    const derived = outAndBackRows(places({}));
    const rows = outAndBackRows(places({ end: { distance: 4700 } }));

    expect(rows.map((row) => row.key)).toEqual(["end#0", "hut#0", "top#0", "hut#1", "end#1"]);
    expect(rows[0]?.metrics).toEqual(derived[0]?.metrics);
    expect(rows[0]?.metrics.distance).toBe(0);
    expect(rows[4]?.metrics.distance).toBe(4700);
    // Every row before the stated one reads the scan, digit for digit.
    expect(rows.slice(0, 4).map((row) => row.metrics)).toEqual(
      derived.slice(0, 4).map((row) => row.metrics),
    );
  });
});
