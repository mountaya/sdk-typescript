import { describe, expect, test } from "vite-plus/test";

import { SOCIAL_SHARE_TARGETS } from "@mountaya/studio";

import { ShareEmailGlyph, shareGlyphs } from "./ShareSheet.js";

describe("shareGlyphs", () => {
  test("carries a mark for every destination the share row renders", () => {
    // The row looks its glyph up by target id, so a destination with no entry would draw
    // an empty button: the map has to cover the full set the sheet iterates.
    for (const target of SOCIAL_SHARE_TARGETS) {
      expect(shareGlyphs[target.id]).toBeTypeOf("function");
    }
  });

  test("draws email through the outlined seam beside six filled brand marks", () => {
    // Email is a protocol rather than a network, so it takes the shared envelope from the family
    // the studio's own chrome is drawn in. The networks cannot: a logo is a solid shape, no
    // set draws an outline one, and the filled seam is the one with artwork for them.
    expect(shareGlyphs.email).toBe(ShareEmailGlyph);
  });

  test("gives each destination its own component", () => {
    // One adapter per destination, so React sees a stable and distinct type per button. Whether
    // two destinations draw two SHAPES is a question about the installed icon set, which this
    // suite does not hold.
    const marks = new Set(Object.values(shareGlyphs));

    expect(marks.size).toBe(Object.keys(shareGlyphs).length);
  });
});
