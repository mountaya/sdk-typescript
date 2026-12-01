import { expect, test } from "vite-plus/test";

import { poiCategoryWaypointStyle } from "./poiWaypointStyle.js";

test("poiCategoryWaypointStyle maps a POI category to its waypoint marker style", () => {
  // WATER_SOURCE's tile-overlay glyph (droplet) is in the waypoint catalog, so it
  // rides through; the color mirrors the canonical contract.
  expect(poiCategoryWaypointStyle("WATER_SOURCE")).toEqual({ color: "#2196f3", icon: "droplet" });
  // ACCOMMODATION (a lodging-group POI) likewise resolves to a catalog icon, so the category seeds
  // a valid style.
  expect(poiCategoryWaypointStyle("ACCOMMODATION")).toEqual({
    color: "#7b1fa2",
    icon: "apartment-building",
  });
});

test("poiCategoryWaypointStyle yields a null icon when the glyph is outside the waypoint catalog", () => {
  // AIRPORT's canonical sprite is "plane", which the waypoint enum does not carry: the color still
  // rides through so the caller keeps its own icon.
  expect(poiCategoryWaypointStyle("AIRPORT")).toEqual({ color: "#455a64", icon: null });
});
