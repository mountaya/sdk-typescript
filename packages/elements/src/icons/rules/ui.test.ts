import { describe, expect, test } from "vite-plus/test";

import { lucideIconProvider } from "./lucideMarkers.gen.js";
import { lucideUiIconProvider } from "./lucideUi.gen.js";
import { createIconProvider, fallbackProvider } from "./provider.js";
import { UI_GLYPHS } from "./ui.js";

describe("the control glyph vocabulary", () => {
  test("the bundled set can draw every role a control asks for", () => {
    // The failure this catches is silent by nature: a control asks for a glyph the provider
    // does not have, `markup` returns undefined, and the button renders empty. Nothing
    // throws, and it looks like a CSS problem.
    const missing = UI_GLYPHS.filter((glyph) => !lucideUiIconProvider.has(glyph));

    expect(missing).toEqual([]);
  });

  test("carries no glyph no control asks for", () => {
    // The other direction, so the table cannot accumulate glyphs nothing draws: dead
    // bytes in a bundle every consumer downloads.
    expect(lucideUiIconProvider.names()).toEqual([...UI_GLYPHS].sort());
  });

  test("is a separate provider from the marker set", () => {
    // Two families, two licences, swapped independently. Merging them would mean a
    // consumer who wants our map glyphs but their own chrome has to take both or neither.
    expect(lucideUiIconProvider).not.toBe(lucideIconProvider);
    expect(lucideUiIconProvider.name).toBe("lucide-ui");
  });

  test("a licensed set substitutes wholesale, and keys identically", () => {
    // How a Nucleo licensee reaches pixel parity with the studio: same role names, their
    // own path data, nothing else changes. The path data stays in their tree, where their
    // licence covers it.
    const nucleo = createIconProvider({
      markup: Object.fromEntries(UI_GLYPHS.map((glyph) => [glyph, `<path d="${glyph}" />`])),
      name: "nucleo-ui",
      paint: "fill",
    });

    expect(nucleo.names()).toEqual(lucideUiIconProvider.names());
    expect(nucleo.markup("zoom-in")).toBe('<path d="zoom-in" />');
  });

  test("a partial licensed set chains over the bundled one only within a paint mode", () => {
    // Nucleo is filled, Lucide is stroked. Chaining across the two would paint some glyphs
    // as hairlines and others solid, which reads as a rendering bug rather than a design,
    // so it throws instead, naming both sets.
    const partial = createIconProvider({
      markup: { "zoom-in": "<path />" },
      name: "partial",
      paint: "fill",
    });

    expect(() => fallbackProvider(partial, lucideUiIconProvider)).toThrow(/lucide-ui.*partial/s);
  });
});
