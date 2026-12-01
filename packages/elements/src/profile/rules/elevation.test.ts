import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import * as profileEntry from "../index.js";
import {
  activePointAt,
  buildElevationSeries,
  clampRange,
  cumulativeElevation,
  downsampleElevation,
  type ElevationPoint,
  type ElevationSeries,
  elevationAt,
  GRADE_WINDOW_METERS,
  gradeAt,
  haversineMeters,
  lineBetween,
  MIN_RANGE_SPAN_METERS,
  nearestPointIndexAt,
  type ProfileInput,
  profileLength,
  profileLines,
  profileTotals,
  projectMarkers,
  rangeTotals,
} from "./elevation.js";

/**
 * Meters in one degree of latitude, at the Earth radius haversineMeters uses.
 *
 * Every fixture below moves along a meridian, so a distance is the degree delta times this
 * and the expected values are arithmetic rather than copied from a previous run.
 */
const METERS_PER_LAT_DEGREE = (6371000 * Math.PI) / 180;

const line = (coordinates: Position[]): Geometry => ({ coordinates, type: "LineString" });

/** A climb due north: five vertices 0.001° apart, rising 100 m each step. */
const CLIMB: Position[] = [
  [6, 45.0, 1000],
  [6, 45.001, 1100],
  [6, 45.002, 1200],
  [6, 45.003, 1300],
  [6, 45.004, 1400],
];

const STEP_METERS = 0.001 * METERS_PER_LAT_DEGREE;

/**
 * A series stated sample by sample, as `[distance, elevation]` pairs due north along a meridian.
 *
 * For the rules that read a curve at a distance: the spacing between two samples is the input
 * under test, and a walked line cannot state it to the meter.
 */
const seriesOf = (samples: readonly (readonly [number, number])[]): ElevationSeries => {
  const elevations = samples.map(([, elevation]) => elevation);

  return {
    hasElevation: samples.length > 0,
    maxElevation: samples.length > 0 ? Math.max(...elevations) : null,
    minElevation: samples.length > 0 ? Math.min(...elevations) : null,
    points: samples.map(([distance, elevation], index) => ({
      distance,
      elevation,
      index,
      lngLat: [6, 45 + distance / METERS_PER_LAT_DEGREE],
    })),
    totalDistance: samples.at(-1)?.[0] ?? 0,
  };
};

/** The angle of a rise over a run, in degrees. */
const degreesOf = (rise: number, run: number): number => (Math.atan(rise / run) * 180) / Math.PI;

describe("reading an itinerary out of GeoJSON", () => {
  it("accepts a bare LineString, a Feature and a FeatureCollection alike", () => {
    const geometry = line(CLIMB);
    const feature: Feature = { geometry, properties: null, type: "Feature" };
    const collection: FeatureCollection = { features: [feature], type: "FeatureCollection" };

    const fromGeometry = buildElevationSeries(geometry);
    expect(buildElevationSeries(feature).points).toEqual(fromGeometry.points);
    expect(buildElevationSeries(collection).points).toEqual(fromGeometry.points);
  });

  it("unwraps a GeometryCollection at any depth", () => {
    const nested: Geometry = {
      geometries: [{ geometries: [line(CLIMB)], type: "GeometryCollection" }],
      type: "GeometryCollection",
    };

    expect(buildElevationSeries(nested).points).toHaveLength(CLIMB.length);
  });

  it("expands a MultiLineString rather than dropping it", () => {
    // The one place this diverges from extractLineStrings, and the reason it exists: most
    // GPX-to-GeoJSON converters emit a MultiLineString for a multi-track file, so dropping
    // it would profile a real itinerary as blank.
    const multi: Geometry = {
      coordinates: [CLIMB.slice(0, 3), CLIMB.slice(3)],
      type: "MultiLineString",
    };

    expect(profileLines(multi)).toHaveLength(2);
    expect(buildElevationSeries(multi).points).toHaveLength(CLIMB.length);
  });

  it("ignores the MultiPoint of vias beside a routed line", () => {
    // What lets a directions segment profile correctly without being unwrapped first.
    const segment: Geometry = {
      geometries: [line(CLIMB), { coordinates: [[6, 45.002]], type: "MultiPoint" }],
      type: "GeometryCollection",
    };

    expect(buildElevationSeries(segment).points).toHaveLength(CLIMB.length);
  });

  it("returns an empty series for null", () => {
    const series = buildElevationSeries(null);

    expect(series.points).toEqual([]);
    expect(series.hasElevation).toBe(false);
    expect(series.totalDistance).toBe(0);
  });
});

describe("profileLength", () => {
  it("answers exactly what the series walked, for every shape the series accepts", () => {
    // The anti-drift gate, and the only thing standing between these two walks and a silent
    // divergence. A segment's span on the axis is measured with `profileLength` while the axis
    // itself is measured by `buildElevationSeries`; the day they disagree, every sparkline
    // highlight slides off the curve it is drawn over and no other test notices.
    const shapes: (Geometry | Feature | FeatureCollection)[] = [
      line(CLIMB),
      { coordinates: [CLIMB, CLIMB], type: "MultiLineString" },
      { geometries: [line(CLIMB), line(CLIMB)], type: "GeometryCollection" },
      { geometry: line(CLIMB), properties: {}, type: "Feature" },
      {
        features: [{ geometry: line(CLIMB), properties: {}, type: "Feature" }],
        type: "FeatureCollection",
      },
      // A 2D itinerary still has a length, and the series still counts it.
      line([
        [6, 45.0],
        [6, 45.002],
      ]),
    ];

    for (const shape of shapes) {
      expect(profileLength(shape), JSON.stringify(shape).slice(0, 40)).toBeCloseTo(
        buildElevationSeries(shape).totalDistance,
        9,
      );
    }
  });

  it("costs nothing to jump between two lines, which is what makes a chain one curve", () => {
    // Two legs far apart measure as their own lengths and not the gap, which is the rule an
    // itinerary stored as twelve segments depends on.
    const apart: Geometry = {
      coordinates: [
        CLIMB,
        [
          [7, 46.0, 1000],
          [7, 46.001, 1100],
        ],
      ],
      type: "MultiLineString",
    };

    expect(profileLength(apart)).toBeCloseTo(profileLength(line(CLIMB)) + STEP_METERS, 6);
  });

  it("measures nothing it was given nothing to measure", () => {
    expect(profileLength(null)).toBe(0);
    expect(profileLength(undefined)).toBe(0);
    expect(profileLength({ coordinates: [6, 45], type: "Point" })).toBe(0);
  });
});

describe("the distance axis", () => {
  it("accumulates along the ground", () => {
    const series = buildElevationSeries(line(CLIMB));

    expect(series.totalDistance).toBeCloseTo(4 * STEP_METERS, 3);
    expect(series.points.at(-1)?.distance).toBeCloseTo(4 * STEP_METERS, 3);
  });

  it("charges nothing for the jump between two lines", () => {
    // Two segments of one itinerary are a seam in the storage, not ground anyone covers.
    const split: Geometry = {
      geometries: [
        line(CLIMB.slice(0, 3)),
        line([
          [7, 46.0, 1300],
          [7, 46.001, 1400],
        ]),
      ],
      type: "GeometryCollection",
    };

    const series = buildElevationSeries(split);

    expect(series.totalDistance).toBeCloseTo(3 * STEP_METERS, 3);
  });

  it("measures a fully 2D itinerary even though it has no curve to draw", () => {
    // The empty state still states a distance, so a caller keeps its layout instead of
    // collapsing the whole panel.
    const flat = line([
      [6, 45.0],
      [6, 45.001],
      [6, 45.002],
    ]);

    const series = buildElevationSeries(flat);

    expect(series.hasElevation).toBe(false);
    expect(series.points).toEqual([]);
    expect(series.totalDistance).toBeCloseTo(2 * STEP_METERS, 3);
    expect(series.minElevation).toBeNull();
  });

  it("bridges a hole in the elevation data instead of breaking the line", () => {
    const holed = line([
      [6, 45.0, 1000],
      [6, 45.001],
      [6, 45.002, 1200],
    ]);

    const series = buildElevationSeries(holed);

    expect(series.points).toHaveLength(2);
    expect(series.points.every((point) => Number.isFinite(point.elevation))).toBe(true);
    // The skipped vertex still advanced the distance, so the two survivors are two steps
    // apart rather than one.
    expect(series.points.at(-1)?.distance).toBeCloseTo(2 * STEP_METERS, 3);
  });

  it("skips a vertex whose elevation is not a number", () => {
    const broken = line([
      [6, 45.0, 1000],
      [6, 45.001, Number.NaN],
      [6, 45.002, 1200],
    ]);

    expect(buildElevationSeries(broken).points).toHaveLength(2);
  });
});

describe("a vertex that names no place", () => {
  /** The second vertex states no longitude; the others stand a hundredth of a degree apart. */
  const unplaced = line([
    [6, 45, 1000],
    [Number.NaN, 45, 1010],
    [6.02, 45, 1020],
    [6.03, 45, 1030],
  ]);
  const whole = haversineMeters([6, 45], [6.03, 45]);

  it("is measured across by the series, which reads no sample off it", () => {
    const series = buildElevationSeries(unplaced);

    // Read on, the one vertex turns every later distance, and the total, into NaN.
    expect(series.points.map((point) => point.elevation)).toEqual([1000, 1020, 1030]);
    expect(series.points.map((point) => point.distance)).toEqual([
      0,
      expect.closeTo(haversineMeters([6, 45], [6.02, 45]), 6),
      expect.closeTo(whole, 3),
    ]);
    expect(series.totalDistance).toBeCloseTo(whole, 3);
  });

  it("is measured across by profileLength, which answers what the series walked", () => {
    expect(profileLength(unplaced)).toBe(buildElevationSeries(unplaced).totalDistance);
    expect(profileLength(unplaced)).toBeCloseTo(whole, 3);
  });

  it("is measured across by a marker's projection, which stands where the series does", () => {
    const projected = projectMarkers(unplaced, [{ id: "hut", lngLat: [6.025, 45] }]);

    expect(projected).toEqual([
      { distance: expect.closeTo(haversineMeters([6, 45], [6.025, 45]), 3), id: "hut" },
    ]);
  });

  it("holds for a latitude that is no finite number, and for a vertex written short", () => {
    const short = line([
      [6, 45, 1000],
      [6.01, Number.POSITIVE_INFINITY, 1010],
      [6.02],
      [6.03, 45, 1030],
    ]);

    expect(buildElevationSeries(short).totalDistance).toBeCloseTo(whole, 3);
    expect(profileLength(short)).toBeCloseTo(whole, 3);
  });
});

describe("the lines a profile hands back", () => {
  it("are the caller's own, typed so that nothing is pushed onto them", () => {
    const geometry = line(CLIMB);
    const lines = profileLines(geometry);

    // No copy: a reader that memoizes on a line's identity keeps the one it had.
    expect(lines[0]).toBe(CLIMB);
    expectTypeOf(lines).toEqualTypeOf<(readonly Position[])[]>();
    // The probe a suppression would stand in for: what comes back is no mutable line.
    expectTypeOf<
      ReturnType<typeof profileLines> extends Position[][] ? true : false
    >().toEqualTypeOf<false>();
  });
});

describe("thinning the series", () => {
  const point = (index: number): ElevationPoint => ({
    distance: index,
    elevation: index,
    index,
    lngLat: [6, 45],
  });

  it("passes a short series through, renumbered", () => {
    const points = [0, 1, 2].map(point);

    expect(downsampleElevation(points, 500)).toEqual(points);
  });

  it("strides, and always keeps the first and last sample", () => {
    // A profile that stops short of the summit is wrong in exactly the place a reader is
    // looking, so the last point is appended rather than left to the stride.
    const points = Array.from({ length: 1000 }, (_, index) => point(index));
    const thinned = downsampleElevation(points, 10);

    expect(thinned).toHaveLength(10);
    expect(thinned[0]?.distance).toBe(0);
    expect(thinned.at(-1)?.distance).toBe(999);
    expect(thinned.map((sample) => sample.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it("leaves a series alone when asked for fewer than two points", () => {
    const points = [0, 1, 2].map(point);

    expect(downsampleElevation(points, 1)).toHaveLength(3);
  });

  it("keeps the nearest sample in each slot, and the later of two equally near", () => {
    const kept = (count: number, maxPoints: number): number[] =>
      downsampleElevation(
        Array.from({ length: count }, (_, index) => point(index)),
        maxPoints,
      ).map((sample) => sample.elevation);

    expect(kept(7, 4)).toEqual([0, 2, 4, 6]);
    expect(kept(7, 6)).toEqual([0, 1, 2, 4, 5, 6]);
    expect(kept(6, 5)).toEqual([0, 1, 3, 4, 5]);
    // 249 × 503 / 498 is 251.5 exactly, which a stride in floating point reads as
    // 251.49999999999997: the slot is halfway, and keeps the later sample.
    expect(kept(504, 499)[249]).toBe(252);
  });

  it("reads a cap that is no whole number as the whole number under it, and none as no cap", () => {
    const points = Array.from({ length: 7 }, (_, index) => point(index));

    expect(downsampleElevation(points, 4.5).map((sample) => sample.elevation)).toEqual([
      0, 2, 4, 6,
    ]);
    expect(downsampleElevation(points, Number.NaN)).toHaveLength(7);
    expect(downsampleElevation(points, Number.POSITIVE_INFINITY)).toHaveLength(7);
  });
});

describe("finding the sample at a distance", () => {
  const series = buildElevationSeries(line(CLIMB));
  const { points } = series;

  it("returns -1 and null for an empty series", () => {
    expect(nearestPointIndexAt([], 100)).toBe(-1);
    expect(activePointAt([], 100)).toBeNull();
  });

  it("picks the closer of the two straddling samples", () => {
    expect(nearestPointIndexAt(points, STEP_METERS * 0.9)).toBe(1);
    expect(nearestPointIndexAt(points, STEP_METERS * 1.1)).toBe(1);
    expect(nearestPointIndexAt(points, STEP_METERS * 1.6)).toBe(2);
  });

  it("favours the lower index on a tie, so a scrub does not flicker", () => {
    expect(nearestPointIndexAt(points, STEP_METERS * 1.5)).toBe(1);
  });

  it("clamps outside the itinerary's extent", () => {
    expect(nearestPointIndexAt(points, -5000)).toBe(0);
    expect(nearestPointIndexAt(points, 5_000_000)).toBe(points.length - 1);
    expect(activePointAt(points, 5_000_000)?.elevation).toBe(1400);
  });
});

describe("lineBetween", () => {
  const { points } = buildElevationSeries(line(CLIMB));

  it("cuts the samples the span contains, in order", () => {
    // Bounded by the samples' own distances rather than by the step constant: the walk measures
    // the ground, so a span expressed in multiples of a nominal step is off by meters and the
    // assertion would be about rounding rather than about the cut.
    const from = points[1]?.distance ?? 0;
    const to = points[3]?.distance ?? 0;
    const cut = lineBetween(points, from, to);

    expect(cut?.type).toBe("LineString");
    expect(cut?.coordinates).toEqual([
      [6, 45.001],
      [6, 45.002],
      [6, 45.003],
    ]);
  });

  it("drops the third coordinate, because a lit stretch is drawn flat", () => {
    const cut = lineBetween(points, 0, points[1]?.distance ?? 0);

    expect(cut?.coordinates.every((position) => position.length === 2)).toBe(true);
  });

  it("answers null where there is no line to draw", () => {
    // A renderer handed a one-point "line" fails, and a span that inverted or collapsed is a
    // caller's arithmetic gone wrong rather than a geometry worth painting.
    expect(lineBetween([], 0, 1000)).toBeNull();
    expect(lineBetween(points, 1000, 1000)).toBeNull();
    expect(lineBetween(points, 1000, 0)).toBeNull();
    expect(lineBetween(points.slice(0, 1), 0, 1000)).toBeNull();
  });

  it("cuts a stretch shorter than the gap between two samples, which is still a line", () => {
    const cut = lineBetween(points, 0, 1);

    expect(cut?.coordinates).toHaveLength(2);
    expect(cut?.coordinates[0]).toEqual([6, 45]);
    expect(cut?.coordinates[1]?.[1]).toBeCloseTo(45 + 1 / METERS_PER_LAT_DEGREE, 9);
  });

  it("clamps to what the series holds rather than extrapolating", () => {
    const cut = lineBetween(points, -5000, 5_000_000);

    expect(cut?.coordinates).toHaveLength(points.length);
  });
});

describe("placing markers on the curve", () => {
  /** Out and back along a meridian, passing the same ground twice. */
  const OUT_AND_BACK: Position[] = [
    [6, 45.0, 1000],
    [6, 45.001, 1050],
    [6, 45.002, 1100],
    [6, 45.003, 1150],
    [6, 45.002, 1100],
    [6, 45.001, 1050],
    [6, 45.0, 1000],
  ];

  it("projects a marker dropped beside the itinerary, not exactly on it", () => {
    // 0.0002° of longitude at this latitude is about 16 m: a hut beside the path.
    const projections = projectMarkers(line(CLIMB), [{ id: "hut", lngLat: [6.0002, 45.002] }]);

    expect(projections).toHaveLength(1);
    expect(projections[0]?.distance).toBeCloseTo(2 * STEP_METERS, 0);
  });

  it("yields nothing for a marker the itinerary never approaches", () => {
    expect(projectMarkers(line(CLIMB), [{ id: "far", lngLat: [6.5, 45.5] }])).toEqual([]);
  });

  it("marks an itinerary that doubles back once per pass, not once per leg", () => {
    // The interesting case: a lollipop itinerary meets its junction twice, and a reader
    // scrubbing the chart expects to find it at both distances.
    const projections = projectMarkers(line(OUT_AND_BACK), [
      { id: "junction", lngLat: [6, 45.001] },
    ]);

    expect(projections).toHaveLength(2);
    expect(projections[0]?.distance).toBeCloseTo(STEP_METERS, 0);
    expect(projections[1]?.distance).toBeCloseTo(5 * STEP_METERS, 0);
  });

  it("honours a caller's own proximity radius", () => {
    const far = [{ id: "hut", lngLat: [6.002, 45.002] }] as const;

    expect(projectMarkers(line(CLIMB), far)).toEqual([]);
    expect(projectMarkers(line(CLIMB), far, 200)).toHaveLength(1);
  });

  it("yields nothing when there is no line or no marker", () => {
    expect(projectMarkers(null, [{ id: "hut", lngLat: [6, 45] }])).toEqual([]);
    expect(projectMarkers(line(CLIMB), [])).toEqual([]);
  });

  /** Two tracks of one file, about 786 m each, the second starting some 3 km east of the first. */
  const twoTracks: Geometry = {
    coordinates: [
      [
        [6, 45, 1000],
        [6.01, 45, 1010],
      ],
      [
        [6.05, 45, 1050],
        [6.06, 45, 1060],
      ],
    ],
    type: "MultiLineString",
  };

  it("charges nothing for the jump between two lines, as the series charges nothing", () => {
    // A marker halfway along the second track. The series is as long as the two tracks and no
    // longer, so a projection that added the jump would stand past the end of the axis and a
    // chart would drop the pin.
    const series = buildElevationSeries(twoTracks);
    const projections = projectMarkers(twoTracks, [{ id: "hut", lngLat: [6.055, 45] }]);

    expect(projections).toHaveLength(1);
    expect(projections[0]?.distance).toBeLessThan(series.totalDistance);
    expect(projections[0]?.distance).toBeCloseTo(series.totalDistance * 0.75, 3);
    // The axis the curve was drawn against: the sample nearest the marker stands where it does.
    expect(activePointAt(series.points, projections[0]?.distance ?? 0)?.lngLat[0]).toBeCloseTo(
      6.05,
      9,
    );
  });

  it("finds no pass on the jump between two lines, which nothing travels", () => {
    // Halfway across the gap, on the straight line between the two tracks and 1.5 km from each.
    expect(projectMarkers(twoTracks, [{ id: "gap", lngLat: [6.03, 45] }], 100)).toEqual([]);
  });

  it("keeps one pass across two lines that meet, as a chain's legs do", () => {
    const chain: Geometry = {
      geometries: [line(CLIMB.slice(0, 3)), line(CLIMB.slice(2))],
      type: "GeometryCollection",
    };
    const projections = projectMarkers(chain, [{ id: "joint", lngLat: [6, 45.002] }]);

    expect(projections).toHaveLength(1);
    expect(projections[0]?.distance).toBeCloseTo(2 * STEP_METERS, 3);
  });

  it("measures a marker written a whole turn from the line as the meters it stands off it", () => {
    // One meridian, spelled 190 and -170: a map panned across the antimeridian hands the first.
    const pacific = line([
      [-170, -17.001, 10],
      [-170, -16.999, 12],
    ]);

    expect(projectMarkers(pacific, [{ id: "reef", lngLat: [190, -17] }])).toHaveLength(1);
    expect(projectMarkers(pacific, [{ id: "reef", lngLat: [190, -17] }])[0]?.distance).toBeCloseTo(
      projectMarkers(pacific, [{ id: "reef", lngLat: [-170, -17] }])[0]?.distance ?? -1,
      6,
    );
  });

  it("follows a line across the antimeridian the short way", () => {
    const across = line([
      [179.999, -17, 10],
      [-179.999, -17, 12],
    ]);
    const projections = projectMarkers(across, [{ id: "buoy", lngLat: [180, -17.0001] }]);

    expect(projections).toHaveLength(1);
    expect(projections[0]?.distance).toBeCloseTo(haversineMeters([179.999, -17], [180, -17]), 0);
  });
});

describe("itinerary totals", () => {
  it("sums a genuine climb", () => {
    const totals = profileTotals(buildElevationSeries(line(CLIMB)));

    expect(totals.ascent).toBeCloseTo(400, 5);
    expect(totals.descent).toBe(0);
    expect(totals.elevationMin).toBe(1000);
    expect(totals.elevationMax).toBe(1400);
  });

  it("does not count sampling noise as ascent", () => {
    // The failure this hysteresis exists for: a flat road reporting hundreds of meters of
    // climb, because every meter of DEM error is counted once up and once down.
    const sawtooth: Position[] = Array.from({ length: 40 }, (_, index) => [
      6,
      45 + index * 0.001,
      1000 + (index % 2 === 0 ? 0 : 2),
    ]);

    const totals = profileTotals(buildElevationSeries(line(sawtooth)));

    expect(totals.ascent).toBe(0);
    expect(totals.descent).toBe(0);
  });

  it("reports nothing but the distance for an itinerary with no elevation", () => {
    const totals = profileTotals(
      buildElevationSeries(
        line([
          [6, 45.0],
          [6, 45.001],
        ]),
      ),
    );

    expect(totals.ascent).toBeNull();
    expect(totals.gradeMax).toBeNull();
    expect(totals.distance).toBeCloseTo(STEP_METERS, 3);
  });

  it("measures the steepest grade over a run, not between two vertices", () => {
    // 100 m up over one 111 m step is about 42°. Measured over the 100 m window rather
    // than between adjacent samples, which is what stops a noisy pair reading as a cliff.
    const totals = profileTotals(buildElevationSeries(line(CLIMB)));

    expect(totals.gradeMax).toBeGreaterThan(40);
    expect(totals.gradeMax).toBeLessThan(45);
  });
});

describe("gradeAt", () => {
  /** `count` samples `step` meters apart, each `rise` meters above the one before. */
  const ramp = (count: number, step: number, rise: number): readonly ElevationPoint[] =>
    seriesOf(Array.from({ length: count }, (_, index) => [index * step, 1000 + index * rise]))
      .points;

  it("answers the slope across a sample's neighbours where samples lie further apart than the window", () => {
    // Samples 200 m apart, as a long itinerary thinned to the sample cap carries them. The
    // window's two ends fall between samples, and the curve between two samples is the straight
    // line a chart draws.
    const points = ramp(11, 200, 20);

    expect(gradeAt(points, points[5]?.distance ?? 0)).toBeCloseTo(degreesOf(20, 200), 9);
    expect(gradeAt(points, 1100)).toBeCloseTo(degreesOf(20, 200), 9);
  });

  it("answers at every sample of a long itinerary thinned to the default cap", () => {
    // Sixty kilometers due north, a vertex every ten meters, rising a meter a vertex: thinned
    // to the cap its samples lie about 120 m apart, further than the window is wide.
    const track: Position[] = Array.from({ length: 6001 }, (_, index) => [
      6,
      45 + (index * 10) / METERS_PER_LAT_DEGREE,
      1000 + index,
    ]);
    const { points } = buildElevationSeries(line(track));

    expect((points[1]?.distance ?? 0) - (points[0]?.distance ?? 0)).toBeGreaterThan(
      GRADE_WINDOW_METERS,
    );
    for (const point of points) {
      expect(gradeAt(points, point.distance)).toBeCloseTo(degreesOf(1, 10), 6);
    }
  });

  it("measures over the window, so one noisy sample among dense ones reads as no cliff", () => {
    // Samples ten meters apart on flat ground, one of them two meters high. Between that sample
    // and its neighbour the slope is over eleven degrees; over the window around it, none.
    const points = seriesOf(
      Array.from({ length: 41 }, (_, index) => [index * 10, index === 20 ? 1002 : 1000]),
    ).points;

    expect(gradeAt(points, 200)).toBeCloseTo(0, 9);
    expect(Math.abs(gradeAt(points, 150) ?? 90)).toBeLessThan(degreesOf(2, 100) + 1e-9);
  });

  it("reads a descent as negative", () => {
    const points = ramp(11, 200, -20);

    expect(gradeAt(points, 1000)).toBeCloseTo(-degreesOf(20, 200), 9);
  });

  it("measures the part of the window the curve holds at either end", () => {
    const points = ramp(11, 20, 2);

    expect(gradeAt(points, 0)).toBeCloseTo(degreesOf(2, 20), 9);
    expect(gradeAt(points, 200)).toBeCloseTo(degreesOf(2, 20), 9);
  });

  it("answers null where there is no stretch of curve to measure", () => {
    const points = ramp(11, 200, 20);

    expect(gradeAt([], 100)).toBeNull();
    expect(gradeAt(points.slice(0, 1), 0)).toBeNull();
    // Further from the curve than half the window, on either side.
    expect(gradeAt(points, -500)).toBeNull();
    expect(gradeAt(points, 5000)).toBeNull();
    expect(gradeAt(points, Number.NaN)).toBeNull();
  });
});

describe("the steepest grade", () => {
  it("measures no window shorter than the run on a stretch longer than it", () => {
    // One meter up in the first two meters, then flat: a pair of samples closer together than
    // the noise they carry. Read between those two the slope is 26.57 degrees. Over the first
    // hundred meters it is one meter of rise.
    const series = seriesOf([
      [0, 1000],
      [2, 1001],
      [102, 1001],
      [202, 1001],
    ]);

    expect(profileTotals(series).gradeMax).toBeCloseTo(degreesOf(1, GRADE_WINDOW_METERS), 9);
  });

  it("finds a steep run whose far end falls between two samples", () => {
    // Twelve meters up between 150 m and 190 m, flat either side. The steepest hundred meters
    // hold that whole rise, and neither end of them need stand on a sample: read between
    // samples alone, the shortest run that reaches a hundred meters is the first 190.
    const series = seriesOf([
      [0, 1000],
      [150, 1000],
      [190, 1012],
      [420, 1012],
    ]);

    expect(profileTotals(series).gradeMax).toBeCloseTo(degreesOf(12, GRADE_WINDOW_METERS), 9);
  });

  it("measures a stretch shorter than the run end to end", () => {
    const series = seriesOf([
      [0, 1000],
      [20, 1001],
      [60, 1006],
    ]);

    expect(profileTotals(series).gradeMax).toBeCloseTo(degreesOf(6, 60), 9);
  });

  it("answers zero where no window ascends, never the gentlest descent", () => {
    // Ten meters down every hundred. The field is the steepest ASCENDING grade, and a
    // stretch that only descends has none: zero, as its ascent is.
    const series = seriesOf(
      Array.from({ length: 11 }, (_, index) => [index * 100, 2000 - index * 10]),
    );
    const totals = profileTotals(series);

    expect(totals.ascent).toBe(0);
    expect(totals.gradeMax).toBe(0);
    expect(
      rangeTotals(series, cumulativeElevation(series.points), { from: 200, to: 700 }).gradeMax,
    ).toBe(0);
  });
});

describe("elevationAt", () => {
  const { points } = seriesOf([
    [100, 1000],
    [300, 1100],
    [400, 1050],
  ]);

  it("reads the altitude on the straight line between the two samples either side", () => {
    expect(elevationAt(points, 150)).toBeCloseTo(1025, 9);
    expect(elevationAt(points, 250)).toBeCloseTo(1075, 9);
    expect(elevationAt(points, 350)).toBeCloseTo(1075, 9);
  });

  it("reads a sample's own altitude at its own distance, digit for digit", () => {
    expect(elevationAt(points, 100)).toBe(1000);
    expect(elevationAt(points, 300)).toBe(1100);
    expect(elevationAt(points, 400)).toBe(1050);
  });

  it("reads the nearer end's altitude outside the samples, as the nearest sample does", () => {
    expect(elevationAt(points, 0)).toBe(1000);
    expect(elevationAt(points, 5000)).toBe(1050);
    expect(elevationAt(points, Number.POSITIVE_INFINITY)).toBe(1050);
  });

  it("answers null for an empty series and for a distance that is not a number", () => {
    expect(elevationAt([], 100)).toBeNull();
    expect(elevationAt(points, Number.NaN)).toBeNull();
  });

  it("reads one of two samples that share a distance, and never divides by the gap", () => {
    const doubled = seriesOf([
      [0, 1000],
      [100, 1100],
      [100, 1200],
      [200, 1300],
    ]).points;

    expect(elevationAt(doubled, 100)).toBe(1100);
    expect(Number.isFinite(elevationAt(doubled, 100.5) ?? Number.NaN)).toBe(true);
  });

  it("is published from the profile entry, so a binding sets its own marks on the curve by it", () => {
    // A mark a binding draws and a pin `placeOnCurve` places at one distance stand at one
    // height only where both read the curve by the same rule.
    expect(profileEntry).toHaveProperty("elevationAt", elevationAt);
  });
});

describe("reading the curve between two samples", () => {
  /** A 170 km course at the default cap: a sample every 340 m, climbing 34 m a sample. */
  const coarse = seriesOf(
    Array.from({ length: 501 }, (_, index) => [index * 340, 1000 + index * 34]),
  );
  const cumulative = cumulativeElevation(coarse.points);

  it("states the altitude band of a stretch that holds no sample, read at its two ends", () => {
    // A 200 m leg between the samples at 50,320 m and 50,660 m. It climbs, so it has a band.
    const leg = rangeTotals(coarse, cumulative, { from: 50_400, to: 50_600 });

    expect(leg.ascent).toBeCloseTo(20, 6);
    expect(leg.elevationMin).toBeCloseTo(1000 + 5040, 6);
    expect(leg.elevationMax).toBeCloseTo(1000 + 5060, 6);
    expect(leg.gradeMax).toBeCloseTo(degreesOf(34, 340), 6);
  });

  it("widens a band by its ends where they stand past the samples it holds", () => {
    // One sample inside, at 340 m and 1034 m. The stretch runs 100 m either side of it.
    const around = rangeTotals(coarse, cumulative, { from: 240, to: 440 });

    expect(around.elevationMin).toBeCloseTo(1024, 6);
    expect(around.elevationMax).toBeCloseTo(1044, 6);
  });

  it("cuts a line for a stretch that holds no sample, between two points on the curve", () => {
    const cut = lineBetween(coarse.points, 50_400, 50_600);

    expect(cut?.coordinates).toHaveLength(2);
    expect(cut?.coordinates[0]?.[1]).toBeCloseTo(45 + 50_400 / METERS_PER_LAT_DEGREE, 9);
    expect(cut?.coordinates[1]?.[1]).toBeCloseTo(45 + 50_600 / METERS_PER_LAT_DEGREE, 9);
  });

  it("starts and ends a cut line where the stretch does, not at the samples inside it", () => {
    const cut = lineBetween(coarse.points, 240, 780);

    // The ends at 240 m and 780 m, around the samples at 340 m and 680 m.
    expect(cut?.coordinates).toHaveLength(4);
    expect(cut?.coordinates[0]?.[1]).toBeCloseTo(45 + 240 / METERS_PER_LAT_DEGREE, 9);
    expect(cut?.coordinates[1]).toEqual([...(coarse.points[1]?.lngLat ?? [])]);
    expect(cut?.coordinates[2]).toEqual([...(coarse.points[2]?.lngLat ?? [])]);
    expect(cut?.coordinates[3]?.[1]).toBeCloseTo(45 + 780 / METERS_PER_LAT_DEGREE, 9);
  });

  it("states no band for a stretch the samples do not reach", () => {
    // The first vertices carried no elevation, so the curve starts 1,000 m in.
    const late = seriesOf([
      [1000, 1500],
      [2000, 1600],
    ]);
    const before = rangeTotals(late, cumulativeElevation(late.points), { from: 0, to: 600 });

    expect(before.elevationMin).toBeNull();
    expect(before.elevationMax).toBeNull();
    expect(before.gradeMax).toBeNull();
    expect(lineBetween(late.points, 0, 600)).toBeNull();
  });
});

describe("haversineMeters", () => {
  it("measures a degree of latitude", () => {
    expect(haversineMeters([6, 45], [6, 46])).toBeCloseTo(METERS_PER_LAT_DEGREE, 0);
  });

  it("is zero for a point against itself", () => {
    expect(haversineMeters([6, 45], [6, 45])).toBe(0);
  });
});

describe("clampRange", () => {
  it("orders a window given backwards", () => {
    expect(clampRange({ from: 800, to: 200 }, 1000)).toEqual({ from: 200, to: 800 });
  });

  it("holds a window inside the itinerary", () => {
    expect(clampRange({ from: -400, to: 2000 }, 1000)).toEqual({ from: 0, to: 1000 });
  });

  it("refuses to collapse below the minimum span", () => {
    // A zero-width window divides by zero in every projection downstream, and a controlled
    // caller holding one sees an empty chart with nothing to explain it.
    const clamped = clampRange({ from: 500, to: 500 }, 10_000);
    expect(clamped.to - clamped.from).toBe(MIN_RANGE_SPAN_METERS);
  });

  it("widens inward at the end of the itinerary rather than walking off it", () => {
    // Anchoring on `from` and pushing `to` out would put the window past the finish.
    const clamped = clampRange({ from: 10_000, to: 10_000 }, 10_000);
    expect(clamped).toEqual({ from: 10_000 - MIN_RANGE_SPAN_METERS, to: 10_000 });
  });

  it("gives an itinerary shorter than the minimum its own whole width", () => {
    // The floor stops a window collapsing; it does not invent itinerary that is not there.
    expect(clampRange({ from: 10, to: 12 }, 40)).toEqual({ from: 0, to: 40 });
  });

  it("reads an end that is no number as the itinerary's own end on that side", () => {
    // A controlled window holding an unparsed input or a cleared state draws the itinerary up to
    // the end it does state, rather than a window every projection reads as NaN.
    expect(clampRange({ from: Number.NaN, to: 500 }, 1000)).toEqual({ from: 0, to: 500 });
    expect(clampRange({ from: 200, to: Number.NaN }, 1000)).toEqual({ from: 200, to: 1000 });
    expect(clampRange({ from: Number.NaN, to: Number.NaN }, 1000)).toEqual({ from: 0, to: 1000 });
  });

  it("collapses to the origin for an itinerary whose length is no number", () => {
    expect(clampRange({ from: 0, to: 100 }, Number.NaN)).toEqual({ from: 0, to: 0 });
  });

  it("collapses to the origin for a zero-length itinerary", () => {
    expect(clampRange({ from: 0, to: 100 }, 0)).toEqual({ from: 0, to: 0 });
  });
});

describe("cumulativeElevation", () => {
  it("records a reading for every sample, both monotonic", () => {
    const { points } = buildElevationSeries(line(CLIMB));
    const cumulative = cumulativeElevation(points);

    expect(cumulative.ascent).toHaveLength(points.length);
    expect(cumulative.descent).toHaveLength(points.length);
    for (let index = 1; index < points.length; index += 1) {
      expect(cumulative.ascent[index]).toBeGreaterThanOrEqual(cumulative.ascent[index - 1] ?? 0);
      expect(cumulative.descent[index]).toBeGreaterThanOrEqual(cumulative.descent[index - 1] ?? 0);
    }
  });

  it("is empty for a series with no samples", () => {
    expect(cumulativeElevation([])).toEqual({ ascent: [], descent: [] });
  });
});

describe("rangeTotals", () => {
  /** Up 400 m and back down 300 m, so ascent and descent are both non-zero. */
  const OVER: Position[] = [
    [6, 45.0, 1000],
    [6, 45.001, 1200],
    [6, 45.002, 1400],
    [6, 45.003, 1250],
    [6, 45.004, 1100],
  ];

  it("answers exactly what profileTotals answers, over the whole itinerary", () => {
    // The identity that keeps the scan and the accumulator from drifting apart. They are two
    // implementations of one figure, and nothing else compares them.
    const series = buildElevationSeries(line(OVER));
    const cumulative = cumulativeElevation(series.points);
    const whole = rangeTotals(series, cumulative, { from: 0, to: series.totalDistance });
    const totals = profileTotals(series);

    expect(whole.ascent).toBeCloseTo(totals.ascent ?? 0, 6);
    expect(whole.descent).toBeCloseTo(totals.descent ?? 0, 6);
    expect(whole.distance).toBeCloseTo(totals.distance ?? 0, 6);
    expect(whole.elevationMin).toBe(totals.elevationMin);
    expect(whole.elevationMax).toBe(totals.elevationMax);
  });

  it("makes the parts sum to the whole, which running the hysteresis per part does not", () => {
    // THE property this design exists for. Restarting the noise hysteresis at every boundary
    // clips it off each end of every section, and a table then reports less climb across seven
    // rows than the chart above it reports for one itinerary, with nothing throwing anywhere.
    const series = buildElevationSeries(line(OVER));
    const cumulative = cumulativeElevation(series.points);
    const total = series.totalDistance;
    const cuts = [0, total * 0.2, total * 0.55, total * 0.8, total];

    let ascent = 0;
    let descent = 0;
    for (let index = 1; index < cuts.length; index += 1) {
      const section = rangeTotals(series, cumulative, {
        from: cuts[index - 1] ?? 0,
        to: cuts[index] ?? 0,
      });
      ascent += section.ascent ?? 0;
      descent += section.descent ?? 0;
    }

    expect(ascent).toBeCloseTo(profileTotals(series).ascent ?? 0, 6);
    expect(descent).toBeCloseTo(profileTotals(series).descent ?? 0, 6);
  });

  it("states the stretch's own length, not the itinerary's", () => {
    const series = buildElevationSeries(line(OVER));
    const cumulative = cumulativeElevation(series.points);
    const half = series.totalDistance / 2;

    expect(rangeTotals(series, cumulative, { from: 0, to: half }).distance).toBeCloseTo(half, 6);
  });

  it("reads a window's own lowest and highest point, not the itinerary's", () => {
    // The itinerary tops out at 1400 and ends at 1100. A window that stops at the summit reads
    // the summit; the tail past it is a different section's business.
    const series = buildElevationSeries(line(OVER));
    const cumulative = cumulativeElevation(series.points);
    const summit = series.points[2]?.distance ?? 0;

    const climb = rangeTotals(series, cumulative, { from: 0, to: summit });
    expect(climb.elevationMin).toBe(1000);
    expect(climb.elevationMax).toBe(1400);

    const descent = rangeTotals(series, cumulative, { from: summit, to: series.totalDistance });
    expect(descent.elevationMin).toBe(1100);
    expect(descent.elevationMax).toBe(1400);
  });

  it("reads the lowest and highest point of a window longer than a call's argument list", () => {
    // A series built with no sample cap keeps every fix of a long recording, and a spread of
    // that many arguments overflows the call stack with a RangeError. The track climbs to its
    // middle and back down.
    const length = 300_000;
    const track: Position[] = Array.from({ length }, (_, index) => [
      6 + index * 1e-6,
      45,
      1000 + Math.min(index, length - 1 - index) / 1000,
    ]);
    const series = buildElevationSeries(line(track), Number.POSITIVE_INFINITY);
    const cumulative = cumulativeElevation(series.points);

    expect(series.points).toHaveLength(length);

    const whole = rangeTotals(series, cumulative, { from: 0, to: series.totalDistance });
    expect(whole.elevationMin).toBe(1000);
    expect(whole.elevationMax).toBeCloseTo(1000 + Math.floor((length - 1) / 2) / 1000, 6);
  });

  describe("where two lines meet at one distance and two altitudes", () => {
    // The jump between two lines adds no distance, so the first line's last sample and the
    // second's first stand at one distance. A stretch that ends there is on the first line and
    // one that starts there is on the second: each climbs 20 m in about 1,572 m.
    const linesApart: Geometry = {
      coordinates: [
        [
          [6, 45, 1000],
          [6.01, 45, 1010],
          [6.02, 45, 1020],
        ],
        [
          [6.05, 45, 1500],
          [6.06, 45, 1510],
          [6.07, 45, 1520],
        ],
      ],
      type: "MultiLineString",
    };
    const series = buildElevationSeries(linesApart);
    const cumulative = cumulativeElevation(series.points);
    const seam = series.points[2]?.distance ?? Number.NaN;

    it("stands both samples at the seam, which is what a stretch cut there has to tell apart", () => {
      expect(series.points[3]?.distance).toBe(seam);
      expect(series.points.map((point) => point.elevation)).toEqual([
        1000, 1010, 1020, 1500, 1510, 1520,
      ]);
    });

    it("reads a stretch that starts at the seam on the line it starts on", () => {
      const after = rangeTotals(series, cumulative, { from: seam, to: series.totalDistance });

      expect(after.gradeMax).toBeCloseTo(0.7287, 3);
      expect(after.elevationMin).toBe(1500);
      expect(after.elevationMax).toBe(1520);
      expect(lineBetween(series.points, seam, series.totalDistance)?.coordinates[0]).toEqual([
        6.05, 45,
      ]);
    });

    it("reads a stretch that ends at the seam on the line it ends on", () => {
      const before = rangeTotals(series, cumulative, { from: 0, to: seam });

      expect(before.gradeMax).toBeCloseTo(0.7287, 3);
      expect(before.elevationMin).toBe(1000);
      expect(before.elevationMax).toBe(1020);
      expect(lineBetween(series.points, 0, seam)?.coordinates.at(-1)).toEqual([6.02, 45]);
    });

    it("reads a stretch shorter than the grade window, on either side of the seam, off its own line", () => {
      // One run, end to end: the run that ends at the seam reads the first line's last sample,
      // and the one that starts there the second line's first.
      const short = 60;
      const before = rangeTotals(series, cumulative, { from: seam - short, to: seam });
      const after = rangeTotals(series, cumulative, { from: seam, to: seam + short });

      expect(before.gradeMax).toBeCloseTo(0.7287, 3);
      expect(before.elevationMax).toBe(1020);
      expect(after.gradeMax).toBeCloseTo(0.7287, 3);
      expect(after.elevationMin).toBe(1500);
    });
  });

  it("never states a negative climb from a floating-point tail", () => {
    // A difference of two large accumulations lands a few billionths below zero often enough
    // that a section would print `-0 m` of ascent.
    const series = buildElevationSeries(line(OVER));
    const cumulative = cumulativeElevation(series.points);
    const flat = rangeTotals(series, cumulative, { from: 10, to: 12 });

    expect(flat.ascent).toBeGreaterThanOrEqual(0);
    expect(flat.descent).toBeGreaterThanOrEqual(0);
  });

  it("yields null rather than zero for an itinerary with no third coordinate", () => {
    // A 2D itinerary has no ascent. Printing `0 m` would be a claim rather than an absence.
    const series = buildElevationSeries(
      line([
        [6, 45.0],
        [6, 45.001],
      ]),
    );
    const totals = rangeTotals(series, cumulativeElevation(series.points), { from: 0, to: 100 });

    expect(totals.ascent).toBeNull();
    expect(totals.descent).toBeNull();
    expect(totals.distance).toBe(100);
  });
});

describe("buildElevationSeries memoization", () => {
  it("walks one geometry once, however many surfaces profile it", () => {
    // The chart, the segment table's sparkline column and the waypoint table all read the same
    // itinerary, each through its own `useMemo`, and a `useMemo` is per component, so three
    // components holding one object would walk it three times. The walk is a haversine per
    // vertex over a track that can carry tens of thousands.
    const geometry: ProfileInput = {
      coordinates: [
        [6.0, 45.0, 1000],
        [6.001, 45.001, 1050],
        [6.002, 45.002, 1100],
      ],
      type: "LineString",
    };

    expect(buildElevationSeries(geometry)).toBe(buildElevationSeries(geometry));
  });

  it("keeps two sample caps apart for one geometry", () => {
    // A sparkline thins to its own width and a chart draws the full series. They ask the same
    // question of the same object and must not receive each other's answer.
    const geometry: ProfileInput = {
      coordinates: Array.from({ length: 40 }, (_, index) => [6 + index / 1000, 45, 1000 + index]),
      type: "LineString",
    };

    const thin = buildElevationSeries(geometry, 5);
    const full = buildElevationSeries(geometry, 40);

    expect(thin).not.toBe(full);
    expect(thin.points.length).toBeLessThan(full.points.length);
    expect(buildElevationSeries(geometry, 5)).toBe(thin);
  });

  it("reads a second geometry rather than answering with the first's", () => {
    // The complement: memoizing by identity must not become memoizing by nothing.
    const first: ProfileInput = { coordinates: [[6, 45, 1000]], type: "LineString" };
    const second: ProfileInput = { coordinates: [[7, 46, 2000]], type: "LineString" };

    expect(buildElevationSeries(first).points[0]?.elevation).toBe(1000);
    expect(buildElevationSeries(second).points[0]?.elevation).toBe(2000);
  });

  it("walks again a geometry that gained a vertex in place, as a live recording does", () => {
    // One object for the whole recording, its coordinates pushed onto as fixes arrive. The
    // series answered for its first fix would otherwise stand for as long as the object lives.
    const recording: Geometry = { coordinates: [[6, 45, 1000]], type: "LineString" };
    const first = buildElevationSeries(recording);

    recording.coordinates.push([6, 45.001, 1100]);
    const second = buildElevationSeries(recording);

    expect(first.points).toHaveLength(1);
    expect(second.points).toHaveLength(2);
    expect(second.totalDistance).toBeCloseTo(STEP_METERS, 3);
    // Stable again once the geometry stops growing.
    expect(buildElevationSeries(recording)).toBe(second);
  });

  it("walks again a collection that gained a line in place", () => {
    const chain: Geometry = { geometries: [line(CLIMB.slice(0, 3))], type: "GeometryCollection" };
    const first = buildElevationSeries(chain);

    if (chain.type === "GeometryCollection") {
      chain.geometries.push(line(CLIMB.slice(2)));
    }

    expect(buildElevationSeries(chain).points.length).toBeGreaterThan(first.points.length);
  });

  it("does not see a vertex rewritten in place, which is the stated limit of the memo", () => {
    // The memo knows a geometry by its identity and the vertices it holds, never by their
    // values: comparing those is the walk it exists to skip. A caller that edits a position
    // hands a new object.
    const edited: Geometry = {
      coordinates: [
        [6, 45, 1000],
        [6, 45.001, 1100],
      ],
      type: "LineString",
    };
    const before = buildElevationSeries(edited);

    edited.coordinates[1] = [6, 45.001, 2000];

    expect(buildElevationSeries(edited)).toBe(before);
    expect(buildElevationSeries({ ...edited }).maxElevation).toBe(2000);
  });
});
