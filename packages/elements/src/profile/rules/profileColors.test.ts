import { expect, test } from "vite-plus/test";

import { surfaceColors, wayTypeColors } from "./profileColors.js";

/**
 * The classification palettes, and the value they have to agree on.
 *
 * The palette is the product decision, so the literals are what is pinned: a colour nudged by a
 * shade is a visible change to every elevation profile drawn with these, and it should be a diff
 * somebody chose. The slope ramp is not here: it is `slopeRampColor`, with its assertions beside
 * it.
 */

test("surface and way-type palettes carry the business reference colors", () => {
  expect(surfaceColors.asphalt).toBe("#334155");
  expect(surfaceColors.grass).toBe("#22c55e");
  expect(surfaceColors.sand).toBe("#fbbf24");
  expect(surfaceColors.unknown).toBe("#94a3b8");
  expect(wayTypeColors.cycleway).toBe("#3b82f6");
  expect(wayTypeColors["state-road"]).toBe("#ef4444");
  expect(wayTypeColors.unknown).toBe("#94a3b8");
});

test("an unclassified stretch takes the same neutral grey on both bars", () => {
  // `unknown` means the way carries no tag at all, so neither bar may paint it as a
  // classification: both fall back to one shared grey rather than a palette color.
  expect(surfaceColors.unknown).toBe(wayTypeColors.unknown);
});

test("every classification is a distinct colour on its own bar", () => {
  // A bar is read as a legend, so two classifications sharing a colour are one band to the eye.
  for (const palette of [surfaceColors, wayTypeColors]) {
    const colors = Object.values(palette);

    expect(new Set(colors).size).toBe(colors.length);
  }
});
