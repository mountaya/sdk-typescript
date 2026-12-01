import { expect, test } from "vite-plus/test";

import { hoveredItinerary, SEGMENT_ID_PROPERTY, WAYPOINT_ID_PROPERTY } from "./hover.js";

test("the ids are read off the properties the itinerary's tiles carry them on", () => {
  expect([SEGMENT_ID_PROPERTY, WAYPOINT_ID_PROPERTY]).toEqual(["segment_id", "waypoint_id"]);
});

test("reads the first leg and the first place the features name, topmost first", () => {
  expect(
    hoveredItinerary([
      { properties: { waypoint_id: "hut" } },
      { properties: { segment_id: "climb" } },
      { properties: { segment_id: "descent" } },
    ]),
  ).toEqual({ segmentId: "climb", waypointId: "hut" });
});

test("a feature naming both answers both", () => {
  expect(hoveredItinerary([{ properties: { segment_id: "climb", waypoint_id: "col" } }])).toEqual({
    segmentId: "climb",
    waypointId: "col",
  });
});

test("a value that is no id gives way to the next feature, and none answers nothing", () => {
  expect(
    hoveredItinerary([
      { properties: { segment_id: "" } },
      { properties: { segment_id: 7 } },
      { properties: null },
      { properties: { segment_id: "descent" } },
    ]),
  ).toEqual({ segmentId: "descent", waypointId: null });
  expect(hoveredItinerary([])).toEqual({ segmentId: null, waypointId: null });
});

test("a feature's own id is never read", () => {
  const feature = { id: "climb", properties: {} };

  expect(hoveredItinerary([feature])).toEqual({ segmentId: null, waypointId: null });
});
