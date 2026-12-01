import { describe, expect, test } from "vite-plus/test";

import type { Language as RestLanguage } from "@mountaya/client";

import {
  clampMapLanguage,
  type DataLanguage,
  dataLanguageFor,
  languageEndonym,
  MAP_LANGUAGES,
  type MapLanguage,
} from "./language.js";
import { videoOverlayStrings, videoOverlayStringsFor } from "./videoOverlay.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both directions, so a
 * member added to one side and not the other stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its type argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

test("the label set is exactly the language enum the API accepts", () => {
  // Two lists of the same codes, held together here. The base style's `name:{lang}`
  // variants are cartography and `RestLanguage` is the contract, so they are free to diverge in
  // principle, but every surface that offers a language picker offers BOTH at once: it stores the
  // API value and relabels the map with it. A code in one and not the other is a dropdown entry
  // that stores fine and never changes a label, or a stored preference no picker can reach.
  //
  // Asserted as a type identity because that is the only form the question has: `RestLanguage` is
  // generated from the contract and erased at runtime, so there is no array to compare against.
  expectTrue<Equals<MapLanguage, RestLanguage>>();

  // And the runtime half, which the identity above cannot state: the array is a SET. A duplicate
  // member would satisfy the union identity and render the same option twice.
  expect(new Set(MAP_LANGUAGES).size).toBe(MAP_LANGUAGES.length);
  expect(Object.keys(languageEndonym).sort()).toEqual([...MAP_LANGUAGES].sort());
});

describe("clampMapLanguage", () => {
  test("passes through every language the base map ships", () => {
    for (const language of MAP_LANGUAGES) {
      expect(clampMapLanguage(language)).toBe(language);
    }
  });

  test("reads a regional tag by its primary subtag", () => {
    // A browser set to Canadian French reports `fr-CA`, and the tiles carry French labels. Reading
    // the whole tag as a code labelled that reader's map in English while the rest of the page
    // read in French.
    expect(clampMapLanguage("fr-CA")).toBe("fr");
    expect(clampMapLanguage("en-US")).toBe("en");
    expect(clampMapLanguage("zh-Hant-TW")).toBe("zh");
  });

  test("compares the primary subtag without regard to case", () => {
    // BCP 47 tags are case-insensitive, and `navigator.language` is written the way the browser
    // writes it, not in the tag's canonical form.
    expect(clampMapLanguage("JA-JP")).toBe("ja");
    expect(clampMapLanguage("EN")).toBe("en");
    expect(clampMapLanguage("De")).toBe("de");
  });

  test("reads an underscore as a separator, as the API's own parser does", () => {
    // `fr_CA` is the POSIX spelling a server-side locale often arrives in. The API's
    // `Accept-Language` reader parses it as French, and the labels agree with the words around
    // them only while this rule reads it the same way.
    expect(clampMapLanguage("fr_CA")).toBe("fr");
  });

  test("falls back to English for a primary subtag the base map does not carry", () => {
    expect(clampMapLanguage("pt-BR")).toBe("en");
    expect(clampMapLanguage("pt")).toBe("en");
    // Compared whole, never as a prefix: North Frisian is not French.
    expect(clampMapLanguage("frr")).toBe("en");
  });

  test("falls back to English for a tag that names no language", () => {
    // `und` is BCP 47's "undetermined": a region alone says where, not which language, so
    // `und-FR` is not read as French. The wildcard names no language either.
    expect(clampMapLanguage("und-FR")).toBe("en");
    expect(clampMapLanguage("*")).toBe("en");
  });

  test("falls back to English when there is no tag", () => {
    expect(clampMapLanguage("")).toBe("en");
    expect(clampMapLanguage(null)).toBe("en");
    expect(clampMapLanguage(undefined)).toBe("en");
  });
});

describe("dataLanguageFor", () => {
  test("answers the Data API's spelling of every language the map labels in", () => {
    // Every language the map labels in, not English and French alone: a search asked in German,
    // Spanish, Italian, Japanese or Chinese answers in that language rather than in English.
    expect(
      Object.fromEntries(MAP_LANGUAGES.map((language) => [language, dataLanguageFor(language)])),
    ).toEqual({
      de: "DE",
      en: "EN",
      es: "ES",
      fr: "FR",
      it: "IT",
      ja: "JA",
      zh: "ZH",
    });
  });

  test("reads a tag by the rule the map's labels read it by", () => {
    expect(dataLanguageFor("fr-CH")).toBe("FR");
    expect(dataLanguageFor("zh-Hant-TW")).toBe("ZH");
    expect(dataLanguageFor("de_AT")).toBe("DE");
    expect(dataLanguageFor("pt-BR")).toBe("EN");
    expect(dataLanguageFor(null)).toBe("EN");
    expect(dataLanguageFor(undefined)).toBe("EN");
  });

  test("covers exactly the Data API's language enum", () => {
    // The Data API spells the same codes in upper case. A language one side gains and the
    // other does not fails here, as a type error, before a search asks in it.
    expectTrue<Equals<Uppercase<MapLanguage>, DataLanguage>>();
  });
});

test("the video overlay reads its labels by the same rule as the map", () => {
  // The recorder burns labels into a frame from the export's `format` language, and the map
  // beside it labels by `clampMapLanguage`. One rule keeps the two in the same language for every
  // tag, the underscore spelling included.
  expect(videoOverlayStringsFor("fr_CA")).toBe(videoOverlayStrings.fr);
  expect(videoOverlayStringsFor("JA-JP")).toBe(videoOverlayStrings.ja);
  expect(videoOverlayStringsFor("pt-BR")).toBe(videoOverlayStrings.en);
});
