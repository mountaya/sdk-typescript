import { MountayaElementsError } from "../../errors/rules/errors.js";
import { inDevelopment } from "../../rules/inDevelopment.js";
import { MAP_LANGUAGES, type MapLanguage } from "./language.js";
import { changesNothing, mergeSection } from "./merge.js";

/**
 * Resolving a bundle of words for a language, with the consumer's overrides folded on.
 *
 * Every bundle of the family (the elements' own strings, the studio's copy, the video overlay's
 * labels) folds through this module, so a bug in the fold is fixed once. The subtle one is the
 * shape of an override: one aimed at a language the bundle is not translated into is a
 * per-language override, and read as a FLAT patch, `{ de: { … } }` would merge a section called
 * `de` onto English and the German would never appear. Nothing would throw; the copy would simply
 * not change.
 *
 * The shapes below are the whole vocabulary, stated once:
 *
 *   - {@link PartialDeep}: an override at any depth, with a string or a formatter as a leaf.
 *   - {@link BundleLanguageOverrides}: one such override per language.
 *   - {@link Bundle}: the translations a bundle carries built in, an optional `partial` layer for
 *     languages it covers incompletely, and the languages a host imports from an entry of their
 *     own.
 *   - {@link Translations}: the words a host imported, one complete set per language.
 *   - {@link BundleOverrides}: the two shapes a consumer may pass.
 *   - {@link resolveBundle}: base, then partial layer, then override, in that order.
 *   - {@link translatedLanguages}: the languages a surface has words for, which a picker offers.
 */

/**
 * PartialDeep is an override of `T` at whatever depth the override reaches.
 *
 * A string, a number, a list and a parameterized string are leaves. A list is one whatever it
 * holds: {@link mergeSection} replaces a list whole, so an override states every entry of it,
 * each in full, and never a partial entry or a gap. A formatter is a function, so the fold
 * treats it as a leaf at runtime, and without that arm the type would offer a `Partial` of a
 * function, which is an object with no keys and no way to override it.
 *
 * Numbers are leaves for a caller outside i18n. `mergeSection` is the merge the map's paint seam
 * folds with too (an opacity, a table of zoom and width stops, a stacking rank), and a number
 * read as a nested object would offer `{}` where the value belongs. One deep partial serves
 * both, so the two never disagree about what a leaf is.
 *
 * Every member takes `undefined` as well as its value. The fold reads a member written as
 * `undefined` as one left out, at any depth, so a caller forwarding a word it may not hold
 * writes it as it is, and the same forward compiles under `exactOptionalPropertyTypes`.
 */
export type PartialDeep<T> = {
  readonly [K in keyof T]?:
    | (T[K] extends string | number | readonly unknown[] | ((...args: never[]) => string)
        ? T[K]
        : PartialDeep<T[K]>)
    | undefined;
};

/**
 * BundleLanguageOverrides is an override of `T` per language: one optional member for each
 * language the map labels in, which is every member of {@link MapLanguage}.
 *
 * It is the second shape of {@link BundleOverrides}, and what {@link Bundle.partial} holds. A
 * language left out is left alone, and so is one written as `undefined`, which a caller
 * forwarding a translation it may not hold writes. Each member states that `undefined`, so the
 * same forward compiles for a consumer under `exactOptionalPropertyTypes`.
 *
 * A language the bundle is not translated into is a member like any other: that is how a
 * consumer ships German over a bundle that carries English and French.
 */
export interface BundleLanguageOverrides<T> {
  /** The words folded on when the language is German. */
  readonly de?: PartialDeep<T> | undefined;
  /** The words folded on when the language is English. */
  readonly en?: PartialDeep<T> | undefined;
  /** The words folded on when the language is Spanish. */
  readonly es?: PartialDeep<T> | undefined;
  /** The words folded on when the language is French. */
  readonly fr?: PartialDeep<T> | undefined;
  /** The words folded on when the language is Italian. */
  readonly it?: PartialDeep<T> | undefined;
  /** The words folded on when the language is Japanese. */
  readonly ja?: PartialDeep<T> | undefined;
  /** The words folded on when the language is Chinese. */
  readonly zh?: PartialDeep<T> | undefined;
}

/**
 * Translations is the words a host imported for the languages a bundle does not carry built in:
 * one complete `T` per language, keyed by the language.
 *
 * English is built into every bundle of the family, so it is no member here. Every other language
 * Mountaya translates a bundle into is published from an entry of its own
 * (`@mountaya/elements/i18n/fr`, `@mountaya/studio/strings/fr`) that a host imports and hands
 * over, so a page that reads in English loads no other language's words. A member written as
 * `undefined` is a language left out, which a caller forwarding a bundle it may not hold writes.
 */
export interface Translations<T> {
  /** The words in German. */
  readonly de?: T | undefined;
  /** The words in Spanish. */
  readonly es?: T | undefined;
  /** The words in French. */
  readonly fr?: T | undefined;
  /** The words in Italian. */
  readonly it?: T | undefined;
  /** The words in Japanese. */
  readonly ja?: T | undefined;
  /** The words in Chinese. */
  readonly zh?: T | undefined;
}

/**
 * Bundle is what a set of words carries: one complete translation per language built in, an
 * optional `partial` layer for languages it covers incompletely, and the languages a host imports
 * from an entry of their own.
 *
 * The layers answer different questions. `base` is a promise: every key, in every language
 * listed, so a surface rendered in one of them is never blank. `partial` is the opposite: a
 * handful of keys for a language nobody translated in full, which is how the video overlay ships
 * its labels in every label language without a whole bundle in each. `subpaths` names the
 * complete translations that stay out of the page until a host imports them.
 *
 * `TLanguage` is the bundle's own built-in set, never a shared one, so the elements' words and
 * the studio's gain a language independently.
 */
export interface Bundle<T, TLanguage extends MapLanguage = MapLanguage> {
  /** The complete translations built in, one per language of `TLanguage`. English is among them. */
  readonly base: Readonly<Record<TLanguage, T>>;
  /**
   * The keys translated further than `base`, per language, folded over the language's translation
   * or over the English it falls back to.
   *
   * @default undefined, which folds nothing.
   */
  readonly partial?: BundleLanguageOverrides<T> | undefined;
  /**
   * The complete translations published from an entry of their own, per language: the name the
   * entry exports and its specifier. A language named here that a host asked for and did not
   * hand over among the {@link Translations} reads in English, and {@link resolveBundle} says so
   * once in development, naming the import.
   *
   * @default undefined, which names none.
   */
  readonly subpaths?:
    | {
        readonly [L in MapLanguage]?:
          | { readonly name: string; readonly specifier: string }
          | undefined;
      }
    | undefined;
}

/**
 * BundleOverrides is a consumer's override, in one of two shapes: a {@link PartialDeep} for
 * whichever language is selected, or a {@link BundleLanguageOverrides} that names each language
 * it overrides.
 *
 * Both shapes, because they answer different questions. A consumer with a single-language product
 * renames three labels and means it unconditionally; a consumer shipping a language Mountaya does
 * not carry supplies that language's words and wants the shipped ones left alone. Collapsing them
 * would force the first consumer to name a language they do not think in.
 *
 * An override is one shape or the other, never both: {@link resolveBundle} refuses an object
 * that names a language and a section together.
 */
export type BundleOverrides<T> = PartialDeep<T> | BundleLanguageOverrides<T>;

/**
 * isAbsent answers whether a layer was left out: `undefined`, or the `null` a JavaScript caller
 * or a stored preference writes for the same thing. The published types take `undefined` alone,
 * and a `null` read as a layer is a `TypeError` from outside this family.
 */
const isAbsent = (layer: unknown): layer is null | undefined =>
  layer === undefined || layer === null;

/** Whether a key of an override is a language tag: a member of {@link MAP_LANGUAGES}. */
const isLanguageKey = (key: string): key is MapLanguage =>
  MAP_LANGUAGES.some((language) => language === key);

/**
 * isPerLanguage separates the two override shapes: `true` for a
 * {@link BundleLanguageOverrides}, `false` for a flat {@link PartialDeep}.
 *
 * One key settles it: a per-language override's keys are all language tags and a flat one's are
 * all section names, and no section of any bundle is named for a language tag. The key is read
 * as an own property, so an object answers by what it states and never by what it inherits. An
 * empty override is flat.
 *
 * The tags are every member of {@link MAP_LANGUAGES}, never only the languages a bundle is
 * translated into. That is what the per-language shape is for: `{ de: { ... } }` over a bundle
 * with no German is German words, and read as flat it would be a section named `de` merged onto
 * English.
 *
 * A `null`, which a JavaScript caller can hand it, is neither shape and answers `false`.
 */
export const isPerLanguage = <T>(
  overrides: BundleOverrides<T>,
): overrides is BundleLanguageOverrides<T> =>
  !isAbsent(overrides) && MAP_LANGUAGES.some((language) => Object.hasOwn(overrides, language));

/**
 * languageEntry reads a per-language record at one language, as an own property.
 *
 * A language is a string a JavaScript caller or a stored preference supplies, and a plain read
 * of `constructor` or `__proto__` answers what every object inherits. Such a name is a language
 * the record does not hold.
 */
const languageEntry = <V>(
  record: { readonly [L in MapLanguage]?: V | undefined },
  language: MapLanguage,
): V | undefined => (Object.hasOwn(record, language) ? (record[language] ?? undefined) : undefined);

/**
 * The console a development warning is said on, declared here because this entry compiles with no
 * DOM library: every runtime the family supports defines it, and this is the one member read.
 */
declare const console: { warn: (message: string) => void };

/** The subpaths a missing translation has already been reported for, once per page. */
const reportedSubpaths = new Set<string>();

/**
 * warnOnMissingTranslation says, once per page and in development only, that a language a bundle
 * publishes from an entry of its own was asked for and not handed over, so its words read in
 * English. A language the bundle publishes no entry for says nothing: English is its answer by
 * design, and an override carries the words a host writes for it.
 */
const warnOnMissingTranslation = <T>(
  subpaths: Bundle<T>["subpaths"],
  language: MapLanguage,
): void => {
  const subpath = isAbsent(subpaths) ? undefined : languageEntry(subpaths, language);
  if (subpath === undefined || reportedSubpaths.has(subpath.specifier) || !inDevelopment()) {
    return;
  }

  reportedSubpaths.add(subpath.specifier);
  const packageName = subpath.specifier.split("/").slice(0, 2).join("/");
  console.warn(
    `[${packageName}] The language "${language}" is asked for and its words were not handed ` +
      `over, so they read in English. Import ${subpath.name} from "${subpath.specifier}" and ` +
      `pass it among the translations, keyed "${language}".`,
  );
};

/** quotedList writes keys as a message lists them: each in quotes, in the order given. */
const quotedList = (keys: readonly string[]): string =>
  keys.map((key) => JSON.stringify(key)).join(", ");

/**
 * overrideFor reads the layer an override contributes for one language.
 *
 * @throws {MountayaElementsError} When the override names a language and a section together.
 * One key decides the shape, so the sections of such an object would be folded in no language.
 */
const overrideFor = <T>(
  overrides: BundleOverrides<T> | undefined,
  language: MapLanguage,
): PartialDeep<T> | undefined => {
  if (isAbsent(overrides)) {
    return undefined;
  }

  if (!isPerLanguage(overrides)) {
    return overrides;
  }

  const keys = Object.keys(overrides);
  const sections = keys.filter((key) => !isLanguageKey(key));

  if (sections.length > 0) {
    throw new MountayaElementsError(
      `resolveBundle: the override names a language (${quotedList(keys.filter(isLanguageKey))}) ` +
        `and a section (${quotedList(sections)}) together, and an override is one shape or the ` +
        "other. Pass the words for whichever language is selected, keyed by section, or the " +
        "words per language, with each language's sections under its tag.",
    );
  }

  const words = languageEntry(overrides, language);

  // A language whose words are no object, a string or a list written where its sections go, is a
  // language left out: folded, each of its members would land as a section of its own.
  return typeof words === "object" && words !== null && !Array.isArray(words) ? words : undefined;
};

/**
 * resolveBundle selects a language's words and folds the layers above it on.
 *
 * Three layers, innermost first: the translation (one a host handed over among `translations`,
 * or one the bundle carries built in), the bundle's own `partial` layer for the language, then
 * the consumer's override. A language with no translation falls back to English: a surface in
 * the wrong language is usable, and one that refuses to render is not. A `partial` entry turns
 * that fallback into a partly translated surface. A language the bundle names among its
 * `subpaths` that falls back this way says so once in development, naming the import a host left
 * out.
 *
 * It returns the translation itself when no layer changes a word, which includes an override
 * aimed at another language, an empty one, and a partial layer whose words the translation
 * already holds. Every provider reading this compares the resolved value by reference, so a fresh
 * object for a patch that changes nothing would re-render every surface below it on each parent
 * render.
 *
 * A language is read as an own property of each layer, so a name every object inherits
 * (`constructor`, `__proto__`) is a language the bundle does not carry and resolves to English.
 *
 * @param bundle The translations, and the partial layer when the bundle has one.
 * @param language The language to resolve. Defaults to `"en"`.
 * @param overrides The consumer's override, in either shape of {@link BundleOverrides}. A
 * `null`, which a JavaScript caller can write where the types take `undefined`, is read as
 * `undefined` is: for the override, for a language's entry and for a word at any depth. A
 * language's entry that is no object, a string or a list, is a language left out.
 * @param translations The words a host imported, keyed by language.
 * @returns The resolved words: the translation's own object when no layer changes a word, a new
 * object otherwise.
 * @throws {MountayaElementsError} When `overrides` names a language and a section together, with
 * both lists in the message, or when `bundle.base` carries no English.
 */
export const resolveBundle = <T extends object, TLanguage extends MapLanguage>(
  bundle: Bundle<T, TLanguage>,
  language: MapLanguage = "en",
  overrides?: BundleOverrides<T>,
  translations?: Translations<T>,
): T => {
  const builtIn: { readonly [L in MapLanguage]?: T | undefined } = bundle.base;
  const translated =
    (isAbsent(translations) ? undefined : languageEntry(translations, language)) ??
    languageEntry(builtIn, language);
  if (translated === undefined) {
    warnOnMissingTranslation(bundle.subpaths, language);
  }

  const base = translated ?? languageEntry(builtIn, "en");

  if (base === undefined) {
    // Unreachable through any bundle this family ships (every one of them carries English), and
    // thrown rather than silently answering an empty object, because a bundle with no English is
    // a construction error in the caller's own code rather than a missing translation.
    throw new MountayaElementsError(
      "resolveBundle needs a bundle whose `base` carries at least English.",
    );
  }

  const patch = overrideFor(overrides, language);
  const partial = isAbsent(bundle.partial) ? undefined : languageEntry(bundle.partial, language);

  // A layer that changes no word is skipped rather than folded, so a translation that already
  // holds the partial layer's words (the elements' French and its overlay labels) keeps its
  // identity. `mergeSection` is handed the ROOT rather than looped per section: it already answers
  // the question one level down (a leaf replaces, two objects merge).
  return [partial, patch].reduce<T>(
    (resolved, layer) =>
      isAbsent(layer) || changesNothing(resolved, layer) ? resolved : mergeSection(resolved, layer),
    base,
  );
};

/**
 * translatedLanguages answers the languages a surface has words for: English, built into every
 * bundle of the family, then each language `translations` holds, in the order of
 * {@link MAP_LANGUAGES}. It is what a language picker offers, so a picker never offers a language
 * whose words the page did not load.
 *
 * @param translations The words a host imported, keyed by language.
 * @returns English first, then every language handed over.
 *
 * @example
 * ```ts
 * import { translatedLanguages } from "@mountaya/elements/i18n";
 * import { frElementsStrings } from "@mountaya/elements/i18n/fr";
 *
 * const offered = translatedLanguages({ fr: frElementsStrings });
 * // offered is ["en", "fr"]
 * ```
 */
export const translatedLanguages = <T>(translations?: Translations<T>): readonly MapLanguage[] =>
  MAP_LANGUAGES.filter(
    (language) =>
      language === "en" ||
      (!isAbsent(translations) && languageEntry(translations, language) !== undefined),
  );
