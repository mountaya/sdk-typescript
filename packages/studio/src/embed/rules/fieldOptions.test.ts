import { describe, expect, test } from "vite-plus/test";

import { languageEndonym, MAP_LANGUAGES } from "@mountaya/elements/i18n";

import type { Same } from "../../../test/typeProbes.js";
import {
  embedThemeSchema,
  languageSchema,
  terrainVariantSchema,
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
  unitTemperatureSchema,
} from "../../search/rules/params.js";
import { frStudioStrings } from "../../strings/fr/rules/fr.js";
import { studioStrings } from "../../strings/index.js";
import { type CatalogOption, enumFieldOptions, terrainVariantOptions } from "./fieldOptions.js";
import type { EmbedLayerOptions, EmbedOptionGroup } from "./layerOptions.js";
import { EMBED_CONFIG_FIELDS } from "./snippet.js";

/**
 * What an enum field of an embed offers, and the one type every picker option of the studio is
 * declared as.
 */

/** The English bundle, which every case reads its labels from. */
const words = studioStrings.en;

/** Requires `true`, so a probe that stopped holding fails to compile. */
const held = <T extends true>(_probe: T): void => {};

describe("CatalogOption", () => {
  test("is the one option type the embed's rules speak", () => {
    held<Same<ReturnType<typeof enumFieldOptions>, CatalogOption[]>>(true);
    held<Same<ReturnType<typeof terrainVariantOptions>, CatalogOption[]>>(true);
    held<Same<EmbedOptionGroup["items"], CatalogOption[]>>(true);
    held<Same<EmbedLayerOptions["terrains"], readonly CatalogOption[]>>(true);

    const option: CatalogOption = { label: "Topographic", value: "topo" };

    expect(Object.keys(option).sort()).toEqual(["label", "value"]);
  });
});

describe("enumFieldOptions", () => {
  test("offers every published map language under its own name", () => {
    const options = enumFieldOptions("preferredLanguage", words);

    expect(options.map((option) => option.value)).toEqual([...MAP_LANGUAGES]);
    expect(options.every((option) => option.label.length > 0)).toBe(true);
  });

  test.each([
    ["preferredTheme", ["light", "dark"]],
    ["preferredUnitLength", ["metric", "imperial"]],
    ["preferredUnitPace", ["per-time", "per-distance"]],
    ["preferredUnitSlope", ["degrees", "percentage"]],
    ["preferredUnitTemperature", ["celsius", "fahrenheit"]],
    ["terrainVariant", ["light", "dark"]],
  ] as const)("offers the stored values of %s, each with a label", (key, values) => {
    const options = enumFieldOptions(key, words);

    expect(options.map((option) => option.value)).toEqual(values);
    expect(options.every((option) => option.label.length > 0)).toBe(true);
  });

  test.each([
    ["preferredLanguage", languageSchema],
    ["preferredTheme", embedThemeSchema],
    ["preferredUnitLength", unitLengthSchema],
    ["preferredUnitPace", unitPaceSchema],
    ["preferredUnitSlope", unitSlopeSchema],
    ["preferredUnitTemperature", unitTemperatureSchema],
    ["terrainVariant", terrainVariantSchema],
  ] as const)(
    "%s offers the values the schema of its field takes: each one parses, and none is left out",
    (key, schema) => {
      const offered = enumFieldOptions(key, words).map((option) => option.value);

      // A member renamed in the schema fails here, and not in a URL a host pasted.
      for (const value of offered) {
        expect(schema.safeParse(value).success, `${key} offers ${value}`).toBe(true);
      }
      expect([...offered].sort()).toEqual([...schema.options].sort());
      expect(new Set(offered).size).toBe(offered.length);
    },
  );

  test("labels each language with the name its own speakers give it, whatever bundle is read", () => {
    const english = enumFieldOptions("preferredLanguage", studioStrings.en);
    const french = enumFieldOptions("preferredLanguage", frStudioStrings);

    expect(english).toEqual(
      MAP_LANGUAGES.map((value) => ({ label: languageEndonym[value], value })),
    );
    expect(french).toEqual(english);
  });

  test("offers a theme that is light or dark, and no theme that follows the device", () => {
    const values = enumFieldOptions("preferredTheme", words).map((option) => option.value);

    expect(values).not.toContain("auto");
    expect(values).not.toContain("system");
  });

  test("reads its labels off the bundle it is handed", () => {
    const english = enumFieldOptions("preferredUnitLength", studioStrings.en);
    const french = enumFieldOptions("preferredUnitLength", frStudioStrings);

    expect(english.map((option) => option.label)).toEqual([
      studioStrings.en.preferences.units.metric.name,
      studioStrings.en.preferences.units.imperial.name,
    ]);
    expect(french.map((option) => option.label)).toEqual([
      frStudioStrings.preferences.units.metric.name,
      frStudioStrings.preferences.units.imperial.name,
    ]);
    // The stored values are the wire's, in every language.
    expect(french.map((option) => option.value)).toEqual(english.map((option) => option.value));
  });

  test("answers options for every enum field the wizard configures, and none for another kind", () => {
    for (const field of EMBED_CONFIG_FIELDS) {
      const options = enumFieldOptions(field.key, words);

      expect(options.length > 0, field.key).toBe(field.kind === "enum");
    }
  });
});

describe("terrainVariantOptions", () => {
  test("are the options the terrain tint field offers", () => {
    expect(terrainVariantOptions(words)).toEqual(enumFieldOptions("terrainVariant", words));
  });
});
