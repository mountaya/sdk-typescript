import { describe, expect, test } from "vite-plus/test";

import { itineraryChromeToolContracts } from "./itinerary.js";

describe("what a tool's description tells the agent", () => {
  const contracts = Object.entries(itineraryChromeToolContracts);

  test("holds no em dash, in any tool", () => {
    // A description is what the agent's manifest carries, so its punctuation is the product's.
    expect(contracts.length).toBeGreaterThan(0);
    expect(
      contracts
        .filter(([, contract]) => contract.description.includes("\u{2014}"))
        .map(([name]) => name),
    ).toEqual([]);
  });
});
