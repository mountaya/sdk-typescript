import { describe, expect, test } from "vite-plus/test";

import { resolveMapPaint } from "../../style/rules/paint.js";
import { geoJsonLayers } from "./geoJsonSlot.js";

describe("geoJsonLayers", () => {
  const paint = resolveMapPaint(undefined);

  test("draws a line slot as the itinerary's casing and line, over its own source", () => {
    const layers = geoJsonLayers("mountaya-preview", "#2b8a3e", paint, false);

    expect(layers.map((layer) => layer.id)).toEqual([
      "mountaya-preview-casing",
      "mountaya-preview-line",
    ]);
    expect(layers.every((layer) => "source" in layer && layer.source === "mountaya-preview")).toBe(
      true,
    );
  });

  test("adds a circle for a point to a slot that draws points, ringed in the casing's colour", () => {
    const layers = geoJsonLayers("mountaya-highlight", "#f59f00", paint, true);
    const point = layers.at(-1);

    expect(point?.id).toBe("mountaya-highlight-point");
    expect(point?.type).toBe("circle");
    expect(point && "paint" in point ? point.paint : undefined).toMatchObject({
      "circle-color": "#f59f00",
      "circle-stroke-color": paint.itinerary.casingColor,
    });
  });
});
