import { describe, expect, test } from "vite-plus/test";

import { LayerRank, tileSourceLayerRanks } from "../../layers/rules/order.js";
import type { TileLayer } from "../../rules/types.js";
import { drawnKeys, keyLayerIds } from "./layerKeys.js";

/** One layer of a content, as the manifest lists it. */
const layer = (id: string, key: string, sourceLayer: string, type = "symbol"): TileLayer =>
  ({
    id,
    key,
    layout: null,
    paint: null,
    source_layer: sourceLayer,
    type,
    zoom_max: 22,
    zoom_min: 0,
  }) as TileLayer;

/** A content of one source holding the layers given. */
const content = (...layers: TileLayer[]) => ({ sources: [{ layers }] });

const relief = content(layer("relief", "hillshade", "hillshade", "hillshade"));
const weather = content(layer("rain", "weather", "precipitation", "fill"));
const pois = content(
  layer("food-icon", "poi_food", "poi_food"),
  layer("food-label", "poi_food", "poi_food"),
  layer("parking", "parking", "parking"),
);

test("drawnKeys lists each key once, in the order its content was asked for", () => {
  expect(drawnKeys([relief, weather, pois], tileSourceLayerRanks)).toEqual([
    "hillshade",
    "weather",
    "poi_food",
    "parking",
  ]);
});

test("drawnKeys narrows to the band a key has any layer in", () => {
  const all = [relief, weather, pois];

  expect(drawnKeys(all, tileSourceLayerRanks, LayerRank.POI)).toEqual(["poi_food", "parking"]);
  expect(drawnKeys(all, tileSourceLayerRanks, LayerRank.HILLSHADE)).toEqual(["hillshade"]);
  expect(drawnKeys(all, tileSourceLayerRanks, LayerRank.ZONE)).toEqual([]);
});

test("drawnKeys reads the band through the rank table it is handed", () => {
  const ranks = { ...tileSourceLayerRanks, precipitation: LayerRank.ZONE };

  expect(drawnKeys([relief, weather, pois], ranks, LayerRank.ZONE)).toEqual(["weather"]);
});

test("keyLayerIds answers every layer carrying a key, and none for a key nothing draws", () => {
  expect(keyLayerIds([relief, weather, pois], "poi_food")).toEqual(["food-icon", "food-label"]);
  expect(keyLayerIds([relief, weather, pois], "contours")).toEqual([]);
});

describe("the empty key", () => {
  // As the wire writes it on a layer of no concept, an itinerary's own line among them.
  const unnamed = content(
    layer("food-icon", "poi_food", "poi_food"),
    layer("itinerary-line", "", "itinerary_lines", "line"),
    layer("unnamed", "", "poi_food"),
  );

  test("is never listed, in any band", () => {
    expect(drawnKeys([unnamed], tileSourceLayerRanks)).toEqual(["poi_food"]);
    expect(drawnKeys([unnamed], tileSourceLayerRanks, LayerRank.POI)).toEqual(["poi_food"]);
  });

  test("names no layer, however many carry it", () => {
    expect(keyLayerIds([unnamed], "")).toEqual([]);
    expect(keyLayerIds([unnamed], "poi_food")).toEqual(["food-icon"]);
  });
});
