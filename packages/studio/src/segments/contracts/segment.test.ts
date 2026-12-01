import { expect, test } from "vite-plus/test";

import { segmentToolContracts } from "./segment.js";

test("the segment verbs describe themselves to a person and to the agent in the house's prose", () => {
  const descriptions = Object.values(segmentToolContracts).map(({ description }) => description);

  // The control: a walk that read no description would pass over nothing.
  expect(descriptions.length).toBeGreaterThan(1);
  for (const description of descriptions) {
    expect(description).not.toContain("\u2014");
  }
});

test("both segment reads say that they need no map and no network", () => {
  for (const { description } of Object.values(segmentToolContracts)) {
    expect(description).toContain("Deterministic: no map or network needed.");
  }
});

test("studio.segment.pointAtFraction takes a fraction from the start to the end, and no other", () => {
  const { input } = segmentToolContracts["studio.segment.pointAtFraction"];

  expect(input.safeParse({ fraction: 0, segmentId: "seg-a" }).success).toBe(true);
  expect(input.safeParse({ fraction: 1, segmentId: "seg-a" }).success).toBe(true);
  expect(input.safeParse({ fraction: 1.01, segmentId: "seg-a" }).success).toBe(false);
  expect(input.safeParse({ fraction: -0.01, segmentId: "seg-a" }).success).toBe(false);
});
