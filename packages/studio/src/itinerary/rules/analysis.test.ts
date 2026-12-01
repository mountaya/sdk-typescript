import { expect, test } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/client";

import { withItineraryAnalysis, withSegmentAnalysis } from "./analysis.js";

/**
 * ANALYSIS_KEYS is the exact set of fields the boundary normalizes. Listing them once
 * keeps the "every one of them" assertions from drifting apart if a sixth is added.
 */
const ANALYSIS_KEYS = [
  "slope_info",
  "steps",
  "surface_info",
  "trail_difficulty_info",
  "way_type_info",
] as const;

/** makeSegment builds a wire segment whose five analysis arrays default to null. */
const makeSegment = (overrides: Partial<ItinerarySegment> = {}): ItinerarySegment => ({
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
  geojson: { coordinates: [], type: "LineString" },
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id: "segment-1",
  itinerary_id: "itinerary-1",
  mode: "directions",
  name: "Segment 1",
  position: 0,
  revision: 1,
  road_access_info: null,
  slope_info: null,
  speed: null,
  start_at: null,
  steps: null,
  surface_info: null,
  trail_difficulty_info: null,
  speed_info: [],
  way_type_info: null,
  ...overrides,
});

test("withSegmentAnalysis turns every null analysis array into an empty array", () => {
  const normalized = withSegmentAnalysis(makeSegment());

  for (const key of ANALYSIS_KEYS) {
    expect(normalized[key]).toEqual([]);
  }
});

test("withSegmentAnalysis keeps a populated analysis array untouched", () => {
  const slopeInfo = [{ from_index: 0, to_index: 1, value: 12.4 }];
  const steps = [
    {
      distance: 120,
      duration: 90,
      exit_number: null,
      from_index: 0,
      name: "Chemin des Chalets",
      to_index: 1,
      type: "turn-left" as const,
    },
  ];
  const normalized = withSegmentAnalysis(makeSegment({ slope_info: slopeInfo, steps }));

  expect(normalized.slope_info).toBe(slopeInfo);
  expect(normalized.steps).toBe(steps);
});

test("withSegmentAnalysis preserves the segment's other fields", () => {
  const normalized = withSegmentAnalysis(makeSegment({ name: "Stage 2", position: 3 }));

  expect(normalized.name).toBe("Stage 2");
  expect(normalized.position).toBe(3);
  expect(normalized.id).toBe("segment-1");
});

test("withSegmentAnalysis does not mutate the segment it was given", () => {
  const segment = makeSegment();

  withSegmentAnalysis(segment);

  expect(segment.surface_info).toBeNull();
});

/** makeItinerary wraps segments in the full read envelope the boundary hands back. */
const makeItinerary = (segments: ItinerarySegment[]): ItineraryWithDetails => ({
  activity_id: "hiking",
  ascent: null,
  count: { groups: 0, segments: segments.length, waypoints: 0 },
  created_at: new Date("2024-01-01T00:00:00Z"),
  created_by: { id: "user-1" },
  description: null,
  distance: null,
  groups: [],
  has_unpublished_changes: false,
  id: "itinerary-1",
  is_private: true,
  is_verified: false,
  name: "Tour du Mont Blanc",
  organization_id: "org-1",
  published_at: null,
  revision: 1,
  etag: '"d1"',
  segments,
  status: "draft",
  updated_at: new Date("2024-01-01T00:00:00Z"),
  waypoints: [],
});

test("withItineraryAnalysis normalizes every segment of the read", () => {
  const normalized = withItineraryAnalysis(
    makeItinerary([makeSegment({ id: "a" }), makeSegment({ id: "b" })]),
  );

  expect(normalized.segments.map((segment) => segment.id)).toEqual(["a", "b"]);
  for (const segment of normalized.segments) {
    for (const key of ANALYSIS_KEYS) {
      expect(segment[key]).toEqual([]);
    }
  }
});

test("withItineraryAnalysis keeps the itinerary's own fields", () => {
  const normalized = withItineraryAnalysis(makeItinerary([]));

  expect(normalized.name).toBe("Tour du Mont Blanc");
  expect(normalized.segments).toEqual([]);
});
