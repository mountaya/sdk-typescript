import type { StyleSpecification } from "maplibre-gl";
import { expect, test } from "vite-plus/test";

import { bakeTerrain, blankStyle } from "./style.js";

test("blankStyle is an empty v8 style with no sources or layers", () => {
  const style = blankStyle();

  expect(style.version).toBe(8);
  expect(style.layers).toEqual([]);
  expect(style.sources).toEqual({});
});

/**
 * baseStyle is a minimal vector style standing in for a freshly-fetched base
 * map: one source and one layer, so the test can assert bakeTerrain preserves
 * them while injecting the relief.
 */
const baseStyle = (): StyleSpecification => ({
  layers: [{ id: "background", type: "background" }],
  sources: { basemap: { tiles: ["https://tiles.test/{z}/{x}/{y}.pbf"], type: "vector" } },
  version: 8,
});

test("bakeTerrain injects the dem source and a terrain block when a DEM url is given", () => {
  const baked = bakeTerrain(baseStyle(), "https://dem.test/{z}/{x}/{y}.png");

  expect(baked.sources.dem).toEqual({
    tileSize: 512,
    type: "raster-dem",
    url: "https://dem.test/{z}/{x}/{y}.png",
  });
  expect(baked.terrain).toEqual({ exaggeration: 1, source: "dem" });
});

test("bakeTerrain preserves the base style's existing sources and layers", () => {
  const baked = bakeTerrain(baseStyle(), "https://dem.test/{z}/{x}/{y}.png");

  expect(baked.sources.basemap).toEqual({
    tiles: ["https://tiles.test/{z}/{x}/{y}.pbf"],
    type: "vector",
  });
  expect(baked.layers).toEqual([{ id: "background", type: "background" }]);
});

test("bakeTerrain returns the style unchanged for a flat base with no DEM url", () => {
  const flat = baseStyle();
  const baked = bakeTerrain(flat, undefined);

  expect(baked).toBe(flat);
  expect(baked.terrain).toBeUndefined();
  expect(baked.sources.dem).toBeUndefined();
});

test("bakeTerrain does not mutate the input style", () => {
  const original = baseStyle();
  bakeTerrain(original, "https://dem.test/{z}/{x}/{y}.png");

  // The bake returns a new object; the source one passed in stays DEM-free.
  expect(original.sources.dem).toBeUndefined();
  expect(original.terrain).toBeUndefined();
});
