import { describe, expect, test } from "vite-plus/test";

import { mapChromeToolContracts } from "./map.js";

describe("what a model reads of the map verbs", () => {
  test("no description of a map verb the chrome topic implements holds an em dash", () => {
    const contracts = Object.entries(mapChromeToolContracts);

    expect(contracts.length).toBeGreaterThan(0);
    for (const [name, contract] of contracts) {
      expect(contract.description, name).not.toContain("\u{2014}");
    }
  });
});
