import { describe, expect, it } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { lucideIconProvider } from "./lucideMarkers.gen.js";
import {
  createIconProvider,
  fallbackProvider,
  fitGlyph,
  isDrawableStrokeWidth,
  isDrawableViewBox,
  strokeWidthRange,
} from "./provider.js";

/**
 * untyped states a set the published options rule out, which a JavaScript caller or a set read
 * from a JSON file can still hand the factory.
 */
const untyped = (options: object): Parameters<typeof createIconProvider>[0] =>
  options as Parameters<typeof createIconProvider>[0];

describe("lucideIconProvider", () => {
  it("is stroke-painted, which is the fact a renderer must not get wrong", () => {
    // Lucide glyphs are open outlines with fill="none". Painting them the way Nucleo's
    // filled shapes are painted produces a blank marker and throws nothing.
    expect(lucideIconProvider.paint).toBe("stroke");
    expect(lucideIconProvider.strokeWidth).toBeGreaterThan(0);
  });

  it("covers the full marker vocabulary", () => {
    // The names are Mountaya's semantic ones, so a licensee substituting Nucleo keys the
    // same set and nothing else changes.
    for (const glyph of ["mountain", "camping", "hut", "cutlery", "train", "ascent", "descent"]) {
      expect(lucideIconProvider.has(glyph), glyph).toBe(true);
      expect(lucideIconProvider.markup(glyph), glyph).toContain("<path");
    }
  });

  it("reports a glyph it does not have rather than returning empty markup", () => {
    expect(lucideIconProvider.has("no-such-glyph")).toBe(false);
    expect(lucideIconProvider.markup("no-such-glyph")).toBeUndefined();
  });

  it("carries no Nucleo-derived data", () => {
    // The licence blocker, asserted. Nucleo markup is fill-rule based; Lucide's is not.
    for (const name of lucideIconProvider.names()) {
      expect(lucideIconProvider.markup(name), name).not.toContain("data-color");
    }
  });
});

describe("createIconProvider", () => {
  it("lets a licensee supply their own set, keyed identically", () => {
    const nucleo = createIconProvider({
      markup: { mountain: '<path d="M0 0" fill-rule="evenodd" data-color="color-2"></path>' },
      name: "nucleo",
      paint: "fill",
    });

    expect(nucleo.paint).toBe("fill");
    expect(nucleo.has("mountain")).toBe(true);
    expect(nucleo.markup("mountain")).toContain("data-color");
  });

  it("answers the documented defaults for the members a set leaves out", () => {
    const stroked = createIconProvider({ markup: {}, name: "outline", paint: "stroke" });

    expect(stroked.strokeWidth).toBe(2);
    expect(stroked.viewBox).toBe(24);
  });

  it.each([
    ["NaN", Number.NaN],
    ["a negative", -24],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["zero", 0],
  ])("refuses a viewBox of %s by name", (_label, viewBox) => {
    // A box of no size scales every glyph to nothing: a blank marker, and nothing thrown.
    const create = () => createIconProvider({ markup: {}, name: "grid", paint: "fill", viewBox });

    expect(create).toThrow(MountayaElementsError);
    expect(create).toThrow(`createIconProvider: viewBox is ${String(viewBox)}`);
  });

  it.each([
    ["NaN", Number.NaN],
    ["a negative", -2],
    ["Infinity", Number.POSITIVE_INFINITY],
  ])("refuses a strokeWidth of %s by name, under either paint", (_label, strokeWidth) => {
    for (const paint of ["fill", "stroke"] as const) {
      const create = () => createIconProvider({ markup: {}, name: "ink", paint, strokeWidth });

      expect(create, paint).toThrow(MountayaElementsError);
      expect(create, paint).toThrow(`createIconProvider: strokeWidth is ${String(strokeWidth)}`);
    }
  });

  it("refuses a stroke of no width under stroke, and takes one under fill, where it is unread", () => {
    const stroked = () =>
      createIconProvider({ markup: {}, name: "ink", paint: "stroke", strokeWidth: 0 });

    expect(stroked).toThrow("createIconProvider: strokeWidth is 0");
    expect(
      createIconProvider({ markup: {}, name: "solid", paint: "fill", strokeWidth: 0 }).strokeWidth,
    ).toBe(0);
  });

  it("words the range a refused strokeWidth is held to by the paint it is read under", () => {
    // Under fill the width is unread and 0 is taken, so a refusal that asks for a number above
    // 0 states a range the factory does not hold.
    const stroked = () =>
      createIconProvider({ markup: {}, name: "ink", paint: "stroke", strokeWidth: 0 });
    const filled = () =>
      createIconProvider({ markup: {}, name: "solid", paint: "fill", strokeWidth: -2 });

    expect(filled).toThrow(
      "createIconProvider: strokeWidth is -2; pass a number of viewBox units that is 0 or " +
        "above, or omit it for 2.",
    );
    expect(stroked).toThrow(
      "createIconProvider: strokeWidth is 0; pass a number of viewBox units that is above 0, " +
        "or omit it for 2.",
    );
  });

  it("refuses a paint that is neither fill nor stroke", () => {
    const create = () => createIconProvider(untyped({ markup: {}, name: "typo", paint: "filled" }));

    expect(create).toThrow(MountayaElementsError);
    expect(create).toThrow('createIconProvider: paint is "filled"; pass "fill" or "stroke"');
  });

  it("refuses a set with no glyph table, inside the family", () => {
    const create = () => createIconProvider(untyped({ name: "empty", paint: "fill" }));

    expect(create).toThrow(MountayaElementsError);
    expect(create).toThrow("createIconProvider: markup is undefined");
  });

  it("refuses a glyph whose markup is no string, naming the glyph", () => {
    const create = () =>
      createIconProvider(untyped({ markup: { pin: 42 }, name: "numbers", paint: "fill" }));

    expect(create).toThrow(MountayaElementsError);
    expect(create).toThrow('createIconProvider: markup["pin"] is 42');
  });

  it("refuses a strokeWidth or a viewBox that is no number", () => {
    // A numeric string reads as a number in an SVG attribute and as text in a subtraction.
    const width = () =>
      createIconProvider(untyped({ markup: {}, name: "text", paint: "stroke", strokeWidth: "2" }));
    const box = () =>
      createIconProvider(untyped({ markup: {}, name: "text", paint: "stroke", viewBox: "24" }));

    expect(width).toThrow('createIconProvider: strokeWidth is "2"');
    expect(box).toThrow('createIconProvider: viewBox is "24"');
  });

  it("refuses a call with no options at all, inside the family", () => {
    // What a JavaScript caller writes when it forgets the argument.
    const create = () => Reflect.apply(createIconProvider, undefined, []);

    expect(create).toThrow(MountayaElementsError);
    expect(create).toThrow("createIconProvider: options is undefined");
  });

  it("refuses a set with no name, which every later refusal quotes", () => {
    const create = () => createIconProvider({ markup: {}, name: "", paint: "fill" });

    expect(create).toThrow(MountayaElementsError);
    expect(create).toThrow('createIconProvider: name is ""');
  });

  it("answers no glyph for a name the table only inherits", () => {
    const provider = createIconProvider({ markup: {}, name: "bare", paint: "fill" });

    expect(provider.has("constructor")).toBe(false);
    expect(provider.markup("toString")).toBeUndefined();
  });
});

describe("fallbackProvider", () => {
  it("takes each glyph from the first set that has it", () => {
    const partial = createIconProvider({
      markup: { mountain: "<path d='A'/>" },
      name: "partial",
      paint: "stroke",
    });
    const rest = createIconProvider({
      markup: { hut: "<path d='B'/>" },
      name: "rest",
      paint: "stroke",
    });
    const chain = fallbackProvider(partial, rest);

    expect(chain.markup("mountain")).toBe("<path d='A'/>");
    expect(chain.markup("hut")).toBe("<path d='B'/>");
    expect(chain.names()).toEqual(["hut", "mountain"]);
  });

  it("refuses to chain across paint modes", () => {
    // A chain paints every glyph the same way, so mixing a fill set with a stroke set
    // would render one of them wrong: as hairlines or as blanks, depending which way.
    const filled = createIconProvider({ markup: {}, name: "nucleo", paint: "fill" });
    const stroked = createIconProvider({ markup: {}, name: "lucide", paint: "stroke" });

    expect(() => fallbackProvider(filled, stroked)).toThrow(MountayaElementsError);
    expect(() => fallbackProvider(filled, stroked)).toThrow(/mixing fill and stroke/);
  });

  it("refuses to chain sets authored on different grids", () => {
    // The chain answers one viewBox for every glyph, so a glyph drawn on a grid of 16 would be
    // placed in a box of 24: small, and off centre.
    const wide = createIconProvider({ markup: {}, name: "wide", paint: "fill" });
    const narrow = createIconProvider({
      markup: { pin: '<path d="M0 0h16v16z"/>' },
      name: "narrow",
      paint: "fill",
      viewBox: 16,
    });

    expect(() => fallbackProvider(wide, narrow)).toThrow(MountayaElementsError);
    expect(() => fallbackProvider(wide, narrow)).toThrow(
      'Cannot chain icon provider "narrow" (viewBox: 16) after "wide" (viewBox: 24)',
    );
  });

  it("refuses to chain stroke sets of different stroke widths", () => {
    const regular = createIconProvider({ markup: {}, name: "regular", paint: "stroke" });
    const thin = createIconProvider({
      markup: {},
      name: "thin",
      paint: "stroke",
      strokeWidth: 1.5,
    });

    expect(() => fallbackProvider(regular, thin)).toThrow(MountayaElementsError);
    expect(() => fallbackProvider(regular, thin)).toThrow(
      'Cannot chain icon provider "thin" (strokeWidth: 1.5) after "regular" (strokeWidth: 2)',
    );
  });

  it("chains fill sets whatever their stroke widths, which no renderer reads under fill", () => {
    const first = createIconProvider({ markup: { a: "<path/>" }, name: "first", paint: "fill" });
    const second = createIconProvider({
      markup: { b: "<path/>" },
      name: "second",
      paint: "fill",
      strokeWidth: 0,
    });

    expect(fallbackProvider(first, second).names()).toEqual(["a", "b"]);
  });

  it("refuses a chain member that is no provider, inside the family and by its position", () => {
    // What a conditional writes in JavaScript: `fallbackProvider(licensed, extra ?? undefined)`.
    const one = createIconProvider({ markup: {}, name: "one", paint: "fill" });
    const second = () => Reflect.apply(fallbackProvider, undefined, [one, undefined]);
    const first = () => Reflect.apply(fallbackProvider, undefined, [null, one]);
    const third = () => Reflect.apply(fallbackProvider, undefined, [one, one, "lucide"]);

    expect(second).toThrow(MountayaElementsError);
    expect(second).toThrow(
      "fallbackProvider: the provider at position 2 of the chain is undefined",
    );
    expect(first).toThrow(MountayaElementsError);
    expect(first).toThrow("fallbackProvider: the provider at position 1 of the chain is null");
    expect(third).toThrow('fallbackProvider: the provider at position 3 of the chain is "lucide"');
  });

  it("names the paint modes first when a chain differs in more than one way", () => {
    const filled = createIconProvider({ markup: {}, name: "solid", paint: "fill", viewBox: 16 });
    const stroked = createIconProvider({ markup: {}, name: "outline", paint: "stroke" });

    expect(() => fallbackProvider(filled, stroked)).toThrow(/mixing fill and stroke/);
  });
});

describe("the bounds a glyph set is held to", () => {
  it("takes a view box that is a finite number above 0, and no other", () => {
    expect([16, 24, 0.5].map(isDrawableViewBox)).toEqual([true, true, true]);
    expect([0, -24, Number.NaN, Number.POSITIVE_INFINITY].map(isDrawableViewBox)).toEqual([
      false,
      false,
      false,
      false,
    ]);
  });

  it("takes a stroke width above 0 under stroke, and 0 or above under fill", () => {
    expect(isDrawableStrokeWidth(2, "stroke")).toBe(true);
    expect(isDrawableStrokeWidth(0, "stroke")).toBe(false);
    expect(isDrawableStrokeWidth(0, "fill")).toBe(true);
    expect(isDrawableStrokeWidth(-1, "fill")).toBe(false);
    expect(isDrawableStrokeWidth(Number.NaN, "fill")).toBe(false);
    expect(isDrawableStrokeWidth(Number.POSITIVE_INFINITY, "stroke")).toBe(false);
  });

  it("words the range by the paint", () => {
    expect(strokeWidthRange("stroke")).toBe("above 0");
    expect(strokeWidthRange("fill")).toBe("0 or above");
  });

  it("is the bound createIconProvider refuses by, value for value", () => {
    const build = (viewBox: number, strokeWidth: number, paint: "fill" | "stroke") => () =>
      createIconProvider({ markup: {}, name: "probe", paint, strokeWidth, viewBox });

    for (const paint of ["fill", "stroke"] as const) {
      for (const value of [-1, 0, 0.5, 2, Number.NaN, Number.POSITIVE_INFINITY]) {
        if (isDrawableViewBox(value)) {
          expect(build(value, 2, paint)).not.toThrow();
        } else {
          expect(build(value, 2, paint)).toThrow(MountayaElementsError);
        }

        if (isDrawableStrokeWidth(value, paint)) {
          expect(build(24, value, paint)).not.toThrow();
        } else {
          expect(build(24, value, paint)).toThrow(MountayaElementsError);
        }
      }
    }
  });
});

describe("fitGlyph", () => {
  it("fits a set's view box to the square at the canvas's centre, half the canvas wide", () => {
    expect(fitGlyph(48, 24)).toEqual({ offset: 12, scale: 1 });
    expect(fitGlyph(48, 16)).toEqual({ offset: 12, scale: 1.5 });
    expect(fitGlyph(48, 48)).toEqual({ offset: 12, scale: 0.5 });
    expect(fitGlyph(64, 24)).toEqual({ offset: 16, scale: 32 / 24 });
  });
});
