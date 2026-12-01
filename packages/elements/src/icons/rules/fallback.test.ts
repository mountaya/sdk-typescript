import { describe, expect, it } from "vite-plus/test";

import { placeGlyph } from "./fallback.js";
import { createIconProvider } from "./provider.js";
import { WAYPOINT_FALLBACK_GLYPH } from "./waypoints.js";

/** holding builds a set that draws the glyphs named and no other. */
const holding = (...glyphs: string[]) =>
  createIconProvider({
    markup: Object.fromEntries(glyphs.map((glyph) => [glyph, '<path d="M0 0h1"/>'])),
    name: "partial",
    paint: "stroke",
  });

describe("placeGlyph", () => {
  it("marks a place with its own glyph where the set draws it", () => {
    expect(placeGlyph(holding("hut", "map-pin"), "hut")).toBe("hut");
  });

  it("marks a place with the fallback pin where the set cannot draw its glyph, or it names none", () => {
    expect(WAYPOINT_FALLBACK_GLYPH).toBe("map-pin");
    expect(placeGlyph(holding("map-pin"), "hut")).toBe("map-pin");
    expect(placeGlyph(holding("map-pin"), undefined)).toBe("map-pin");
  });
});
