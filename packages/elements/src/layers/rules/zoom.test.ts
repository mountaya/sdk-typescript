import { expect, test } from "vite-plus/test";

import { paintZoomRange, zoomIntoRange } from "./zoom.js";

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

test.each([
  [6, 10],
  [9.5, 10],
  [18, 14],
])("a camera at %s outside a window from 10 to 14 moves to its nearer edge, %s", (zoom, target) => {
  expect(zoomIntoRange(zoom, { maxzoom: 14, minzoom: 10 })).toBe(target);
});

test.each([10, 12, 14])("a camera at %s inside a window from 10 to 14 stays", (zoom) => {
  expect(zoomIntoRange(zoom, { maxzoom: 14, minzoom: 10 })).toBeNull();
});

test("a camera stays before a window no move satisfies", () => {
  // A floor above its ceiling, and an end that is no finite number.
  expect(zoomIntoRange(6, { maxzoom: 8, minzoom: 12 })).toBeNull();
  expect(zoomIntoRange(6, { maxzoom: Number.POSITIVE_INFINITY, minzoom: 10 })).toBeNull();
  expect(zoomIntoRange(6, { maxzoom: 14, minzoom: Number.NaN })).toBeNull();
});
