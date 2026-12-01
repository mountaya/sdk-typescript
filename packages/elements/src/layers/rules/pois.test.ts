import { expect, expectTypeOf, test } from "vite-plus/test";

import { omtCategoryToPoiEnum, type PoiCategoryStyle, poiCategoryStyles } from "./pois.js";
import { zoneLevelColors } from "./zones.js";

test("resolves the tile vocabulary to the API enum", () => {
  expect(omtCategoryToPoiEnum("alpine_hut")).toBe("HUT");
  expect(omtCategoryToPoiEnum("camp_site")).toBe("CAMPSITE");
  expect(omtCategoryToPoiEnum("restaurant")).toBe("RESTAURANT");
});

test("lower-cases the input so a style variant's casing still resolves", () => {
  expect(omtCategoryToPoiEnum("Restaurant")).toBe("RESTAURANT");
  expect(omtCategoryToPoiEnum("ALPINE_HUT")).toBe("HUT");
});

test("collapses the tile categories that describe one purpose", () => {
  // A spring, a drinking fountain and a well are all somewhere to fill a bottle, which is
  // the question an itinerary planner is asking. The API vocabulary answers that question, so
  // three tile categories map onto one enum value rather than three near-duplicates.
  expect(omtCategoryToPoiEnum("spring")).toBe("WATER_SOURCE");
  expect(omtCategoryToPoiEnum("drinking_water")).toBe("WATER_SOURCE");
  expect(omtCategoryToPoiEnum("water_well")).toBe("WATER_SOURCE");
});

test("returns null for a category outside the mapped vocabulary", () => {
  // Null so a caller turning a map click into an API call declines rather than sending a
  // category the user did not point at.
  expect(omtCategoryToPoiEnum("nuclear_power_plant")).toBeNull();
  expect(omtCategoryToPoiEnum("")).toBeNull();
});

test("every mapped tile category lands on a styled enum value", () => {
  // The two tables are written independently, so a category could map to an enum value
  // that has no style, which renders an unstyled marker rather than failing.
  for (const category of ["alpine_hut", "cafe", "camp_site", "spring", "viewpoint", "toilets"]) {
    const resolved = omtCategoryToPoiEnum(category);
    expect(resolved, category).not.toBeNull();
    expect(poiCategoryStyles[resolved as keyof typeof poiCategoryStyles], category).toBeDefined();
  }
});

test("every styled category names a glyph and a colour", () => {
  // Exhaustiveness over the enum is a compile-time property; this is the value check the
  // type cannot make: an empty string passes `Record<PoiCategory, PoiCategoryStyle>` and
  // paints nothing.
  for (const [category, style] of Object.entries(poiCategoryStyles)) {
    expect(style.icon, category).not.toBe("");
    expect(style.color, category).toMatch(/^#[0-9a-f]{6}$/i);
  }
});

test("omtCategoryToPoiEnum answers null for a name every object inherits", () => {
  // A category is a string off a tile. Read with a plain property read, `constructor` answers
  // the Object function where the documented answer is null.
  for (const category of ["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"]) {
    expect(omtCategoryToPoiEnum(category), category).toBeNull();
  }
});

test("the paint tables are typed read-only, since every reader in the page shares them", () => {
  expectTypeOf<PoiCategoryStyle>().toEqualTypeOf<Readonly<PoiCategoryStyle>>();
  expectTypeOf(poiCategoryStyles).toEqualTypeOf<Readonly<typeof poiCategoryStyles>>();
  expectTypeOf(zoneLevelColors).toEqualTypeOf<Readonly<typeof zoneLevelColors>>();
});

test("folds the ASCII capitals alone, so a Kelvin sign is no capital K", () => {
  // `toLowerCase` reads U+212A as a `k`, which would resolve a category the tile never named.
  expect(omtCategoryToPoiEnum("PAR\u212AING")).toBeNull();
  expect(omtCategoryToPoiEnum("PARKING")).toBe("PARKING");
});
