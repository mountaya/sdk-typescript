import { expect, test } from "vite-plus/test";

import { ENRICHMENT_CATEGORY_SLUG, isEnrichmentCategory, POIS_OVERLAY_SLUG } from "./enrichment.js";

test("the points-of-interest overlay is the one the catalogue slugs `pois`", () => {
  expect(POIS_OVERLAY_SLUG).toBe("pois");
});

test("the enrichment category is the one the catalogue keys as `enrichment`", () => {
  // The slug is the wire's own key for the category whose overlays stack, so the constant is
  // pinned to it rather than to whatever the constant happens to hold.
  expect(ENRICHMENT_CATEGORY_SLUG).toBe("enrichment");
  expect(isEnrichmentCategory({ slug: "enrichment" })).toBe(true);
});

test("every other category is classic, a new one included", () => {
  // Classic is the safe default: a new category's overlays replacing one another is correct,
  // where one that stacked would paint over whatever was already drawn.
  for (const slug of ["conditions", "terrain", "weather", "", "Enrichment", "enrichments"]) {
    expect(isEnrichmentCategory({ slug }), slug).toBe(false);
  }
});
