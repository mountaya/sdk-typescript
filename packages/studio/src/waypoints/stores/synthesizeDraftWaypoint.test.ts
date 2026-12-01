import { expect, test } from "vite-plus/test";

import { synthesizeDraftWaypoint } from "./waypointEdit.js";

test("builds an ItineraryWaypoint keyed on the supplied waypointId and itinerary scope", () => {
  const waypoint = synthesizeDraftWaypoint({
    draft: { color: "#3b82f6", icon: "map-pin", lngLat: null, name: null },
    itineraryId: "itin-1",
    waypointId: "wp-draft",
  });

  expect(waypoint.id).toBe("wp-draft");
  expect(waypoint.itinerary_id).toBe("itin-1");
});

test("mirrors the draft icon, color, and name onto the placeholder row", () => {
  const waypoint = synthesizeDraftWaypoint({
    draft: { color: "#fa5252", icon: "camping", lngLat: null, name: "Camp" },
    itineraryId: "itin-1",
    waypointId: "wp-draft",
  });

  expect(waypoint.color).toBe("#fa5252");
  expect(waypoint.icon).toBe("camping");
  expect(waypoint.name).toBe("Camp");
});

test("keeps the name field null when the draft has not been named yet", () => {
  const waypoint = synthesizeDraftWaypoint({
    draft: { color: "#3b82f6", icon: "map-pin", lngLat: null, name: null },
    itineraryId: "itin-1",
    waypointId: "wp-draft",
  });

  expect(waypoint.name).toBeNull();
});

test("builds a Point geojson from lngLat when the draft has landed a placement", () => {
  const waypoint = synthesizeDraftWaypoint({
    draft: { color: "#3b82f6", icon: "map-pin", lngLat: [6.5, 45.2], name: "Spring" },
    itineraryId: "itin-1",
    waypointId: "wp-draft",
  });

  expect(waypoint.geojson).toEqual({ coordinates: [6.5, 45.2], type: "Point" });
});

test("leaves geojson null until a coordinate is placed (a fresh create-mode draft)", () => {
  const waypoint = synthesizeDraftWaypoint({
    draft: { color: "#3b82f6", icon: "map-pin", lngLat: null, name: null },
    itineraryId: "itin-1",
    waypointId: "wp-draft",
  });

  expect(waypoint.geojson).toBeNull();
});

test("a defaults round-trip carries every non-null required field with neutral seeds", () => {
  const waypoint = synthesizeDraftWaypoint({
    draft: { color: "#3b82f6", icon: "map-pin", lngLat: null, name: null },
    itineraryId: "itin-1",
    waypointId: "wp-draft",
  });

  // The placeholder shape satisfies the non-null fields the persisted
  // ItineraryWaypoint requires (revision, position, mode, created_at,
  // created_by) without surfacing stale data: revision and position are 0,
  // the timestamp is the epoch, the creator reference is empty.
  expect(waypoint.revision).toBe(0);
  expect(waypoint.position).toBe(0);
  expect(waypoint.mode).toBe("point");
  expect(waypoint.created_at).toEqual(new Date(0));
  expect(waypoint.created_by).toEqual({ id: "" });
  expect(waypoint.description).toBeNull();
});
