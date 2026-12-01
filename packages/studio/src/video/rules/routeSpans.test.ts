import type { Geometry, Position } from "geojson";
import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";
import { haversineMeters } from "@mountaya/elements/geo";
import { buildInfoBands } from "@mountaya/elements/profile";
import { METERS_PER_KILOMETER } from "@mountaya/elements/units";

import { videoRouteSpans } from "./routeSpans.js";

/** haversineKm is the great-circle distance the bands accumulate, in kilometers. */
const haversineKm = (from: Position, to: Position): number =>
  haversineMeters(from, to) / METERS_PER_KILOMETER;

/** segment builds a segment over a line, named after its id, travelling at `speed` km/h. */
const segment = (id: string, coordinates: Position[], speed: number | null): ItinerarySegment => {
  const geojson: Geometry = {
    geometries: coordinates.length === 0 ? [] : [{ coordinates, type: "LineString" }],
    type: "GeometryCollection",
  };

  return {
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
    geojson,
    gradient_max: null,
    gradient_min: null,
    group_id: null,
    id,
    itinerary_id: "itin-1",
    mode: "linestring",
    name: `Leg ${id}`,
    position: 0,
    revision: 1,
    road_access_info: null,
    slope_info: [{ from_index: 0, to_index: Math.max(0, coordinates.length - 1), value: 3 }],
    speed,
    speed_info: [],
    start_at: null,
    steps: [],
    surface_info: [],
    trail_difficulty_info: [],
    way_type_info: [],
  };
};

/** itinerary builds an itinerary over the given chain. */
const itinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "activity-1",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Test itinerary",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "published",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

/** Two legs heading east along the 45th parallel, then one heading north. */
const first: Position[] = [
  [6, 45],
  [6.01, 45],
  [6.02, 45],
];
const second: Position[] = [
  [6.02, 45],
  [6.02, 45.03],
];

/** The length of {@link first} as the bands measure it: leg by leg. */
const firstKm = haversineKm([6, 45], [6.01, 45]) + haversineKm([6.01, 45], [6.02, 45]);
const secondKm = haversineKm([6.02, 45], [6.02, 45.03]);

test("the whole itinerary yields one span per segment, head to tail on one axis", () => {
  const spans = videoRouteSpans(
    itinerary([segment("a", first, 18), segment("b", second, null)]),
    null,
  );

  expect(spans).toEqual([
    { endKm: firstKm, name: "Leg a", speed: 5, startKm: 0 },
    { endKm: firstKm + secondKm, name: "Leg b", speed: null, startKm: firstKm },
  ]);
});

test("a single-segment recording has one span that starts at kilometer zero", () => {
  const spans = videoRouteSpans(
    itinerary([segment("a", first, 18), segment("b", second, 36)]),
    "b",
  );

  expect(spans).toEqual([{ endKm: secondKm, name: "Leg b", speed: 10, startKm: 0 }]);
});

test("a span ends where the analysis bands of the same selection end", () => {
  // The overlay reads a span and a band at one distance, so the two axes are one axis: the last
  // span's end is the last band's end, to the bit.
  const segments = [segment("a", first, 18), segment("b", second, 36)];
  const bands = buildInfoBands(segments, (entry) => entry.slope_info);

  expect(videoRouteSpans(itinerary(segments), null).at(-1)?.endKm).toBe(bands.at(-1)?.endKm);
});

test("a segment with no usable line takes no length and keeps its place", () => {
  const spans = videoRouteSpans(
    itinerary([segment("a", first, 18), segment("empty", [], 12), segment("b", second, 36)]),
    null,
  );

  expect(spans.map((span) => [span.name, span.startKm, span.endKm])).toEqual([
    ["Leg a", 0, firstKm],
    ["Leg empty", firstKm, firstKm],
    ["Leg b", firstKm, firstKm + secondKm],
  ]);
});

test("a segment drawn as a MultiLineString gives a span over every line it holds", () => {
  // Two tracks 8 km apart, the shape most GPX converters write. The span covers both tracks
  // and charges nothing for the gap between them, as the bands and the points do, so the
  // segment after it starts where the bands say it does.
  const tracks: ItinerarySegment = {
    ...segment("tracks", [], 18),
    geojson: {
      geometries: [
        {
          coordinates: [
            [
              [6, 45],
              [6.01, 45],
            ],
            [
              [6.1, 45],
              [6.11, 45],
              [6.12, 45],
            ],
          ],
          type: "MultiLineString",
        },
      ],
      type: "GeometryCollection",
    },
    slope_info: [{ from_index: 0, to_index: 4, value: 3 }],
  };
  const tracksKm =
    haversineKm([6, 45], [6.01, 45]) +
    haversineKm([6.1, 45], [6.11, 45]) +
    haversineKm([6.11, 45], [6.12, 45]);
  const segments = [tracks, segment("b", second, 36)];

  const spans = videoRouteSpans(itinerary(segments), null);

  expect(spans.map((span) => [span.name, span.startKm, span.endKm])).toEqual([
    ["Leg tracks", 0, tracksKm],
    ["Leg b", tracksKm, tracksKm + secondKm],
  ]);
  const bands = buildInfoBands(segments, (entry) => entry.slope_info);
  expect(spans.at(-1)?.endKm).toBe(bands.at(-1)?.endKm);
  // Alone, the segment is measured the same way.
  expect(videoRouteSpans(itinerary(segments), "tracks")).toEqual([
    { endKm: tracksKm, name: "Leg tracks", speed: 5, startKm: 0 },
  ]);
});

test("two lines of one segment are measured each by itself, with no jump between them", () => {
  // A collection of two LineStrings a kilometer and a half apart: the flight crosses the gap
  // and the itinerary's distance axis charges nothing for it.
  const split: ItinerarySegment = {
    ...segment("split", [], null),
    geojson: {
      geometries: [
        { coordinates: first, type: "LineString" },
        { coordinates: second.map(([lng = 0, lat = 0]) => [lng + 0.02, lat]), type: "LineString" },
      ],
      type: "GeometryCollection",
    },
  };

  expect(videoRouteSpans(itinerary([split]), null)).toEqual([
    { endKm: firstKm + secondKm, name: "Leg split", speed: null, startKm: 0 },
  ]);
});

test("a vertex that names no place is measured across, as the bands measure across it", () => {
  const holed = segment(
    "holed",
    [
      [6, 45],
      [Number.NaN, 45],
      [6.02, 45],
    ],
    null,
  );

  const spans = videoRouteSpans(itinerary([holed]), null);

  expect(spans).toEqual([
    { endKm: haversineKm([6, 45], [6.02, 45]), name: "Leg holed", speed: null, startKm: 0 },
  ]);
  expect(spans[0]?.endKm).toBe(buildInfoBands([holed], (entry) => entry.slope_info)[0]?.endKm);
});

test("a speed is carried in meters per second, and a missing one stays missing", () => {
  const spans = videoRouteSpans(
    itinerary([segment("a", first, 3.6), segment("b", second, 0), segment("c", second, null)]),
    null,
  );

  expect(spans.map((span) => span.speed)).toEqual([1, 0, null]);
});

test("a selection the itinerary does not hold answers no span", () => {
  expect(videoRouteSpans(itinerary([segment("a", first, 18)]), "missing")).toEqual([]);
  expect(videoRouteSpans(itinerary([]), null)).toEqual([]);
});
