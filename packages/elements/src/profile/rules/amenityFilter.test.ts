import { describe, expect, it } from "vite-plus/test";

import { amenityFilter, toggleAmenity } from "./amenityFilter.js";

const row = (...amenities: string[]) => ({ details: { amenities } });
const ROWS = [row("water", "food"), row("water"), row("toilets", "water", "food")];
const english = { food: "Food", toilets: "Toilets", water: "Water" };
const french = { food: "Nourriture", toilets: "Toilettes", water: "Eau" };

describe("amenityFilter", () => {
  it("keeps a row only where it offers every service picked", () => {
    expect(amenityFilter(ROWS, ["water", "food"], english, "en").shown).toEqual([ROWS[0], ROWS[2]]);
    expect(amenityFilter(ROWS, [], english, "en").shown).toBe(ROWS);
  });

  it("lists each service once, by the reader's name for it in the reader's language", () => {
    expect(amenityFilter(ROWS, [], english, "en").available).toEqual(["food", "toilets", "water"]);
    expect(amenityFilter(ROWS, [], french, "fr").available).toEqual(["water", "food", "toilets"]);
  });

  it("sorts a service with no name by its own value, and reads a tag Intl refuses as the formatters do", () => {
    expect(
      amenityFilter([row("water"), row("sauna", "food")], [], english, "en_GB").available,
    ).toEqual(["food", "sauna", "water"]);
  });
});

describe("toggleAmenity", () => {
  it("adds a service at the end of the choice, and takes a picked one out", () => {
    expect(toggleAmenity(["food"], "water")).toEqual(["food", "water"]);
    expect(toggleAmenity(["water", "food"], "water")).toEqual(["food"]);
  });
});
