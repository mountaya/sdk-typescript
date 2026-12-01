import type { Position } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "../../data/rules/itinerary.js";
import { haversineMeters } from "../../geo/rules/geodesy.js";
import { convertSlope } from "../../units/rules/conversions.js";
import type { RouteGeometry } from "./plan.js";
import {
  bearingDegBetween,
  continuousLine,
  cumulativeMeters,
  cursorAtFraction,
  elevationAtFraction,
  findVertexIndex,
  groundMetersAt,
  itineraryToRouteGeometry,
  type LngLat,
  pointAtMeters,
  routeGroundMeters,
  routeHeadingDeg,
  routeLengthMeters,
  slopeDegAtFraction,
  tangentBearingAtMeters,
} from "./route.js";

/**
 * The itinerary geometry is sampled at the equator (latitude 0) so a one-degree step
 * in longitude is a known, constant arc length: about 111,194.93 m. That makes a
 * lng-0..3 line a ruler whose cumulative distances are predictable to the meter,
 * which is what the binary search, interpolation, and bearing assertions below
 * pin against.
 */
const METERS_PER_DEGREE_AT_EQUATOR = 111_194.926_644_558_73;

/** equatorLine runs east along latitude 0 from longitude 0 to 3, one vertex per degree. */
const equatorLine: LngLat[] = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
];

/**
 * lineSegment builds an itinerary segment whose geometry is a GeometryCollection
 * wrapping a single LineString, the shape the itinerary adapter reads. The
 * coordinates may carry a third (altitude) entry, which itineraryToRouteGeometry
 * lifts into the elevations channel.
 */
const lineSegment = (id: string, coordinates: Position[]): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: null,
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  descent: null,
  description: null,
  distance: null,
  duration: null,
  geojson: { geometries: [{ coordinates, type: "LineString" }], type: "GeometryCollection" },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id,
  itinerary_id: "itin-1",
  mode: "linestring",
  name: `Segment ${id}`,
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: [],
  speed: null,
  start_at: null,
  steps: [],
  surface_info: [],
  trail_difficulty_info: [],
  speed_info: [],
  way_type_info: [],
});

/** makeItinerary wraps the given segments in an itinerary with no waypoints. */
const makeItinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  etag: '"d1"',
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  segments,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

describe("cumulativeMeters", () => {
  test("starts at 0 and adds each leg's great-circle distance", () => {
    const cumulative = cumulativeMeters(equatorLine);

    expect(cumulative[0]).toBe(0);
    expect(cumulative[1]).toBeCloseTo(METERS_PER_DEGREE_AT_EQUATOR, 2);
    expect(cumulative[2]).toBeCloseTo(METERS_PER_DEGREE_AT_EQUATOR * 2, 2);
    expect(cumulative[3]).toBeCloseTo(METERS_PER_DEGREE_AT_EQUATOR * 3, 2);
  });

  test("yields a single 0 for a one-vertex line and an empty array for an empty line", () => {
    expect(cumulativeMeters([[1, 1]])).toEqual([0]);
    expect(cumulativeMeters([])).toEqual([]);
  });
});

describe("routeLengthMeters", () => {
  test("returns the last cumulative entry as the total length", () => {
    expect(routeLengthMeters(equatorLine)).toBeCloseTo(METERS_PER_DEGREE_AT_EQUATOR * 3, 2);
  });

  test("returns 0 for a line that cannot describe a length", () => {
    expect(routeLengthMeters([[1, 1]])).toBe(0);
    expect(routeLengthMeters([])).toBe(0);
  });
});

describe("findVertexIndex", () => {
  // The cumulative array is ascending, so the search is exercised against the
  // equator ruler whose entries are known.
  const cumulative = cumulativeMeters(equatorLine);

  test("resolves a target of 0 to the first vertex rather than falling through a falsy check", () => {
    // The first cumulative entry is a legitimate 0; a `!target` guard would pin
    // every lookup to index 0, so this asserts the `=== undefined` distinction
    // holds for the boundary value.
    expect(findVertexIndex(cumulative, 0)).toBe(0);
  });

  test("returns the first vertex for a target below the first cumulative distance", () => {
    expect(findVertexIndex(cumulative, -5)).toBe(0);
  });

  test("returns the last index for a target at or past the end", () => {
    const last = cumulative[cumulative.length - 1] ?? 0;
    expect(findVertexIndex(cumulative, last)).toBe(3);
    expect(findVertexIndex(cumulative, last + 1_000)).toBe(3);
  });

  test("lands on a vertex whose cumulative distance equals the target", () => {
    const atVertexTwo = cumulative[2] ?? 0;
    expect(findVertexIndex(cumulative, atVertexTwo)).toBe(2);
  });

  test("returns the bracketing vertex for a target between two vertices", () => {
    const firstLeg = cumulative[1] ?? 0;
    const secondVertex = cumulative[2] ?? 0;
    expect(findVertexIndex(cumulative, firstLeg / 2)).toBe(0);
    expect(findVertexIndex(cumulative, (firstLeg + secondVertex) / 2)).toBe(1);
  });

  test("returns 0 for an empty cumulative array", () => {
    expect(findVertexIndex([], 100)).toBe(0);
  });
});

describe("pointAtMeters", () => {
  test("clamps a target at or below 0 to the first vertex", () => {
    expect(pointAtMeters(equatorLine, 0)).toEqual([0, 0]);
    expect(pointAtMeters(equatorLine, -1_000)).toEqual([0, 0]);
  });

  test("clamps a target at or past the end to the last vertex", () => {
    const total = routeLengthMeters(equatorLine);
    expect(pointAtMeters(equatorLine, total)).toEqual([3, 0]);
    expect(pointAtMeters(equatorLine, total + 1_000)).toEqual([3, 0]);
  });

  test("interpolates linearly between the two bracketing vertices", () => {
    // Half of the first leg's length sits at longitude 0.5 on the equator.
    const half = METERS_PER_DEGREE_AT_EQUATOR / 2;
    const [lng, lat] = pointAtMeters(equatorLine, half);
    expect(lng).toBeCloseTo(0.5, 6);
    expect(lat).toBeCloseTo(0, 6);
  });

  test("returns [0, 0] for an empty line", () => {
    expect(pointAtMeters([], 100)).toEqual([0, 0]);
  });

  test("returns the single vertex for a one-vertex line", () => {
    expect(pointAtMeters([[2, 2]], 100)).toEqual([2, 2]);
  });

  test("returns the shared coordinate for a zero-length span of duplicate vertices", () => {
    // A line of identical points has total length 0, so any target resolves to
    // that one coordinate rather than dividing by a zero span.
    const duplicate: LngLat[] = [
      [4, 4],
      [4, 4],
    ];
    expect(pointAtMeters(duplicate, 50)).toEqual([4, 4]);
  });
});

describe("pointAtMeters across the antimeridian", () => {
  /** A 22 km leg along the equator that crosses the antimeridian eastward. */
  const eastward: LngLat[] = [
    [179.9, 0],
    [-179.9, 0],
  ];

  test("interpolates a leg that crosses the line the short way round", () => {
    const total = routeLengthMeters(eastward);

    // The leg is 0.2 degrees long, so its middle is on the antimeridian. As written, the two
    // longitudes are 359.8 apart and their mean is the prime meridian.
    const [lng, lat] = pointAtMeters(eastward, total / 2);

    expect(Math.abs(Math.abs(lng) - 180)).toBeLessThan(0.1);
    expect(lat).toBe(0);
    expect(haversineMeters([lng, lat], [180, 0])).toBeLessThan(1);
  });

  test("continues the longitude from the leg's first vertex, past 180 where it crosses eastward", () => {
    const total = routeLengthMeters(eastward);

    expect(pointAtMeters(eastward, total / 4)[0]).toBeCloseTo(179.95, 9);
    expect(pointAtMeters(eastward, (total * 3) / 4)[0]).toBeCloseTo(180.05, 9);
  });

  test("continues below -180 where the leg crosses westward", () => {
    const westward: LngLat[] = [
      [-179.9, 0],
      [179.9, 0],
    ];
    const total = routeLengthMeters(westward);

    expect(pointAtMeters(westward, (total * 3) / 4)[0]).toBeCloseTo(-180.05, 9);
  });

  test("stays on the leg at every distance along it", () => {
    const total = routeLengthMeters(eastward);

    for (let step = 0; step <= 20; step += 1) {
      const point = pointAtMeters(eastward, (total * step) / 20);

      // Never farther from the leg's start than the leg is long.
      expect(haversineMeters(point, [179.9, 0])).toBeLessThanOrEqual(total + 1e-6);
    }
  });

  test("answers a leg that does not cross the line digit for digit", () => {
    const leg: LngLat[] = [
      [6.86, 45.85],
      [6.9, 45.86],
    ];
    const total = routeLengthMeters(leg);
    const ratio = 0.3;

    expect(pointAtMeters(leg, total * ratio)).toEqual([
      6.86 + (6.9 - 6.86) * ((total * ratio) / total),
      45.85 + (45.86 - 45.85) * ((total * ratio) / total),
    ]);
  });
});

describe("continuousLine", () => {
  test("writes each vertex the short way round from the one before it", () => {
    expect(
      continuousLine([
        [179.9, 0],
        [-179.9, 0],
        [-179.8, 1],
      ]),
    ).toEqual([
      [179.9, 0],
      [180.1, 0],
      [180.2, 1],
    ]);
  });

  test("continues below -180 for a route that crosses westward", () => {
    const line = continuousLine([
      [-179.9, 0],
      [179.9, 0],
      [179.8, 0],
    ]);

    expect(line[1]?.[0]).toBeCloseTo(-180.1, 9);
    expect(line[2]?.[0]).toBeCloseTo(-180.2, 9);
  });

  test("joins a route cut in two at the antimeridian", () => {
    // The GeoJSON specification asks for a line across the antimeridian to be cut there, so the
    // same meridian is written 180 and then -180.
    expect(
      continuousLine([
        [179.9, 0],
        [180, 0],
        [-180, 0],
        [-179.9, 0],
      ]).map(([lng]) => lng),
    ).toEqual([179.9, 180, 180, 180.1]);
  });

  test("returns to the written longitudes when a route crosses back", () => {
    expect(
      continuousLine([
        [179.9, 0],
        [-179.9, 0],
        [179.9, 1],
        [179.8, 1],
      ]).map(([lng]) => lng),
    ).toEqual([179.9, 180.1, 179.9, 179.8]);
  });

  test("copies a route that never crosses the line digit for digit", () => {
    const line: LngLat[] = [
      [6.86, 45.85],
      [6.9, 45.86],
      [-0.5, 44],
      [0.5, 44],
    ];
    const copy = continuousLine(line);

    expect(copy).toEqual(line);
    expect(copy).not.toBe(line);
    expect(copy[0]).not.toBe(line[0]);
  });

  test("keeps a vertex that names no meridian as it is written and reads past it", () => {
    const line = continuousLine([
      [179.9, 0],
      [Number.NaN, 0],
      [-179.9, 0],
    ]);

    expect(line[1]?.[0]).toBeNaN();
    expect(line[2]?.[0]).toBeCloseTo(180.1, 9);
  });

  test("answers an empty line and a single vertex", () => {
    expect(continuousLine([])).toEqual([]);
    expect(continuousLine([[190, 5]])).toEqual([[190, 5]]);
  });
});

describe("bearingDegBetween", () => {
  test("returns 0 for two identical points, which have no defined heading", () => {
    expect(bearingDegBetween([5, 45], [5, 45])).toBe(0);
  });

  test("returns the four cardinal headings", () => {
    // East/west run along the equator; north/south run along a meridian.
    expect(bearingDegBetween([0, 0], [1, 0])).toBeCloseTo(90, 6);
    expect(bearingDegBetween([1, 0], [0, 0])).toBeCloseTo(270, 6);
    expect(bearingDegBetween([0, 0], [0, 1])).toBeCloseTo(0, 6);
    expect(bearingDegBetween([0, 1], [0, 0])).toBeCloseTo(180, 6);
  });
});

describe("tangentBearingAtMeters", () => {
  test("samples the heading by looking ahead along the itinerary", () => {
    // Mid-itinerary on an eastward line, a short lookahead points due east.
    const heading = tangentBearingAtMeters(equatorLine, METERS_PER_DEGREE_AT_EQUATOR, 10);
    expect(heading).toBeCloseTo(90, 4);
  });

  test("falls back to the final leg's heading at the itinerary end where the lookahead collapses", () => {
    // At the very end the ahead-point clamps onto the cursor, so the heading
    // comes from the last leg (due east) instead of snapping to 0.
    const total = routeLengthMeters(equatorLine);
    const heading = tangentBearingAtMeters(equatorLine, total, 100);
    expect(heading).toBeCloseTo(90, 4);
  });

  test("reads the last leg that has a length at the end of a route that repeats its last vertex", () => {
    // A routed line often writes its final coordinate twice. The last pair of vertices then has
    // no heading, and the leg before it is the one the camera was travelling.
    const repeated: LngLat[] = [
      [0, 0],
      [1, 0],
      [1, 0],
    ];
    const total = routeLengthMeters(repeated);

    expect(tangentBearingAtMeters(repeated, total, 120)).toBeCloseTo(90, 4);
    expect(
      tangentBearingAtMeters(
        [
          [0, 0],
          [1, 0],
          [1, 0],
          [1, 0],
        ],
        total,
        120,
      ),
    ).toBeCloseTo(90, 4);
  });

  test("reads the first leg that has a length at the start of a route that repeats its first vertex", () => {
    // No leg up to the cursor has a length, so the leg the route leaves on is the one read. A
    // loop that starts on a vertex written twice sets out on that leg too.
    const a: LngLat = [6, 45];
    const b: LngLat = [6.1, 45];
    const c: LngLat = [6.1, 45.1];

    expect(tangentBearingAtMeters([a, a, b], 0, 0)).toBeCloseTo(bearingDegBetween(a, b), 6);
    expect(routeHeadingDeg([a, a, b, c, a])).toBeCloseTo(bearingDegBetween(a, b), 6);
  });

  test("reads the bracketing leg's heading where the lookahead is zero", () => {
    // East along the equator, then north along a meridian. Halfway up the second leg the
    // bracketing leg heads north, and the leg before it heads east.
    const corner: LngLat[] = [
      [0, 0],
      [1, 0],
      [1, 1],
    ];
    const cumulative = cumulativeMeters(corner);
    const halfwayUp = ((cumulative[1] ?? 0) + (cumulative[2] ?? 0)) / 2;

    expect(tangentBearingAtMeters(corner, halfwayUp, 0)).toBeCloseTo(0, 4);
    // Halfway along the first leg it is that leg's.
    expect(tangentBearingAtMeters(corner, (cumulative[1] ?? 0) / 2, 0)).toBeCloseTo(90, 4);
    // On the corner itself the cursor sits at the start of the second leg.
    expect(tangentBearingAtMeters(corner, cumulative[1] ?? 0, 0)).toBeCloseTo(0, 4);
  });

  test("answers 0 for a line with no leg that has a length", () => {
    expect(
      tangentBearingAtMeters(
        [
          [4, 4],
          [4, 4],
        ],
        0,
        50,
      ),
    ).toBe(0);
    expect(tangentBearingAtMeters([[4, 4]], 0, 50)).toBe(0);
    expect(tangentBearingAtMeters([], 0, 50)).toBe(0);
  });

  test("heads east across the antimeridian", () => {
    const across: LngLat[] = [
      [179.9, 0],
      [-179.9, 0],
    ];

    expect(tangentBearingAtMeters(across, routeLengthMeters(across) / 2, 100)).toBeCloseTo(90, 4);
  });
});

describe("cursorAtFraction", () => {
  test("clamps a fraction below 0 to the itinerary start", () => {
    const cursor = cursorAtFraction(equatorLine, -0.5, 10);
    expect(cursor.point[0]).toBeCloseTo(0, 6);
    expect(cursor.point[1]).toBeCloseTo(0, 6);
    expect(cursor.index).toBe(0);
  });

  test("clamps a fraction above 1 to the itinerary end", () => {
    const cursor = cursorAtFraction(equatorLine, 1.5, 10);
    expect(cursor.point[0]).toBeCloseTo(3, 6);
    expect(cursor.point[1]).toBeCloseTo(0, 6);
    expect(cursor.index).toBe(equatorLine.length - 1);
  });

  test("maps the midpoint fraction to the middle of the itinerary with an eastward heading", () => {
    const cursor = cursorAtFraction(equatorLine, 0.5, 10);
    expect(cursor.point[0]).toBeCloseTo(1.5, 6);
    expect(cursor.bearingDeg).toBeCloseTo(90, 4);
  });
});

describe("itineraryToRouteGeometry", () => {
  test("flattens a 2D itinerary into a line with no elevations", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [6.5, 45.5],
        [7, 46],
      ]),
    ]);

    const geometry = itineraryToRouteGeometry(itinerary);

    expect(geometry).not.toBeNull();
    expect(geometry?.line).toEqual([
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ]);
    expect(geometry?.elevations).toBeUndefined();
  });

  test("lifts the third coordinate of a 3D itinerary into the matching elevations channel", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45, 1_200],
        [6.5, 45.5, 1_350],
        [7, 46, 1_500],
      ]),
    ]);

    const geometry = itineraryToRouteGeometry(itinerary);

    expect(geometry?.line).toEqual([
      [6, 45],
      [6.5, 45.5],
      [7, 46],
    ]);
    expect(geometry?.elevations).toEqual([1_200, 1_350, 1_500]);
  });

  test("drops elevations when only some vertices carry an altitude", () => {
    // An itinerary mixing 2D and 3D vertices would hand the resolver a mismatched
    // elevations array, so the whole channel is dropped rather than partially
    // filled.
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45, 1_200],
        [6.5, 45.5],
        [7, 46, 1_500],
      ]),
    ]);

    const geometry = itineraryToRouteGeometry(itinerary);

    expect(geometry?.line).toHaveLength(3);
    expect(geometry?.elevations).toBeUndefined();
  });

  test("concatenates multiple segments head-to-tail into one line", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [6.5, 45.5],
      ]),
      lineSegment("b", [
        [6.5, 45.5],
        [7, 46],
      ]),
    ]);

    const geometry = itineraryToRouteGeometry(itinerary);

    expect(geometry?.line).toEqual([
      [6, 45],
      [6.5, 45.5],
      [6.5, 45.5],
      [7, 46],
    ]);
  });

  test("narrows the line to a single segment when given its id", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [6.5, 45.5],
      ]),
      lineSegment("b", [
        [7, 46],
        [7.5, 46.5],
      ]),
    ]);

    const geometry = itineraryToRouteGeometry(itinerary, "b");

    expect(geometry?.line).toEqual([
      [7, 46],
      [7.5, 46.5],
    ]);
  });

  test("returns null for a null itinerary", () => {
    expect(itineraryToRouteGeometry(null)).toBeNull();
  });

  test("returns null for an unknown segment id", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [7, 46],
      ]),
    ]);

    expect(itineraryToRouteGeometry(itinerary, "missing")).toBeNull();
  });

  test("rejects an itinerary shorter than two vertices, since a flight needs a direction", () => {
    const itinerary = makeItinerary([lineSegment("a", [[6, 45]])]);

    expect(itineraryToRouteGeometry(itinerary)).toBeNull();
  });
});

describe("itineraryToRouteGeometry over every line a segment holds", () => {
  /** A segment whose one geometry is a MultiLineString, as a GPX converter writes two tracks. */
  const tracksSegment = (id: string, tracks: Position[][]): ItinerarySegment => ({
    ...lineSegment(id, []),
    geojson: {
      geometries: [{ coordinates: tracks, type: "MultiLineString" }],
      type: "GeometryCollection",
    },
  });

  test("walks the lines of a MultiLineString, in the order the segments are written", () => {
    const itinerary = makeItinerary([
      tracksSegment("a", [
        [
          [6.1, 45, 1_100],
          [6.11, 45, 1_110],
        ],
      ]),
      lineSegment("b", [
        [6, 45, 1_000],
        [6.01, 45, 1_010],
      ]),
    ]);

    // Read as its LineString leaves alone, the route is b by itself, while the profile's points
    // run a then b: every frame over b then reads a's altitude.
    expect(itineraryToRouteGeometry(itinerary)).toEqual({
      elevations: [1_100, 1_110, 1_000, 1_010],
      jumps: [2],
      line: [
        [6.1, 45],
        [6.11, 45],
        [6, 45],
        [6.01, 45],
      ],
    });
  });

  test("walks a MultiLineString's lines and a LineString beside it in document order", () => {
    const mixed: ItinerarySegment = {
      ...lineSegment("a", []),
      geojson: {
        geometries: [
          {
            coordinates: [
              [
                [6, 45],
                [6.01, 45],
              ],
              [
                [6.02, 45],
                [6.03, 45],
              ],
            ],
            type: "MultiLineString",
          },
          {
            coordinates: [
              [6.04, 45],
              [6.05, 45],
            ],
            type: "LineString",
          },
          { coordinates: [[7, 46]], type: "MultiPoint" },
        ],
        type: "GeometryCollection",
      },
    };

    const geometry = itineraryToRouteGeometry(makeItinerary([mixed]));

    expect(geometry?.line.map(([lng]) => lng)).toEqual([6, 6.01, 6.02, 6.03, 6.04, 6.05]);
    expect(geometry?.jumps).toEqual([2, 4]);
  });
});

describe("itineraryToRouteGeometry and the jumps between its lines", () => {
  test("states no jump for a route read off one line", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [6.01, 45],
      ]),
    ]);

    expect(itineraryToRouteGeometry(itinerary)).toEqual({
      line: [
        [6, 45],
        [6.01, 45],
      ],
    });
  });

  test("names the vertex each later line starts on, whether or not the lines meet", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [6.01, 45],
      ]),
      lineSegment("b", [
        [6.01, 45],
        [6.02, 45],
        [6.03, 45],
      ]),
      lineSegment("c", [
        [6.07, 45],
        [6.08, 45],
      ]),
    ]);

    expect(itineraryToRouteGeometry(itinerary)?.jumps).toEqual([2, 5]);
  });

  test("starts no jump on a line that holds no vertex naming a place", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6, 45],
        [6.01, 45],
      ]),
      lineSegment("b", [[Number.NaN, 45]]),
      lineSegment("c", [
        [6.07, 45],
        [6.08, 45],
      ]),
    ]);

    expect(itineraryToRouteGeometry(itinerary)?.jumps).toEqual([2]);
  });
});

describe("routeGroundMeters", () => {
  const apart: RouteGeometry = {
    jumps: [2],
    line: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ],
  };

  test("is the route's own length at each vertex where it states no jump", () => {
    expect(routeGroundMeters({ line: equatorLine })).toEqual(cumulativeMeters(equatorLine));
  });

  test("charges nothing for the leg that reaches a vertex a line starts on", () => {
    const ground = routeGroundMeters(apart);

    expect(ground[0]).toBe(0);
    expect(ground[1]).toBeCloseTo(METERS_PER_DEGREE_AT_EQUATOR, 3);
    expect(ground[2]).toBe(ground[1]);
    expect(ground[3]).toBeCloseTo(2 * METERS_PER_DEGREE_AT_EQUATOR, 3);
  });

  test("reads a jump that names no leg of the line as no jump", () => {
    const strays: RouteGeometry = { ...apart, jumps: [0, -1, 1.5, 4, Number.NaN] };

    expect(routeGroundMeters(strays)).toEqual(cumulativeMeters(apart.line));
  });
});

describe("groundMetersAt", () => {
  const apart: RouteGeometry = {
    jumps: [2],
    line: [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ],
  };
  const cumulative = cumulativeMeters(apart.line);
  const ground = routeGroundMeters(apart, cumulative);

  test("follows the flight where it is over a line", () => {
    const meters = 0.5 * METERS_PER_DEGREE_AT_EQUATOR;

    expect(groundMetersAt(cumulative, ground, meters)).toBeCloseTo(meters, 3);
  });

  test("holds the distance the line before a jump ended on while the flight crosses it", () => {
    const within = 1.5 * METERS_PER_DEGREE_AT_EQUATOR;

    expect(groundMetersAt(cumulative, ground, within)).toBeCloseTo(METERS_PER_DEGREE_AT_EQUATOR, 3);
  });

  test("runs on from that distance once the flight is over the next line", () => {
    const past = 2.5 * METERS_PER_DEGREE_AT_EQUATOR;

    expect(groundMetersAt(cumulative, ground, past)).toBeCloseTo(
      1.5 * METERS_PER_DEGREE_AT_EQUATOR,
      3,
    );
  });

  test("stops at the route's two ends", () => {
    expect(groundMetersAt(cumulative, ground, -5)).toBe(0);
    expect(groundMetersAt(cumulative, ground, 9e9)).toBe(ground[3]);
    expect(groundMetersAt([], [], 10)).toBe(0);
  });
});

describe("itineraryToRouteGeometry over coordinates that name no place", () => {
  test("leaves out a vertex holding a non-finite coordinate, with its elevation", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6.86, 45.85, 1000],
        [Number.NaN, 45.86, 1010],
        [6.88, Number.POSITIVE_INFINITY, 1020],
        [6.9, 45.87, 1030],
      ]),
    ]);

    // Kept, one such vertex would turn the route's length, and with it every pose, into NaN.
    expect(itineraryToRouteGeometry(itinerary)).toEqual({
      elevations: [1000, 1030],
      line: [
        [6.86, 45.85],
        [6.9, 45.87],
      ],
    });
  });

  test("drops the elevations where one of them is no finite number", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6.86, 45.85, 1000],
        [6.88, 45.86, Number.NaN],
        [6.9, 45.87, 1030],
      ]),
    ]);

    expect(itineraryToRouteGeometry(itinerary)).toEqual({
      line: [
        [6.86, 45.85],
        [6.88, 45.86],
        [6.9, 45.87],
      ],
    });
  });

  test("has no route where fewer than two vertices name a place", () => {
    const itinerary = makeItinerary([
      lineSegment("a", [
        [6.86, 45.85],
        [Number.NaN, Number.NaN],
      ]),
    ]);

    expect(itineraryToRouteGeometry(itinerary)).toBeNull();
  });
});

/**
 * climb builds a straight route east along the equator, one vertex every 100 m, whose elevation
 * is read off `elevationAt` at each vertex's distance from the start.
 */
const climb = (lengthMeters: number, elevationAt: (meters: number) => number): RouteGeometry => {
  const vertices = Math.round(lengthMeters / 100) + 1;

  return {
    elevations: Array.from({ length: vertices }, (_, index) => elevationAt(index * 100)),
    line: Array.from({ length: vertices }, (_, index): LngLat => [
      (index * 100) / METERS_PER_DEGREE_AT_EQUATOR,
      0,
    ]),
  };
};

describe("elevationAtFraction", () => {
  const evenClimb = climb(1_000, (meters) => meters / 10);

  test("interpolates between the two vertices that bracket the progress", () => {
    expect(elevationAtFraction(evenClimb, 0)).toBe(0);
    expect(elevationAtFraction(evenClimb, 1)).toBe(100);
    expect(elevationAtFraction(evenClimb, 0.5)).toBeCloseTo(50, 6);
    // 0.25 of the way is halfway along the third leg.
    expect(elevationAtFraction(evenClimb, 0.25)).toBeCloseTo(25, 6);
  });

  test("clamps the progress to the route", () => {
    expect(elevationAtFraction(evenClimb, -0.5)).toBe(0);
    expect(elevationAtFraction(evenClimb, 1.5)).toBe(100);
  });

  test("answers null for a route with no elevations, or with a count that does not match its line", () => {
    expect(elevationAtFraction({ line: evenClimb.line }, 0.5)).toBeNull();
    expect(elevationAtFraction({ elevations: [], line: [] }, 0.5)).toBeNull();
    expect(elevationAtFraction({ elevations: [1, 2, 3], line: evenClimb.line }, 0.5)).toBeNull();
  });

  test("reads the one elevation of a route that has no length", () => {
    const still: RouteGeometry = {
      elevations: [1200, 1300],
      line: [
        [6.86, 45.85],
        [6.86, 45.85],
      ],
    };

    expect(elevationAtFraction(still, 0.5)).toBe(1200);
    expect(elevationAtFraction({ elevations: [1200], line: [[6.86, 45.85]] }, 0.5)).toBe(1200);
  });

  test("reads the elevation before a pair of vertices written at one place", () => {
    const stepped: RouteGeometry = {
      elevations: [0, 10, 40, 50],
      line: [
        [0, 0],
        [0.001, 0],
        [0.001, 0],
        [0.002, 0],
      ],
    };

    // Halfway is the doubled vertex: the lookup lands on the later of the two that share the
    // distance, and interpolates on from it.
    expect(elevationAtFraction(stepped, 0.5)).toBe(40);
    expect(elevationAtFraction(stepped, 0.75)).toBeCloseTo(45, 6);
  });

  test("measures a route across the antimeridian by its real length", () => {
    const across: RouteGeometry = {
      elevations: [0, 100],
      line: [
        [179.9, 0],
        [-179.9, 0],
      ],
    };

    expect(elevationAtFraction(across, 0.25)).toBeCloseTo(25, 6);
  });
});

describe("slopeDegAtFraction", () => {
  /** The angle of a ten percent grade, about 5.71 degrees. */
  const tenPercent = convertSlope(0.1, "ratio", "degrees");
  const evenClimb = climb(1_000, (meters) => meters / 10);

  test("reads the rise over the run across the window ahead", () => {
    expect(slopeDegAtFraction(evenClimb, 0.1, 800)).toBeCloseTo(tenPercent, 6);
    expect(slopeDegAtFraction(evenClimb, 0, 100)).toBeCloseTo(tenPercent, 6);
  });

  test("is negative on a descent and 0 on the flat", () => {
    expect(
      slopeDegAtFraction(
        climb(1_000, (meters) => 500 - meters / 10),
        0.1,
        400,
      ),
    ).toBeCloseTo(-tenPercent, 6);
    expect(
      slopeDegAtFraction(
        climb(1_000, () => 500),
        0.1,
        400,
      ),
    ).toBe(0);
  });

  test("keeps reading the grade within one window of the finish", () => {
    // The window cannot run past the route's end. Divided by the whole window, the 10 m that
    // remain at 0.9 would read an eighth of the grade, and the last point would read flat.
    expect(slopeDegAtFraction(evenClimb, 0.9, 800)).toBeCloseTo(tenPercent, 6);
    expect(slopeDegAtFraction(evenClimb, 0.95, 800)).toBeCloseTo(tenPercent, 6);
    expect(slopeDegAtFraction(evenClimb, 1, 800)).toBeCloseTo(tenPercent, 6);
  });

  test("reads the whole route where it is shorter than the window", () => {
    const short = climb(200, (meters) => meters / 10);

    expect(slopeDegAtFraction(short, 0, 800)).toBeCloseTo(tenPercent, 6);
    expect(slopeDegAtFraction(short, 0.5, 800)).toBeCloseTo(tenPercent, 6);
    expect(slopeDegAtFraction(short, 1, 800)).toBeCloseTo(tenPercent, 6);
  });

  test("reads a route shorter than a meter over its own length, whatever the window", () => {
    // Half a meter that rises five centimeters. The meter a window is floored at is the
    // window's, so the run is still the route's own half meter and the grade is its own.
    const halfMeter: RouteGeometry = {
      elevations: [0, 0.05],
      line: [
        [0, 0],
        [0.5 / METERS_PER_DEGREE_AT_EQUATOR, 0],
      ],
    };

    expect(slopeDegAtFraction(halfMeter, 0, 800)).toBeCloseTo(tenPercent, 4);
    expect(slopeDegAtFraction(halfMeter, 1, 0)).toBeCloseTo(tenPercent, 4);
  });

  test("reads the stretch a window long that ends at the finish, not the last meters alone", () => {
    // Flat for 900 m, then a 30 m step over the last 100 m. Fifty meters from the finish the
    // window slides back to end there, so the slope is the 30 m over the 800 m before the
    // finish and never the wall the last meters alone would read.
    const step = climb(1_000, (meters) => (meters > 900 ? ((meters - 900) * 30) / 100 : 0));

    expect(slopeDegAtFraction(step, 0.95, 800)).toBeCloseTo(
      convertSlope(30 / 800, "ratio", "degrees"),
      6,
    );
  });

  test("answers 0 for a route with no elevations and for one with no length", () => {
    expect(slopeDegAtFraction({ line: evenClimb.line }, 0.5, 400)).toBe(0);
    expect(
      slopeDegAtFraction(
        {
          elevations: [0, 100],
          line: [
            [6.86, 45.85],
            [6.86, 45.85],
          ],
        },
        0.5,
        400,
      ),
    ).toBe(0);
  });

  test("answers 0 where an elevation in the window is no finite number", () => {
    // Read on, the slope would be NaN, and the pitch and the pacing a preset derives from it.
    const holed = climb(1_000, (meters) => (meters === 500 ? Number.NaN : meters / 10));

    expect(slopeDegAtFraction(holed, 0.45, 100)).toBe(0);
    expect(slopeDegAtFraction(holed, 0.1, 100)).toBeCloseTo(tenPercent, 6);
  });

  test("floors a window that is zero, negative or no number at a meter", () => {
    for (const lookahead of [0, -50, Number.NaN]) {
      expect(slopeDegAtFraction(evenClimb, 0.5, lookahead)).toBeCloseTo(tenPercent, 4);
    }
  });
});

describe("pointAtMeters on a line that names no place", () => {
  test("answers no position where no vertex names a place, or for a distance that is no number", () => {
    const nowhere: LngLat[] = [
      [Number.NaN, 45.9237],
      [6.9271, Number.NaN],
    ];

    expect(pointAtMeters(nowhere, 1000)).toEqual([Number.NaN, Number.NaN]);
    expect(pointAtMeters(nowhere, 0)).toEqual([Number.NaN, Number.NaN]);
    expect(
      pointAtMeters(
        [
          [6.8652, 45.9237],
          [6.9271, 45.9682],
        ],
        Number.NaN,
      ),
    ).toEqual([Number.NaN, Number.NaN]);
  });

  test("reads the vertices that name a place, as the line's length bridges the rest", () => {
    // The first vertex names no place, so the start of the line is the first one that does.
    const line: LngLat[] = [
      [Number.NaN, 45.9237],
      [6.8652, 45.9237],
      [6.9271, 45.9682],
    ];

    expect(pointAtMeters(line, 0)).toEqual([6.8652, 45.9237]);
    expect(pointAtMeters(line, 10_000_000)).toEqual([6.9271, 45.9682]);
  });
});
