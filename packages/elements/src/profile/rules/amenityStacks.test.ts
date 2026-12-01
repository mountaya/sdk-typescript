import { describe, expect, it } from "vite-plus/test";

import { amenityStacks, DEFAULT_AMENITY_STACK_MAX } from "./amenityStacks.js";

const SIX = ["water", "hot-meal", "toilets", "first-aid", "showers", "wifi"];
const place = (key: string, amenities?: readonly string[]) => ({
  details: amenities === undefined ? undefined : { amenities },
  key,
});

describe("amenityStacks", () => {
  it("shows the first four and counts the rest, naming every one", () => {
    expect(DEFAULT_AMENITY_STACK_MAX).toBe(4);

    const [stack] = amenityStacks([place("col", SIX)]);

    expect(stack?.shown).toEqual(SIX.slice(0, 4));
    expect(stack?.counted).toBe(2);
    expect(stack?.named).toEqual(SIX);
  });

  it("rounds a maximum down, and shows none below zero or for one that is no number", () => {
    expect(amenityStacks([place("col", SIX)], 2.7)[0]?.shown).toEqual(SIX.slice(0, 2));
    expect(amenityStacks([place("col", SIX)], -1)[0]?.counted).toBe(6);
    expect(amenityStacks([place("col", SIX)], Number.NaN)[0]?.shown).toEqual([]);
  });

  it("gives a place that offers no service no stack", () => {
    expect(
      amenityStacks([place("start"), place("gate", []), place("spring", ["water"])]).map(
        ({ place: stacked }) => stacked.key,
      ),
    ).toEqual(["spring"]);
  });
});
