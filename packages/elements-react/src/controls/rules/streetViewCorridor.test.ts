import type { LineString } from "geojson";
import { describe, expect, test } from "vite-plus/test";

import { groundMetersPerPixel } from "@mountaya/elements/camera";

import { corridorBandColor, corridorBandLayer, sameCorridor } from "./streetViewCorridor.js";

const route: LineString = {
  coordinates: [
    [6.86, 45.8],
    [6.87, 45.9],
  ],
  type: "LineString",
};

describe("corridorBandLayer", () => {
  test("draws the corridor at its true ground width, measured at the lines' mid latitude", () => {
    const layer = corridorBandLayer({ lines: [route], radiusMeters: 50 }, "band", "#e9501e");
    const widthAtZ0 = 100 / groundMetersPerPixel(0, (45.8 + 45.9) / 2);

    expect(layer.paint).toMatchObject({
      "line-color": "#e9501e",
      "line-width": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        0,
        widthAtZ0,
        24,
        widthAtZ0 * 2 ** 24,
      ],
    });
  });

  test("embeds each line as a feature of the band's own source", () => {
    const layer = corridorBandLayer({ lines: [route, route], radiusMeters: 50 }, "band", "red");

    expect(layer.id).toBe("band");
    expect(layer.source).toMatchObject({
      data: { features: [{ geometry: route }, { geometry: route }], type: "FeatureCollection" },
      type: "geojson",
    });
  });

  test("measures lines that hold no coordinate at the equator", () => {
    const empty: LineString = { coordinates: [], type: "LineString" };
    const layer = corridorBandLayer({ lines: [empty], radiusMeters: 50 }, "band", "red");

    const widthAtZ0 = 100 / groundMetersPerPixel(0, 0);

    expect(layer.paint).toMatchObject({
      "line-width": [
        "interpolate",
        ["exponential", 2],
        ["zoom"],
        0,
        widthAtZ0,
        24,
        widthAtZ0 * 2 ** 24,
      ],
    });
  });
});

describe("sameCorridor", () => {
  test("reads two lists of the same lines at one radius as one band", () => {
    expect(
      sameCorridor({ lines: [route], radiusMeters: 50 }, { lines: [route], radiusMeters: 50 }),
    ).toBe(true);
  });

  test("reads another line, another order or another radius as another band", () => {
    const other: LineString = { coordinates: [[6.86, 45.8]], type: "LineString" };

    expect(
      sameCorridor(
        { lines: [route], radiusMeters: 50 },
        { lines: [{ ...route }], radiusMeters: 50 },
      ),
    ).toBe(false);
    expect(
      sameCorridor(
        { lines: [route, other], radiusMeters: 50 },
        { lines: [other, route], radiusMeters: 50 },
      ),
    ).toBe(false);
    expect(
      sameCorridor({ lines: [route], radiusMeters: 50 }, { lines: [route], radiusMeters: 60 }),
    ).toBe(false);
  });
});

describe("corridorBandColor", () => {
  test("keeps a colour written in a form MapLibre parses", () => {
    for (const color of [
      "#e9501e",
      "#fff",
      "#e9501e80",
      "rgb(233, 80, 30)",
      "rgba(233 80 30 / 0.5)",
    ]) {
      expect(corridorBandColor(color, "#1c7ed6")).toBe(color);
    }
  });

  test("trims the whitespace a computed custom property keeps", () => {
    expect(corridorBandColor("  #e9501e ", "#1c7ed6")).toBe("#e9501e");
  });

  test("answers the fallback for a value MapLibre cannot parse, or none", () => {
    for (const color of [
      "",
      "var(--brand)",
      "color-mix(in srgb, red, blue)",
      "oklch(0.7 0.1 30)",
      "brand",
    ]) {
      expect(corridorBandColor(color, "#1c7ed6")).toBe("#1c7ed6");
    }
  });
});
