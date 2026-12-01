import { describe, expect, test } from "vite-plus/test";

import { streetViewToolContracts } from "./streetview.js";

/** What the Street View verbs take: a corridor to draw, a position to open at, a flag to show. */

describe("studio.streetview.corridor.set", () => {
  const corridor = streetViewToolContracts["studio.streetview.corridor.set"].input;
  const lines = [
    [
      [6, 45],
      [6.1, 45.1],
    ],
  ];

  test("takes the lines of a corridor with its radius, and null lines to clear it", () => {
    expect(corridor.safeParse({ lines, radiusMeters: 30 }).success).toBe(true);
    expect(corridor.safeParse({ lines: null, radiusMeters: 30 }).success).toBe(true);
    expect(corridor.safeParse({ lines: [], radiusMeters: 0.5 }).success).toBe(true);
  });

  test("refuses a radius of zero, a radius under it, and a corridor that states none", () => {
    expect(corridor.safeParse({ lines, radiusMeters: 0 }).success).toBe(false);
    expect(corridor.safeParse({ lines, radiusMeters: -30 }).success).toBe(false);
    expect(corridor.safeParse({ lines }).success).toBe(false);
    expect(corridor.safeParse({ lines, radiusMeters: Number.NaN }).success).toBe(false);
  });

  test("refuses lines left unstated: a clear is said with null", () => {
    expect(corridor.safeParse({ radiusMeters: 30 }).success).toBe(false);
  });

  test("refuses a position that is no pair of numbers", () => {
    expect(corridor.safeParse({ lines: [[[6, 45, 1200]]], radiusMeters: 30 }).success).toBe(false);
    expect(corridor.safeParse({ lines: [[[6]]], radiusMeters: 30 }).success).toBe(false);
    expect(corridor.safeParse({ lines: [[["6", "45"]]], radiusMeters: 30 }).success).toBe(false);
    expect(corridor.safeParse({ lines: [[6, 45]], radiusMeters: 30 }).success).toBe(false);
  });
});

describe("studio.streetview.open and studio.streetview.move", () => {
  test.each(["studio.streetview.open", "studio.streetview.move"] as const)(
    "%s takes a position on the globe and refuses one off it",
    (name) => {
      const position = streetViewToolContracts[name].input;

      expect(position.safeParse({ lat: 45.85, lng: 6.88 }).success).toBe(true);
      expect(position.safeParse({ lat: 91, lng: 6.88 }).success).toBe(false);
      expect(position.safeParse({ lat: 45.85, lng: 181 }).success).toBe(false);
      expect(position.safeParse([6.88, 45.85]).success).toBe(false);
    },
  );
});

describe("studio.streetview.coverage.set", () => {
  test("takes a flag, and refuses a value that is none", () => {
    const coverage = streetViewToolContracts["studio.streetview.coverage.set"].input;

    expect(coverage.safeParse({ visible: true }).success).toBe(true);
    expect(coverage.safeParse({ visible: false }).success).toBe(true);
    expect(coverage.safeParse({ visible: "true" }).success).toBe(false);
    expect(coverage.safeParse({}).success).toBe(false);
  });
});

describe("the Street View verbs and a read-only surface", () => {
  test("are each granted to an embed, which is where a visitor walks a street", () => {
    for (const [name, contract] of Object.entries(streetViewToolContracts)) {
      expect(contract.capability, name).toBe("embedding");
    }
  });
});
