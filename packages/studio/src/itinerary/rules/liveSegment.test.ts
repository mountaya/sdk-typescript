import { expect, expectTypeOf, test } from "vite-plus/test";

import type { ItinerarySegment } from "@mountaya/elements/data";

import type { GeometryAnalysis } from "../../data/rules/dataTypes.js";
import {
  buildLiveSegment,
  dataSurfaceTypeSchema,
  dataTrailDifficultyTypeSchema,
  dataWayTypeSchema,
  type GraphqlRouteShape,
  graphqlAnalysisToEntries,
  graphqlRoadAccessToInfo,
  graphqlRouteToLiveRoute,
  type LiveSegmentRoute,
  type LiveSegmentRouteAnalysis,
  liveSegmentRouteAnalysisSchema,
  overlayRouteAnalysis,
  routeLineOf,
  substituteLiveSegment,
  surfaceTypeSchema,
  toRestSurface,
  toRestTrailDifficulty,
  toRestWayType,
  trailDifficultyTypeSchema,
  wayTypeSchema,
} from "./liveSegment.js";

const now = new Date("2026-01-01T00:00:00.000Z");
const createdBy = { id: "00000000-0000-0000-0000-000000000001" };

/**
 * baseSegment is a persisted segment with a 2-vertex line, populated metrics, and
 * one entry per analysis array, so a test can prove which fields the projector
 * overwrites and which it keeps from the base.
 */
const baseSegment = (): ItinerarySegment => ({
  altitude_max: 100,
  altitude_min: 50,
  ascent: 60,
  color: "#1c7ed6",
  created_at: now,
  created_by: createdBy,
  descent: 10,
  description: null,
  distance: 1000,
  duration: 900,
  geojson: {
    geometries: [
      {
        coordinates: [
          [0, 0, 50],
          [1, 1, 100],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  },
  gradient_max: 12,
  gradient_min: -3,
  group_id: null,
  id: "seg-base",
  itinerary_id: "itin-1",
  mode: "directions",
  name: "Day 1",
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [{ from_index: 0, to_index: 1, value: 8 }],
  speed: null,
  speed_info: [{ from_index: 0, to_index: 1, value: 3.1 }],
  start_at: null,
  steps: [],
  surface_info: [{ from_index: 0, to_index: 1, value: "asphalt" }],
  trail_difficulty_info: [{ from_index: 0, to_index: 1, value: "hiking" }],
  way_type_info: [{ from_index: 0, to_index: 1, value: "path" }],
});

test("projects the routed distance, geometry, and elevation onto the base segment", () => {
  const itinerary: LiveSegmentRoute = {
    analysis: {
      slopeInfo: [
        { from_index: 0, to_index: 1, value: 15 },
        { from_index: 1, to_index: 2, value: -7 },
      ],
      surfaceInfo: [{ from_index: 0, to_index: 2, value: "gravel" }],
      trailDifficultyInfo: [{ from_index: 0, to_index: 2, value: "mountain-hiking" }],
      speedInfo: [],
      wayTypeInfo: [{ from_index: 0, to_index: 2, value: "track" }],
    },
    distance: 4200,
    duration: 1800,
    elevation: {
      altitudeMax: 320,
      altitudeMin: 80,
      ascent: 240,
      descent: 30,
      gradientMax: 18,
      gradientMin: -5,
    },
    geometry: {
      coordinates: [
        [0, 0, 80],
        [1, 1, 200],
        [2, 1, 320],
      ],
      type: "LineString",
    },
  };

  const live = buildLiveSegment(baseSegment(), itinerary);

  // Identity carries through (id, name, color, mode) so the panel's segment-id
  // lookup still finds it.
  expect(live.id).toBe("seg-base");
  expect(live.name).toBe("Day 1");
  expect(live.color).toBe("#1c7ed6");
  expect(live.mode).toBe("directions");

  // Routed metrics overwrite the persisted ones so the characteristics row
  // updates with each itinerary resolution.
  expect(live.distance).toBe(4200);
  expect(live.duration).toBe(1800);
  expect(live.altitude_max).toBe(320);
  expect(live.altitude_min).toBe(80);
  expect(live.ascent).toBe(240);
  expect(live.descent).toBe(30);
  expect(live.gradient_max).toBe(18);
  expect(live.gradient_min).toBe(-5);

  // Geometry is the single-level GeometryCollection wrapping the routed line:
  // the shape extractLineStrings reads to plot the elevation chart.
  expect(live.geojson).toEqual({
    geometries: [
      {
        coordinates: [
          [0, 0, 80],
          [1, 1, 200],
          [2, 1, 320],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });

  // Analysis arrays come from the itinerary so the surface/way-type/slope bars
  // reflect the in-flight edit.
  expect(live.slope_info).toEqual([
    { from_index: 0, to_index: 1, value: 15 },
    { from_index: 1, to_index: 2, value: -7 },
  ]);
  expect(live.surface_info).toEqual([{ from_index: 0, to_index: 2, value: "gravel" }]);
  expect(live.trail_difficulty_info).toEqual([
    { from_index: 0, to_index: 2, value: "mountain-hiking" },
  ]);
  expect(live.way_type_info).toEqual([{ from_index: 0, to_index: 2, value: "track" }]);
});

test("keeps the base elevation and analysis when the itinerary omits them", () => {
  // A 2D-only routed response (or a router that did not compute the analysis)
  // leaves both optional blocks undefined; the projector keeps the persisted
  // values so the panel does not flash blank rows.
  const itinerary: LiveSegmentRoute = {
    distance: 1500,
    duration: 600,
    geometry: {
      coordinates: [
        [0, 0],
        [1, 1],
      ],
      type: "LineString",
    },
  };

  const live = buildLiveSegment(baseSegment(), itinerary);

  // Distance is overwritten from the itinerary, but the base elevation summary
  // survives because the itinerary carried none.
  expect(live.distance).toBe(1500);
  expect(live.altitude_max).toBe(100);
  expect(live.altitude_min).toBe(50);
  expect(live.ascent).toBe(60);
  expect(live.descent).toBe(10);
  expect(live.gradient_max).toBe(12);
  expect(live.gradient_min).toBe(-3);

  // The base analysis arrays survive the absent analysis block.
  expect(live.slope_info).toEqual([{ from_index: 0, to_index: 1, value: 8 }]);
  expect(live.surface_info).toEqual([{ from_index: 0, to_index: 1, value: "asphalt" }]);
  expect(live.trail_difficulty_info).toEqual([{ from_index: 0, to_index: 1, value: "hiking" }]);
  expect(live.way_type_info).toEqual([{ from_index: 0, to_index: 1, value: "path" }]);

  // The geometry still becomes the routed line wrapped in a single-level
  // GeometryCollection (the panel's leaf-extractor reads this shape).
  expect(live.geojson).toEqual({
    geometries: [
      {
        coordinates: [
          [0, 0],
          [1, 1],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });
});

/**
 * segmentWith clones the base persisted segment with a given id and routed
 * metrics, so a substitution test can assert which entry the util swaps in and
 * that the live distance/ascent land in the result.
 */
const segmentWith = (id: string, distance: number, ascent: number): ItinerarySegment => ({
  ...baseSegment(),
  ascent,
  distance,
  id,
});

test("substitutes the live segment in place for the persisted entry with the same id", () => {
  const segments = [
    segmentWith("seg-a", 1000, 60),
    segmentWith("seg-b", 2000, 120),
    segmentWith("seg-c", 3000, 180),
  ];
  const live = segmentWith("seg-b", 4200, 240);

  const result = substituteLiveSegment(segments, live);

  // The chain length is unchanged and only the matching entry is the live one,
  // so the row and the aggregated totals read the in-flight distance/ascent.
  expect(result).toHaveLength(3);
  expect(result[1]).toBe(live);
  expect(result[1]?.distance).toBe(4200);
  expect(result[1]?.ascent).toBe(240);

  // The untouched entries keep their identity (a referential swap, not a rebuild).
  expect(result[0]).toBe(segments[0]);
  expect(result[2]).toBe(segments[2]);
});

test("appends the live segment when no persisted entry carries its id", () => {
  const segments = [segmentWith("seg-a", 1000, 60)];
  const live = segmentWith("seg-new", 4200, 240);

  const result = substituteLiveSegment(segments, live);

  // A from-scratch create has no persisted entry yet, so the live segment lands
  // at the tail; the persisted entry survives ahead of it.
  expect(result).toHaveLength(2);
  expect(result[0]).toBe(segments[0]);
  expect(result[1]).toBe(live);
});

test("appends the live segment to an empty chain", () => {
  const live = segmentWith("seg-new", 4200, 240);

  const result = substituteLiveSegment([], live);

  // The very first from-scratch segment surfaces immediately on an empty chain.
  expect(result).toEqual([live]);
});

test("an insert lands in the gap it is anchored to, not at the tail", () => {
  const segments = [
    segmentWith("seg-a", 1000, 60),
    segmentWith("seg-b", 2000, 120),
    segmentWith("seg-c", 3000, 180),
  ];
  const live = segmentWith("seg-new", 4200, 240);

  const result = substituteLiveSegment(segments, live, "seg-a");

  // A segment being INSERTED carries a client-minted id that matches nothing, so
  // without the anchor the only honest answer is the tail, and the row would jump
  // position the moment the server renumbered the chain on save.
  expect(result.map((segment) => segment.id)).toEqual(["seg-a", "seg-new", "seg-b", "seg-c"]);
});

test("a head insert opens the chain", () => {
  const segments = [segmentWith("seg-a", 1000, 60), segmentWith("seg-b", 2000, 120)];
  const live = segmentWith("seg-new", 4200, 240);

  // A null anchor is the head: nothing precedes the new segment.
  const result = substituteLiveSegment(segments, live, null);

  expect(result.map((segment) => segment.id)).toEqual(["seg-new", "seg-a", "seg-b"]);
});

test("an anchor that is no longer in the chain falls back to the tail", () => {
  const segments = [segmentWith("seg-a", 1000, 60)];
  const live = segmentWith("seg-new", 4200, 240);

  // A peer deleting the anchor mid-draw leaves the insert without a gap to sit in.
  // The tail is where an unplaceable draft has always gone, rather than a guess at
  // which end of the chain the user meant.
  const result = substituteLiveSegment(segments, live, "seg-gone");

  expect(result.map((segment) => segment.id)).toEqual(["seg-a", "seg-new"]);
});

test("returns the segments unchanged when there is no live segment", () => {
  const segments = [segmentWith("seg-a", 1000, 60), segmentWith("seg-b", 2000, 120)];

  const result = substituteLiveSegment(segments, null);

  // Outside an edit the chain flows through by reference, so a memoized consumer
  // sees no input change.
  expect(result).toBe(segments);
});

test("returns the empty chain unchanged when there is no live segment", () => {
  const segments: ItinerarySegment[] = [];

  // The null passthrough holds for an empty chain too: the same reference back.
  expect(substituteLiveSegment(segments, null)).toBe(segments);
});

/**
 * graphqlAnalysis is a Data-API analysis block carrying the UPPER_CASE
 * surface/way-type values and the camelCase indices the wire returns, so a test
 * can prove graphqlRouteToLiveRoute renames the indices to snake_case and
 * normalizes the values to the persisted REST vocabulary.
 */
const graphqlAnalysis: GeometryAnalysis = {
  advisories: {
    restrictedAccess: false,
    roadAccessInfo: [],
    tollway: false,
    tollwayInfo: [],
  },
  elevation: {
    altitude: { max: 320, min: 80 },
    ascent: 240,
    descent: 30,
    gradient: { max: 18, min: -5 },
  },
  elevations: [80, 200, 320],
  slopeInfo: [{ fromIndex: 0, toIndex: 1, value: 15 }],
  speedInfo: [{ fromIndex: 0, toIndex: 2, value: 6.2 }],
  surfaceInfo: [{ fromIndex: 0, toIndex: 2, value: "FINE_GRAVEL" }],
  // A cycling profile grades on the mountain-biking scale, so the value names
  // that scale and the normalization has to reach the mtb-* half of the enum.
  trailDifficultyInfo: [{ fromIndex: 0, toIndex: 2, value: "MTB_2" }],
  wayTypeInfo: [{ fromIndex: 0, toIndex: 2, value: "CYCLEWAY" }],
};

/**
 * WireBandKey is the set of per-stretch band families the wire analysis publishes,
 * derived from the type rather than listed. `advisories` nests two `*Info` arrays of its
 * own one level deeper, and those are route-level flags rather than per-stretch analysis,
 * so the TOP-LEVEL `*Info` keys are exactly the families a segment carries.
 */
type WireBandKey = Extract<keyof GeometryAnalysis, `${string}Info`>;

/**
 * bandReaders reads each live band family off the persisted segment it projects onto,
 * serialized so families with different value vocabularies compare the same way.
 *
 * The `satisfies` is what stops it going stale: add a family to LiveSegmentRouteAnalysis
 * and this object is a tsc error until it gains a reader, so the loop below can never
 * silently skip one. A hand-kept list without it would be a gate that quietly stopped
 * covering the thing it was written for.
 */
const bandReaders = {
  slopeInfo: (segment: ItinerarySegment) => JSON.stringify(segment.slope_info),
  speedInfo: (segment: ItinerarySegment) => JSON.stringify(segment.speed_info),
  surfaceInfo: (segment: ItinerarySegment) => JSON.stringify(segment.surface_info),
  trailDifficultyInfo: (segment: ItinerarySegment) => JSON.stringify(segment.trail_difficulty_info),
  wayTypeInfo: (segment: ItinerarySegment) => JSON.stringify(segment.way_type_info),
} satisfies Record<keyof LiveSegmentRouteAnalysis, (segment: ItinerarySegment) => string>;

test("the live analysis covers every band family the wire publishes, and invents none", () => {
  // A wire band family the projection ignores leaves every suite green and the live preview
  // with no bands of that family until a save round-trips, as `speedInfo` would. An equality
  // rather than a subset, so a key with no wire counterpart fails too: that is a band nothing
  // will ever fill.
  //
  // Pinning the INTERFACE reaches the schema and the converter without naming either: the
  // schema is `satisfies z.ZodType<LiveSegmentRouteAnalysis>` and the converter's return is
  // annotated, so a family added here and nowhere else is a tsc error in both.
  expectTypeOf<WireBandKey>().toEqualTypeOf<keyof LiveSegmentRouteAnalysis>();
});

test("the live analysis schema validates every band family the interface declares", () => {
  // The `satisfies` on the schema is a type-level claim about a runtime object, and Zod's
  // assignability is not obviously strict enough to be relied on unexamined. Reading the
  // shape's own keys settles it rather than assuming it.
  expect(Object.keys(liveSegmentRouteAnalysisSchema.shape).sort()).toEqual(
    Object.keys(bandReaders).sort(),
  );
});

test("overlayRouteAnalysis lands every band family on the segment it projects onto", () => {
  // The type pin above cannot reach this one. overlayRouteAnalysis spreads `...base` first,
  // so a family it forgets to overlay is still PRESENT on the result and still type-checks:
  // it is just the base's stale value. Only a runtime read catches that.
  const base = baseSegment();
  const projected = overlayRouteAnalysis(base, {
    analysis: graphqlAnalysisToEntries(graphqlAnalysis),
  });

  // Every family in the fixture differs from the base's, so an unchanged read means the
  // overlay dropped it rather than that the two happened to agree.
  for (const [family, read] of Object.entries(bandReaders)) {
    expect(read(projected), `${family} was not overlaid onto the segment`).not.toBe(read(base));
  }
});

test("graphqlRouteToLiveRoute renames the analysis indices and normalizes the enum values", () => {
  const itinerary: GraphqlRouteShape = {
    analysis: graphqlAnalysis,
    distance: 4200,
    duration: 1800,
    elevation: {
      altitude: { max: 320, min: 80 },
      ascent: 240,
      descent: 30,
      gradient: { max: 18, min: -5 },
    },
    geometry: {
      coordinates: [
        [0, 0, 80],
        [1, 1, 320],
      ],
      type: "LineString",
    },
  };

  const live = graphqlRouteToLiveRoute(itinerary);

  // The metrics + geometry carry through unchanged.
  expect(live.distance).toBe(4200);
  expect(live.duration).toBe(1800);
  expect(live.geometry).toEqual(itinerary.geometry);

  // The elevation summary flattens the altitude/gradient ranges into min/max
  // fields the persisted segment carries.
  expect(live.elevation).toEqual({
    altitudeMax: 320,
    altitudeMin: 80,
    ascent: 240,
    descent: 30,
    gradientMax: 18,
    gradientMin: -5,
  });

  // The analysis indices are renamed to snake_case and the UPPER_CASE values are
  // normalized to the lower-case, hyphenated REST vocabulary the panel renders. The slope
  // and speed bands carry plain numbers through unchanged: they have no vocabulary to
  // normalize, which is exactly why the converter passes them an identity.
  expect(live.analysis).toEqual({
    slopeInfo: [{ from_index: 0, to_index: 1, value: 15 }],
    speedInfo: [{ from_index: 0, to_index: 2, value: 6.2 }],
    surfaceInfo: [{ from_index: 0, to_index: 2, value: "fine-gravel" }],
    trailDifficultyInfo: [{ from_index: 0, to_index: 2, value: "mtb-2" }],
    wayTypeInfo: [{ from_index: 0, to_index: 2, value: "cycleway" }],
  });
});

test("graphqlRouteToLiveRoute leaves the optional blocks undefined when the itinerary omits them", () => {
  // A 2D-only response carries no elevation/analysis; the converter passes the
  // absence through so the projector keeps the base segment's values.
  const itinerary: GraphqlRouteShape = {
    distance: 1500,
    duration: 600,
    geometry: {
      coordinates: [
        [0, 0],
        [1, 1],
      ],
      type: "LineString",
    },
  };

  const live = graphqlRouteToLiveRoute(itinerary);

  expect(live.analysis).toBeUndefined();
  expect(live.elevation).toBeUndefined();
  expect(live.roadAccessInfo).toBeUndefined();
  expect(live.distance).toBe(1500);
});

test("graphqlRouteToLiveRoute carries the restricted stretches in the shape a segment stores them", () => {
  const live = graphqlRouteToLiveRoute({
    analysis: {
      ...graphqlAnalysis,
      advisories: {
        restrictedAccess: true,
        roadAccessInfo: [
          { fromIndex: 0, toIndex: 1, values: ["DESTINATION", "PRIVATE"] },
          // Information rather than a hazard, carried all the same: what a stretch is shown as is
          // decided where it is shown.
          { fromIndex: 1, toIndex: 2, values: ["AGRICULTURAL"] },
        ],
        tollway: false,
        tollwayInfo: [],
      },
    },
    distance: 4200,
    duration: 1800,
    geometry: {
      coordinates: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
      type: "LineString",
    },
  });

  expect(live.roadAccessInfo).toEqual([
    { from_index: 0, to_index: 1, values: ["destination", "private"] },
    { from_index: 1, to_index: 2, values: ["agricultural"] },
  ]);
});

test("graphqlRoadAccessToInfo spells every Data-API access value as the segment does", () => {
  const every = [
    "AGRICULTURAL",
    "CUSTOMERS",
    "DELIVERY",
    "DESTINATION",
    "FORESTRY",
    "NO",
    "PERMISSIVE",
    "PERMIT",
    "PRIVATE",
    "RESTRICTED",
    "SERVICE",
    "UNKNOWN",
  ] as const;

  const [info] = graphqlRoadAccessToInfo({
    restrictedAccess: true,
    roadAccessInfo: [{ fromIndex: 0, toIndex: 3, values: [...every] }],
    tollway: false,
    tollwayInfo: [],
  });

  expect(info?.values).toEqual(every.map((value) => value.toLowerCase()));
});

test("a live segment takes the route's restricted stretches, and keeps its own when the route has none", () => {
  const stretches = [{ from_index: 0, to_index: 1, values: ["permit" as const] }];

  expect(
    overlayRouteAnalysis(baseSegment(), { roadAccessInfo: stretches }).road_access_info,
  ).toEqual(stretches);
  expect(overlayRouteAnalysis(baseSegment(), {}).road_access_info).toBeNull();
});

test("toRestSurface maps every Data-API surface value onto the full REST surface vocabulary", () => {
  // Every generated Data-API surface value resolves to a REST value the persisted segment
  // carries, and every REST value is reached exactly once, so the projection is a bijection and
  // a new surface classification on either side must be mapped here rather than silently
  // unreachable.
  const mapped = dataSurfaceTypeSchema.options.map((value) => toRestSurface(value));

  expect(new Set(mapped)).toEqual(new Set(surfaceTypeSchema.options));
  expect(mapped.length).toBe(surfaceTypeSchema.options.length);
});

test("toRestWayType maps every Data-API way-type value onto the full REST way-type vocabulary", () => {
  // The way-type projection is a bijection over the full generated unions for the same reason,
  // so a new way-type classification is caught rather than dropped.
  const mapped = dataWayTypeSchema.options.map((value) => toRestWayType(value));

  expect(new Set(mapped)).toEqual(new Set(wayTypeSchema.options));
  expect(mapped.length).toBe(wayTypeSchema.options.length);
});

test("toRestTrailDifficulty maps every Data-API grade onto the full REST difficulty vocabulary", () => {
  // The difficulty projection spans BOTH grading scales in one map, so the bijection is what
  // proves neither half was dropped: a SAC grade lost here would silently downgrade a hiking
  // itinerary to unclassified, and an mtb grade lost here would do the same to a bike itinerary.
  const mapped = dataTrailDifficultyTypeSchema.options.map((value) => toRestTrailDifficulty(value));

  expect(new Set(mapped)).toEqual(new Set(trailDifficultyTypeSchema.options));
  expect(mapped.length).toBe(trailDifficultyTypeSchema.options.length);
});

test("the two difficulty scales share only unknown, so a grade names its own scale", () => {
  // The merged enum rests on this: because the SAC words and the mtb-* codes never collide,
  // a reader resolves the scale from the value alone and never needs the activity. A future
  // grade added to both halves under one name would break every scale-naming caller at once.
  const sac = trailDifficultyTypeSchema.options.filter(
    (value) => value !== "unknown" && !value.startsWith("mtb-"),
  );
  const mtb = trailDifficultyTypeSchema.options.filter((value) => value.startsWith("mtb-"));

  expect(sac.length + mtb.length).toBe(trailDifficultyTypeSchema.options.length - 1);
  expect(sac.some((value) => mtb.includes(value))).toBe(false);
});

test("routeLineOf reads a route answered as a collection of lines as one line", () => {
  const line = routeLineOf({
    geometries: [
      {
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        type: "LineString",
      },
      { coordinates: [[6, 45]], type: "MultiPoint" },
      {
        coordinates: [
          [6.1, 45.1],
          [6.2, 45.2],
        ],
        type: "LineString",
      },
    ],
    type: "GeometryCollection",
  });

  expect(line).toEqual({
    coordinates: [
      [6, 45],
      [6.1, 45.1],
      [6.1, 45.1],
      [6.2, 45.2],
    ],
    type: "LineString",
  });
});

test("routeLineOf hands a route answered as a line back as it is", () => {
  const answered = {
    coordinates: [
      [6, 45],
      [6.1, 45.1],
    ],
    type: "LineString" as const,
  };

  expect(routeLineOf(answered)).toBe(answered);
});

test("overlayRouteAnalysis reads a route with no stretches as not analysed, never the saved line's", () => {
  // A stretch is a window of indexes into one line: the saved segment's would point into a
  // geometry the route replaced.
  const saved = {
    ...baseSegment(),
    road_access_info: [{ from_index: 0, to_index: 3, values: ["private" as const] }],
  };

  expect(overlayRouteAnalysis(saved, {}).road_access_info).toBeNull();
  expect(
    overlayRouteAnalysis(saved, {
      roadAccessInfo: [{ from_index: 1, to_index: 2, values: ["no"] }],
    }).road_access_info,
  ).toEqual([{ from_index: 1, to_index: 2, values: ["no"] }]);
});
