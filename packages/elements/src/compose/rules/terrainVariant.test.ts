import type { StyleSpecification } from "maplibre-gl";
import { describe, expect, test } from "vitest";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { readTerrainVariant, terrainVariantOfStyle } from "./terrainVariant.js";

describe("readTerrainVariant", () => {
  test.each(["light", "dark"] as const)("takes %s", (variant) => {
    expect(readTerrainVariant(variant, "setTerrainVariant", "variant")).toBe(variant);
  });

  test.each([
    ["a variant the manifest does not name", "sepia", '"sepia"'],
    ["a colour scheme the page states", "auto", '"auto"'],
    ["no string", 1, "1"],
    ["undefined", undefined, "undefined"],
  ])("refuses %s, by the call and the value", (_what, variant, quoted) => {
    const read = () => readTerrainVariant(variant, "setTerrainVariant", "variant");

    expect(read).toThrow(MountayaElementsError);
    expect(read).toThrow(`setTerrainVariant: variant is ${quoted}; pass "light" or "dark".`);
  });
});

describe("terrainVariantOfStyle", () => {
  /**
   * A terrain whose two variants are the styles named. The rule reads the variants alone, so the
   * cast stands for the members of a terrain it never reads.
   */
  const terrainOf = (light: string, dark: string) =>
    ({
      slug: "outdoors",
      variants: { dark: { style: { url: dark } }, light: { style: { url: light } } },
    }) as unknown as Parameters<typeof terrainVariantOfStyle>[0];

  const documentStyle: StyleSpecification = { layers: [], sources: {}, version: 8 };

  test.each([
    ["the light document", "light.json", "light"],
    ["the dark document", "dark.json", "dark"],
    ["a document of neither", "other.json", undefined],
    ["a document that is no URL", documentStyle, undefined],
    ["no style", null, undefined],
  ])("reads %s", (_what, style, variant) => {
    expect(terrainVariantOfStyle(terrainOf("light.json", "dark.json"), style)).toBe(variant);
  });

  test("reads no variant off a terrain whose two variants are one document", () => {
    expect(terrainVariantOfStyle(terrainOf("one.json", "one.json"), "one.json")).toBeUndefined();
  });
});
