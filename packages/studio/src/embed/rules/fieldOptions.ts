import { languageEndonym, MAP_LANGUAGES } from "@mountaya/elements/i18n";

import type { StudioStrings } from "../../strings/index.js";
import type { EmbedConfigFieldKey } from "./snippet.js";

/**
 * The sections these option banks read.
 *
 * A `Pick` rather than the whole bundle, because the control that calls them holds a SCOPED
 * bundle: a module asking for every section would be asking its caller to widen a scope for
 * words neither of them renders.
 */
type Words = Pick<StudioStrings, "embed" | "preferences">;

/**
 * CatalogOption is one option a picker offers: the value a config stores and the label a reader
 * sees for it.
 *
 * It is the one option type of the studio. An enum field's choices, a terrain and an overlay of
 * the layer catalog are all this shape, so a picker bound to any of them stores the option's
 * `value` (an enum member or a layer slug) and never free text. The shape is `{ label, value }`
 * with mutable members because that is what a select's data list takes, so an option drops into
 * one as it is.
 *
 * Declared here and nowhere else: the options a field offers are the studio's answer to "what can
 * this be set to", which an agent configuring an embed and a port with a picker of its own both
 * read, and neither has a React control to read it from.
 */
export interface CatalogOption {
  /** What a reader sees, in their language. */
  label: string;
  /** What a config stores: an enum member or a layer slug. */
  value: string;
}

/**
 * languageOptions builds the language Select options from the published language set
 * and the shared endonym map, so the offered set matches the contract's Language enum
 * the embed's preferred_language override accepts and reads identically in any UI
 * language.
 *
 * `MAP_LANGUAGES` is the one list of them: the SDK's own gate pins it to the generated
 * `Language` union, so a language added to the contract reaches this dropdown by being
 * added once. Labels are endonyms (each language in its own name), which is why they need
 * no translation.
 */
const languageOptions = (): CatalogOption[] =>
  MAP_LANGUAGES.map((value) => ({ label: languageEndonym[value], value }));

/**
 * themeOptions builds the theme Select options (light/dark) from the wizard's own
 * option copy. The embed offers no "auto" theme (it matches the publisher's page,
 * not the visitor's OS), so only the two explicit schemes are offered.
 */
const themeOptions = (words: Words): CatalogOption[] => [
  { label: words.embed.options.theme.light, value: "light" },
  { label: words.embed.options.theme.dark, value: "dark" },
];

/**
 * unitLengthOptions builds the distance-unit options (metric/imperial), reusing
 * the studio preferences panel's unit names so the wizard and the panel read the
 * same labels.
 */
const unitLengthOptions = (words: Words): CatalogOption[] => [
  { label: words.preferences.units.metric.name, value: "metric" },
  { label: words.preferences.units.imperial.name, value: "imperial" },
];

/**
 * unitPaceOptions builds the travel-rate form options (a speed or its reciprocal) from
 * the shared studio unit names. The FORM only: the system an embed renders in still
 * comes from `preferred_unit_length`.
 */
const unitPaceOptions = (words: Words): CatalogOption[] => [
  { label: words.preferences.units.perTime.name, value: "per-time" },
  { label: words.preferences.units.perDistance.name, value: "per-distance" },
];

/**
 * unitSlopeOptions builds the slope-unit options (degrees/percentage) from the
 * shared studio unit names.
 */
const unitSlopeOptions = (words: Words): CatalogOption[] => [
  { label: words.preferences.units.degrees.name, value: "degrees" },
  { label: words.preferences.units.percentage.name, value: "percentage" },
];

/**
 * unitTemperatureOptions builds the temperature-unit options (celsius/fahrenheit)
 * from the shared studio unit names.
 */
const unitTemperatureOptions = (words: Words): CatalogOption[] => [
  { label: words.preferences.units.celsius.name, value: "celsius" },
  { label: words.preferences.units.fahrenheit.name, value: "fahrenheit" },
];

/**
 * terrainVariantOptions builds the map-tint options (light/dark) from the wizard's
 * own option copy. Exported so the tint picker renders the same localized labels the
 * enum-options dispatcher uses.
 */
export const terrainVariantOptions = (words: Words): CatalogOption[] => [
  { label: words.embed.options.terrainVariant.light, value: "light" },
  { label: words.embed.options.terrainVariant.dark, value: "dark" },
];

/**
 * enumFieldOptions resolves the Select options for one enum-kind embed field by
 * its EmbedConfigFieldKey, dispatching to the matching option builder. It is the
 * single place the wizard maps an enum descriptor to its option list, so a control
 * renders the right choices without restating the mapping inline. Returns an empty
 * list for any non-enum key (the caller only invokes it for `kind: "enum"`
 * descriptors, so this is a defensive default, never reached in practice).
 *
 * @param key The field whose options are asked for.
 * @param words The studio's copy, scoped to the sections the options read their labels from.
 */
export const enumFieldOptions = (key: EmbedConfigFieldKey, words: Words): CatalogOption[] => {
  switch (key) {
    case "preferredLanguage":
      return languageOptions();
    case "preferredTheme":
      return themeOptions(words);
    case "preferredUnitLength":
      return unitLengthOptions(words);
    case "preferredUnitPace":
      return unitPaceOptions(words);
    case "preferredUnitSlope":
      return unitSlopeOptions(words);
    case "preferredUnitTemperature":
      return unitTemperatureOptions(words);
    case "terrainVariant":
      return terrainVariantOptions(words);
    default:
      return [];
  }
};
