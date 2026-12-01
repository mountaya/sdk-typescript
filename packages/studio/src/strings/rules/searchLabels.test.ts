import { describe, expect, test } from "vite-plus/test";

import type { DataSchema } from "@mountaya/client";
import type { SearchLabel, SearchLabelResolver, SearchWording } from "@mountaya/elements/search";

import { poiCategorySchema } from "../../data/contracts/data.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import { searchLabelWord } from "./searchLabels.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two unions hold the same members. */
type SameMembers<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Labels = (typeof studioStrings)["en"]["search"]["labels"];

test("searchLabelWord takes every label a search wording asks for, and names no other kind", () => {
  // The rule states its label by the copy's own kinds and imports no type of the search entry,
  // whose declarations reach the DOM library. The two stay one vocabulary all the same.
  type Taken = Parameters<typeof searchLabelWord>[1];

  held<SearchLabel extends Taken ? true : false>(true);
  held<SameMembers<Taken["kind"], SearchLabel["kind"]>>(true);
  expect(
    searchLabelWord(studioStrings.en.search.labels, { kind: "surface", value: "gravel" }),
  ).toBe(studioStrings.en.search.labels.surface.gravel);
});

describe("search.labels", () => {
  test("words every category the Data API can answer, in every language", () => {
    held<SameMembers<keyof Labels["placeCategory"], DataSchema.PlaceCategory>>(true);
    held<SameMembers<keyof Labels["poiCategory"], DataSchema.PoiCategory>>(true);

    for (const language of TRANSLATED) {
      const { poiCategory } = translated[language].search.labels;

      expect(Object.keys(poiCategory).sort(), language).toEqual(
        [...poiCategorySchema.options].sort(),
      );
    }
  });

  test("holds no blank word, and the same wire values in every language", () => {
    const english = studioStrings.en.search.labels;

    for (const language of TRANSLATED) {
      const labels = translated[language].search.labels;

      for (const kind of [
        "highway",
        "placeCategory",
        "poiCategory",
        "sacScale",
        "surface",
      ] as const) {
        expect(Object.keys(labels[kind]).sort(), `${language}.${kind}`).toEqual(
          Object.keys(english[kind]).sort(),
        );
        expect(
          Object.values(labels[kind]).filter((word) => word.trim().length === 0),
          `${language}.${kind}`,
        ).toEqual([]);
      }
    }
  });
});

describe("searchLabelWord", () => {
  const french = frStudioStrings.search.labels;

  test("answers the word of the language for a category and for a way's tags", () => {
    expect(
      searchLabelWord(studioStrings.en.search.labels, { kind: "poiCategory", value: "HUT" }),
    ).toBe("Mountain hut");
    expect(searchLabelWord(french, { kind: "poiCategory", value: "HUT" })).toBe("Refuge");
    expect(searchLabelWord(french, { kind: "placeCategory", value: "POPULATED_PLACE" })).toBe(
      "Localité",
    );
    expect(searchLabelWord(french, { kind: "highway", value: "footway" })).toBe("Chemin piéton");
    expect(searchLabelWord(french, { kind: "sacScale", value: "alpine_hiking" })).toBe(
      "Randonnée alpine",
    );
  });

  test("answers a surface as the whole token, since where its word goes is the language's", () => {
    expect(
      searchLabelWord(studioStrings.en.search.labels, { kind: "surface", value: "gravel" }),
    ).toBe("gravel surface");
    expect(searchLabelWord(french, { kind: "surface", value: "gravel" })).toBe(
      "revêtement en gravier",
    );
  });

  test("answers nothing for a tag it has no word for, a name every object inherits included", () => {
    // A way's tags are an open vocabulary. The describer words the value itself when the
    // resolver answers nothing, so an inherited member must not be read as a word.
    expect(searchLabelWord(french, { kind: "highway", value: "corridor" })).toBeUndefined();
    expect(searchLabelWord(french, { kind: "highway", value: "constructor" })).toBeUndefined();
    expect(searchLabelWord(french, { kind: "surface", value: "toString" })).toBeUndefined();
    expect(searchLabelWord(french, { kind: "sacScale", value: "__proto__" })).toBeUndefined();
  });

  test("is the resolver a search wording takes", () => {
    const resolveLabel: SearchLabelResolver = (label) => searchLabelWord(french, label);
    const wording: SearchWording = { resolveLabel };

    expect(wording.resolveLabel?.({ kind: "poiCategory", value: "WATER_SOURCE" })).toBe(
      "Point d'eau",
    );
  });
});
