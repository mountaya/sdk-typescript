/**
 * Which words a surface says, and which regional conventions it writes them under.
 *
 * One interface rather than three loose props, and for a reason that is not tidiness:
 * `MountayaElementsProvider`, `MountayaStudioHost` and `StudioProvider` each take this decision,
 * and spelled three ways with three subsets it would make a Dart or Swift port copying the
 * family declare three structs for one decision. A port declares this one.
 *
 * Framework-free and renderer-free, so it lives in `@mountaya/elements/i18n` beside the fold
 * that consumes it rather than in a React package. Nothing here names a component, a hook or a
 * DOM node.
 */

import type { Translations } from "./bundle.js";
import type { MapLanguage } from "./language.js";
import type { ElementsStrings, ElementsStringsOverrides } from "./strings.js";

/**
 * MountayaI18n is the language a surface reads in, the locale its figures are written in, and
 * the words it is handed over the shipped ones.
 */
export interface MountayaI18n {
  /**
   * The language a surface reads in.
   *
   * English is built in, and {@link translations} holds every other language the page imported.
   * The rest of `MAP_LANGUAGES` is accepted and falls back to English, so a consumer selects the
   * same language here as they do for the map's own labels and fills the gap through
   * {@link strings} rather than reshaping their tree around which languages happen to be
   * translated. A language Mountaya translates and the page did not import reads in English and
   * says so once in development.
   *
   * @default "en"
   */
  readonly language?: MapLanguage | undefined;
  /**
   * The locale a NUMBER, a date and a relative moment are written in. Defaults to
   * {@link language}.
   *
   * Separate from the language, and that is the point rather than an oversight. A language
   * decides which words a surface says; a locale decides the thousands separator, the calendar,
   * whether a date reads day-first and where the percent sign goes. They are usually the same
   * choice and are never the same decision: a Swiss product reads French words with `de-CH`
   * grouping, and an application whose users pick a language in its own settings and a region in
   * their operating system has to be able to say so.
   *
   * A BCP-47 tag rather than a `MapLanguage`, because a region is exactly what a `MapLanguage`
   * cannot express: `fr` is a language and `fr-CA` is a locale.
   */
  readonly locale?: string | undefined;
  /**
   * Copy overrides for the ELEMENTS' own bundle, merged onto the selected language.
   *
   * Either shape: a flat partial overrides regardless of language, and a per-language map
   * overrides only when that language is selected, which is how a consumer ships a language the
   * elements do not carry.
   *
   * The studio's own sentences are a second bundle on a second translation schedule, so a
   * surface that has both takes both.
   */
  readonly strings?: ElementsStringsOverrides | undefined;
  /**
   * The elements' words in each language beyond English that the page imported, keyed by
   * language: `{ fr: frElementsStrings }` from `@mountaya/elements/i18n/fr`.
   *
   * A language picker offers English and these, and nothing the page did not load.
   *
   * @default undefined, which holds English alone.
   */
  readonly translations?: Translations<ElementsStrings> | undefined;
}
