import { describe, expect, test } from "vite-plus/test";

import { defaultUnits } from "../../profile/rules/units.js";
import { preferenceChoices, preferencePress } from "./preferenceChoices.js";

/** Each preference's options, as `field: value value …`, with the one checked starred. */
const ticked = (language: string): string[] =>
  preferenceChoices({ ...defaultUnits, language }).map(
    ({ field, options }) =>
      `${field}: ${options.map(({ checked, value }) => (checked ? `*${value}` : value)).join(" ")}`,
  );

describe("preferenceChoices", () => {
  test("offers each preference in one order, each option in the order the contract lists it", () => {
    expect(ticked("en")).toEqual([
      "length: *metric imperial",
      "pace: *per-time per-distance",
      "slope: *degrees percentage",
      "temperature: *celsius fahrenheit",
      "language: *en fr es it de zh ja",
    ]);
  });

  test("labels a unit by its word and a language by its own name", () => {
    const [length, pace, , , language] = preferenceChoices(defaultUnits);

    expect(length?.options.map(({ label }) => label)).toEqual([
      { word: "metric" },
      { word: "imperial" },
    ]);
    expect(pace?.options.map(({ label }) => label)).toEqual([
      { word: "perTime" },
      { word: "perDistance" },
    ]);
    expect(language?.options.map(({ label }) => label)).toEqual([
      { name: "English" },
      { name: "Français" },
      { name: "Español" },
      { name: "Italiano" },
      { name: "Deutsch" },
      { name: "中文" },
      { name: "日本語" },
    ]);
  });

  test("ticks a held language as the map reads it, by its primary subtag", () => {
    expect(ticked("fr-CA").at(-1)).toBe("language: en *fr es it de zh ja");
    expect(ticked("FR_ca").at(-1)).toBe("language: en *fr es it de zh ja");
    expect(ticked("pt-BR").at(-1)).toBe("language: *en fr es it de zh ja");
  });
});

describe("preferencePress", () => {
  test("reports the whole set with one preference changed, and relabels for a language alone", () => {
    expect(preferencePress(defaultUnits, "length", "imperial")).toEqual({
      next: { ...defaultUnits, length: "imperial" },
      relabel: null,
    });
    expect(preferencePress({ ...defaultUnits, language: "fr-CA" }, "language", "fr")).toEqual({
      next: { ...defaultUnits, language: "fr" },
      relabel: "fr",
    });
  });
});
