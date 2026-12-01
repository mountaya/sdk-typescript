import { describe, expect, it } from "vite-plus/test";

import type { ItinerarySegment, ItineraryWithDetails } from "@mountaya/elements/data";

import { persistedItineraryView } from "./view.js";

const now = new Date("2026-01-01T00:00:00.000Z");
const createdBy = { id: "00000000-0000-0000-0000-000000000001" };

/**
 * segment is one persisted segment, the minimal shape persistedItineraryView
 * forwards into the view's source list.
 */
const segment = (): ItinerarySegment => ({
  altitude_max: null,
  altitude_min: null,
  ascent: null,
  color: "#1c7ed6",
  created_at: now,
  created_by: createdBy,
  descent: null,
  description: null,
  distance: 1000,
  duration: 900,
  geojson: null,
  gradient_max: null,
  gradient_min: null,
  group_id: null,
  id: "seg-1",
  itinerary_id: "itin-1",
  mode: "directions",
  name: "Approach",
  position: 0,
  revision: 0,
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

/**
 * itinerary is a loaded ItineraryWithDetails carrying its identity, activity, one
 * segment, and no waypoints: the input the persisted adapter narrows.
 */
const itinerary = (): ItineraryWithDetails => ({
  activity_id: "act-1",
  ascent: null,
  count: { groups: 0, segments: 1, waypoints: 0 },
  created_at: now,
  created_by: createdBy,
  description: null,
  distance: 1000,
  groups: [],
  has_unpublished_changes: false,
  id: "itin-1",
  is_private: true,
  is_verified: false,
  name: "Loop",
  organization_id: "org-1",
  published_at: null,
  revision: 0,
  etag: '"d1"',
  segments: [segment()],
  status: "draft",
  updated_at: now,
  waypoints: [],
});

describe("persistedItineraryView", () => {
  it("narrows a loaded itinerary to a persisted view carrying its id, activity, and lists", () => {
    const view = persistedItineraryView(itinerary());

    expect(view.mode).toBe("persisted");
    expect(view.source.id).toBe("itin-1");
    expect(view.source.activity_id).toBe("act-1");
    expect(view.source.segments).toHaveLength(1);
    expect(view.source.waypoints).toEqual([]);
  });
});
