import { describe, expect, test } from "vite-plus/test";

import type { ItineraryWaypoint } from "@mountaya/elements/data";

import type { WaypointDraft } from "../stores/waypointEdit.js";
import { substituteLiveWaypoint } from "./liveWaypoint.js";

const saved = (id: string, point: [number, number, number]): ItineraryWaypoint => ({
  amenities: [],
  color: "#3b82f6",
  contact: null,
  created_at: new Date(0),
  created_by: { id: "user-1" },
  description: null,
  geojson: { coordinates: point, type: "Point" },
  icon: "map-pin",
  id,
  itinerary_id: "itin-1",
  media: null,
  mode: "point",
  name: id,
  position: 0,
  properties: null,
  revision: 1,
  timing: null,
});

const waypoints = [saved("wp-a", [6, 45, 1200]), saved("wp-b", [6.1, 45.1, 1500])];

const draftOf = (overrides: Partial<WaypointDraft>): WaypointDraft => ({
  color: "#3b82f6",
  icon: "map-pin",
  lngLat: [6.1, 45.1],
  name: "wp-b",
  poiSeed: null,
  ...overrides,
});

describe("substituteLiveWaypoint", () => {
  test("with no session the waypoints come back as they were handed", () => {
    expect(substituteLiveWaypoint(waypoints, null, "itin-1")).toBe(waypoints);
  });

  test("an edited waypoint shows at the draft's point, under its name, icon and colour", () => {
    const live = substituteLiveWaypoint(
      waypoints,
      {
        draft: draftOf({ color: "#e8590c", icon: "droplet", lngLat: [6.2, 45.2], name: "Spring" }),
        intent: "update",
        waypointId: "wp-b",
      },
      "itin-1",
    );

    expect(live[0]).toBe(waypoints[0]);
    expect(live[1]).toMatchObject({
      color: "#e8590c",
      geojson: { coordinates: [6.2, 45.2], type: "Point" },
      icon: "droplet",
      name: "Spring",
    });
  });

  test("a point the draft has not moved keeps the saved geometry, its elevation included", () => {
    const live = substituteLiveWaypoint(
      waypoints,
      { draft: draftOf({ name: "Renamed" }), intent: "update", waypointId: "wp-b" },
      "itin-1",
    );

    expect(live[1]?.geojson).toBe(waypoints[1]?.geojson);
  });

  test("a create shows its draft after the saved waypoints, with no point until one is placed", () => {
    const live = substituteLiveWaypoint(
      waypoints,
      { draft: draftOf({ lngLat: null, name: "" }), intent: "create", waypointId: "wp-new" },
      "itin-1",
    );

    expect(live).toHaveLength(3);
    expect(live[2]).toMatchObject({ geojson: null, id: "wp-new", name: null });
  });
});
