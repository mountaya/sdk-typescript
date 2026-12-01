import { describe, expect, it } from "vite-plus/test";

import { dataToolContracts } from "./data.js";

/**
 * A tool's description is what a model reads before it writes the call, so it states the input
 * rule the schema enforces: a search takes query text for every target but pois.
 */
describe("studio.data.search's description", () => {
  const { description, input } = dataToolContracts["studio.data.search"];

  it("says which targets take query text, as the input refuses it", () => {
    expect(description).not.toContain("for a query string");
    expect(description).toContain("Every target but pois takes query text");
    expect(description).toContain("a search of pois alone takes an empty query");

    expect(input.safeParse({ query: "", targets: ["pois"] }).success).toBe(true);
    expect(input.safeParse({ query: "", targets: ["places", "pois"] }).success).toBe(false);
  });
});
