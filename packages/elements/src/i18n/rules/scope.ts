import type { Translations } from "./bundle.js";
import type { MountayaI18n } from "./config.js";
import type { MapLanguage } from "./language.js";
import {
  type ElementsStrings,
  type ElementsStringsOverrides,
  resolveElementsStrings,
} from "./strings.js";

/**
 * ElementsScope is what every element under one scope reads: the language, the locale its figures
 * are written in, the words, the translations a host handed over, and the three glyph sets.
 *
 * Generic over what a glyph set is, which is the drawing family's business and none of the
 * words': a scope only decides which set stands where.
 */
export interface ElementsScope<Glyphs> {
  readonly language: MapLanguage;
  /** The locale a number, a date and a relative moment are written in. */
  readonly locale: string;
  /** The words, resolved for the language. */
  readonly strings: ElementsStrings;
  /** The words a host handed over beyond English, or null where it handed none. */
  readonly translations: Translations<ElementsStrings> | null;
  /** The set the map's controls draw with. */
  readonly controlIcons: Glyphs;
  /** The set the studio's surfaces draw with. */
  readonly uiIcons: Glyphs;
  /** The set the places an element marks are drawn with. */
  readonly markerIcons: Glyphs;
}

/**
 * ElementsScopeStatement is what a nested scope states: every member optional, and one it leaves
 * out is the scope around it's.
 */
export interface ElementsScopeStatement<Glyphs> extends MountayaI18n {
  readonly controlIcons?: Glyphs | undefined;
  /** Falls back to a `controlIcons` this scope states, before the scope around it. */
  readonly uiIcons?: Glyphs | undefined;
  /** Never falls back to `controlIcons`: a control set draws no places. */
  readonly markerIcons?: Glyphs | undefined;
}

/**
 * inheritsWords reports whether a nested scope reads the words of the scope around it: while it
 * states no words, no translations and no language other than the one around it.
 *
 * A bundle carries the language it was resolved for, so a scope in another language resolves its
 * own, and a scope that states its words is stating them.
 *
 * @param outer The scope around it.
 * @param statement What the nested scope states.
 */
export const inheritsWords = (
  outer: { readonly language: MapLanguage },
  statement: MountayaI18n,
): boolean =>
  statement.strings === undefined &&
  statement.translations === undefined &&
  (statement.language ?? outer.language) === outer.language;

/**
 * scopeOf resolves a nested elements scope from the scope around it and what the nested one
 * states.
 *
 * **State a setting and you own it, leave it out and you inherit it.** The rule reads the same in
 * both directions, which is what makes nesting usable: a surface that builds a map publishes it by
 * nesting a scope under its host's, and the host's language, words and glyph sets have to survive
 * that.
 *
 * - **Words** are inherited only while {@link inheritsWords} says so. Otherwise they resolve afresh
 *   from the language's base, with what this scope states folded on, and words the scope around
 *   it states stay there: an override written for one language is that language's.
 * - **The locale** follows a language other than the one around it, unless this scope states a
 *   locale of its own: a regional convention inherited across a change of language is one nobody
 *   chose.
 * - **The glyph sets** are inherited one by one. The studio's set falls back to a control set this
 *   scope states; the marker set never does, since a control set holds no glyph for a place and
 *   would draw every one as the same pin.
 *
 * @param outer The scope around it.
 * @param statement What the nested scope states.
 * @param resolve Resolves words for a language, an override and the translations handed over.
 *   {@link resolveElementsStrings}, unless a binding holds its resolved words itself.
 *
 * @example
 * ```ts
 * import { elementsStrings, scopeOf } from "@mountaya/elements/i18n";
 *
 * const root = {
 *   controlIcons: "bundled",
 *   language: "en",
 *   locale: "en",
 *   markerIcons: "bundled",
 *   strings: elementsStrings.en,
 *   translations: null,
 *   uiIcons: "bundled",
 * } as const;
 *
 * const french = scopeOf(root, { language: "fr", locale: "fr-CH" });
 * ```
 */
export const scopeOf = <Glyphs>(
  outer: ElementsScope<Glyphs>,
  statement: ElementsScopeStatement<Glyphs>,
  resolve: (
    language: MapLanguage,
    overrides: ElementsStringsOverrides | undefined,
    translations: Translations<ElementsStrings> | undefined,
  ) => ElementsStrings = resolveElementsStrings,
): ElementsScope<Glyphs> => {
  const language = statement.language ?? outer.language;
  const translations = statement.translations ?? outer.translations;

  return {
    controlIcons: statement.controlIcons ?? outer.controlIcons,
    language,
    locale: statement.locale ?? (language === outer.language ? outer.locale : language),
    markerIcons: statement.markerIcons ?? outer.markerIcons,
    strings: inheritsWords(outer, statement)
      ? outer.strings
      : resolve(language, statement.strings, translations ?? undefined),
    translations,
    uiIcons: statement.uiIcons ?? statement.controlIcons ?? outer.uiIcons,
  };
};
