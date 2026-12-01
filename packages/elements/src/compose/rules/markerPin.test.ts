import { expect, test } from "vite-plus/test";

import { markerPinSpec } from "./markerPin.js";

/** A glyph set holding the glyphs named and no other. */
const holding = (...glyphs: string[]) => ({ has: (glyph: string) => glyphs.includes(glyph) });

test("a marker naming no colour and no glyph is a disc in the accent with a white dot", () => {
  expect(markerPinSpec({}, holding("hut"))).toEqual({
    centre: { color: "#ffffff", dot: 8 },
    diameter: 28,
    fill: null,
    ring: { color: "#ffffff", width: 3 },
  });
});

test("a glyph the set draws stands at the centre in white, in the marker's colour", () => {
  expect(markerPinSpec({ color: "#123456", glyph: "hut" }, holding("hut"))).toEqual({
    centre: { color: "#ffffff", glyph: "hut", size: 16 },
    diameter: 28,
    fill: "#123456",
    ring: { color: "#ffffff", width: 3 },
  });
});

test("a glyph the set cannot draw gives way to the dot", () => {
  expect(markerPinSpec({ glyph: "unknown" }, holding("hut")).centre).toEqual({
    color: "#ffffff",
    dot: 8,
  });
});
