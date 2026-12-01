import { describe, expect, test } from "vite-plus/test";

import type { Locales } from "@mountaya/client";

import { localizedName } from "./localizedName.js";

/** One catalogue entry, reduced to the two fields the fallback chain reads. */
const entry = (
  names: Partial<Record<keyof Locales, { name: string | null } | null>>,
  slug = "snow-depth",
): { locales: Locales; slug: string } => ({
  locales: {
    de: null,
    en: null,
    es: null,
    fr: null,
    it: null,
    ja: null,
    zh: null,
    ...names,
  },
  slug,
});

/**
 * The catalogue's display names, and the one thing a picker cannot survive.
 *
 * Every case here ends at an EMPTY row: a control the user can see, click and select, carrying no
 * visible text. There is no error and nothing to blame, so the fallback chain is the whole rule
 * and each of its steps is pinned.
 */
describe("localizedName", () => {
  test("prefers the asked-for language", () => {
    expect(
      localizedName(entry({ en: { name: "Snow depth" }, fr: { name: "Hauteur de neige" } }), "fr"),
    ).toBe("Hauteur de neige");
  });

  test("falls back to English for a language the entry carries no name in", () => {
    expect(localizedName(entry({ en: { name: "Snow depth" } }), "de")).toBe("Snow depth");
  });

  test("falls back to English for a language the catalogue has never heard of", () => {
    // A key outside `Locales` degrades exactly as a missing translation does.
    expect(localizedName(entry({ en: { name: "Snow depth" } }), "xx")).toBe("Snow depth");
  });

  test("falls back to the slug when nothing is translated", () => {
    // Legible rather than correct: an untranslated overlay reading `snow-depth` tells the user
    // what it is, where a blank row tells them nothing and still selects.
    expect(localizedName(entry({}), "fr")).toBe("snow-depth");
  });

  test("treats an EMPTY name as untranslated, in every position", () => {
    // `name` is `string | null`, so `""` is a valid wire value rather than an impossible one, and
    // it is the case a nullish fallback passes straight through to the invisible row.
    expect(localizedName(entry({ en: { name: "Snow depth" }, fr: { name: "" } }), "fr")).toBe(
      "Snow depth",
    );
    expect(localizedName(entry({ en: { name: "" }, fr: { name: "" } }), "fr")).toBe("snow-depth");
  });

  test("treats a null language entry as untranslated", () => {
    expect(localizedName(entry({ en: { name: "Snow depth" }, fr: null }), "fr")).toBe("Snow depth");
    expect(localizedName(entry({ en: null, fr: null }), "fr")).toBe("snow-depth");
  });

  test("matches the language as a key of the entry's own names, and nothing it inherits", () => {
    // A language is looked up among the entry's languages only. `constructor` and `toString`
    // are properties every object inherits, and reading one would label the row "Object".
    const snow = entry({ en: { name: "Snow depth" } });

    expect(localizedName(snow, "constructor")).toBe("Snow depth");
    expect(localizedName(snow, "toString")).toBe("Snow depth");
  });

  test("reads a regional tag by its primary subtag, as the map's labels do", () => {
    const snow = entry({ en: { name: "Snow depth" }, fr: { name: "Hauteur de neige" } });

    expect(localizedName(snow, "fr-CA")).toBe("Hauteur de neige");
    expect(localizedName(snow, "FR")).toBe("Hauteur de neige");
    expect(localizedName(snow, "fr_CH")).toBe("Hauteur de neige");
    // The subtag is compared whole: North Frisian is no French.
    expect(localizedName(snow, "frr")).toBe("Snow depth");
  });
});
