import type { AddLayerObject } from "maplibre-gl";
import { describe, expect, test } from "vite-plus/test";

import { paintOf, paintProperties, sameButPaint, sameValue } from "./paintDiff.js";

const line = (paint: Record<string, unknown> | undefined, filter?: unknown): AddLayerObject =>
  ({
    id: "route-line",
    ...(filter === undefined ? {} : { filter }),
    ...(paint === undefined ? {} : { paint }),
    source: "route",
    type: "line",
  }) as AddLayerObject;

describe("the paint diff", () => {
  test("reads the paint a layer states, and none for a layer that states none", () => {
    expect(paintOf(line({ "line-color": "#000000" }))).toEqual({ "line-color": "#000000" });
    expect(paintOf(line(undefined))).toEqual({});
    expect(paintProperties(paintOf(line({ "line-color": "#000", "line-width": 2 })))).toEqual([
      "line-color",
      "line-width",
    ]);
  });

  test("tells values drawn alike from values that differ, as JSON reads them", () => {
    expect(sameValue(["get", "color"], ["get", "color"])).toBe(true);
    expect(sameValue(2, 3)).toBe(false);
  });

  test("tells two specifications that differ in their paint alone from ones that differ in more", () => {
    expect(sameButPaint(line({ "line-color": "#000" }), line({ "line-color": "#fff" }))).toBe(true);
    expect(sameButPaint(line({}), line({}, ["==", "a", 1]))).toBe(false);
  });
});
