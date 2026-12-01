import { expect, test } from "vite-plus/test";

import { poiCategoryStyles } from "@mountaya/elements";

import { PoiFallbackGlyph, resolvePoiGlyph } from "./poiGlyphs.js";

test("resolvePoiGlyph answers one stable component per contract icon name", () => {
  // The lookup hands back a component IDENTITY, so a resolver building one per call would
  // remount every chip in the overlay menu on every render of it. Identity is what is asserted
  // because the symptom of getting it wrong is a flicker rather than a wrong glyph.
  expect(resolvePoiGlyph("droplet")).toBe(resolvePoiGlyph("droplet"));
  expect(resolvePoiGlyph("droplet")).not.toBe(resolvePoiGlyph("cutlery"));
});

test("resolvePoiGlyph falls back to a pin for a name outside the contract", () => {
  expect(resolvePoiGlyph("not-a-real-icon")).toBe(PoiFallbackGlyph);
});

test("no styled category resolves to the fallback", () => {
  // The table is read off the contract, so this holds by construction rather than by upkeep, and
  // that is why it is still worth asserting: it fails if the derivation stops reaching the
  // contract, which is the one way a category could start drawing an anonymous pin.
  for (const style of Object.values(poiCategoryStyles)) {
    expect(resolvePoiGlyph(style.icon), style.icon).not.toBe(PoiFallbackGlyph);
  }
});
