import { expect, test } from "vite-plus/test";

import { LayerRank } from "../../layers/rules/order.js";
import { queryLayerIds } from "./queryLayers.js";

/** The layers a map placed, by id, in the order it placed them. */
const placed = new Map<string, number>([
  ["itinerary-line", LayerRank.ITINERARY_LINE],
  ["itinerary-point", LayerRank.ITINERARY_POINT],
  ["zone-fill", LayerRank.ZONE],
  ["hut", LayerRank.POI],
  ["own-overlay", LayerRank.ITINERARY_LINE + 2],
]);

/** The live style: every layer placed but the itinerary's points, gone for a beat in a switch. */
const live = (id: string): boolean => id !== "itinerary-point";

test("every query asks about the layers of its bands the live style holds, in placement order", () => {
  expect(queryLayerIds("features", placed, live)).toEqual([
    "itinerary-line",
    "zone-fill",
    "hut",
    "own-overlay",
  ]);
  expect(queryLayerIds("pois", placed, live)).toEqual(["hut"]);
  expect(queryLayerIds("zones", placed, live)).toEqual(["zone-fill"]);
  // A rank between two bands is in neither: the itinerary's query reads its own bands alone.
  expect(queryLayerIds("itineraries", placed, live)).toEqual(["itinerary-line"]);
  expect(queryLayerIds("itineraries", placed, () => true)).toEqual([
    "itinerary-line",
    "itinerary-point",
  ]);
});

test("a query with no layer left asks nothing", () => {
  expect(queryLayerIds("features", new Map(), () => true)).toBeNull();
  expect(queryLayerIds("features", placed, () => false)).toBeNull();
  expect(queryLayerIds("pois", new Map([["zone-fill", LayerRank.ZONE]]), () => true)).toBeNull();
});
