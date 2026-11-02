import {
  convertLength,
  convertProportion,
  convertSlope,
  convertSpeed,
  convertTemperature,
  DEGREES_PER_TURN,
  isPaceUnit,
  type LengthUnit,
  METERS_PER_KILOMETER,
  MINUTES_PER_HOUR,
  SECONDS_PER_MINUTE,
  type SpeedUnit,
} from "../../units/rules/conversions.js";
import type {
  UnitLength,
  UnitPace,
  UnitSlope,
  UnitTemperature,
} from "../../units/rules/preferences.js";
import { numberFormat } from "./intl.js";

/**
 * Formatting a measurement the way the reader's preferences ask for it.
 *
 * Distances, elevations and grades come off the geometry in meters and degrees, and every
 * one of them has to reach a screen as text. Doing that at the point of render would put an
 * `Intl` call and a unit conversion in each element that states a number, which is how two
 * surfaces of the same product end up disagreeing about whether a mile is `1.6 km` or
 * `1.61 km`.
 *
 * **The unit strings come from `Intl`, not from the strings contract.** `style: "unit"`
 * localizes the number and its unit together, so a `km` key in `ElementsStrings` would be a
 * second, worse translation of something the runtime already knows in every locale, and it
 * would be wrong first in the languages nobody on the team reads. The degree sign is the one
 * literal here, and it is not language-dependent.
 *
 * Every formatter returns `""` rather than throwing or printing `NaN` for a missing input,
 * so a caller renders the result directly and an absent metric is an absent cell.
 *
 * A value that rounds to zero is stated without a sign: `-0.3` to a whole degree is `0°`, never
 * `-0°`, which reads as a descent that is not there. A value still negative once rounded keeps
 * its minus.
 *
 * A preference outside its union, which a JavaScript caller or a stale stored preference can
 * still hand in, reads as the member {@link defaultUnits} holds: an unknown system is metric, an
 * unknown pace form per hour, an unknown slope unit degrees and an unknown scale Celsius. So a
 * formatter renders it rather than throwing, and every reading on one surface resolves it alike
 * rather than one stating kilometers beside another stating feet.
 *
 * The conversions themselves are not here. `./units` holds every factor and formula; this module
 * decides which unit a reader reads a measurement in (`distanceUnitFor`, `elevationUnitFor`,
 * `speedUnitFor`), converts into it through `./units`, and states the result.
 */

/**
 * How a reader wants measurements stated.
 *
 * The set `@mountaya/elements-react`'s preferences panel edits, and the type of every `units` and
 * `preferences` prop that package takes, so an application holding one from the panel passes it
 * straight in and its map, its panel and its profile agree without a mapping layer.
 * {@link defaultUnits} is the value every surface falls back to. A formatter takes only the
 * members it reads.
 *
 * `slope` spells the grade option `"percentage"`, matching the contract's own `UnitSlope`
 * and the `preferred_unit_slope` field on the organization. The shorter `"percent"` reads
 * better and is wrong: it is not the value an application holds, and feeding the real one
 * to a union that does not accept it falls through to the degrees branch and renders an
 * angle where a grade was asked for, silently, because the fallback is a legal result.
 * `units.test.ts` pins the union against the contract's.
 *
 * `pace` and `temperature` are REQUIRED, like the two before them, and that is the point
 * rather than an oversight. Optional would let a construction site leave one out and be handed
 * the default with nothing said, which is how a stored preference goes unread by every
 * formatter. Required makes the compiler name every construction site once, and there is then
 * no site left that can forget.
 */
export interface UnitFormatOptions {
  /** A BCP 47 tag. Chooses the decimal separator and the localized unit name. */
  readonly language: string;
  readonly length: UnitLength;
  readonly pace: UnitPace;
  readonly slope: UnitSlope;
  readonly temperature: UnitTemperature;
}

/**
 * defaultUnits is how a measurement is stated before a reader has said anything: metric, in
 * English, with grades in degrees, a travel rate per hour and temperatures in Celsius.
 *
 * The one default every element in the family and the studio fall back to, declared once so a
 * chart and a speed control beside it cannot disagree about the unit of the same distance. A
 * default rather than a required option because most surfaces render before an application has
 * resolved a reader's preferences, and a chart that refused to draw until then would flash
 * empty on every load. Metric because it is what most of the world reads, and because a wrong
 * guess is visible and correctable rather than silent.
 */
export const defaultUnits: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * How a measurement is rendered, where the default is not what a surface wants.
 *
 * Both members exist for the same reason and it is not configurability: an axis states the
 * same unit six times or once, and a badge appends a sign the formatter would otherwise
 * localize. Every formatter below takes this so the answer is the same wherever it is asked;
 * omitting it keeps the reading default, which is the one a caller almost always wants.
 */
export interface MeasurementFormatOptions {
  /** Overrides the reading default: one decimal for a rate, none for a height. */
  readonly maximumFractionDigits?: number | undefined;
  /** `false` renders the bare number, for a caller that states the unit itself. */
  readonly withUnit?: boolean | undefined;
  /**
   * States the sign even when it is positive.
   *
   * A third member for the same reason as the other two, and it is not configurability: a
   * section's climb and its loss are a PAIR, and `595 m` printed beside `34 m` reads as two
   * climbs. Asked of `Intl` rather than prefixed at the call site, because the sign's position
   * and its glyph (a minus sign, not a hyphen) are per-locale facts the runtime already holds,
   * and a `+` written in front of a right-to-left number lands on the wrong end.
   *
   * A value that rounds to zero takes no sign under either setting: `"always"` states `0 m`,
   * never `+0 m` or `-0 m`.
   *
   * @default "auto"
   */
  readonly signDisplay?: "auto" | "always" | undefined;
}

/**
 * The sign display every formatter here asks `Intl` for unless a caller asks for `"always"`: a
 * minus for a value still negative once rounded, and none for one that rounds to zero, which
 * `Intl`'s own default prints as `-0`.
 */
const SIGN_FOR_NEGATIVE = "negative";

/**
 * The sign display behind a caller's `"always"`: a sign on every figure but one that rounds to
 * zero, which has no direction to state.
 */
const SIGN_EXCEPT_ZERO = "exceptZero";

/**
 * measurementFormat resolves a memoized formatter for one locale/unit/precision/sign shape.
 *
 * `undefined` for `unit` is the plain formatter, used by the degree case, which appends its
 * own sign rather than asking `Intl` for one.
 *
 * The memo itself lives in `./intl`, shared with every other surface in the family rather than
 * being a `Map` here, and the sharing is not tidiness: a per-package cache is three caches, each
 * with its own key and its own unbounded growth, and a key that omits a field cannot tell two
 * formatters apart.
 */
const measurementFormat = (
  language: string,
  unit: string | undefined,
  maxFractionDigits: number,
  sign: "auto" | "always" = "auto",
): Intl.NumberFormat => {
  const signDisplay = sign === "always" ? SIGN_EXCEPT_ZERO : SIGN_FOR_NEGATIVE;

  return numberFormat(
    language,
    unit === undefined
      ? { maximumFractionDigits: maxFractionDigits, signDisplay }
      : {
          maximumFractionDigits: maxFractionDigits,
          signDisplay,
          style: "unit",
          unit,
          unitDisplay: "short",
        },
  );
};

/** Narrows a nullable metric to a real number, so every formatter rejects in one place. */
const isFiniteNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * unitFor resolves the Intl unit identifier a formatter asks for, or `undefined` when the
 * caller has opted out of the suffix and wants the bare number.
 *
 * Written once because the opt-out has to reach `measurementFormat`'s cache key, not just the
 * rendered string: a bare reading and a suffixed one are two formatters, and folding the
 * choice at the call site is how a cache ends up keyed on the wrong thing.
 */
const unitFor = (
  unit: string,
  options: MeasurementFormatOptions | undefined,
): string | undefined => (options?.withUnit === false ? undefined : unit);

/**
 * formatNumber states a bare localized number: no unit, no sign.
 *
 * The escape hatch for a caption that carries its own notation: a zoom level reads `z12.5`,
 * and a place's custom number field states no unit. It shares the memoized formatters with the
 * measurements beside it, so a bare reading and a suffixed one round the same way. Empty string
 * for a non-finite input, matching every formatter here.
 */
export const formatNumber = (
  value: number | null | undefined,
  { language }: Pick<UnitFormatOptions, "language">,
  maximumFractionDigits = 0,
): string =>
  isFiniteNumber(value)
    ? measurementFormat(language, undefined, maximumFractionDigits).format(value)
    : "";

/**
 * formatDistance states a distance given in meters, as kilometers or miles to one decimal.
 *
 * One decimal because an itinerary's length is a planning figure: the difference between 12.4 km
 * and 12.43 km changes no decision, and the extra digit reads as precision the geometry does
 * not have. An axis tick overrides both members: whole units, and the unit named once.
 */
export const formatDistance = (
  meters: number | null | undefined,
  { language, length }: Pick<UnitFormatOptions, "language" | "length">,
  format?: MeasurementFormatOptions,
): string => {
  if (!isFiniteNumber(meters)) {
    return "";
  }

  const unit = distanceUnitFor(length);

  return measurementFormat(
    language,
    unitFor(unit, format),
    format?.maximumFractionDigits ?? 1,
    format?.signDisplay,
  ).format(convertLength(meters, "meter", unit));
};

/**
 * formatElevation states an elevation or a height gain given in meters, as meters or feet.
 *
 * Whole numbers, because a DEM sample is not accurate to a decimeter and printing one says
 * otherwise.
 */
export const formatElevation = (
  meters: number | null | undefined,
  { language, length }: Pick<UnitFormatOptions, "language" | "length">,
  format?: MeasurementFormatOptions,
): string => {
  if (!isFiniteNumber(meters)) {
    return "";
  }

  const unit = elevationUnitFor(length);

  return measurementFormat(
    language,
    unitFor(unit, format),
    format?.maximumFractionDigits ?? 0,
    format?.signDisplay,
  ).format(convertLength(meters, "meter", unit));
};

/**
 * formatSlope states a slope given in degrees, as an angle or as a percentage grade.
 *
 * Degrees are the storage unit throughout, and a percentage is a rendering of them through
 * `convertSlope`: `tan(θ) × 100`, not `θ`, which is the conversion people get wrong in both
 * directions. 45° is 100%, not 45%, and a 100% grade is a slope most readers would not call
 * vertical.
 *
 * The sign is preserved, so a descent reads negative rather than reading like a climb. A slope
 * that rounds to zero is level to the precision stated and takes no sign.
 */
export const formatSlope = (
  degrees: number | null | undefined,
  { language, slope }: Pick<UnitFormatOptions, "language" | "slope">,
  format?: MeasurementFormatOptions,
): string => {
  if (!isFiniteNumber(degrees)) {
    return "";
  }

  const digits = format?.maximumFractionDigits ?? 0;
  if (slope === "percentage") {
    const grade = convertSlope(degrees, "degrees", "percentage");

    // "percent" here is the Intl unit identifier, which is not the preference value and
    // does not follow it.
    return measurementFormat(
      language,
      unitFor("percent", format),
      digits,
      format?.signDisplay,
    ).format(grade);
  }

  // The degree sign is written here rather than asked of Intl, so `withUnit: false` drops
  // it the same way it drops a localized suffix.
  const angle = measurementFormat(language, undefined, digits, format?.signDisplay).format(degrees);

  return format?.withUnit === false ? angle : `${angle}°`;
};

/**
 * formatSpeed states a travel rate given in km/h, in the form and system the reader asked for.
 *
 * km/h is the unit an itinerary's rate arrives in, whatever the reader's preference, so the
 * `per-time` arm passes metric through and converts imperial through `convertSpeed`, the one
 * conversion a value formatted and parsed back round-trips on. One decimal for the same reason a
 * distance takes one: a rate is a planning figure, and a second digit reads as precision the
 * estimate does not have.
 *
 * The `per-distance` arm renders the reciprocal (4.5 km/h is `13:20 min/km` and `21:27 min/mi`) as
 * `mm:ss` rather than as decimal minutes, because a clock is the convention the whole form exists
 * for: a runner reads `13:20`, not `13.3`. That makes `maximumFractionDigits` and `signDisplay`
 * inapplicable on this arm; a pace has second granularity by construction and no sign.
 *
 * The unit text still comes from `Intl` on both arms: every `SpeedUnit` is an ECMA-402
 * identifier, so the unit `speedUnitFor` resolves is the one the suffix is asked for in, and on
 * the pace arm the clock is spliced into the parts where the number would have gone.
 *
 * A rate of zero or less has no reciprocal, so the `per-distance` arm returns `""` for one,
 * which is the contract every formatter here keeps for a value it cannot state.
 */
export const formatSpeed = (
  kmh: number | null | undefined,
  { language, length, pace }: Pick<UnitFormatOptions, "language" | "length" | "pace">,
  format?: MeasurementFormatOptions,
): string => {
  if (!isFiniteNumber(kmh)) {
    return "";
  }

  const unit = speedUnitFor(length, pace);

  if (isPaceUnit(unit)) {
    const clock = formatPaceClock(kilometersPerHourToDisplay(kmh, unit));

    if (clock === "" || format?.withUnit === false) {
      return clock;
    }

    // The clock is spliced into the localized parts rather than concatenated with a
    // hand-written suffix, so the separator between number and unit (a narrow no-break
    // space in some locales, nothing at all in others) stays the locale's own.
    return numberFormat(language, {
      maximumFractionDigits: 0,
      style: "unit",
      unit,
      unitDisplay: "short",
    })
      .formatToParts(0)
      .map((part) => (part.type === "integer" ? clock : part.value))
      .join("");
  }

  return measurementFormat(
    language,
    unitFor(unit, format),
    format?.maximumFractionDigits ?? 1,
    format?.signDisplay,
  ).format(convertSpeed(kmh, "kilometer-per-hour", unit));
};

/**
 * splitDuration splits a duration given in seconds into the whole hours and the minutes, rounded
 * to the nearest minute, that {@link formatDuration} states.
 *
 * The total is rounded to whole minutes before it is split, so a remainder that rounds to sixty
 * minutes is carried into the hours: 7,170 s is `{ hours: 2, minutes: 0 }`, never
 * `{ hours: 1, minutes: 60 }`, and no surface that states a split prints `60 min`. A duration
 * under thirty seconds rounds to `{ hours: 0, minutes: 0 }`: a real duration too short to state
 * in minutes, which a caller renders as nothing.
 *
 * Null for a missing, non-finite, zero or negative input, which is no duration at all.
 *
 * It is published so a surface composing its own label (localized hour and minute words, a
 * stepper) splits a duration by the same rule the profile states it with.
 */
export const splitDuration = (
  seconds: number | null | undefined,
): { readonly hours: number; readonly minutes: number } | null => {
  if (!isFiniteNumber(seconds) || seconds <= 0) {
    return null;
  }

  const totalMinutes = Math.round(seconds / SECONDS_PER_MINUTE);

  return {
    hours: Math.floor(totalMinutes / MINUTES_PER_HOUR),
    minutes: totalMinutes % MINUTES_PER_HOUR,
  };
};

/**
 * formatDuration states an estimated travel duration given in seconds, as `Hh Mmin`.
 *
 * The hours and minutes are {@link splitDuration}'s, each stated through `Intl.NumberFormat`
 * with its narrow hour and minute unit, so the number and its unit localize together and join
 * with a single space. A whole-hour duration drops the minutes entirely.
 *
 * Zero and negative are empty, not `0 min`, and so is a duration under thirty seconds, which
 * rounds to no minutes: an itinerary with no estimate has no duration, and printing a zero is a
 * claim rather than an absence. That is the contract every formatter here keeps for a missing
 * input.
 *
 * It lives on `./profile` because the elevation profile states a duration too, and the studio's
 * surfaces read it from here: one implementation, so a duration reads the same wherever it is
 * stated.
 */
export const formatDuration = (
  seconds: number | null | undefined,
  { language }: Pick<UnitFormatOptions, "language">,
): string => {
  const split = splitDuration(seconds);
  if (split === null || (split.hours === 0 && split.minutes === 0)) {
    return "";
  }

  const { hours, minutes } = split;

  const formatPart = (value: number, unit: "hour" | "minute"): string =>
    numberFormat(language, {
      maximumFractionDigits: 0,
      style: "unit",
      unit,
      unitDisplay: "narrow",
    }).format(value);

  if (hours > 0) {
    // Drop a zero-minute remainder so a whole-hour duration reads as just the hours.
    return minutes === 0
      ? formatPart(hours, "hour")
      : `${formatPart(hours, "hour")} ${formatPart(minutes, "minute")}`;
  }

  return formatPart(minutes, "minute");
};

/**
 * formatNavDistance states a distance given in meters at a turn-by-turn scale, in the reader's
 * length unit.
 *
 * Metric states whole meters while they round below a kilometer and kilometers to two decimals
 * from there, so 999.6 m reads `1.00 km` rather than `1,000 m`: the unit switches on the figure
 * a reader would see, not on the raw distance. Imperial states whole feet below a tenth of a
 * mile and miles to two decimals from there. The two decimals keep a long distance precise
 * (`8.65 km`); whole meters keep a short leg legible (`300 m` rather than `0.3 km`), which
 * {@link formatDistance}, always kilometers or miles to one decimal, would round away.
 *
 * A null, undefined or non-finite input yields an empty string, so a caller renders the result
 * directly.
 */
export const formatNavDistance = (
  meters: number | null | undefined,
  { language, length }: Pick<UnitFormatOptions, "language" | "length">,
): string => {
  if (!isFiniteNumber(meters)) {
    return "";
  }

  const render = (
    value: number,
    unit: "foot" | "kilometer" | "meter" | "mile",
    digits: number,
  ): string =>
    numberFormat(language, {
      maximumFractionDigits: digits,
      minimumFractionDigits: digits,
      signDisplay: SIGN_FOR_NEGATIVE,
      style: "unit",
      unit,
      unitDisplay: "short",
    }).format(value);

  if (distanceUnitFor(length) === "kilometer") {
    // Decided on the rounded meters, not the raw ones: a distance that rounds to a thousand
    // meters is stated as the kilometer it is.
    const wholeMeters = Math.round(meters);

    return wholeMeters < METERS_PER_KILOMETER
      ? render(wholeMeters, "meter", 0)
      : render(convertLength(meters, "meter", "kilometer"), "kilometer", 2);
  }

  const miles = convertLength(meters, "meter", "mile");

  return miles < 0.1
    ? render(Math.round(convertLength(meters, "meter", "foot")), "foot", 0)
    : render(miles, "mile", 2);
};

/**
 * parseDistanceToMeters converts a distance typed in the reader's length unit
 * (kilometers for metric, miles for imperial) back into the meters the wire
 * carries. It is the inverse of formatDistance, converting through the same
 * `convertLength` and the same {@link distanceUnitFor} so a value formatted and
 * re-parsed round-trips: a field that shows the reader's unit stores meters
 * whatever unit it displays.
 */
export const parseDistanceToMeters = (value: number, length: UnitLength): number =>
  convertLength(value, distanceUnitFor(length), "meter");

/**
 * parseAscentToMeters converts an elevation gain typed in the reader's length
 * unit (meters for metric, feet for imperial) back into the meters the wire
 * carries. It is the inverse of formatElevation, converting through the same
 * `convertLength` and the same {@link elevationUnitFor} so a value formatted and
 * re-parsed round-trips: a field that shows the reader's unit stores meters
 * whatever unit it displays.
 */
export const parseAscentToMeters = (value: number, length: UnitLength): number =>
  convertLength(value, elevationUnitFor(length), "meter");

/**
 * distanceUnitFor resolves the unit a distance is stated in from the reader's measurement
 * system: kilometers for metric, miles for imperial.
 *
 * The one place that choice is made, so a chart's axis, a readout and a typed distance agree
 * about it. The unit is a `LengthUnit`, which `convertLength` takes and `Intl` formats under the
 * same id.
 *
 * @example
 * convertLength(12_430, "meter", distanceUnitFor("imperial")); // 7.72… miles
 */
export const distanceUnitFor = (length: UnitLength): Extract<LengthUnit, "kilometer" | "mile"> =>
  length === "imperial" ? "mile" : "kilometer";

/**
 * elevationUnitFor resolves the unit an elevation or a height gain is stated in from the reader's
 * measurement system: meters for metric, feet for imperial.
 *
 * The sibling of {@link distanceUnitFor} for the vertical axis, where an imperial reader reads
 * feet rather than miles.
 *
 * @example
 * convertLength(1_400, "meter", elevationUnitFor("imperial")); // 4,593.17… feet
 */
export const elevationUnitFor = (length: UnitLength): Extract<LengthUnit, "foot" | "meter"> =>
  length === "imperial" ? "foot" : "meter";

/**
 * speedUnitFor resolves the unit a travel rate is stated in from the two preferences that
 * decide it: `length` picks the system (imperial reads miles) and `pace` picks the form
 * (`"per-distance"` reads the reciprocal, minutes per unit of distance).
 *
 * It is the single place those two choices map onto a unit: the rate formatter, the display
 * converters and the editor's rate control all resolve through it, so they cannot drift. The
 * unit is a `SpeedUnit`, which `convertSpeed` takes and `Intl` formats under the same id, and
 * never `"meter-per-second"`, which no reader asks for.
 */
export const speedUnitFor = (
  length: UnitLength,
  pace: UnitPace,
): Exclude<SpeedUnit, "meter-per-second"> => {
  if (pace === "per-distance") {
    return length === "imperial" ? "minute-per-mile" : "minute-per-kilometer";
  }

  return length === "imperial" ? "mile-per-hour" : "kilometer-per-hour";
};

/**
 * kilometersPerHourToDisplay converts a km/h wire rate into the value shown in the reader's
 * rate unit, through `convertSpeed`: km/h passes through, a rate in another unit scales, and
 * the two pace units return DECIMAL MINUTES per unit of distance. It is the inverse of
 * displayToKilometersPerHour, so a value typed in the display unit and converted back to km/h
 * round-trips. A null input yields null so the editor can seed an empty "use the activity
 * default" control.
 *
 * Decimal minutes rather than a clock string, because this is the arithmetic half: the
 * `mm:ss` rendering is formatPaceClock's, and keeping them apart is what lets the round-trip
 * stay exact while the display rounds to the second.
 *
 * It is the display edge `convertSpeed` is not: a rate of zero or less, or one that is not
 * finite, has no pace a reader can read, so it yields null on the two pace units where
 * `convertSpeed` answers the infinity IEEE division produces.
 */
export const kilometersPerHourToDisplay = (kmh: number | null, unit: SpeedUnit): number | null => {
  if (kmh === null || (isPaceUnit(unit) && !(Number.isFinite(kmh) && kmh > 0))) {
    return null;
  }

  return convertSpeed(kmh, "kilometer-per-hour", unit);
};

/**
 * displayToKilometersPerHour converts a value typed in the reader's rate unit back into the
 * km/h the wire carries, through `convertSpeed`: km/h passes through, a rate in another unit
 * scales, and the two pace units take DECIMAL MINUTES per unit of distance and invert. It is
 * the inverse of kilometersPerHourToDisplay. A null input (the control cleared to "use the
 * activity default") yields null so the caller persists a null speed.
 *
 * A pace of zero or less, or one that is not finite, is not a pace, so it yields null on the
 * two pace units for the same reason the forward conversion does.
 */
export const displayToKilometersPerHour = (
  value: number | null,
  unit: SpeedUnit,
): number | null => {
  if (value === null || (isPaceUnit(unit) && !(Number.isFinite(value) && value > 0))) {
    return null;
  }

  return convertSpeed(value, unit, "kilometer-per-hour");
};

/**
 * formatPaceClock states decimal minutes as the `mm:ss` string a pace is read in: 13.333
 * minutes is `13:20`. Non-finite, zero and negative yield `""`, the contract every formatter
 * here keeps, and so does a null, so the caller can hand it a conversion result directly.
 *
 * The total is rounded to whole SECONDS before it is split, not each part separately. Rounding
 * the remainder on its own is what produces `13:60`: 13.999 minutes is 839.94 seconds, which
 * rounds to 840 and carries into `14:00` only if the carry happens before the split.
 *
 * Minutes are not capped at 59. A 1 km/h rate is 60 minutes per kilometer and reads `60:00`,
 * which is correct and more legible than an hours field nobody would expect on a pace.
 *
 * A pace under half a second rounds to no second and yields `""` too: `0:00` states a pace of no
 * time at all, which {@link parsePaceClock} refuses, so it is never printed.
 */
export const formatPaceClock = (minutes: number | null | undefined): string => {
  if (!isFiniteNumber(minutes) || minutes <= 0) {
    return "";
  }

  const totalSeconds = Math.round(minutes * SECONDS_PER_MINUTE);
  if (totalSeconds === 0) {
    return "";
  }

  const wholeMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;

  return `${wholeMinutes}:${String(seconds).padStart(2, "0")}`;
};

/**
 * paceMinutesToClockNumber encodes decimal minutes as the `mm.ss` NUMBER a clock-separated
 * numeric input carries: 13.333… minutes becomes 13.2, which renders as `13:20`.
 *
 * It exists because a travel-rate control has to be the same control on both arms, and the
 * only display lever a number input offers is its decimal separator: a `:` over two fixed
 * decimals renders a true clock, but only if those two decimals ARE the seconds. That makes
 * the number positional rather than linear (13.2 is thirteen minutes twenty, not thirteen
 * and a fifth), which is why it never leaves the control's own edges. The wire is km/h and
 * the arithmetic is minutes; this is a rendering encoding and nothing else.
 *
 * Non-finite, zero and negative yield null, matching the converters, and so does a pace under
 * half a second, which rounds to no second: the clock {@link formatPaceClock} states nothing for.
 */
export const paceMinutesToClockNumber = (minutes: number | null | undefined): number | null => {
  if (!isFiniteNumber(minutes) || minutes <= 0) {
    return null;
  }

  const totalSeconds = Math.round(minutes * SECONDS_PER_MINUTE);
  if (totalSeconds === 0) {
    return null;
  }

  return Math.floor(totalSeconds / SECONDS_PER_MINUTE) + (totalSeconds % SECONDS_PER_MINUTE) / 100;
};

/**
 * paceClockNumberToMinutes decodes the `mm.ss` number back into decimal minutes.
 *
 * Seconds ABOVE 59 carry into the minutes rather than being rejected, and that is the point
 * of the function rather than a leniency: a numeric input steps in decimal, so `13:55` plus
 * five seconds arrives here as 13.60, which is fourteen minutes flat. Reading it any other
 * way is how a stepper walks a field through `13:60`, `13:65`, `13:70`.
 *
 * It does NOT handle the opposite direction (13.95 is thirteen minutes ninety-five seconds
 * here, not `13:55`), because that case cannot be told from a carry by the value alone. The
 * caller stepping DOWN across a minute knows it stepped, and owns that correction.
 *
 * Non-finite, zero and negative yield null, matching the converters.
 */
export const paceClockNumberToMinutes = (value: number | null | undefined): number | null => {
  if (!isFiniteNumber(value) || value <= 0) {
    return null;
  }

  const minutes = Math.floor(value);

  return minutes + Math.round((value - minutes) * 100) / SECONDS_PER_MINUTE;
};

/**
 * parsePaceClock reads the `mm:ss` string back into decimal minutes, and is what the pace
 * arm of the rate control validates through. It is deliberately strict about the shape and
 * lenient about the length: `13:20` and `4:05` both parse, and so does a bare `13`, since
 * someone typing a whole number of minutes has said something unambiguous.
 *
 * Everything else is null: `13:5` (a one-digit second is ambiguous between 5 and 50), `13:60`,
 * `1:02:03`, a negative, a zero, and any non-numeric text. Null rather than a fallback,
 * because a pace the caller could not read must not silently become a different one: the
 * failure here is a legal value in the wrong place, not an exception.
 *
 * A comma is accepted as the decimal separator on the bare form, for the locales that type one.
 */
export const parsePaceClock = (text: string): number | null => {
  const trimmed = text.trim();

  const clock = /^(\d+):([0-5]\d)$/.exec(trimmed);
  if (clock) {
    const minutes = Number(clock[1]) + Number(clock[2]) / SECONDS_PER_MINUTE;

    return minutes > 0 ? minutes : null;
  }

  if (!/^\d+(?:[.,]\d+)?$/.test(trimmed)) {
    return null;
  }

  const bare = Number(trimmed.replace(",", "."));

  return Number.isFinite(bare) && bare > 0 ? bare : null;
};

/**
 * parseSpeedToKmh converts a travel rate typed in the reader's rate unit back into the km/h
 * the wire carries. It is the inverse of formatSpeed, and it DELEGATES to
 * displayToKilometersPerHour rather than repeating the arithmetic: a second implementation
 * of the reciprocal is how two controls end up disagreeing about what `13:20` means.
 *
 * It is the helper the rate controls read their input through, so the session always holds
 * km/h regardless of the displayed unit. Null when the value has no km/h reading, which on
 * the reciprocal units is any rate of zero or less.
 */
export const parseSpeedToKmh = (value: number, length: UnitLength, pace: UnitPace): number | null =>
  displayToKilometersPerHour(value, speedUnitFor(length, pace));

/**
 * formatTemperature renders a temperature given in degrees Celsius (the overlay's native
 * unit) as a localized, unit-suffixed string in the scale the reader asked for: `"celsius"`
 * passes through, `"fahrenheit"` converts through `convertTemperature`, each rounded to a whole
 * degree, since sub-degree precision is noise for a weather readout. The number and unit are both
 * formatted via Intl.NumberFormat so they localize together. A null, undefined, or NaN input
 * yields an empty string, so a caller can render the result directly without guarding.
 *
 * It reads `temperature` rather than branching on `length`. A branch on `length` would make the
 * `temperature` preference inert (stored, patched, rendered in two panels and published on the
 * contract, with nothing reading it) and would force Fahrenheit on every imperial reader
 * whatever scale they stored.
 *
 * A scale outside the union reads as Celsius, the default, before it reaches `Intl` as a unit:
 * handed through, an unknown one would throw a `RangeError` out of a render and a missing one a
 * `TypeError`.
 */
export const formatTemperature = (
  celsius: number | null | undefined,
  { language, temperature }: Pick<UnitFormatOptions, "language" | "temperature">,
): string => {
  if (!isFiniteNumber(celsius)) {
    return "";
  }

  const scale = temperature === "fahrenheit" ? "fahrenheit" : "celsius";

  return numberFormat(language, {
    maximumFractionDigits: 0,
    signDisplay: SIGN_FOR_NEGATIVE,
    style: "unit",
    unit: scale,
    unitDisplay: "short",
  }).format(convertTemperature(celsius, "celsius", scale));
};

/**
 * formatHumidity renders a relative-humidity percentage as a localized,
 * percent-suffixed string rounded to a whole number. Humidity is a dimensionless
 * ratio, so there is no metric/imperial conversion: only the locale drives the
 * decimal separator and the percent unit's spacing. A null, undefined, or NaN
 * input yields an empty string, so a caller can render the result directly without
 * guarding. Only the locale is read, so only the language is asked for.
 */
export const formatHumidity = (
  value: number | null | undefined,
  { language }: Pick<UnitFormatOptions, "language">,
): string => {
  if (!isFiniteNumber(value)) {
    return "";
  }

  return numberFormat(language, {
    maximumFractionDigits: 0,
    signDisplay: SIGN_FOR_NEGATIVE,
    style: "unit",
    unit: "percent",
    unitDisplay: "short",
  }).format(value);
};

/**
 * formatProportion states a proportion given as a ratio, as a percent in the reader's language:
 * `0.54` reads `54%` in English, `54 %` in French (on a no-break space) and `%54` in Turkish.
 *
 * The ratio is taken as it is, where half way is `0.5`, and is never clamped: a caller that
 * wants `[0, 1]` clamps first. Only `language` is read of the options. A null, undefined or
 * non-finite ratio yields an empty string, as every formatter here does.
 *
 * It asks `Intl` for its percent style and writes no figure before a `%` itself, because where
 * the sign sits, and what separates it from the figure, are facts of the language. The same
 * style scales the ratio, so no caller multiplies by a hundred to feed it.
 *
 * @param ratio The proportion, where the whole is 1.
 * @param format The format every formatter here takes. `maximumFractionDigits` is the most
 * decimals the percent is stated to, 0 where it is left out, with trailing zeros dropped: a
 * climb's grade reads `7.4%` at 1. `withUnit: false` states the bare figure of the percent,
 * `54`, for a caller that states the sign itself. `signDisplay: "always"` states the sign of a
 * figure above zero as well.
 *
 * @example
 * formatProportion(0.54, { ...defaultUnits, language: "fr" }); // "54 %"
 */
export const formatProportion = (
  ratio: number | null | undefined,
  { language }: Pick<UnitFormatOptions, "language">,
  format?: MeasurementFormatOptions,
): string => {
  if (!isFiniteNumber(ratio)) {
    return "";
  }

  const maximumFractionDigits = format?.maximumFractionDigits ?? 0;
  if (format?.withUnit === false) {
    return measurementFormat(language, undefined, maximumFractionDigits, format.signDisplay).format(
      convertProportion(ratio, "ratio", "percent"),
    );
  }

  return numberFormat(language, {
    maximumFractionDigits,
    signDisplay: format?.signDisplay === "always" ? SIGN_EXCEPT_ZERO : SIGN_FOR_NEGATIVE,
    style: "percent",
  }).format(ratio);
};

/**
 * formatSnowCentimeters renders a snow measurement given in centimeters as a
 * localized, unit-suffixed string in the reader's measurement system: metric keeps
 * centimeters rounded to a whole number, imperial converts to inches through
 * `convertLength` (2.54 cm to the inch) rounded to one decimal (an inch is coarse enough
 * that a whole-number inch would lose a light dusting). The number and unit are both
 * formatted via Intl.NumberFormat so they localize together. The shared centimeter
 * core of formatSnowfall and formatSnowDepth, so both depths and accumulations read
 * with the same unit handling.
 */
const formatSnowCentimeters = (
  centimeters: number,
  { language, length }: Pick<UnitFormatOptions, "language" | "length">,
): string => {
  const unit = length === "imperial" ? "inch" : "centimeter";

  return numberFormat(language, {
    maximumFractionDigits: unit === "centimeter" ? 0 : 1,
    signDisplay: SIGN_FOR_NEGATIVE,
    style: "unit",
    unit,
    unitDisplay: "short",
  }).format(convertLength(centimeters, "centimeter", unit));
};

/**
 * formatSnowfall renders a snowfall accumulation given in centimeters (the
 * overlay's native unit) as a localized, unit-suffixed string in the reader's
 * measurement system: metric keeps centimeters, imperial converts to inches. A
 * null, undefined, or NaN input yields an empty string, so a caller can render the
 * result directly without guarding.
 */
export const formatSnowfall = (
  centimeters: number | null | undefined,
  options: Pick<UnitFormatOptions, "language" | "length">,
): string => {
  if (!isFiniteNumber(centimeters)) {
    return "";
  }

  return formatSnowCentimeters(centimeters, options);
};

/**
 * formatSnowDepth renders a snow depth given in meters (the overlay's native unit)
 * as a localized, unit-suffixed string in the reader's measurement system: the
 * meters are converted to centimeters first, then metric keeps centimeters and
 * imperial converts to inches. A null, undefined, or NaN input yields an empty
 * string, so a caller can render the result directly without guarding.
 */
export const formatSnowDepth = (
  meters: number | null | undefined,
  options: Pick<UnitFormatOptions, "language" | "length">,
): string => {
  if (!isFiniteNumber(meters)) {
    return "";
  }

  return formatSnowCentimeters(convertLength(meters, "meter", "centimeter"), options);
};

/**
 * resolveSpeedKmh resolves the travel speed (km/h) a segment is actually clocked
 * at: its own override when set to a positive value, otherwise the activity's
 * default speed. It mirrors the Mountaya API's speed resolution (an override of null or
 * zero falls back to the activity default), so a client estimate and the server
 * recompute agree. Returns null when neither a positive override nor an activity
 * default is available (the catalog has not resolved), so the caller cannot derive
 * a duration yet.
 */
export const resolveSpeedKmh = (
  overrideKmh: number | null,
  activityDefaultKmh: number | null,
): number | null => (overrideKmh != null && overrideKmh > 0 ? overrideKmh : activityDefaultKmh);

/**
 * DurationForSpeedInput carries the inputs durationForSpeed scales a duration
 * from: the segment's base duration (seconds) and the base speed (km/h) it was
 * computed at, the segment distance (meters) for the no-base fallback, and the
 * target speed (km/h) to rescale to. Every field is nullable so an incomplete
 * segment (no metrics yet, catalog still loading) flows through to a null result.
 */
export interface DurationForSpeedInput {
  baseDurationSeconds: number | null;
  baseSpeedKmh: number | null;
  distanceMeters: number | null;
  targetSpeedKmh: number | null;
}

/**
 * durationForSpeed rescales a segment's travel duration (seconds) for a new speed
 * without re-deriving it from the geometry.
 *
 * The Mountaya API integrates ONE travel-time model over the line (the flat pace the
 * segment asks for, adjusted per edge by the climb, the surface and the trail grade
 * under it), and that model is linear in the flat pace: every edge's cost is the same
 * terrain multiplier over the same pace. So `duration ∝ 1/speed` still holds for a
 * fixed path, and a known base duration scales by the speed ratio
 * (`base × baseSpeed / target`) without this package knowing a single multiplier.
 * When there is no usable base (a fresh segment with no computed duration) it falls
 * back to the straight distance/speed estimate: the distance over the target speed in meters
 * per second.
 *
 * It is the only duration this SDK DERIVES: everywhere else a duration is one the
 * server computed, reported or summed. The linearity it stands on holds between two
 * clamps the model applies: a floor on the per-edge cost multiplier and an absolute
 * speed ceiling. So the rescale is exact only while neither binds, which a pace nudge
 * satisfies and a very large speed change need not: land inside a clamp and this figure
 * drifts from what the server recomputes on save, which then replaces it.
 *
 * Returns null when the target speed is absent or non-positive, or when neither a base
 * duration nor a distance can produce a figure.
 */
export const durationForSpeed = ({
  baseDurationSeconds,
  baseSpeedKmh,
  distanceMeters,
  targetSpeedKmh,
}: DurationForSpeedInput): number | null => {
  if (targetSpeedKmh == null || targetSpeedKmh <= 0) {
    return null;
  }

  if (
    baseDurationSeconds != null &&
    baseDurationSeconds > 0 &&
    baseSpeedKmh != null &&
    baseSpeedKmh > 0
  ) {
    return (baseDurationSeconds * baseSpeedKmh) / targetSpeedKmh;
  }

  if (distanceMeters != null && distanceMeters > 0) {
    return distanceMeters / convertSpeed(targetSpeedKmh, "kilometer-per-hour", "meter-per-second");
  }

  return null;
};

/**
 * AspectCardinal names one of the eight compass headings the slope-aspect bearing
 * resolves to. The cardinal is paired with the numeric bearing in the rendered
 * tooltip so a viewer reads both ("120° (SE)"): the number is precise, the
 * cardinal is glanceable.
 */
export type AspectCardinal = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

/**
 * ASPECT_CARDINALS lists the eight compass headings in clockwise order starting
 * at north, so a bearing wraps cleanly: every 45° window picks the next entry,
 * and the lookup folds the bearing modulo 360° before sampling the table.
 */
const ASPECT_CARDINALS: AspectCardinal[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/**
 * aspectCardinal maps a 0..360° compass bearing to the 8-point cardinal it falls
 * in: every 45° window is one cardinal, with the window centered on the
 * cardinal's heading (north spans 337.5°..22.5°, NE 22.5°..67.5°, …). A null,
 * undefined, or non-finite bearing yields null so the caller can drop the
 * cardinal row.
 */
export const aspectCardinal = (degrees: number | null | undefined): AspectCardinal | null => {
  if (!isFiniteNumber(degrees)) {
    return null;
  }

  // Fold to [0, 360) then offset by half a cardinal window so a value sitting
  // on a window edge rounds toward the cardinal it is closer to.
  const sector = DEGREES_PER_TURN / ASPECT_CARDINALS.length;
  const folded = ((degrees % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;
  const index = Math.floor(((folded + sector / 2) % DEGREES_PER_TURN) / sector);

  return ASPECT_CARDINALS[index] ?? null;
};

/**
 * formatAltitudeRange states a lowest and a highest altitude, both in meters, as one range in the
 * reader's length unit: meters or feet, whole, as {@link formatElevation} states each.
 *
 * The range is the locale's own, written by `Intl.NumberFormat#formatRange` rather than two
 * figures joined by hand: the unit is stated once, the separator and the digits are the
 * language's (`1,035–1,850 m` in English, `1,035～1,850 m` in Japanese), and two bounds that
 * round to one figure read as that figure, approximate (`~1,000 m`). The bounds are stated in the
 * order given.
 *
 * @param min The lowest altitude, in meters.
 * @param max The highest altitude, in meters.
 * @param options The reader's language and length unit.
 * @returns The range, or `""` where either bound is missing or no finite number, so a caller
 * renders the result directly.
 *
 * @example
 * formatAltitudeRange(1035, 1850, { language: "en", length: "metric" }); // "1,035–1,850 m"
 */
export const formatAltitudeRange = (
  min: number | null | undefined,
  max: number | null | undefined,
  { language, length }: Pick<UnitFormatOptions, "language" | "length">,
): string => {
  if (!isFiniteNumber(min) || !isFiniteNumber(max)) {
    return "";
  }

  const unit = elevationUnitFor(length);

  return measurementFormat(language, unit, 0).formatRange(
    wholeOrZero(convertLength(min, "meter", unit)),
    wholeOrZero(convertLength(max, "meter", unit)),
  );
};

/**
 * Writes a bound that rounds to zero as zero, so that a bound just under it and one just over it
 * read as one figure: the locale services round each to a zero of its own sign, and compare the
 * two zeros as different figures.
 */
const wholeOrZero = (value: number): number => (Math.abs(value) < 0.5 ? 0 : value);
