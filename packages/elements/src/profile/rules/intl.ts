/**
 * One bounded cache for every `Intl` formatter this family constructs.
 *
 * Constructing an `Intl.*Format` is expensive (the runtime resolves a locale, loads its data,
 * and builds a pattern), and these run on a scrub: once per readout, per pointer move, once per
 * row of a list that re-renders on every frame of a drag. A memo written beside each surface
 * would carry its own key, its own growth policy, and its own idea of which options belong in
 * the key, and a key that is too loose cannot tell two formatters apart.
 *
 * It is BOUNDED. A cache keyed on a locale and an options object is keyed on something a caller
 * can vary without limit (a per-itinerary time zone, a per-row fraction digit count), so an
 * unbounded map in a long-lived studio session is a leak with no ceiling. The eviction is the
 * crudest one that works: full at the cap, clear, refill. Every entry is reconstructible and
 * none of them is expensive enough to justify tracking use.
 *
 * It lives in `@mountaya/elements` rather than one level up because `@mountaya/studio` and both
 * React packages all format, and a second copy beside this one would be a second answer to
 * "is this the same formatter?".
 *
 * **`format` results are not cached, only the formatters.** The output of one is a pure
 * function of its input; what is worth keeping is the construction.
 */

/**
 * CACHE_LIMIT is how many entries are held before the cache is emptied.
 *
 * Sized for the real shape of the demand rather than guessed: a studio session formats in one
 * locale, with a handful of option shapes per kind, and a time zone per itinerary it has open.
 * A ceiling this far above that is never reached in a session; one that IS reached is a caller
 * varying options per render, which the reset then bounds.
 */
const CACHE_LIMIT = 64;

const cache = new Map<string, unknown>();

/**
 * resolve returns the cached entry for a key, building one when there is none.
 *
 * An entry is a formatter, or the language tag one is built for: `upperCase` holds the tag a
 * language resolves to, which is a string and no formatter. The construction is passed as a
 * thunk rather than a value so a hit never builds one, which is the whole point. The cast on
 * the way out is the one this module cannot avoid, since a single map holds entries of
 * unrelated kinds, and it is safe because the KEY carries the kind: every caller below prefixes
 * its own, so two kinds can never collide on one entry.
 */
const resolve = <T>(key: string, build: () => T): T => {
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached as T;
  }

  // Full, so empty it. Every entry is reconstructible and none is expensive enough to justify
  // tracking which was used last: an LRU here would cost more bookkeeping than it saves.
  if (cache.size >= CACHE_LIMIT) {
    cache.clear();
  }

  const created = build();
  cache.set(key, created);

  return created;
};

/**
 * FALLBACK_LOCALE is the language a formatter is built in where the tag asked for is one `Intl`
 * refuses: English, the language `defaultUnits` holds.
 */
const FALLBACK_LOCALE = "en";

/** Whether `Intl` takes a string as a language tag, which it decides by the tag's form alone. */
const isLanguageTag = (tag: string): boolean => {
  try {
    Intl.getCanonicalLocales(tag);

    return true;
  } catch {
    // A `RangeError` is how `Intl` says the string is no tag. That is the answer asked for.
    return false;
  }
};

/**
 * localeFor reads a language as a tag `Intl` builds a formatter for.
 *
 * `Intl` throws a `RangeError` for a string that is not a well-formed tag, and it would throw
 * it out of whichever render formats first, outside this package's error family. So a language
 * `Intl` refuses is read the way every other preference outside its vocabulary is: as one it
 * knows. An underscore reads as the hyphen BCP 47 writes, so the POSIX spelling `fr_CA` is
 * `fr-CA`, and a string that is still no tag is {@link FALLBACK_LOCALE}.
 *
 * A well-formed tag is handed over as given, for `Intl` to resolve as it always has. It runs
 * where a formatter is built, never on a cache hit.
 */
const localeFor = (locale: string): string => {
  if (isLanguageTag(locale)) {
    return locale;
  }

  const hyphenated = locale.replaceAll("_", "-");

  return isLanguageTag(hyphenated) ? hyphenated : FALLBACK_LOCALE;
};

/**
 * upperCase folds text to capitals by the rules of a language: Turkish `iptal` reads `İPTAL`,
 * with the dot its capital keeps, where a fold by no language's rules reads `IPTAL`.
 *
 * A language `Intl` refuses as a tag folds as the tag it spells with hyphens, or as English,
 * the way every formatter here reads one. The tag is resolved once and kept with the
 * formatters, since a label is folded once a frame.
 *
 * @param text The text as it is written.
 * @param language The BCP 47 tag of the language the text is in.
 */
export const upperCase = (text: string, language: string): string =>
  text.toLocaleUpperCase(resolve(`tag|${language}`, () => localeFor(language)));

/**
 * A memoized `Intl.Segmenter` that splits a text into graphemes: what a reader sees as its
 * characters, a letter with the marks written over it, and an emoji with the joiners and
 * modifiers that make it one. Where a text breaks into characters is the same in every language,
 * so it is built in the fallback language alone.
 */
export const graphemeSegmenter = (): Intl.Segmenter =>
  resolve(
    "segmenter|grapheme",
    () => new Intl.Segmenter(FALLBACK_LOCALE, { granularity: "grapheme" }),
  );

/**
 * A memoized `Intl.NumberFormat` for one locale and option shape.
 *
 * A language `Intl` refuses as a tag formats as the tag it spells with hyphens, or in English.
 * An option `Intl` refuses still throws its `RangeError`.
 */
export const numberFormat = (
  locale: string,
  options: Intl.NumberFormatOptions = {},
): Intl.NumberFormat =>
  resolve(
    `number|${locale}|${JSON.stringify(options)}`,
    () => new Intl.NumberFormat(localeFor(locale), options),
  );

/**
 * Whether the runtime's zone data holds a time zone: `Intl` refuses a zone it does not hold with a
 * `RangeError`, which is the answer asked for. Kept with the formatters, since a zone is asked of
 * every date a surface writes.
 */
const holdsTimeZone = (timeZone: string): boolean =>
  resolve(`timeZone|${timeZone}`, () => {
    try {
      return (
        new Intl.DateTimeFormat(FALLBACK_LOCALE, { timeZone }).resolvedOptions().timeZone !== ""
      );
    } catch {
      return false;
    }
  });

/**
 * A memoized `Intl.DateTimeFormat` for one locale and option shape, writing dates in the
 * Gregorian calendar.
 *
 * The calendar is Gregorian whatever calendar the locale keeps, its tag names (`-u-ca-buddhist`)
 * or the options ask for, so a Thai reader's date carries the year 2026 and never the Buddhist
 * year 2569: every Mountaya SDK writes a date so, the one calendar each platform's locale services
 * all write. The fields, their order, their words and their digits stay the locale's own.
 *
 * A language `Intl` refuses as a tag formats as the tag it spells with hyphens, or in English.
 *
 * @param locale The BCP 47 tag of the locale a date is written for.
 * @param options The options `Intl.DateTimeFormat` takes: `dateStyle` for the locale's own date
 * of a length, `timeStyle` (`short` or `medium`, the lengths every SDK writes alike) for its own
 * time of day on the locale's own clock, both joined as the locale joins them, and `timeZone` for
 * the IANA zone a date is placed in.
 * @returns The formatter, or `null` where `options.timeZone` names a zone the runtime's zone data
 * does not hold, which writes no date.
 *
 * @example
 * ```ts
 * import { dateTimeFormat } from "@mountaya/elements/profile";
 *
 * dateTimeFormat("th-TH", { dateStyle: "long", timeZone: "UTC" })?.format(new Date(0));
 * // "1 มกราคม ค.ศ. 1970"
 * ```
 */
export const dateTimeFormat = (
  locale: string,
  options: Intl.DateTimeFormatOptions = {},
): Intl.DateTimeFormat | null =>
  options.timeZone === undefined || holdsTimeZone(options.timeZone)
    ? resolve(
        `dateTime|${locale}|${JSON.stringify(options)}`,
        () => new Intl.DateTimeFormat(localeFor(locale), { ...options, calendar: "gregory" }),
      )
    : null;

/**
 * A memoized `Intl.RelativeTimeFormat` for one locale and option shape.
 *
 * A language `Intl` refuses as a tag formats as the tag it spells with hyphens, or in English.
 */
export const relativeTimeFormat = (
  locale: string,
  options: Intl.RelativeTimeFormatOptions = {},
): Intl.RelativeTimeFormat =>
  resolve(
    `relativeTime|${locale}|${JSON.stringify(options)}`,
    () => new Intl.RelativeTimeFormat(localeFor(locale), options),
  );

/**
 * A memoized `Intl.DisplayNames` for one locale and option shape.
 *
 * A language `Intl` refuses as a tag names things as the tag it spells with hyphens does, or in
 * English.
 */
export const displayNames = (
  locale: string,
  options: Intl.DisplayNamesOptions,
): Intl.DisplayNames =>
  resolve(
    `displayNames|${locale}|${JSON.stringify(options)}`,
    () => new Intl.DisplayNames([localeFor(locale)], options),
  );

/**
 * clearIntlCache empties the cache.
 *
 * Published for one reader: a suite asserting that a formatter is constructed once, which
 * cannot observe that without a way to start from empty. Nothing in the shipped source calls
 * it, and `boundary.test.ts` is what keeps that true.
 */
export const clearIntlCache = (): void => {
  cache.clear();
};
