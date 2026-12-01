import { describe, expect, it } from "vite-plus/test";

import { poiCategorySchema } from "../../data/contracts/data.js";
import { searchToolContracts } from "./search.js";

/**
 * The search surface's query rule is the Data API's: at most a ceiling of characters once
 * trimmed, and at least one for every target but pois, which lists the POIs in view with no text.
 */
describe("studio.search.run's query", () => {
  const input = searchToolContracts["studio.search.run"].input;

  it("takes an empty query for the pois target, trimmed to nothing", () => {
    const parsed = input.safeParse({ query: "   ", target: "pois" });

    expect(parsed.success).toBe(true);
    expect(parsed.data?.query).toBe("");
  });

  it("refuses an empty query for every other target, on the query field", () => {
    for (const target of ["collections", "itineraries", "places", "ways", "zones"]) {
      const parsed = input.safeParse({ query: " ", target });

      expect(parsed.success, target).toBe(false);
      expect(
        parsed.error?.issues.map(({ path }) => path.join(".")),
        target,
      ).toEqual(["query"]);
    }
  });

  it("refuses a query past the ceiling for every target, pois included", () => {
    for (const target of ["places", "pois"]) {
      expect(input.safeParse({ query: "a".repeat(201), target }).success, target).toBe(false);
      expect(input.safeParse({ query: ` ${"a".repeat(200)} `, target }).success, target).toBe(true);
    }
  });
});

/**
 * One POI category schema, the data contract's, which is tied to the generated `PoiCategory` in
 * both directions. A second list beside it is a second place for a category to go missing.
 */
describe("the POI category a search result carries", () => {
  it("is the data contract's own schema, on the highlight and on the selected result", () => {
    const [, highlighted] = searchToolContracts["studio.search.highlight"].input.options;
    const [, selected] = searchToolContracts["studio.search.selectResult"].input.options;

    expect(highlighted.shape.kind.value).toBe("poi");
    expect(highlighted.shape.category).toBe(poiCategorySchema);
    expect(selected.shape.kind.value).toBe("poi");
    expect(selected.shape.category).toBe(poiCategorySchema);
  });
});
