/**
 * The languages the base map labels in, and the rule that reads one from a loose language string.
 *
 * The style carries OpenMapTiles `name:{lang}` variants for these and no others. A code outside
 * the set coalesces back to the default `name` field rather than failing, so getting it wrong
 * costs nothing visible: the labels read in whatever the tile happens to carry. That is why every
 * caller clamps rather than passing a locale straight through.
 *
 * They live in `./i18n` rather than beside the relabel in `./style` because a language is a
 * vocabulary every surface shares, and `./style` names MapLibre's specification types while this
 * module names none.
 */

import type { DataSchema } from "@mountaya/client";

import { endonyms } from "./endonyms.gen.js";

/** MAP_LANGUAGES are the languages the base map labels in, one per `name:{lang}` variant. */
export const MAP_LANGUAGES = ["en", "fr", "es", "it", "de", "zh", "ja"] as const;

/** MapLanguage is one of the base map's supported label languages. */
export type MapLanguage = (typeof MAP_LANGUAGES)[number];

/**
 * languageEndonym is each language's name in its own tongue: the label set a language picker
 * offers.
 *
 * An endonym is not translated: a French reader picking German sees "Deutsch", not "allemand",
 * because the person who wants that option reads it in that language. So this is a constant
 * rather than a copy key, and it is the same table in every locale.
 *
 * Keyed by {@link MapLanguage} so one code drives the label, the map's own labels and whatever
 * mark a picker draws beside it, with no parallel string union to keep in step. The names are the
 * contract's, printed from its words table (`endonyms.gen.ts`), so every Mountaya SDK offers them
 * alike; the annotation is what holds the table to {@link MAP_LANGUAGES}.
 */
export const languageEndonym: Readonly<Record<MapLanguage, string>> = endonyms;

/**
 * clampMapLanguage reads a language tag by its primary subtag, compared without regard to case
 * against {@link MAP_LANGUAGES}, and answers `"en"` for a tag naming none of them or no tag at
 * all.
 *
 * So `fr-CA` labels in French, `JA-JP` in Japanese and `zh-Hant-TW` in Chinese, while `pt-BR`,
 * `und-FR` (a region with no language), `*`, `""`, `null` and `undefined` label in English. An
 * underscore separates subtags as a hyphen does, so the POSIX spelling `fr_CA` reads as French:
 * that is how the API reads the `Accept-Language` header it answers in, and a map whose labels
 * disagreed with the words around them would be the only surface doing so.
 *
 * The subtag is compared whole, never as a prefix: `frr` is North Frisian, not French.
 */
export const clampMapLanguage = (language: string | null | undefined): MapLanguage => {
  const primary = language?.split(/[-_]/, 1)[0]?.toLowerCase();

  return MAP_LANGUAGES.find((supported) => supported === primary) ?? "en";
};

/**
 * DataLanguage is a language as the Data API takes it, the one its localized strings come back
 * in, spelled uppercase: `"FR"` where the map's label language is `"fr"`.
 *
 * An alias of the client's own type, never a structural copy, and the type
 * {@link dataLanguageFor} answers in. It is declared here, with the vocabulary, and never read
 * from the map's shared types: those name an element a host builds, and a program that takes
 * `@mountaya/elements/i18n` for its words alone names no DOM library.
 */
export type DataLanguage = DataSchema.Language;

/**
 * dataLanguageOf spells each label language the way the Data API takes it. Exhaustive over
 * {@link MapLanguage}, so a language the map gains without a Data API spelling fails to compile.
 */
const dataLanguageOf: Readonly<Record<MapLanguage, DataLanguage>> = {
  de: "DE",
  en: "EN",
  es: "ES",
  fr: "FR",
  it: "IT",
  ja: "JA",
  zh: "ZH",
};

/**
 * dataLanguageFor turns a reader's language tag into the uppercase {@link DataLanguage} the Data
 * API takes, for every language the base map labels in.
 *
 * It reads the tag by {@link clampMapLanguage}, so the answers a search returns and the labels on
 * the map beside it are in the same language for every tag: `fr-CH` asks in `"FR"`, `de_AT` in
 * `"DE"`, and a tag naming no supported language, or no tag, asks in `"EN"`.
 */
export const dataLanguageFor = (language: string | null | undefined): DataLanguage =>
  dataLanguageOf[clampMapLanguage(language)];
