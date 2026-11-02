import {
  type Bundle,
  type BundleLanguageOverrides,
  languageEndonym,
  type MapLanguage,
  type PartialDeep,
  resolveBundle,
  type Translations,
  translatedLanguages,
} from "@mountaya/elements/i18n";

import { enStrings, type StudioStrings } from "./en.js";

/**
 * studioStrings is the studio's copy built in, keyed by language: English, the language every
 * other one falls back to.
 *
 * The studio's half of the family's two bundles. `elementsStrings` of `@mountaya/elements/i18n`
 * carries what the ELEMENTS say (a control's label, a table's header, the sentence a refused edit
 * reports), and this carries what the STUDIO says: its dialogs, its wizards, its panels, its
 * publish and share flows. They are two bundles rather than one because they are read by
 * different things and overridden for different reasons, and one merged object would hand every
 * control's `useMountayaStrings()` the whole of the studio's copy, which it has no surface for.
 *
 * Every other language Mountaya translates the studio into is an entry of its own a host imports
 * and hands over among the {@link Translations} (`frStudioStrings` of
 * `@mountaya/studio/strings/fr`), so a page that reads in English loads no other language's
 * words. Everything else about the two bundles is deliberately identical: the same leaf shape,
 * the same partial override, the same per-language form, the same merge.
 */
export const studioStrings: Readonly<{ en: StudioStrings }> = { en: enStrings };

/**
 * studioLanguageOptions is the option list a language picker of the studio offers: English, then
 * every language a host handed over among `translations`, each labelled with its own endonym.
 *
 * Published as a list rather than left to each surface to build, because "which languages this
 * studio is available in" is one answer and a surface that derives it separately is a surface
 * that can offer a different set. It offers only languages whose words the page loaded, so a
 * picker never switches the studio into a language it would read in English.
 *
 * @param translations The studio's words a host imported, keyed by language.
 * @returns English first, then each language handed over, in the order `MAP_LANGUAGES` states.
 *
 * @example
 * ```ts
 * import { studioLanguageOptions } from "@mountaya/studio/strings";
 * import { frStudioStrings } from "@mountaya/studio/strings/fr";
 *
 * const options = studioLanguageOptions({ fr: frStudioStrings });
 * // options is [{ label: "English", value: "en" }, { label: "Français", value: "fr" }]
 * ```
 */
export const studioLanguageOptions = (
  translations?: Translations<StudioStrings>,
): readonly { label: string; value: MapLanguage }[] =>
  translatedLanguages(translations).map((value) => ({ label: languageEndonym[value], value }));

/**
 * A partial override, at whatever depth it reaches.
 *
 * An alias for `PartialDeep` in `@mountaya/elements/i18n`, kept as a name because it is what a
 * consumer reads in the override prop's type. One spelling of "an override at any depth" serves
 * the studio's copy and the elements' alike, since there is one depth rule.
 */
export type PartialCopy<T = StudioStrings> = PartialDeep<T>;

/**
 * StudioStringsOverrides is a consumer's override of the studio's copy, in one of two shapes.
 *
 * A flat {@link PartialCopy} overrides whichever language is selected. A
 * `BundleLanguageOverrides` names each language it overrides and leaves the rest alone, and its
 * members state `undefined`, so a consumer under `exactOptionalPropertyTypes` forwards a
 * translation it may not hold. They are the two shapes `ElementsStringsOverrides` offers, for
 * the same reason: a consumer replacing one sentence in its own product's voice thinks in one
 * language, and a consumer shipping a language Mountaya does not carry thinks in all of them.
 *
 * An override is one shape or the other, never both: {@link resolveStudioStrings} refuses an
 * object that names a language and a section together.
 */
export type StudioStringsOverrides = PartialCopy | BundleLanguageOverrides<StudioStrings>;

/**
 * studioBundle is {@link studioStrings} as a {@link Bundle}, which is what `resolveBundle` folds,
 * with the languages a host imports from an entry of their own.
 *
 * No `partial` layer: every translation the studio publishes is complete, which is the difference
 * between it and the video overlay's labels next door.
 */
const studioBundle: Bundle<StudioStrings, "en"> = {
  base: studioStrings,
  subpaths: { fr: { name: "frStudioStrings", specifier: "@mountaya/studio/strings/fr" } },
};

/**
 * resolveStudioStrings selects a language's copy and folds a consumer's overrides onto it.
 *
 * It is `resolveBundle` of `@mountaya/elements/i18n` over {@link studioStrings} and the
 * translations a host handed over, so the fallback, the two override shapes and the merge are
 * the ones every bundle of the family resolves by. A language with no words reads in English: a
 * studio in the wrong language is usable, and one that refuses to mount is not. French asked for
 * and not handed over reads the same way, and says so once in development, naming the import.
 *
 * It returns the built-in or handed-over bundle itself when there is nothing to fold, which
 * includes an override aimed at another language, so a provider that compares the result by
 * reference re-renders nothing for a patch that changes nothing.
 *
 * @param language The language to resolve. Defaults to `"en"`.
 * @param overrides The consumer's override, in either shape of {@link StudioStringsOverrides}.
 * @param translations The studio's words a host imported, keyed by language.
 * @returns The resolved copy: the bundle's own object when no override folds, a new object
 * otherwise.
 * @throws {MountayaElementsError} When `overrides` names a language and a section together, with
 * both lists in the message.
 *
 * @example
 * ```ts
 * import { resolveStudioStrings } from "@mountaya/studio/strings";
 * import { frStudioStrings } from "@mountaya/studio/strings/fr";
 *
 * const words = resolveStudioStrings("fr", { fr: { share: { copy: "Copier" } } }, {
 *   fr: frStudioStrings,
 * });
 * ```
 */
export const resolveStudioStrings = (
  language: MapLanguage = "en",
  overrides?: StudioStringsOverrides,
  translations?: Translations<StudioStrings>,
): StudioStrings => resolveBundle(studioBundle, language, overrides, translations);
