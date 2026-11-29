/**
 * StudioFormatters is how a number, a date and a relative moment reach a screen.
 *
 * A seam rather than direct `Intl` calls, and the reason is the `locale` beside it rather than
 * testing. A LANGUAGE decides which words a surface says; a LOCALE decides how it writes a
 * thousands separator, which calendar it counts in, and whether a date reads day-first. They are
 * usually the same choice and are not the same decision: a Swiss product reads French words
 * with `de-CH` grouping, and an application whose users pick a language in its own settings and
 * a region in their operating system has to be able to say so.
 *
 * The methods are what the studio actually renders, and no more. Everything that formats a
 * MEASUREMENT (a distance, an elevation, a grade) goes through `@mountaya/elements/profile`
 * instead, because a measurement carries a unit system the reader chose and a locale cannot
 * answer for it.
 *
 * A member earns its place here by being something a surface would otherwise hand-build with an
 * ASCII separator: a `m:ss` assembled by string concatenation, a percentage with a bare `%`, an
 * English date pattern spelled out as a literal and rendered to French readers unchanged. A
 * POSITION is not one of them: it is written by `formatLngLat` of `@mountaya/elements/geo`,
 * latitude first with its hemispheres and the same digits in every language, because a comma
 * decimal mark beside the comma that parts two coordinates is ambiguous.
 */

import { formatDate } from "@mountaya/elements/i18n";
import { dateTimeFormat, numberFormat, relativeTimeFormat } from "@mountaya/elements/profile";
import { MILLISECONDS_PER_SECOND, SECONDS_PER_MINUTE } from "@mountaya/elements/units";

/** The units a relative moment is expressed in. The set `Intl.RelativeTimeFormat` accepts. */
export type StudioRelativeUnit = "day" | "hour" | "minute" | "month" | "second" | "week" | "year";

/** StudioFormatters is the locale-formatting capability, as everything above it sees it. */
export interface StudioFormatters {
  /**
   * The pattern a date-time FIELD is written and read in, as Unicode LDML date-field symbols
   * (`DD/MM/YYYY HH:mm`): the spelling `dayjs`, Swift's `DateFormatter` and Java's
   * `DateTimeFormatter` all take.
   *
   * A pattern rather than a formatted string because the subject is an INPUT: the reader edits
   * the text, so the field has to be able to parse back what it printed, and only a pattern
   * expresses both halves at once.
   *
   * Numeric throughout, deliberately. A month NAME would need per-locale month data the
   * rendering library has to have loaded, and the one shipped here does not, so an abbreviated
   * month renders in English whatever the pattern says. A numeric field is also the one a reader
   * types into rather than reads.
   */
  readonly dateTimePattern: () => string;
  /**
   * A video's elapsed or total position, as `m:ss`.
   *
   * Here rather than assembled at the call site because the digits are the locale's: a clock
   * concatenated from `String(minutes)` is Latin digits in a studio reading Arabic numerals
   * everywhere else on the same screen.
   *
   * A position before the start reads as the start, `0:00`. A duration that is no finite number
   * reads as the empty string, as a missing measurement does.
   */
  readonly formatClock: (durationMs: number) => string;
  /**
   * An instant, as a date and a time, in the Gregorian calendar whatever calendar the locale
   * keeps, and in the language's typography: in French, the first of a month is "1er" and the
   * date never breaks across two lines. A `Date` that holds no instant, and options naming a time
   * zone the runtime's zone data does not hold, read as the empty string.
   *
   * @default options `{ dateStyle: "medium", timeStyle: "short" }`
   */
  readonly formatDateTime: (value: Date, options?: Intl.DateTimeFormatOptions) => string;
  /** A plain number, grouped and rounded the way the locale writes numbers. */
  readonly formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  /**
   * A share of a whole, as a RATIO: `0.45` reads as "45%".
   *
   * A ratio rather than a number already multiplied, because that is what `Intl` takes and
   * because a percentage's sign, separator and symbol placement are all the locale's: French
   * writes `45 %` with a no-break space, and a `${n}%` template cannot.
   */
  readonly formatPercent: (value: number, options?: Intl.NumberFormatOptions) => string;
  /**
   * A signed offset from now (negative is in the past), as "2 days ago" or "in 6 hours". An
   * offset that is no finite number reads as the empty string.
   *
   * @default options `{ numeric: "auto" }`
   */
  readonly formatRelativeTime: (
    value: number,
    unit: StudioRelativeUnit,
    options?: Intl.RelativeTimeFormatOptions,
  ) => string;
}

/** A whole percentage by default. A share of a route is not a measurement to two places. */
const percentOptions: Intl.NumberFormatOptions = { maximumFractionDigits: 0 };

const clockMinutes: Intl.NumberFormatOptions = { useGrouping: false };
const clockSeconds: Intl.NumberFormatOptions = { minimumIntegerDigits: 2, useGrouping: false };

/**
 * The instant an LDML pattern is read off, and every field in it is distinguishable on purpose.
 *
 * A day of 5 tells a padded `DD` from an unpadded `D`; a month of 1 does the same for `MM`; an
 * hour of 15 is the only way to see whether the locale counts to 12 or to 24, since anything
 * under 13 prints identically either way; a minute of 4 distinguishes `mm` from `m`. A reference
 * date with a day of 15 (the obvious choice) would make three of those four unreadable.
 */
const patternReference = new Date(Date.UTC(2026, 0, 5, 15, 4, 0));

/**
 * Numeric throughout, and UTC so the reference instant survives the machine it is derived on.
 *
 * `timeZone` is not a probe of the environment: it is an answer handed to the formatter, which
 * is what keeps this a pure function of the locale rather than of where the studio is running.
 */
const patternOptions: Intl.DateTimeFormatOptions = {
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  month: "2-digit",
  timeZone: "UTC",
  year: "numeric",
};

/** The LDML symbol one formatted field is written with, given how the locale printed it. */
const symbolFor = (part: Intl.DateTimeFormatPart, hour12: boolean): string | undefined => {
  const wide = part.value.length > 1;

  switch (part.type) {
    case "day":
      return wide ? "DD" : "D";
    case "dayPeriod":
      return "A";
    case "hour":
      return hour12 ? (wide ? "hh" : "h") : wide ? "HH" : "H";
    case "minute":
      return wide ? "mm" : "m";
    case "month":
      return wide ? "MM" : "M";
    case "second":
      return wide ? "ss" : "s";
    case "year":
      return part.value.length === 2 ? "YY" : "YYYY";
    default:
      return undefined;
  }
};

/**
 * ldmlPattern derives the date-time field pattern for one locale.
 *
 * Read off `formatToParts` rather than tabulated, because a table of locale patterns is the
 * thing `Intl` already is, and a hand-kept one would be right for the two languages the studio
 * ships copy in and wrong for the German a consumer supplies through `strings: { de: … }`.
 *
 * A literal is BRACKET-ESCAPED whenever it contains a letter. Every pattern language this feeds
 * treats a bare letter as a field symbol, so the `de` in a Spanish date would silently become a
 * day-of-week followed by a nonsense field rather than the word it is.
 */
const ldmlPattern = (locale: string): string => {
  // UTC is in every runtime's zone data, so the formatter is always built.
  const parts = dateTimeFormat(locale, patternOptions)?.formatToParts(patternReference) ?? [];
  const hour12 = parts.some((part) => part.type === "dayPeriod");

  return parts
    .map((part) => {
      const symbol = symbolFor(part, hour12);
      if (symbol !== undefined) {
        return symbol;
      }

      return /\p{Letter}/u.test(part.value) ? `[${part.value}]` : part.value;
    })
    .join("");
};

/**
 * createIntlFormatters formats through the platform's own `Intl`, for one locale.
 *
 * Every formatter is resolved through the family's one bounded cache rather than constructed
 * here, so a studio that formats a list on every frame of a drag builds each formatter once.
 *
 * A value `Intl` refuses is answered before it reaches `Intl`: a `Date` that holds no instant, a
 * time zone the runtime's zone data does not hold and a relative offset that is no finite number
 * each read as the empty string, where the platform's formatter throws a `RangeError`.
 */
export const createIntlFormatters = (locale: string): StudioFormatters => ({
  dateTimePattern: () => ldmlPattern(locale),
  formatClock: (durationMs) => {
    if (!Number.isFinite(durationMs)) {
      return "";
    }

    // Floored at the start: a position before it would round to a signed zero in each field.
    const total = Math.max(0, Math.round(durationMs / MILLISECONDS_PER_SECOND));
    const minutes = Math.floor(total / SECONDS_PER_MINUTE);
    const seconds = total % SECONDS_PER_MINUTE;

    // Two formatters rather than one padded string: the separator is a literal colon in every
    // locale `Intl` knows, but the DIGITS are not, and `String(minutes)` would be Latin in a
    // studio whose distances a line above are Arabic-Indic.
    return `${numberFormat(locale, clockMinutes).format(minutes)}:${numberFormat(
      locale,
      clockSeconds,
    ).format(seconds)}`;
  },
  formatDateTime: (value, options = { dateStyle: "medium", timeStyle: "short" }) =>
    formatDate(locale, value, options) ?? "",
  formatNumber: (value, options = {}) => numberFormat(locale, options).format(value),
  formatPercent: (value, options = percentOptions) =>
    numberFormat(locale, { ...options, style: "percent" }).format(value),
  formatRelativeTime: (value, unit, options = { numeric: "auto" }) =>
    Number.isFinite(value) ? relativeTimeFormat(locale, options).format(value, unit) : "",
});
