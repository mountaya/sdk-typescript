import { expect, test } from "vitest";

import { paintZoomRange } from "./zoom.js";

/** A source served over `served`, drawing one layer per window in `painted`. */
const source = (
  served: readonly [number, number],
  ...painted: ReadonlyArray<readonly [number, number]>
) => ({
  layers: painted.map(([zoom_min, zoom_max]) => ({ zoom_max, zoom_min })),
  zoom_max: served[1],
  zoom_min: served[0],
});

test("paints to the deepest layer zoom, past the zoom the source is served to", () => {
  // The points-of-interest shape: tiles served to 15, overzoomed from there, and layers drawn
  // to 22. Reading the source's 15 would pull a camera at 18 back out of a map that paints.
  expect(paintZoomRange([source([7, 15], [7, 22])])).toEqual({ maxzoom: 22, minzoom: 7 });
});

test("spans every layer of every source, from the lowest floor to the highest ceiling", () => {
  expect(paintZoomRange([source([7, 15], [9, 16], [8, 22]), source([4, 14], [12, 18])])).toEqual({
    maxzoom: 22,
    minzoom: 8,
  });
});

test("has no window where nothing paints", () => {
  expect(paintZoomRange([])).toBeNull();
  expect(paintZoomRange([source([0, 14])])).toBeNull();
});
