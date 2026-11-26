/**
 * How each language writes a number with the unit a measurement is stated in: the contract's table
 * of CLDR 48 unit patterns, which every Mountaya SDK holds value for value.
 *
 * A pattern is a unit's text with `{0}` standing for the number: `{0} km` in English, the same
 * with a narrow no-break space in French, `{0}公里` in Chinese. The patterns are the short ones,
 * and the narrow ones for the degree sign and for a duration's hours and minutes, which is how
 * `2h 35m` reads in English. A language is read by its primary subtag, as a label language is
 * (`clampMapLanguage`), so `fr-CA` writes the French patterns, and a language the table holds no
 * row for writes the English ones.
 *
 * **Why a table and not `Intl`'s unit style.** A runtime's unit data is its own CLDR version, and
 * a native platform's is its own again: Node 22 writes a German hour `2 Std.` where CLDR 48 writes
 * `2h`, so one duration would read two ways on two runtimes, and two ways on two SDKs. The table
 * is the version every SDK agrees on. `Intl` still writes the number set in a pattern: its digits,
 * its separators and its sign are the locale services', never assembled by hand.
 *
 * The number is rounded half away from zero, which ECMA-402 calls `halfExpand`, on the decimal
 * `Intl` writes the value as, its shortest round trip, so 0.85 km to one place is `0.9 km` though
 * the double holding 0.85 lies a hair under it. It is grouped as the table says its language
 * groups a number: a language whose minimum grouping digits are 2 writes no separator under
 * 10,000, so 1,531 is `1531` in Spanish and Italian, and every other language groups as its
 * locale does, so a language outside the table, Polish, writes 1,531 as `1531` too.
 */

import { clampMapLanguage, type MapLanguage } from "../../i18n/rules/language.js";
import { numberFormat } from "./intl.js";

/** A unit a measurement is written with, by its ECMA-402 identifier. */
export type PatternUnit =
  | "celsius"
  | "centimeter"
  | "degree"
  | "fahrenheit"
  | "foot"
  | "hour"
  | "inch"
  | "kilometer"
  | "kilometer-per-hour"
  | "meter"
  | "mile"
  | "mile-per-hour"
  | "minute"
  | "minute-per-kilometer"
  | "minute-per-mile"
  | "percent";

/** One language's row: the pattern it writes each unit in. */
type UnitPatternRow = Readonly<Record<PatternUnit, string>>;

/**
 * unitPatternWidths is the CLDR width each unit's pattern is taken at: short, and narrow for the
 * degree sign and for a duration's hours and minutes. It is what a pattern of the table is checked
 * against CLDR by, and the width a port reads its own CLDR data at.
 */
export const unitPatternWidths: Readonly<Record<PatternUnit, "narrow" | "short">> = {
  celsius: "short",
  centimeter: "short",
  degree: "narrow",
  fahrenheit: "short",
  foot: "short",
  hour: "narrow",
  inch: "short",
  kilometer: "short",
  "kilometer-per-hour": "short",
  meter: "short",
  mile: "short",
  "mile-per-hour": "short",
  minute: "narrow",
  "minute-per-kilometer": "short",
  "minute-per-mile": "short",
  percent: "short",
};

/**
 * The English row, which a language outside the table writes.
 */
const englishPatterns: UnitPatternRow = {
  celsius: "{0}°C",
  centimeter: "{0} cm",
  degree: "{0}°",
  fahrenheit: "{0}°F",
  foot: "{0} ft",
  hour: "{0}h",
  inch: "{0} in",
  kilometer: "{0} km",
  "kilometer-per-hour": "{0} km/h",
  meter: "{0} m",
  mile: "{0} mi",
  "mile-per-hour": "{0} mph",
  minute: "{0}m",
  "minute-per-kilometer": "{0} min/km",
  "minute-per-mile": "{0} min/mi",
  percent: "{0}%",
};

/**
 * unitPatterns is the pattern each language of `MAP_LANGUAGES` writes each unit in, CLDR 48's, as
 * ICU 78 carries it: with the space each language puts between a number and its unit, none, a
 * space, a no-break space (U+00A0) or a narrow no-break space (U+202F), each written as an escape
 * where it is no plain space.
 */
export const unitPatterns: Readonly<Record<MapLanguage, UnitPatternRow>> = {
  de: {
    celsius: "{0} °C",
    centimeter: "{0} cm",
    degree: "{0}°",
    fahrenheit: "{0} °F",
    foot: "{0} ft",
    hour: "{0}h",
    inch: "{0} in",
    kilometer: "{0} km",
    "kilometer-per-hour": "{0} km/h",
    meter: "{0} m",
    mile: "{0} mi",
    "mile-per-hour": "{0} mi/h",
    minute: "{0} Min.",
    "minute-per-kilometer": "{0} Min./km",
    "minute-per-mile": "{0} Min./mi",
    percent: "{0} %",
  },
  en: englishPatterns,
  es: {
    celsius: "{0} °C",
    centimeter: "{0} cm",
    degree: "{0}°",
    fahrenheit: "{0} °F",
    foot: "{0} ft",
    hour: "{0}h",
    inch: "{0} in",
    kilometer: "{0} km",
    "kilometer-per-hour": "{0} km/h",
    meter: "{0} m",
    mile: "{0} mi",
    "mile-per-hour": "{0} mi/h",
    minute: "{0}min",
    "minute-per-kilometer": "{0} min/km",
    "minute-per-mile": "{0} min/mi",
    percent: "{0} %",
  },
  fr: {
    celsius: "{0} °C",
    centimeter: "{0} cm",
    degree: "{0}°",
    fahrenheit: "{0} °F",
    foot: "{0} pi",
    hour: "{0}h",
    inch: "{0} po",
    kilometer: "{0} km",
    "kilometer-per-hour": "{0} km/h",
    meter: "{0} m",
    mile: "{0} mi",
    "mile-per-hour": "{0} mi/h",
    minute: "{0}min",
    "minute-per-kilometer": "{0} min/km",
    "minute-per-mile": "{0} min/mi",
    percent: "{0} %",
  },
  it: {
    celsius: "{0} °C",
    centimeter: "{0} cm",
    degree: "{0}°",
    fahrenheit: "{0} °F",
    foot: "{0} ft",
    hour: "{0}h",
    inch: "{0} in",
    kilometer: "{0} km",
    "kilometer-per-hour": "{0} km/h",
    meter: "{0} m",
    mile: "{0} mi",
    "mile-per-hour": "{0} mi/h",
    minute: "{0}min",
    "minute-per-kilometer": "{0} min/km",
    "minute-per-mile": "{0} min/mi",
    percent: "{0}%",
  },
  ja: {
    celsius: "{0}°C",
    centimeter: "{0} cm",
    degree: "{0}°",
    fahrenheit: "{0}°F",
    foot: "{0} ft",
    hour: "{0}h",
    inch: "{0} in",
    kilometer: "{0} km",
    "kilometer-per-hour": "{0} km/h",
    meter: "{0} m",
    mile: "{0} mi",
    "mile-per-hour": "{0} mph",
    minute: "{0}m",
    "minute-per-kilometer": "{0} 分/km",
    "minute-per-mile": "{0} 分/mi",
    percent: "{0}%",
  },
  zh: {
    celsius: "{0}°C",
    centimeter: "{0}厘米",
    degree: "{0}°",
    fahrenheit: "{0}°F",
    foot: "{0}英尺",
    hour: "{0}小时",
    inch: "{0}英寸",
    kilometer: "{0}公里",
    "kilometer-per-hour": "{0} km/h",
    meter: "{0}米",
    mile: "{0}英里",
    "mile-per-hour": "{0} mi/h",
    minute: "{0}分钟",
    "minute-per-kilometer": "{0}分钟/公里",
    "minute-per-mile": "{0}分钟/英里",
    percent: "{0}%",
  },
};

/**
 * minimumGroupingDigits is CLDR 48's minimum grouping digits of each language of the table: the
 * fewest digits the first group of a grouped number holds, so a language of 2 writes no grouping
 * separator under 10,000 and a language of 1 groups from 1,000.
 */
export const minimumGroupingDigits: Readonly<Record<MapLanguage, 1 | 2>> = {
  de: 1,
  en: 1,
  es: 2,
  fr: 1,
  it: 2,
  ja: 1,
  zh: 1,
};

/** The two patterns a band between two figures is written in, as CLDR names them. */
interface RangePatternRow {
  /** One figure that stands for two which round to it: `{0}` the figure. */
  readonly approximately: string;
  /** Two figures, the lower and the higher: `{0}` and `{1}`. */
  readonly range: string;
}

/**
 * rangePatterns is the pattern each language of `MAP_LANGUAGES` writes a band between two figures
 * in, and the one it writes a figure two bounds round to in, CLDR 48's as ICU 78 carries them. A
 * language the table holds no row for writes the English ones. The figures are written first and
 * the unit once, around the whole band.
 */
export const rangePatterns: Readonly<Record<MapLanguage, RangePatternRow>> = {
  de: { approximately: "\u2248{0}", range: "{0}\u2013{1}" },
  en: { approximately: "~{0}", range: "{0}\u2013{1}" },
  es: { approximately: "~{0}", range: "{0}-{1}" },
  fr: { approximately: "\u2243{0}", range: "{0}\u2013{1}" },
  it: { approximately: "~{0}", range: "{0}-{1}" },
  ja: { approximately: "\u7d04{0}", range: "{0}\uff5e{1}" },
  zh: { approximately: "~{0}", range: "{0}-{1}" },
};

/** What stands for the number in a pattern. */
const NUMBER_PLACEHOLDER = "{0}";

/** What stands for the higher figure in a range pattern. */
const UPPER_PLACEHOLDER = "{1}";

/**
 * How a figure's sign is written: before a value still negative once rounded alone, or before
 * every value that does not round to zero.
 */
type FigureSign = "exceptZero" | "negative";

/** How many places a figure is written to, and how its sign is. */
interface FigureOptions {
  /** The most fraction digits the figure is rounded to. */
  readonly maximumFractionDigits: number;
  /** The fraction digits always written, trailing zeros included. None where it is left out. */
  readonly minimumFractionDigits?: number | undefined;
  /** How the figure's sign is written. */
  readonly signDisplay: FigureSign;
}

/**
 * unitFigure writes a measurement's number in the reader's language: rounded half away from zero
 * on its decimal value, grouped as the table says the language groups a number, its digits, its
 * separators and its sign written by the locale services.
 *
 * A language of 2 is asked for ECMA-402's `min2` grouping, which writes no separator under 10,000
 * whatever the locale's own minimum; every other language for `auto`, its locale's own minimum,
 * which keeps a language outside the table, Polish among them, grouped as it groups any number.
 */
export const unitFigure = (value: number, language: string, options: FigureOptions): string =>
  numberFormat(language, {
    maximumFractionDigits: options.maximumFractionDigits,
    ...(options.minimumFractionDigits === undefined
      ? {}
      : { minimumFractionDigits: options.minimumFractionDigits }),
    roundingMode: "halfExpand",
    signDisplay: options.signDisplay,
    useGrouping: minimumGroupingDigits[clampMapLanguage(language)] === 2 ? "min2" : "auto",
  }).format(value);

/**
 * unitText sets a figure in the pattern the reader's language writes `unit` in, the English one
 * where the table holds no row for the language. The figure is written as given, never read as a
 * replacement pattern.
 */
export const unitText = (figure: string, unit: PatternUnit, language: string): string =>
  unitPatterns[clampMapLanguage(language)][unit].replace(NUMBER_PLACEHOLDER, () => figure);

/**
 * rangeText writes a band between two figures already written in the reader's language: the one
 * figure, approximately, where the two read alike, and otherwise the two in the language's range
 * pattern, its separator set apart by a space on either side where the lower is below zero, so a
 * minus sign never reads as part of it. The English patterns where the table holds no row for the
 * language. A figure is written as given, never read as a replacement pattern.
 *
 * @param lower The lower figure, written.
 * @param upper The higher figure, written.
 * @param lowerBelowZero Whether the lower figure stands for a value below zero.
 * @param language The reader's language.
 */
export const rangeText = (
  lower: string,
  upper: string,
  lowerBelowZero: boolean,
  language: string,
): string => {
  const { approximately, range } = rangePatterns[clampMapLanguage(language)];

  if (lower === upper) {
    return approximately.replace(NUMBER_PLACEHOLDER, () => lower);
  }

  const separatorStart = range.indexOf(NUMBER_PLACEHOLDER) + NUMBER_PLACEHOLDER.length;
  const separatorEnd = range.indexOf(UPPER_PLACEHOLDER);
  const separator = range.slice(separatorStart, separatorEnd);

  return `${range.slice(0, separatorStart)}${lowerBelowZero ? ` ${separator} ` : separator}${range.slice(separatorEnd)}`
    .replace(NUMBER_PLACEHOLDER, () => lower)
    .replace(UPPER_PLACEHOLDER, () => upper);
};
