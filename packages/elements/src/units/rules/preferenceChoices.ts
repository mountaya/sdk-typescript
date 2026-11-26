import {
  clampMapLanguage,
  languageEndonym,
  MAP_LANGUAGES,
  type MapLanguage,
} from "../../i18n/rules/language.js";
import type { PreferencesStrings } from "../../i18n/rules/strings.js";
import type { UnitFormatOptions } from "../../profile/rules/units.js";
import { UNIT_LENGTHS, UNIT_PACES, UNIT_SLOPES, UNIT_TEMPERATURES } from "./preferences.js";

/** A preference a preferences picker offers: a member of the set a press reports. */
export type PreferenceField = keyof UnitFormatOptions;

/** One option of a preference: the value it takes, its label, and whether the set holds it. */
export interface PreferenceOption {
  /** The value the preference takes when the option is pressed, as the wire spells it. */
  readonly value: string;
  /**
   * What the option is labelled with: a word of the elements' `preferences` section, or, for a
   * language, its name in itself, which no language translates.
   */
  readonly label: { readonly word: keyof PreferencesStrings } | { readonly name: string };
  /**
   * Whether the set holds the option. A language is held as the map reads one, by its primary
   * subtag, so a set holding `fr-CA` holds French and one holding a tag the map does not label in
   * holds English.
   */
  readonly checked: boolean;
}

/** One preference a preferences picker offers, headed by the word its field names. */
export interface PreferenceChoice {
  readonly field: PreferenceField;
  /** The preference's options, in the order the contract lists them. */
  readonly options: readonly PreferenceOption[];
}

/** What a press on an option asks for. */
export interface PreferencePress {
  /** The whole set the press asks for: the set it was made over, with one preference changed. */
  readonly next: UnitFormatOptions;
  /** The language the map relabels in, for a press on a language, and null otherwise. */
  readonly relabel: MapLanguage | null;
}

/** The word of each unit option, by the value the wire spells it with. */
const unitOptionWords = {
  celsius: "celsius",
  degrees: "degrees",
  fahrenheit: "fahrenheit",
  imperial: "imperial",
  metric: "metric",
  "per-distance": "perDistance",
  "per-time": "perTime",
  percentage: "percentage",
} as const satisfies Record<string, keyof PreferencesStrings>;

/** unitChoice offers one unit preference, each option labelled by its word. */
const unitChoice = (
  field: Exclude<PreferenceField, "language">,
  values: readonly (keyof typeof unitOptionWords)[],
  held: string,
): PreferenceChoice => ({
  field,
  options: values.map((value) => ({
    checked: value === held,
    label: { word: unitOptionWords[value] },
    value,
  })),
});

/**
 * preferenceChoices lists what a preferences picker offers over a preference set: the length
 * system, the form a travel rate takes, the slope notation, the temperature scale and the label
 * language, in that order, each option in the order the contract lists it and a language by its
 * own name.
 *
 * @example
 * ```ts
 * import { defaultUnits } from "@mountaya/elements/profile";
 * import { preferenceChoices } from "@mountaya/elements/units";
 *
 * const choices = preferenceChoices({ ...defaultUnits, language: "fr-CA" });
 * ```
 */
export const preferenceChoices = (preferences: UnitFormatOptions): readonly PreferenceChoice[] => {
  const language = clampMapLanguage(preferences.language);

  return [
    unitChoice("length", UNIT_LENGTHS, preferences.length),
    unitChoice("pace", UNIT_PACES, preferences.pace),
    unitChoice("slope", UNIT_SLOPES, preferences.slope),
    unitChoice("temperature", UNIT_TEMPERATURES, preferences.temperature),
    {
      field: "language",
      options: MAP_LANGUAGES.map((value) => ({
        checked: value === language,
        label: { name: languageEndonym[value] },
        value,
      })),
    },
  ];
};

/**
 * preferencePress answers what a press on an option asks for: the whole set, with the pressed
 * preference changed and every other as it was, and, for a language, the language the map
 * relabels in, since a language is a concern of the map's labels as well.
 *
 * The set is reported rather than kept: units are an application's concern, read by surfaces a
 * picker cannot see, so the picker holds no set of its own.
 *
 * @param preferences The set the press is made over.
 * @param field The preference pressed.
 * @param value The value of the option pressed.
 */
export const preferencePress = (
  preferences: UnitFormatOptions,
  field: PreferenceField,
  value: string,
): PreferencePress => ({
  next: { ...preferences, [field]: value },
  relabel: field === "language" ? clampMapLanguage(value) : null,
});
