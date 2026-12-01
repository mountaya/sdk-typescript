import { expect, test } from "vite-plus/test";

import type {
  UnitLength as SpecUnitLength,
  UnitPace as SpecUnitPace,
  UnitSlope as SpecUnitSlope,
  UnitTemperature as SpecUnitTemperature,
} from "@mountaya/client";

import { aspectCardinal } from "../../geo/rules/terrain.js";
import { convertLength, convertSpeed } from "../../units/rules/conversions.js";
import type {
  UnitLength,
  UnitPace,
  UnitSlope,
  UnitTemperature,
} from "../../units/rules/preferences.js";
import {
  formatDistance,
  formatElevation,
  formatSlope,
  formatSpeed,
  type UnitFormatOptions,
} from "../index.js";
import {
  displayToKilometersPerHour,
  distanceUnitFor,
  durationForSpeed,
  elevationUnitFor,
  formatAltitudeRange,
  formatHumidity,
  formatNavDistance,
  formatSnowDepth,
  formatSnowfall,
  formatTemperature,
  kilometersPerHourToDisplay,
  parseAscentToMeters,
  parseDistanceToMeters,
  parseSpeedToKmh,
  resolveSpeedKmh,
  speedUnitFor,
} from "./units.js";

// Intl.NumberFormat separates the number from the unit with a narrow no-break
// space (U+202F) or a regular no-break space depending on the unit; normalizing
// every Unicode space to an ASCII space lets the assertions read literally.
const normalize = (value: string): string => value.replace(/\s/g, " ");

/** metric is the common metric/English options; tests override the slope unit as needed. */
const metric: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};

/**
 * untyped states a preference its published union rules out, which a JavaScript caller or a
 * stale stored preference can still hand a formatter.
 */
const untyped = <Preference extends string>(value: string | undefined): Preference =>
  value as Preference;

/**
 * Equals resolves to `true` only when A and B are mutually assignable in both
 * directions (identical, not merely one-way assignable), using the conditional-type
 * identity trick so a widened or narrowed member on either side breaks the match.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** Expect forces its argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/**
 * The measurement vocabulary has one runtime declaration and two compile-time
 * obligations.
 *
 * The runtime source is the zod enum, because these values arrive on a URL and have to
 * be parsed before anything trusts them. What zod cannot see is either of the two
 * parties the parsed value is then handed to: the API's enum that produced it, and
 * the published formatters that consume it. Both are closed unions, both would accept a
 * drifted member silently (an embed URL carrying a unit the API never emits parses
 * clean and renders wrong; a published union that gained a third member would leave the
 * studio unable to spell it), and neither has any link to the schema that a type-check
 * would follow on its own.
 *
 * These assertions are that link. They are compile-time: a member added, removed or
 * renamed on any of the three sides stops this file type-checking. The `expect` below
 * only anchors them in a runnable test.
 */
test("the unit vocabulary is one union on all three sides", () => {
  // Against the spec enum the API serves and the embed URL carries.
  expectTrue<Equals<UnitLength, SpecUnitLength>>();
  expectTrue<Equals<UnitPace, SpecUnitPace>>();
  expectTrue<Equals<UnitSlope, SpecUnitSlope>>();
  expectTrue<Equals<UnitTemperature, SpecUnitTemperature>>();

  // Against the published options shape the formatters read. This is the direction that
  // would otherwise fail silently: the formatters read anything they do not recognize as
  // the default's member, which is a legal result and so renders an angle where a grade
  // was asked for rather than throwing.
  expectTrue<Equals<UnitLength, UnitFormatOptions["length"]>>();
  expectTrue<Equals<UnitPace, UnitFormatOptions["pace"]>>();
  expectTrue<Equals<UnitSlope, UnitFormatOptions["slope"]>>();
  expectTrue<Equals<UnitTemperature, UnitFormatOptions["temperature"]>>();

  expect(true).toBe(true);
});

test("formatDistance renders metric distance in kilometers to one decimal", () => {
  expect(normalize(formatDistance(1500, metric))).toBe("1.5 km");
});

test("formatDistance renders imperial distance in miles to one decimal", () => {
  // 1609.344 meters is exactly one mile.
  expect(
    normalize(
      formatDistance(1609.344, {
        language: "en",
        length: "imperial",
      }),
    ),
  ).toBe("1 mi");
});

test("formatDistance rounds kilometers to one decimal place", () => {
  // 1234 m → 1.234 km → "1.2 km".
  expect(normalize(formatDistance(1234, metric))).toBe("1.2 km");
});

test("formatDistance localizes the decimal separator and unit for the locale", () => {
  // French uses a comma decimal separator.
  expect(
    normalize(
      formatDistance(1500, {
        language: "fr",
        length: "metric",
      }),
    ),
  ).toBe("1,5 km");
});

test("formatNavDistance shows whole meters below a kilometer for a metric reader", () => {
  expect(normalize(formatNavDistance(300, metric))).toBe("300 m");
  expect(normalize(formatNavDistance(30, metric))).toBe("30 m");
});

test("formatNavDistance switches to kilometers (always two decimals) at or above a kilometer", () => {
  expect(normalize(formatNavDistance(1000, metric))).toBe("1.00 km");
  expect(normalize(formatNavDistance(8650, metric))).toBe("8.65 km");
});

test("formatNavDistance shows feet below a tenth of a mile for an imperial reader", () => {
  const imperial: UnitFormatOptions = {
    language: "en",
    length: "imperial",
    pace: "per-time",
    slope: "degrees",
    temperature: "celsius",
  };
  // 30 m ≈ 98 ft, under a tenth of a mile.
  expect(normalize(formatNavDistance(30, imperial))).toBe("98 ft");
});

test("formatNavDistance switches to miles at or above a tenth of a mile for an imperial reader", () => {
  const imperial: UnitFormatOptions = {
    language: "en",
    length: "imperial",
    pace: "per-time",
    slope: "degrees",
    temperature: "celsius",
  };
  // 1609.344 m is exactly one mile.
  expect(normalize(formatNavDistance(1609.344, imperial))).toBe("1.00 mi");
});

test("formatNavDistance yields an empty string for a null distance", () => {
  expect(formatNavDistance(null, metric)).toBe("");
});

test("formatElevation keeps metric elevation in whole meters", () => {
  expect(normalize(formatElevation(842, metric))).toBe("842 m");
});

test("formatElevation converts metric elevation to whole feet for imperial", () => {
  // 1000 m is 3280.84 ft (a foot is 0.3048 m), rounded to 3281 ft.
  expect(
    normalize(
      formatElevation(1000, {
        language: "en",
        length: "imperial",
      }),
    ),
  ).toBe("3,281 ft");
});

test("formatElevation rounds elevation to a whole number", () => {
  // 100.7 m rounds to 101 m.
  expect(normalize(formatElevation(100.7, metric))).toBe("101 m");
});

test("formatSlope renders degrees with a degree sign when the unit is degrees", () => {
  expect(normalize(formatSlope(12, metric))).toBe("12°");
});

test("formatSlope preserves the sign of a descending slope in degrees", () => {
  expect(normalize(formatSlope(-8, metric))).toBe("-8°");
});

test("formatSlope converts the angle to a rise-over-run grade for the percentage unit", () => {
  // tan(45°) = 1 → 100% grade.
  const percentage: UnitFormatOptions = {
    language: "en",
    length: "metric",
    pace: "per-time",
    slope: "percentage",
    temperature: "celsius",
  };
  expect(normalize(formatSlope(45, percentage))).toBe("100%");
});

test("formatSlope rounds a fractional grade to a whole percent", () => {
  // tan(10°) ≈ 0.1763 → 17.6% → 18%.
  const percentage: UnitFormatOptions = {
    language: "en",
    length: "metric",
    pace: "per-time",
    slope: "percentage",
    temperature: "celsius",
  };
  expect(normalize(formatSlope(10, percentage))).toBe("18%");
});

test("formatSlope localizes the degree number for the locale", () => {
  // A whole-degree slope still localizes its thousands grouping for large angles.
  expect(
    normalize(
      formatSlope(-3, {
        language: "fr",
        slope: "degrees",
      }),
    ),
  ).toBe("-3°");
});

test("formatAltitudeRange writes the locale's own range, with the unit once", () => {
  expect(normalize(formatAltitudeRange(1035, 1850, metric))).toBe("1,035–1,850 m");
  expect(normalize(formatAltitudeRange(1035, 1850, { language: "fr", length: "metric" }))).toBe(
    "1 035–1 850 m",
  );
  expect(normalize(formatAltitudeRange(1035, 1850, { language: "ja", length: "metric" }))).toBe(
    "1,035～1,850 m",
  );
});

test("formatAltitudeRange writes a language outside the table in the English patterns, its own digits", () => {
  // The contract's table, never the runtime's range data: a runtime writes Russian's own
  // approximately sign and its own unit, where the table writes English's around Russian digits.
  const russian = { language: "ru", length: "metric" } as const;
  const figure = (value: number): string =>
    new Intl.NumberFormat("ru", { maximumFractionDigits: 0 }).format(value);

  expect(formatAltitudeRange(999.6, 1000.4, russian)).toBe(`~${figure(1000)} m`);
  expect(formatAltitudeRange(1035, 1850, russian)).toBe(`${figure(1035)}\u2013${figure(1850)} m`);
});

test("formatAltitudeRange sets the separator apart where the first bound is below zero", () => {
  expect(formatAltitudeRange(-430, 120, metric)).toBe("-430 \u2013 120 m");
  expect(formatAltitudeRange(-430, 120, { language: "es", length: "metric" })).toBe("-430 - 120 m");
});

test("formatAltitudeRange converts both bounds to feet for imperial", () => {
  // 1000 m → 3281 ft, 2000 m → 6562 ft.
  expect(
    normalize(
      formatAltitudeRange(1000, 2000, {
        language: "en",
        length: "imperial",
      }),
    ),
  ).toBe("3,281–6,562 ft");
});

test("the formatters return an empty string for null, undefined, or NaN", () => {
  expect(formatDistance(null, metric)).toBe("");
  expect(formatDistance(undefined, metric)).toBe("");
  expect(formatDistance(Number.NaN, metric)).toBe("");
  expect(formatElevation(null, metric)).toBe("");
  expect(formatElevation(undefined, metric)).toBe("");
  expect(formatElevation(Number.NaN, metric)).toBe("");
  expect(formatSlope(null, metric)).toBe("");
  expect(formatSlope(undefined, metric)).toBe("");
  expect(formatSlope(Number.NaN, metric)).toBe("");
});

test("a system, a pace form or a slope unit outside its union reads as the default's", () => {
  // Every reading resolves the preference the same way, so a surface cannot state one distance
  // in kilometers and the next in feet for the same unrecognized system: each reads the member
  // defaultUnits holds, which is metric, per hour and degrees.
  const unknownSystem = { ...metric, length: untyped<UnitLength>("nautical") };

  expect({
    ascent: parseAscentToMeters(1_000, unknownSystem.length),
    distance: normalize(formatDistance(1_500, unknownSystem)),
    distanceTyped: parseDistanceToMeters(1.5, unknownSystem.length),
    elevation: normalize(formatElevation(1_000, unknownSystem)),
    navDistance: normalize(formatNavDistance(300, unknownSystem)),
    pace: normalize(formatSpeed(4.5, { ...unknownSystem, pace: "per-distance" })),
    snowDepth: normalize(formatSnowDepth(0.1, unknownSystem)),
    snowfall: normalize(formatSnowfall(10, unknownSystem)),
    speed: normalize(formatSpeed(12.5, unknownSystem)),
  }).toEqual({
    ascent: 1_000,
    distance: "1.5 km",
    distanceTyped: 1_500,
    elevation: "1,000 m",
    navDistance: "300 m",
    pace: "13:20 min/km",
    snowDepth: "10 cm",
    snowfall: "10 cm",
    speed: "12.5 km/h",
  });

  expect(normalize(formatSpeed(12.5, { ...metric, pace: untyped<UnitPace>("per-mile") }))).toBe(
    "12.5 km/h",
  );
  expect(normalize(formatSlope(10, { ...metric, slope: untyped<UnitSlope>("percent") }))).toBe(
    "10°",
  );
});

test("formatAltitudeRange states two bounds that round alike as one approximate figure", () => {
  expect(normalize(formatAltitudeRange(1000.2, 1000.4, metric))).toBe("~1,000 m");
});

test("formatAltitudeRange states two bounds either side of zero that both round to it as ~0", () => {
  expect(normalize(formatAltitudeRange(-0.2, 0.3, metric))).toBe("~0 m");
  expect(normalize(formatAltitudeRange(-0.4, -0.1, metric))).toBe("~0 m");
  expect(normalize(formatAltitudeRange(-0.6, 0.3, metric))).toBe("-1 – 0 m");
});

test("formatAltitudeRange returns an empty string when either bound is missing", () => {
  expect(formatAltitudeRange(null, 1850, metric)).toBe("");
  expect(formatAltitudeRange(1035, null, metric)).toBe("");
  expect(formatAltitudeRange(Number.NaN, 1850, metric)).toBe("");
  expect(formatAltitudeRange(undefined, undefined, metric)).toBe("");
});

test("speedUnitFor crosses the measurement system with the rate form", () => {
  // The two preferences are independent, so the unit is their product: length picks
  // the system, pace picks whether the rate is stated per hour or per unit of distance.
  // The unit is an ECMA-402 identifier, so a rate converted into it formats under the same id.
  expect(speedUnitFor("metric", "per-time")).toBe("kilometer-per-hour");
  expect(speedUnitFor("imperial", "per-time")).toBe("mile-per-hour");
  expect(speedUnitFor("metric", "per-distance")).toBe("minute-per-kilometer");
  expect(speedUnitFor("imperial", "per-distance")).toBe("minute-per-mile");
});

test("formatSpeed renders metric speed in km/h to one decimal", () => {
  expect(normalize(formatSpeed(12.5, metric))).toBe("12.5 km/h");
});

test("formatSpeed converts a km/h wire speed to mph for imperial", () => {
  // 1.609344 km/h is exactly 1 mph.
  expect(
    normalize(
      formatSpeed(1.609344, {
        language: "en",
        length: "imperial",
        pace: "per-time",
      }),
    ),
  ).toBe("1 mph");
});

test("formatSpeed localizes the decimal separator for the locale", () => {
  expect(
    normalize(
      formatSpeed(12.5, {
        language: "fr",
        length: "metric",
        pace: "per-time",
      }),
    ),
  ).toBe("12,5 km/h");
});

test("formatSpeed returns an empty string for null, undefined, or NaN", () => {
  expect(formatSpeed(null, metric)).toBe("");
  expect(formatSpeed(undefined, metric)).toBe("");
  expect(formatSpeed(Number.NaN, metric)).toBe("");
});

test("the km/h display converters round-trip exactly through mph", () => {
  // km/h passes through for the metric unit.
  expect(kilometersPerHourToDisplay(10, "kilometer-per-hour")).toBe(10);
  expect(displayToKilometersPerHour(10, "kilometer-per-hour")).toBe(10);
  // A km/h value converted to mph and back is the original.
  const display = kilometersPerHourToDisplay(10, "mile-per-hour");
  expect(display).not.toBeNull();
  expect(displayToKilometersPerHour(display, "mile-per-hour")).toBeCloseTo(10, 10);
  // 1.609344 km/h is exactly 1 mph.
  expect(kilometersPerHourToDisplay(1.609344, "mile-per-hour")).toBeCloseTo(1, 10);
  expect(displayToKilometersPerHour(1, "mile-per-hour")).toBe(1.609344);
});

test("the km/h display converters pass null through (use the activity default)", () => {
  expect(kilometersPerHourToDisplay(null, "mile-per-hour")).toBeNull();
  expect(displayToKilometersPerHour(null, "mile-per-hour")).toBeNull();
});

test("parseDistanceToMeters inverts a km/mi display value back to meters", () => {
  // A round metric value is exact; an imperial value uses the mile factor.
  expect(parseDistanceToMeters(10, "metric")).toBe(10000);
  expect(parseDistanceToMeters(1, "imperial")).toBeCloseTo(1609.344, 6);
});

test("parseAscentToMeters inverts a m/ft display value back to meters", () => {
  expect(parseAscentToMeters(800, "metric")).toBe(800);
  // A foot is exactly 0.3048 m, so 5,280 ft is exactly the 1,609.344 m of a mile, where a rounded
  // 3.28084 feet per meter states it as 1,609.3439485 m.
  expect(parseAscentToMeters(5280, "imperial")).toBe(1609.344);
});

test("aspectCardinal maps each cardinal's center bearing to its heading", () => {
  // Every 45° step lands on the next clockwise cardinal starting at north.
  expect(aspectCardinal(0)).toBe("N");
  expect(aspectCardinal(45)).toBe("NE");
  expect(aspectCardinal(90)).toBe("E");
  expect(aspectCardinal(135)).toBe("SE");
  expect(aspectCardinal(180)).toBe("S");
  expect(aspectCardinal(225)).toBe("SW");
  expect(aspectCardinal(270)).toBe("W");
  expect(aspectCardinal(315)).toBe("NW");
});

test("aspectCardinal folds a bearing at or past 360° back into range", () => {
  // 360° wraps to north, and a negative bearing folds forward (-45° → 315° → NW).
  expect(aspectCardinal(360)).toBe("N");
  expect(aspectCardinal(-45)).toBe("NW");
  expect(aspectCardinal(720 + 90)).toBe("E");
});

test("aspectCardinal rounds a window-edge bearing toward the next cardinal", () => {
  // The window is centered on each heading, so 22.5° (north's upper edge) rounds
  // up into north-east.
  expect(aspectCardinal(22.5)).toBe("NE");
});

test("aspectCardinal returns null for a null, undefined, or non-finite bearing", () => {
  expect(aspectCardinal(null)).toBeNull();
  expect(aspectCardinal(undefined)).toBeNull();
  expect(aspectCardinal(Number.NaN)).toBeNull();
});

test("parseSpeedToKmh inverts a km/h or mph display value back to km/h", () => {
  expect(parseSpeedToKmh(4.5, "metric", "per-time")).toBe(4.5);
  // 1 mph is exactly 1.609344 km/h.
  expect(parseSpeedToKmh(1, "imperial", "per-time")).toBeCloseTo(1.609344, 6);
});

test("parseSpeedToKmh inverts a min/km or min/mi pace back to km/h", () => {
  // 13:20 per kilometer is 13.333… minutes, which is 4.5 km/h.
  expect(parseSpeedToKmh(13 + 20 / 60, "metric", "per-distance")).toBeCloseTo(4.5, 9);
  // The same rate stated per mile is the km/h figure through the mile factor.
  expect(parseSpeedToKmh((60 * 1.609344) / 4.5, "imperial", "per-distance")).toBeCloseTo(4.5, 9);
});

test("parseSpeedToKmh returns null for a pace of zero or less", () => {
  // A reciprocal has no reading at zero, and the caller must not persist an infinity.
  expect(parseSpeedToKmh(0, "metric", "per-distance")).toBeNull();
  expect(parseSpeedToKmh(-4, "imperial", "per-distance")).toBeNull();
});

test("the parse helpers invert their matching format conversion for both unit systems", () => {
  // Each parse helper is the exact inverse of the conversion its format* sibling
  // applies. Round-tripping through the displayed unit (the value the reader
  // types, in km/mi, m/ft, km·h/mph) returns the original meters / km·h. Imperial
  // exercises the conversion factor; metric is the identity path.
  for (const length of ["metric", "imperial"] as const) {
    // Distance: 12345 m → its km/mi display value → back to meters.
    const distanceDisplay = convertLength(12345, "meter", distanceUnitFor(length));
    expect(parseDistanceToMeters(distanceDisplay, length)).toBeCloseTo(12345, 6);

    // Ascent: 842 m → its m/ft display value → back to meters.
    const ascentDisplay = convertLength(842, "meter", elevationUnitFor(length));
    expect(parseAscentToMeters(ascentDisplay, length)).toBeCloseTo(842, 6);

    // Speed: 12.5 km/h → its km·h/mph display value → back to km/h.
    const speedDisplay = convertSpeed(12.5, "kilometer-per-hour", speedUnitFor(length, "per-time"));
    expect(parseSpeedToKmh(speedDisplay, length, "per-time")).toBeCloseTo(12.5, 6);

    // Pace: 12.5 km/h → its min/km · min/mi display value → back to km/h.
    const paceDisplay = convertSpeed(
      12.5,
      "kilometer-per-hour",
      speedUnitFor(length, "per-distance"),
    );
    expect(parseSpeedToKmh(paceDisplay, length, "per-distance")).toBeCloseTo(12.5, 6);
  }
});

test("resolveSpeedKmh prefers a positive override over the activity default", () => {
  // A positive override is the speed the segment is clocked at; the default is
  // ignored while one is set.
  expect(resolveSpeedKmh(8, 5)).toBe(8);
});

test("resolveSpeedKmh falls back to the activity default for a null or non-positive override", () => {
  // A null override (the control cleared to "use the activity default") and a
  // zero/negative override both resolve to the activity default.
  expect(resolveSpeedKmh(null, 5)).toBe(5);
  expect(resolveSpeedKmh(0, 5)).toBe(5);
  expect(resolveSpeedKmh(-3, 5)).toBe(5);
});

test("resolveSpeedKmh returns null when neither an override nor a default is available", () => {
  // No positive override and no default (the catalog has not resolved) leaves no
  // resolvable speed, so a duration cannot be derived.
  expect(resolveSpeedKmh(null, null)).toBeNull();
  expect(resolveSpeedKmh(0, null)).toBeNull();
});

test("durationForSpeed scales a base duration by the inverse speed ratio", () => {
  // duration ∝ 1/speed: doubling the speed from 5 to 10 km/h halves the 3600 s
  // base duration to 1800 s for the same geometry.
  expect(
    durationForSpeed({
      baseDurationSeconds: 3600,
      baseSpeedKmh: 5,
      distanceMeters: 5000,
      targetSpeedKmh: 10,
    }),
  ).toBe(1800);
});

test("durationForSpeed falls back to distance/speed when there is no usable base", () => {
  // With no base duration, the straight estimate applies: 9000 m at 18 km/h
  // (5 m/s) is 1800 s. A null base speed forces the same fallback.
  expect(
    durationForSpeed({
      baseDurationSeconds: null,
      baseSpeedKmh: null,
      distanceMeters: 9000,
      targetSpeedKmh: 18,
    }),
  ).toBeCloseTo(1800, 6);

  // A present distance but a zero base duration still falls back to the estimate
  // rather than scaling a non-positive base.
  expect(
    durationForSpeed({
      baseDurationSeconds: 0,
      baseSpeedKmh: 5,
      distanceMeters: 9000,
      targetSpeedKmh: 18,
    }),
  ).toBeCloseTo(1800, 6);
});

test("durationForSpeed returns null when the target speed is absent or non-positive", () => {
  // No target speed (the override resolved to nothing) or a non-positive one has
  // no physical duration, so the caller drops the figure.
  expect(
    durationForSpeed({
      baseDurationSeconds: 3600,
      baseSpeedKmh: 5,
      distanceMeters: 5000,
      targetSpeedKmh: null,
    }),
  ).toBeNull();
  expect(
    durationForSpeed({
      baseDurationSeconds: 3600,
      baseSpeedKmh: 5,
      distanceMeters: 5000,
      targetSpeedKmh: 0,
    }),
  ).toBeNull();
});

test("formatTemperature renders a Celsius reader's degrees rounded to a whole degree", () => {
  expect(normalize(formatTemperature(4, metric))).toBe("4°C");
});

test("formatTemperature converts to Fahrenheit when the reader asked for Fahrenheit", () => {
  // 4°C × 9/5 + 32 = 39.2°F, rounded to 39°F.
  expect(
    normalize(
      formatTemperature(4, {
        language: "en",
        temperature: "fahrenheit",
      }),
    ),
  ).toBe("39°F");
});

test("formatTemperature reads the temperature preference, not the measurement system", () => {
  // The defect this exists to catch: a formatTemperature that branches on `length` shows an
  // imperial reader °F whatever they stored, which makes the preference inert without failing
  // anything. Both mixed pairs are asserted, because only checking one of them passes for a
  // formatter that reads the WRONG field twice.
  expect(
    normalize(
      formatTemperature(4, {
        language: "en",
        temperature: "celsius",
      }),
    ),
  ).toBe("4°C");
  expect(
    normalize(
      formatTemperature(4, {
        language: "en",
        temperature: "fahrenheit",
      }),
    ),
  ).toBe("39°F");
});

test("formatTemperature localizes the degree unit for the locale", () => {
  // French inserts a space before the degree symbol.
  expect(
    normalize(
      formatTemperature(4, {
        language: "fr",
        temperature: "celsius",
      }),
    ),
  ).toBe("4 °C");
});

test("formatTemperature returns an empty string for null, undefined, or NaN", () => {
  expect(formatTemperature(null, metric)).toBe("");
  expect(formatTemperature(undefined, metric)).toBe("");
  expect(formatTemperature(Number.NaN, metric)).toBe("");
});

test("formatTemperature reads a scale outside its union as Celsius rather than throwing", () => {
  // The scale is a unit Intl is asked for, so an unrecognized one handed straight through would
  // throw a RangeError out of a render, and a missing one a TypeError.
  expect(
    normalize(
      formatTemperature(20, { ...metric, temperature: untyped<UnitTemperature>("kelvin") }),
    ),
  ).toBe("20°C");
  expect(
    normalize(
      formatTemperature(20, { ...metric, temperature: untyped<UnitTemperature>(undefined) }),
    ),
  ).toBe("20°C");
});

test("formatHumidity renders a percentage with a percent sign and no conversion", () => {
  expect(normalize(formatHumidity(72, metric))).toBe("72%");
  // Humidity is dimensionless, so the imperial reader sees the same percentage.
  expect(
    normalize(
      formatHumidity(72, {
        language: "en",
      }),
    ),
  ).toBe("72%");
});

test("formatHumidity returns an empty string for null, undefined, or NaN", () => {
  expect(formatHumidity(null, metric)).toBe("");
  expect(formatHumidity(undefined, metric)).toBe("");
  expect(formatHumidity(Number.NaN, metric)).toBe("");
});

test("formatSnowfall renders metric centimeters as a whole number", () => {
  expect(normalize(formatSnowfall(30, metric))).toBe("30 cm");
});

test("formatSnowfall converts centimeters to inches for imperial", () => {
  // 30 cm is 11.811 in (an inch is 2.54 cm), rounded to one decimal → 11.8 in.
  expect(
    normalize(
      formatSnowfall(30, {
        language: "en",
        length: "imperial",
      }),
    ),
  ).toBe("11.8 in");
});

test("formatSnowfall returns an empty string for null, undefined, or NaN", () => {
  expect(formatSnowfall(null, metric)).toBe("");
  expect(formatSnowfall(undefined, metric)).toBe("");
  expect(formatSnowfall(Number.NaN, metric)).toBe("");
});

test("formatSnowDepth converts meters to centimeters for metric", () => {
  // 1.5 m → 150 cm.
  expect(normalize(formatSnowDepth(1.5, metric))).toBe("150 cm");
});

test("formatSnowDepth converts meters to inches for imperial", () => {
  // 1.5 m → 150 cm is 59.055 in (an inch is 2.54 cm), rounded to one decimal → 59.1 in.
  expect(
    normalize(
      formatSnowDepth(1.5, {
        language: "en",
        length: "imperial",
      }),
    ),
  ).toBe("59.1 in");
});

test("formatSnowDepth returns an empty string for null, undefined, or NaN", () => {
  expect(formatSnowDepth(null, metric)).toBe("");
  expect(formatSnowDepth(undefined, metric)).toBe("");
  expect(formatSnowDepth(Number.NaN, metric)).toBe("");
});

test("durationForSpeed returns null when neither a base nor a distance can produce a figure", () => {
  // A valid target speed but no base duration and no distance leaves nothing to
  // scale or estimate from.
  expect(
    durationForSpeed({
      baseDurationSeconds: null,
      baseSpeedKmh: null,
      distanceMeters: null,
      targetSpeedKmh: 10,
    }),
  ).toBeNull();
});
