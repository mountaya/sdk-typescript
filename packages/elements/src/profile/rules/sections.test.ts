import type { Geometry, Position } from "geojson";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { WaypointPropertyFormat } from "../../icons/rules/amenities.js";
import {
  buildElevationSeries,
  cumulativeElevation,
  type ElevationSeries,
  profileLength,
  profileTotals,
} from "./elevation.js";
import {
  chainGeometry,
  dividesRoute,
  type ItineraryCharacteristics,
  type ItinerarySegmentInput,
  itinerarySegmentRows,
  resolveCharacteristics,
  resolveWaypoints,
  type WaypointPropertyFormatDetail,
} from "./sections.js";

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

const seriesOf = (coordinates: Position[]): ElevationSeries =>
  buildElevationSeries(line(coordinates));

/** Up 400 m and back down 300 m over ten steps, so both figures are non-zero. */
const OVER: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1250],
  [6, 45.003, 1400],
  [6, 45.004, 1300],
  [6, 45.005, 1150],
  [6, 45.006, 1100],
];

/**
 * The SAME itinerary as three authored legs.
 *
 * Cut so that concatenating them reproduces `OVER` exactly: each leg repeats the previous
 * leg's last position as its own first, which is how the API stores a chain and how
 * `itineraryGeometry` hands it to the profile. The repeated vertex costs no distance, because
 * the axis accumulates within a line and not between two, so the three spans tile the curve.
 *
 * A fixture built any other way would let a boundary bug pass: three legs that happened to sum
 * to the total while none of them measured its own stretch.
 */
const THREE_LEGS: readonly ItinerarySegmentInput[] = [
  { color: "#c92a2a", geojson: line(OVER.slice(0, 3)), id: "climb", name: "Climb" },
  { geojson: line(OVER.slice(2, 5)), id: "summit", name: "Summit" },
  { geojson: line(OVER.slice(4)), id: "descent", name: "Descent" },
];

describe("dividesRoute", () => {
  it("takes a name as the answer, so twenty service pins need no flags", () => {
    expect(dividesRoute({ id: "a", lngLat: [6, 45], name: "Chamonix" })).toBe(true);
    expect(dividesRoute({ id: "b", lngLat: [6, 45] })).toBe(false);
  });

  it("lets a caller override it in either direction", () => {
    expect(dividesRoute({ divides: false, id: "a", lngLat: [6, 45], name: "Näak" })).toBe(false);
    expect(dividesRoute({ divides: true, id: "b", lngLat: [6, 45] })).toBe(true);
  });
});

describe("resolveWaypoints", () => {
  it("orders by distance even when the caller lists them backwards", () => {
    const total = seriesOf(OVER).totalDistance;
    const placed = resolveWaypoints(line(OVER), [
      { distance: total * 0.8, id: "late", name: "Late" },
      { distance: total * 0.2, id: "early", name: "Early" },
    ]);

    expect(placed.map((entry) => entry.waypoint.id)).toEqual(["early", "late"]);
  });

  it("reads the authored order forward, which is what a loop's two ends need", () => {
    // A circular itinerary starts and finishes at the same place, so its first and last
    // waypoints land on the same meter and whoever draws them has to choose. The sweep chooses
    // by reading the itinerary the way a roadbook is read (each place is the next time the
    // route reaches it), which is how a loop avoids labelling `Chamonix (Finish)` at 0 km.
    const total = seriesOf(OVER).totalDistance;
    const placed = resolveWaypoints(line(OVER), [
      { distance: 0, id: "start", name: "Start" },
      { distance: 0, id: "finish", name: "Finish" },
      { distance: total, id: "finish-again", name: "Finish" },
    ]);

    expect(placed.map((entry) => entry.waypoint.id)).toEqual(["start", "finish", "finish-again"]);
  });

  it("numbers one pass per close approach, keyed so two rows never collide", () => {
    // A lollipop course passes its junction twice, and a roadbook lists it twice. Keying on
    // the id alone would give two rows the same React key and a delta measured against itself.
    // A real lollipop: a stem to the junction, a loop that genuinely leaves its radius, and
    // the stem back. An out-and-back along ONE line never leaves, so the itinerary stays within
    // range across every leg and the projection correctly reports a single pass.
    const lollipop: Position[] = [
      [6, 45.0, 1000],
      [6, 45.002, 1100],
      [6.002, 45.004, 1200],
      [5.998, 45.004, 1200],
      [6, 45.002, 1100],
      [6, 45.0, 1000],
    ];
    const placed = resolveWaypoints(line(lollipop), [
      { id: "junction", lngLat: [6, 45.002], name: "Junction" },
    ]);

    expect(placed.length).toBeGreaterThan(1);
    expect(new Set(placed.map((entry) => entry.key)).size).toBe(placed.length);
    expect(placed.map((entry) => entry.key)).toEqual(placed.map((_, index) => `junction#${index}`));
  });

  it("gives a loop's start and finish one row each, at opposite ends", () => {
    // Both waypoints sit meters apart on a closed loop, so EACH
    // projects to zero and to the total: four placements for two places, and the finish
    // labelled 0 km. Projection alone cannot separate them; the authored order can.
    const loop: Position[] = [
      [6, 45.0, 1000],
      [6, 45.004, 1200],
      [6.006, 45.004, 1150],
      [6.006, 45.0, 1050],
      [6, 45.0, 1000],
    ];
    const placed = resolveWaypoints(line(loop), [
      { id: "start", lngLat: [6, 45.0], name: "Chamonix (Start)" },
      { id: "col", lngLat: [6.006, 45.004], name: "The col" },
      { id: "finish", lngLat: [6, 45.00001], name: "Chamonix (Finish)" },
    ]);

    expect(placed.map((entry) => entry.waypoint.id)).toEqual(["start", "col", "finish"]);
    expect(placed[0]?.distance).toBe(0);
    expect(placed[2]?.distance).toBeGreaterThan(placed[1]?.distance ?? 0);
  });

  it("places a hut beside the path rather than dropping it", () => {
    // An aid station is a building in a village and the trail goes past the village: four of
    // the Tour du Mont-Blanc's seventeen sit 105 to 254 meters out. At the pass radius alone they
    // would not be "one pass or two", they would be nothing: no pin, no axis name, no row, on
    // every surface. ~0.0018 degrees of latitude is about 200 meters, past the pass radius and
    // well inside the belonging one.
    const placed = resolveWaypoints(line(OVER), [
      { id: "hut", lngLat: [6.0025, 45.002], name: "The hut" },
    ]);

    expect(placed).toHaveLength(1);
    expect(placed[0]?.distance).toBeGreaterThan(0);
  });

  it("drops a waypoint the itinerary never approaches", () => {
    expect(
      resolveWaypoints(line(OVER), [{ id: "far", lngLat: [10, 50], name: "Elsewhere" }]),
    ).toEqual([]);
  });

  it("gives a place it had to reach for exactly one row, however far the route wanders", () => {
    // Its candidates came from a two-kilometer sweep, where a second "pass" is the itinerary
    // running down the far side of a valley rather than a second visit.
    const valley: Position[] = [
      [6, 45.0, 1000],
      [6, 45.02, 1200],
      [6.004, 45.02, 1200],
      [6.004, 45.0, 1000],
    ];
    const placed = resolveWaypoints(line(valley), [
      { id: "hut", lngLat: [6.002, 45.01], name: "Mid-valley hut" },
    ]);

    expect(placed).toHaveLength(1);
  });

  it("places a stated distance exactly, with no projection", () => {
    const placed = resolveWaypoints(line(OVER), [{ distance: 1234, id: "km", name: "KM 1.2" }]);

    expect(placed).toHaveLength(1);
    expect(placed[0]?.distance).toBe(1234);
  });

  it("places nothing at a distance that is not a number", () => {
    expect(resolveWaypoints(line(OVER), [{ distance: Number.NaN, id: "km", name: "KM" }])).toEqual(
      [],
    );
  });

  it("takes two waypoints given one id as two, their keys counting that id's passes", () => {
    // A waypoint is the one at its place in the list, never the one its id names, so the second
    // neither replaces the first nor is drawn at its distance.
    const first = { distance: 1000, id: "km", name: "KM 1" };
    const second = { distance: 2000, id: "km", name: "KM 2" };
    const placed = resolveWaypoints(line(OVER), [first, second]);

    expect(placed.map(({ distance, key, waypoint }) => [key, distance, waypoint])).toEqual([
      ["km#0", 1000, first],
      ["km#1", 2000, second],
    ]);
  });

  it("places two coordinates given one id each where it stands", () => {
    const total = seriesOf(OVER).totalDistance;
    const placed = resolveWaypoints(line(OVER), [
      { id: "pin", lngLat: [6, 45.0], name: "Bottom" },
      { id: "pin", lngLat: [6, 45.006], name: "Top" },
    ]);

    expect(placed.map((entry) => [entry.key, entry.waypoint.name])).toEqual([
      ["pin#0", "Bottom"],
      ["pin#1", "Top"],
    ]);
    expect(placed[0]?.distance).toBe(0);
    expect(placed[1]?.distance).toBeCloseTo(total, 6);
  });

  /**
   * North up one side of a valley, across its head, and south down the other side.
   *
   * The aid station stands 150 m off the second side. The first side passes 1.9 km from it,
   * inside the belonging radius, then the route leaves that radius over the head of the valley
   * and comes back within it on the way down.
   */
  const UP_AND_DOWN: Position[] = [
    [6.006, 45.0, 1000],
    [6.006, 45.1, 1800],
    [6.0319, 45.1, 1800],
    [6.0319, 45.0, 1000],
  ];
  const AID_STATION = [6.03, 45.05] as const;
  const SECOND_SIDE_AT =
    profileLength(line(UP_AND_DOWN.slice(0, 3))) +
    profileLength(
      line([
        [6.0319, 45.1],
        [6.0319, 45.05],
      ]),
    );

  it("places a place with no close pass at its nearest approach, not the first wide one", () => {
    const placed = resolveWaypoints(line(UP_AND_DOWN), [
      { id: "aid", lngLat: AID_STATION, name: "Aid station" },
    ]);

    expect(placed).toHaveLength(1);
    expect(placed[0]?.distance).toBeCloseTo(SECOND_SIDE_AT, 0);
  });

  it("keeps a place at its nearest approach when a place listed before it stands further on", () => {
    // The sweep reads the places in the order listed and never places one before the last. A
    // place with one sensible position keeps it all the same, whatever stands before it in
    // the list: it has no later pass to take.
    const placed = resolveWaypoints(line(UP_AND_DOWN), [
      { distance: SECOND_SIDE_AT + 2000, id: "later", name: "Further down" },
      { id: "aid", lngLat: AID_STATION, name: "Aid station" },
    ]);

    expect(placed.map((entry) => entry.waypoint.id)).toEqual(["aid", "later"]);
    expect(placed[0]?.distance).toBeCloseTo(SECOND_SIDE_AT, 0);
  });
});

describe("a custom field's format", () => {
  it("is the one vocabulary the field picker lists", () => {
    // Declared once. A format added to the list a picker walks is a format a row can state.
    expectTypeOf<WaypointPropertyFormatDetail>().toEqualTypeOf<WaypointPropertyFormat>();
  });
});
describe("chainGeometry", () => {
  it("walks the chain into the same curve the whole itinerary draws", () => {
    // The point of the derivation: a caller holding legs gets the line those legs describe,
    // measured identically to the one geometry the itinerary would have handed over.
    const composed = chainGeometry(THREE_LEGS);

    expect(profileLength(composed)).toBeCloseTo(profileLength(line(OVER)), 6);
    expect(buildElevationSeries(composed).points.at(-1)?.elevation).toBe(1100);
  });

  it("keeps the chain's order, because the axis is the legs head-to-tail", () => {
    // Reversing the legs reverses the curve. A derivation that sorted or de-duplicated would
    // pass the length assertion above and still draw a route nobody rides.
    const reversed = chainGeometry([...THREE_LEGS].reverse());

    expect(buildElevationSeries(chainGeometry(THREE_LEGS)).points[0]?.elevation).toBe(1000);
    expect(buildElevationSeries(reversed).points[0]?.elevation).toBe(1300);
  });

  it("unwraps a leg stated as a feature", () => {
    // `ItinerarySegmentInput.geojson` is a ProfileInput, and a track parsed from GPX is
    // usually a Feature. Rejecting one would make the caller unwrap what the series accepts.
    const wrapped = chainGeometry([
      { geojson: { geometry: line(OVER), properties: null, type: "Feature" }, id: "gpx" },
    ]);

    expect(profileLength(wrapped)).toBeCloseTo(profileLength(line(OVER)), 6);
  });

  it("answers null for a chain that carries no geometry", () => {
    // An empty collection reads as a zero-length itinerary. Null is the empty state a
    // missing itinerary already renders.
    expect(chainGeometry([])).toBeNull();
    expect(chainGeometry([{ geojson: null, id: "planned", name: "Not drawn yet" }])).toBeNull();
  });
});

describe("itinerarySegmentRows", () => {
  it("makes the last row's cumulative ascent equal the itinerary's own", () => {
    // THE property. One continuous hysteresis walk is the only way a table and the chart above
    // it state the same climb, and nothing else compares the two.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);

    expect(rows.at(-1)?.metrics.ascent).toBeCloseTo(profileTotals(series).ascent ?? 0, 6);
    expect(rows.at(-1)?.metrics.descent).toBeCloseTo(profileTotals(series).descent ?? 0, 6);
  });

  it("makes the legs sum to the itinerary", () => {
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);

    const climbed = rows.reduce((sum, row) => sum + (row.metrics.sectionAscent ?? 0), 0);
    expect(climbed).toBeCloseTo(profileTotals(series).ascent ?? 0, 6);
  });

  it("tiles the axis: every leg starts where the last one ended, and the chain covers it", () => {
    // The guarantee a projection could not make. Rows cut at waypoints would overlap on a loop,
    // because two places resolve to the same meter; concatenated legs cannot.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);

    expect(rows[0]?.from).toBe(0);
    for (let index = 1; index < rows.length; index += 1) {
      expect(rows[index]?.from).toBe(rows[index - 1]?.to);
    }

    expect(rows.at(-1)?.to).toBeCloseTo(series.totalDistance, 6);
  });

  it("gives each leg the span of its OWN geometry", () => {
    // The whole reason a segment beats a projected place: the boundary is measured, not found.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);

    for (const [index, row] of rows.entries()) {
      expect(row.to - row.from).toBeCloseTo(profileLength(THREE_LEGS[index]?.geojson), 6);
    }
  });

  it("runs the first leg from the start, so its delta is its cumulative", () => {
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);

    expect(rows[0]?.metrics.sectionDistance).toBeCloseTo(rows[0]?.metrics.distance ?? -1, 6);
  });

  it("states the server's figure over the derived one, field by field", () => {
    const series = seriesOf(OVER);
    const derived = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);
    const stated = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { ...(THREE_LEGS[0] as ItinerarySegmentInput), metrics: { sectionAscent: 999 } },
      ...THREE_LEGS.slice(1),
    ]);

    expect(stated[0]?.metrics.sectionAscent).toBe(999);
    expect(stated[0]?.metrics.sectionDescent).toBe(derived[0]?.metrics.sectionDescent);
    expect(stated[0]?.metrics.altitudeMax).toBe(derived[0]?.metrics.altitudeMax);
  });

  it("makes the cumulative column the sum of the deltas printed beside it", () => {
    // The failure a real itinerary shows and a geometry-only test misses: server-stored distances
    // routinely exceed what a simplified geometry measures, so a running total carrying the
    // GEOMETRY's answer while the row prints the SERVER's makes two columns of one table
    // contradict each other. On one demo itinerary the total read 142.7 km while its own five
    // legs summed to 174.9 km.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(
      series,
      cumulativeElevation(series.points),
      THREE_LEGS.map((leg, index) => ({
        ...leg,
        metrics: { sectionAscent: 100 * (index + 1), sectionDistance: 1000 * (index + 1) },
      })),
    );

    expect(rows.map((row) => row.metrics.distance)).toEqual([1000, 3000, 6000]);
    expect(rows.map((row) => row.metrics.ascent)).toEqual([100, 300, 600]);
    expect(rows.at(-1)?.metrics.distance).toBe(
      rows.reduce((sum, row) => sum + (row.metrics.sectionDistance ?? 0), 0),
    );
  });

  it("keeps a 2D itinerary's absent climb absent, rather than summing it to zero", () => {
    const flat = seriesOf([
      [6, 45.0],
      [6, 45.002],
      [6, 45.004],
    ]);
    const rows = itinerarySegmentRows(flat, cumulativeElevation(flat.points), [
      {
        geojson: line([
          [6, 45.0],
          [6, 45.002],
        ]),
        id: "a",
        name: "A",
      },
      {
        geojson: line([
          [6, 45.002],
          [6, 45.004],
        ]),
        id: "b",
        name: "B",
      },
    ]);

    expect(rows.map((row) => row.metrics.ascent)).toEqual([null, null]);
    expect(rows.at(-1)?.metrics.distance).toBeGreaterThan(0);
  });

  it("resets the running total from a stated cumulative", () => {
    // Otherwise the row after an official figure drifts straight back to the derived one, and a
    // table states an authoritative number followed by a contradiction of it.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { ...(THREE_LEGS[0] as ItinerarySegmentInput), metrics: { ascent: 5000 } },
      ...THREE_LEGS.slice(1),
    ]);

    expect(rows[0]?.metrics.ascent).toBe(5000);
    expect(rows[1]?.metrics.ascent).toBeGreaterThan(5000);
  });

  it("never lets an override move the drawing inputs", () => {
    // `from`/`to` place the sparkline's highlight. An official leg length must not slide it off
    // the curve it is drawn over.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { ...(THREE_LEGS[0] as ItinerarySegmentInput), metrics: { distance: 1, sectionDistance: 1 } },
      ...THREE_LEGS.slice(1),
    ]);

    expect(rows[0]?.from).toBe(0);
    expect(rows[0]?.to).toBeCloseTo(profileLength(THREE_LEGS[0]?.geojson), 6);
  });

  it("states a duration and a difficulty only when given them", () => {
    // Neither has a derived counterpart: a duration is a speed decision and a difficulty needs
    // a taxonomy this entry point does not carry.
    const series = seriesOf(OVER);
    const [bare] = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);
    const [told] = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { ...(THREE_LEGS[0] as ItinerarySegmentInput), metrics: { difficulty: "T3", duration: 900 } },
    ]);

    expect(bare?.metrics.duration).toBeNull();
    expect(bare?.metrics.difficulty).toBeNull();
    expect(told?.metrics.duration).toBe(900);
    expect(told?.metrics.difficulty).toBe("T3");
  });

  it("derives the altitude band a leg crosses, rather than one elevation at its end", () => {
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);
    const summit = rows.reduce(
      (highest, row) => Math.max(highest, row.metrics.altitudeMax ?? 0),
      0,
    );

    expect(summit).toBe(1400);
    for (const row of rows) {
      expect(row.metrics.altitudeMin ?? 0).toBeLessThanOrEqual(row.metrics.altitudeMax ?? 0);
    }
  });

  it("carries the leg's own name, colour and id, and numbers the rows from zero", () => {
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), THREE_LEGS);

    expect(rows.map((row) => row.name)).toEqual(["Climb", "Summit", "Descent"]);
    expect(rows.map((row) => row.id)).toEqual(["climb", "summit", "descent"]);
    expect(rows.map((row) => row.key)).toEqual(["climb", "summit", "descent"]);
    expect(rows[0]?.color).toBe("#c92a2a");
    expect(rows.map((row) => row.index)).toEqual([0, 1, 2]);
  });

  it("gives a leg with no geometry no span, and still states what it was told", () => {
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { id: "planned", metrics: { sectionDistance: 4200 }, name: "Planned" },
    ]);

    expect(rows[0]?.from).toBe(0);
    expect(rows[0]?.to).toBe(0);
    expect(rows[0]?.metrics.sectionDistance).toBe(4200);
  });

  it("states no figure of its own for a leg with no geometry", () => {
    // A planned leg after a drawn one. It has no length to measure, so a derived `0 m` of
    // distance and climb is a number a reader would believe, and the altitude of the vertex
    // that happens to stand where the leg before it ended is not this leg's.
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { geojson: line(OVER), id: "drawn", name: "Drawn" },
      { id: "planned", name: "Planned" },
    ]);
    const planned = rows[1]?.metrics;

    expect(rows[1]?.from).toBe(rows[1]?.to);
    expect(planned?.sectionDistance).toBeNull();
    expect(planned?.sectionAscent).toBeNull();
    expect(planned?.sectionDescent).toBeNull();
    expect(planned?.altitudeMin).toBeNull();
    expect(planned?.altitudeMax).toBeNull();
    // The running totals are the chain's so far, which the drawn leg set.
    expect(planned?.distance).toBe(rows[0]?.metrics.distance);
    expect(planned?.ascent).toBe(rows[0]?.metrics.ascent);
  });

  it("keeps a leg with no geometry out of the running totals, and carries what it states", () => {
    const series = seriesOf(OVER);
    const rows = itinerarySegmentRows(series, cumulativeElevation(series.points), [
      { geojson: line(OVER), id: "drawn", name: "Drawn" },
      { id: "planned", metrics: { sectionAscent: 300, sectionDistance: 4200 }, name: "Planned" },
    ]);

    expect(rows[1]?.metrics.sectionDistance).toBe(4200);
    expect(rows[1]?.metrics.distance).toBeCloseTo((rows[0]?.metrics.distance ?? 0) + 4200, 6);
    expect(rows[1]?.metrics.ascent).toBeCloseTo((rows[0]?.metrics.ascent ?? 0) + 300, 6);
    expect(rows[1]?.metrics.sectionDescent).toBeNull();
    expect(rows[1]?.metrics.descent).toBe(rows[0]?.metrics.descent);
  });

  it("draws nothing from an empty chain", () => {
    const series = seriesOf(OVER);

    expect(itinerarySegmentRows(series, cumulativeElevation(series.points), [])).toEqual([]);
  });
});

describe("resolveCharacteristics", () => {
  const series = seriesOf(OVER);
  const derived = profileTotals(series);

  it("maps the three names that were spelled twice", () => {
    // elevationMin is altitudeMin, gradeMax is slopeMax. Stated once here so nothing else in
    // the package has to know that the two vocabularies differ.
    const resolved = resolveCharacteristics(derived, undefined);

    expect(resolved.altitudeMin).toBe(derived.elevationMin);
    expect(resolved.altitudeMax).toBe(derived.elevationMax);
    expect(resolved.slopeMax).toBe(derived.gradeMax);
  });

  it("lets a stated figure win and leaves the rest derived", () => {
    const stated: ItineraryCharacteristics = { ascent: 9700 };
    const resolved = resolveCharacteristics(derived, stated);

    expect(resolved.ascent).toBe(9700);
    expect(resolved.descent).toBe(derived.descent);
    expect(resolved.distance).toBe(derived.distance);
  });

  it("leaves the three quantities no geometry can answer absent unless stated", () => {
    expect(resolveCharacteristics(derived, undefined).duration).toBeNull();
    expect(resolveCharacteristics(derived, undefined).slopeMin).toBeNull();
    expect(resolveCharacteristics(derived, undefined).trailDifficultyMax).toBeNull();

    const stated = resolveCharacteristics(derived, {
      duration: 163_800,
      slopeMin: -18.4,
      trailDifficultyMax: "t4",
    });
    expect(stated.duration).toBe(163_800);
    expect(stated.slopeMin).toBe(-18.4);
    expect(stated.trailDifficultyMax).toBe("t4");
  });
});
