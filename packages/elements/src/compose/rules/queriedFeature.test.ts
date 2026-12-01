import { expect, test } from "vite-plus/test";

import { queriedFeature } from "./queriedFeature.js";

const point: GeoJSON.Point = { coordinates: [6.86, 45.83], type: "Point" };

test("answers a feature as a GeoJSON feature with the layer that drew it and its source layer", () => {
  expect(
    queriedFeature({
      geometry: point,
      id: 42,
      layer: { id: "itinerary-point" },
      properties: { closed: false, elevation: 2_480, name: "Refuge", note: null },
      sourceLayer: "itinerary_points",
    }),
  ).toEqual({
    geometry: point,
    id: 42,
    layer: "itinerary-point",
    properties: { closed: false, elevation: 2_480, name: "Refuge", note: null },
    sourceLayer: "itinerary_points",
    type: "Feature",
  });
});

test("leaves out a property holding a list or an object, an id it has none of and a source layer", () => {
  const answered = queriedFeature({
    geometry: point,
    layer: { id: "mountaya-preview-line" },
    properties: { name: "Preview", stops: [1, 2], style: { color: "#2b8a3e" } },
  });

  expect(answered).toStrictEqual({
    geometry: point,
    layer: "mountaya-preview-line",
    properties: { name: "Preview" },
    type: "Feature",
  });
});

test("answers no property for a feature that holds none", () => {
  expect(
    queriedFeature({ geometry: point, layer: { id: "zone-fill" }, properties: null }).properties,
  ).toEqual({});
});
