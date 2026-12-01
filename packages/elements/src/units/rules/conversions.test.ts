import { fc, test as property } from "@fast-check/vitest";
import { describe, expect, it } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  convertDataSize,
  convertDuration,
  convertLength,
  convertProportion,
  convertSlope,
  convertSpeed,
  convertTemperature,
  type DataSizeUnit,
  DEGREES_PER_TURN,
  DEGREES_TO_RADIANS,
  type DurationUnit,
  isPaceUnit,
  type LengthUnit,
  METERS_PER_KILOMETER,
  MILLISECONDS_PER_SECOND,
  MINUTES_PER_HOUR,
  type ProportionUnit,
  RADIANS_TO_DEGREES,
  SECONDS_PER_HOUR,
  SECONDS_PER_MINUTE,
  type SlopeUnit,
  type SpeedUnit,
} from "./conversions.js";
import type { UnitTemperature } from "./preferences.js";

/**
 * Equals resolves to `true` only when A and B are mutually assignable, so a list below that drops
 * or invents a member of the union it enumerates stops compiling.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

const LENGTH_UNITS = [
  "centimeter",
  "foot",
  "inch",
  "kilometer",
  "meter",
  "mile",
] as const satisfies readonly LengthUnit[];
const SPEED_UNITS = [
  "kilometer-per-hour",
  "meter-per-second",
  "mile-per-hour",
  "minute-per-kilometer",
  "minute-per-mile",
] as const satisfies readonly SpeedUnit[];
const DURATION_UNITS = [
  "millisecond",
  "second",
  "minute",
  "hour",
  "day",
] as const satisfies readonly DurationUnit[];
const SLOPE_UNITS = ["degrees", "percentage", "ratio"] as const satisfies readonly SlopeUnit[];
const TEMPERATURE_UNITS = ["celsius", "fahrenheit"] as const satisfies readonly UnitTemperature[];
const DATA_SIZE_UNITS = [
  "bit",
  "byte",
  "kibibyte",
  "kilobit",
  "kilobyte",
  "mebibyte",
  "megabit",
  "megabyte",
] as const satisfies readonly DataSizeUnit[];
/** The data units named by IEC 80000-13 rather than ECMA-402, which `Intl` formats under no id. */
const BINARY_DATA_SIZE_UNITS = ["kibibyte", "mebibyte"] as const satisfies readonly DataSizeUnit[];
const PROPORTION_UNITS = ["percent", "ratio"] as const satisfies readonly ProportionUnit[];

/**
 * A unit a JavaScript caller can still pass, which the published types rule out: a stale id, or
 * a value that is not a string at all.
 */
const untyped = <Unit extends string>(value: unknown): Unit => value as Unit;

/** Whether two numbers agree to a relative tolerance, which is how a round trip is judged. */
const agrees = (actual: number, expected: number, tolerance = 1e-12): boolean =>
  Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected));

describe("the unit lists these tests enumerate", () => {
  it("are every member of each published union and nothing else", () => {
    expectTrue<Equals<(typeof LENGTH_UNITS)[number], LengthUnit>>();
    expectTrue<Equals<(typeof SPEED_UNITS)[number], SpeedUnit>>();
    expectTrue<Equals<(typeof DURATION_UNITS)[number], DurationUnit>>();
    expectTrue<Equals<(typeof SLOPE_UNITS)[number], SlopeUnit>>();
    expectTrue<Equals<(typeof TEMPERATURE_UNITS)[number], UnitTemperature>>();
    expectTrue<Equals<(typeof DATA_SIZE_UNITS)[number], DataSizeUnit>>();
    expectTrue<Equals<(typeof PROPORTION_UNITS)[number], ProportionUnit>>();

    expect(LENGTH_UNITS).toHaveLength(new Set(LENGTH_UNITS).size);
  });
});

describe("the primitive constants", () => {
  it("state each factor once, and agree with the conversions built on them", () => {
    expect(DEGREES_TO_RADIANS).toBe(Math.PI / 180);
    expect(RADIANS_TO_DEGREES).toBe(180 / Math.PI);
    expect(DEGREES_PER_TURN * DEGREES_TO_RADIANS).toBe(2 * Math.PI);
    expect(convertLength(1, "kilometer", "meter")).toBe(METERS_PER_KILOMETER);
    expect(convertDuration(1, "second", "millisecond")).toBe(MILLISECONDS_PER_SECOND);
    expect(convertDuration(1, "minute", "second")).toBe(SECONDS_PER_MINUTE);
    expect(convertDuration(1, "hour", "minute")).toBe(MINUTES_PER_HOUR);
    expect(convertDuration(1, "hour", "second")).toBe(SECONDS_PER_HOUR);
  });
});

describe("convertLength", () => {
  it("states a mile as exactly 5,280 feet, through the exact defining factors", () => {
    // The failure the exact factors exist for: a foot of 1 / 3.28084 m makes a mile 5,280.0002
    // feet, and the difference reaches every port that copied the rounded figure.
    expect(convertLength(1, "mile", "foot")).toBe(5280);
    expect(convertLength(5280, "foot", "mile")).toBe(1);
    expect(convertLength(5280, "foot", "meter")).toBe(1609.344);
  });

  it("states each unit through its defining value", () => {
    expect(convertLength(1, "mile", "meter")).toBe(1609.344);
    expect(convertLength(1, "foot", "meter")).toBe(0.3048);
    expect(convertLength(1, "inch", "centimeter")).toBe(2.54);
    expect(convertLength(12, "inch", "foot")).toBe(1);
    expect(convertLength(10, "centimeter", "inch")).toBe(10 / 2.54);
    expect(agrees(convertLength(1.609344, "kilometer", "mile"), 1)).toBe(true);
  });

  it("scales by a whole-number ratio in one step, as dividing by it by hand would", () => {
    // A kilometer is 1,000 meters exactly, so the conversion is the one division a caller would
    // have written, bit for bit, rather than a multiplication and a division that round twice.
    for (const meters of [12_430, 0.1, 1234.5678, 987_654.321]) {
      expect(convertLength(meters, "meter", "kilometer")).toBe(meters / 1000);
      expect(convertLength(meters, "kilometer", "meter")).toBe(meters * 1000);
      expect(convertLength(meters, "meter", "centimeter")).toBe(meters * 100);
    }
  });

  it("returns the value itself for a unit converted to itself", () => {
    for (const unit of LENGTH_UNITS) {
      expect(convertLength(42.1, unit, unit)).toBe(42.1);
    }
  });

  property.prop([
    fc.constantFrom(...LENGTH_UNITS),
    fc.constantFrom(...LENGTH_UNITS),
    fc.double({ max: 1e9, min: 1e-6, noNaN: true }),
  ])("round-trips between any two units", (from, to, value) => {
    expect(agrees(convertLength(convertLength(value, from, to), to, from), value)).toBe(true);
  });

  it("carries a missing value through as IEEE arithmetic does, rather than refusing it", () => {
    expect(convertLength(Number.NaN, "meter", "foot")).toBeNaN();
    expect(convertLength(Number.POSITIVE_INFINITY, "mile", "meter")).toBe(Number.POSITIVE_INFINITY);
    expect(convertLength(-1, "mile", "foot")).toBe(-5280);
  });
});

describe("convertSpeed", () => {
  it("states 36 km/h as exactly 10 m/s, and back", () => {
    expect(convertSpeed(36, "kilometer-per-hour", "meter-per-second")).toBe(10);
    expect(convertSpeed(10, "meter-per-second", "kilometer-per-hour")).toBe(36);
  });

  it("states a mile per hour through the exact mile", () => {
    expect(convertSpeed(1, "mile-per-hour", "kilometer-per-hour")).toBe(1.609344);
    expect(agrees(convertSpeed(1.609344, "kilometer-per-hour", "mile-per-hour"), 1)).toBe(true);
  });

  it("states a rate as its reciprocal pace in decimal minutes", () => {
    // 4.5 km/h is sixty minutes over 4.5 per kilometer, the same division the pace clock read.
    expect(convertSpeed(4.5, "kilometer-per-hour", "minute-per-kilometer")).toBe(60 / 4.5);
    expect(convertSpeed(4.5, "kilometer-per-hour", "minute-per-mile")).toBe(21.45792);
    expect(
      agrees(convertSpeed(13.333333333333334, "minute-per-kilometer", "kilometer-per-hour"), 4.5),
    ).toBe(true);
    expect(
      agrees(convertSpeed(21.45792, "minute-per-mile", "minute-per-kilometer"), 60 / 4.5),
    ).toBe(true);
  });

  it("follows IEEE arithmetic across the reciprocal: a rate of zero is an infinite pace", () => {
    expect(convertSpeed(0, "kilometer-per-hour", "minute-per-kilometer")).toBe(
      Number.POSITIVE_INFINITY,
    );
    expect(convertSpeed(Number.POSITIVE_INFINITY, "minute-per-mile", "mile-per-hour")).toBe(0);
    expect(convertSpeed(Number.NaN, "kilometer-per-hour", "meter-per-second")).toBeNaN();
  });

  it("returns the value itself for a unit converted to itself", () => {
    for (const unit of SPEED_UNITS) {
      expect(convertSpeed(13.2, unit, unit)).toBe(13.2);
    }
  });

  property.prop([
    fc.constantFrom(...SPEED_UNITS),
    fc.constantFrom(...SPEED_UNITS),
    fc.double({ max: 1e6, min: 1e-3, noNaN: true }),
  ])("round-trips between any two units, reciprocal ones included", (from, to, value) => {
    expect(agrees(convertSpeed(convertSpeed(value, from, to), to, from), value)).toBe(true);
  });
});

describe("convertDuration", () => {
  it("states each unit through the whole milliseconds it holds", () => {
    expect(convertDuration(1, "hour", "second")).toBe(3600);
    expect(convertDuration(1, "day", "millisecond")).toBe(86_400_000);
    expect(convertDuration(90, "second", "minute")).toBe(1.5);
    expect(convertDuration(7170, "second", "hour")).toBe(7170 / 3600);
  });

  property.prop([
    fc.constantFrom(...DURATION_UNITS),
    fc.constantFrom(...DURATION_UNITS),
    fc.double({ max: 1e9, min: 1e-6, noNaN: true }),
  ])("round-trips between any two units", (from, to, value) => {
    expect(agrees(convertDuration(convertDuration(value, from, to), to, from), value)).toBe(true);
  });
});

describe("convertTemperature", () => {
  it("crosses the two scales at minus forty", () => {
    expect(convertTemperature(-40, "celsius", "fahrenheit")).toBe(-40);
    expect(convertTemperature(-40, "fahrenheit", "celsius")).toBe(-40);
  });

  it("states freezing, boiling and body temperature on both scales", () => {
    expect(convertTemperature(0, "celsius", "fahrenheit")).toBe(32);
    expect(convertTemperature(100, "celsius", "fahrenheit")).toBe(212);
    // Nine fifths applied as a multiplication by nine then a division by five, because 1.8 is
    // not exact in binary and `37 * 1.8 + 32` is 98.60000000000001.
    expect(convertTemperature(37, "celsius", "fahrenheit")).toBe(98.6);
    expect(convertTemperature(98.6, "fahrenheit", "celsius")).toBe(37);
  });

  it("returns the value itself for a scale converted to itself", () => {
    for (const unit of TEMPERATURE_UNITS) {
      expect(convertTemperature(21.5, unit, unit)).toBe(21.5);
    }
  });
});

describe("convertSlope", () => {
  it("states a rise over a run as an angle through the arctangent", () => {
    expect(convertSlope(0.1, "ratio", "degrees")).toBeCloseTo(5.7106, 4);
    expect(convertSlope(0.1, "ratio", "degrees")).toBe(5.710593137499643);
    expect(convertSlope(-0.1, "ratio", "degrees")).toBe(-5.710593137499643);
    expect(convertSlope(0, "ratio", "degrees")).toBe(0);
  });

  it("states a hundred percent as forty-five degrees", () => {
    expect(convertSlope(100, "percentage", "degrees")).toBe(45);
    expect(agrees(convertSlope(45, "degrees", "percentage"), 100)).toBe(true);
    expect(agrees(convertSlope(5.710593137499643, "degrees", "ratio"), 0.1)).toBe(true);
    expect(agrees(convertSlope(0.08, "ratio", "percentage"), 8)).toBe(true);
    expect(convertSlope(8, "percentage", "ratio")).toBe(0.08);
  });

  it("returns the value itself for a unit converted to itself", () => {
    for (const unit of SLOPE_UNITS) {
      expect(convertSlope(12.5, unit, unit)).toBe(12.5);
    }
  });

  property.prop([
    fc.constantFrom(...SLOPE_UNITS),
    fc.constantFrom(...SLOPE_UNITS),
    fc.double({ max: 80, min: -80, noNaN: true }),
  ])("round-trips an angle short of vertical between any two units", (from, to, degrees) => {
    const value = convertSlope(degrees, "degrees", from);
    expect(agrees(convertSlope(convertSlope(value, from, to), to, from), value, 1e-9)).toBe(true);
  });

  it("states a grade in percent as the proportion convertProportion states", () => {
    // One hundredth per percent, written once: a grade in percent is its rise over its run as a
    // proportion, so the slope and the proportion cannot come to disagree.
    for (const ratio of [0.08, -0.125, 0.07, 1 / 3]) {
      expect(convertSlope(ratio, "ratio", "percentage")).toBe(
        convertProportion(ratio, "ratio", "percent"),
      );
    }
  });
});

describe("convertDataSize", () => {
  it("states a byte as eight bits, and each prefix as a power of a thousand", () => {
    expect(convertDataSize(1, "byte", "bit")).toBe(8);
    expect(convertDataSize(1, "kilobit", "bit")).toBe(1_000);
    expect(convertDataSize(1, "megabit", "bit")).toBe(1_000_000);
    expect(convertDataSize(1, "kilobyte", "byte")).toBe(1_000);
    expect(convertDataSize(1, "megabyte", "kilobyte")).toBe(1_000);
    expect(convertDataSize(1, "megabyte", "megabit")).toBe(8);
    expect(convertDataSize(1, "kilobyte", "megabit")).toBe(0.008);
  });

  it("states a kibibyte as 1,024 bytes and a mebibyte as 1,024 kibibytes", () => {
    // The binary prefixes a body ceiling is stated in: 25 MiB is 26,214,400 bytes, where 25 MB is
    // 25,000,000, so a ceiling read under the wrong prefix admits or refuses 1,214,400 bytes.
    expect(convertDataSize(25, "mebibyte", "byte")).toBe(26_214_400);
    expect(convertDataSize(1, "kibibyte", "byte")).toBe(1_024);
    expect(convertDataSize(1, "mebibyte", "kibibyte")).toBe(1_024);
    expect(convertDataSize(4, "kibibyte", "bit")).toBe(32_768);
    expect(convertDataSize(1, "megabyte", "mebibyte")).toBe(0.95367431640625);
    expect(convertDataSize(26_214_400, "byte", "mebibyte")).toBe(25);
  });

  it("scales by a whole-number ratio in one step, as dividing by it by hand would", () => {
    // A megabyte is eight megabits exactly, so twenty seconds at 12 Mbps is the one division a
    // caller would have written, bit for bit, rather than a multiplication and a division.
    for (const megabits of [240, 0.1, 1234.5678, 987_654.321]) {
      expect(convertDataSize(megabits, "megabit", "megabyte")).toBe(megabits / 8);
      expect(convertDataSize(megabits, "megabit", "bit")).toBe(megabits * 1_000_000);
      expect(convertDataSize(megabits, "byte", "megabyte")).toBe(megabits / 1_000_000);
    }
  });

  it("returns the value itself for a unit converted to itself", () => {
    for (const unit of DATA_SIZE_UNITS) {
      expect(convertDataSize(42.1, unit, unit)).toBe(42.1);
    }
  });

  property.prop([
    fc.constantFrom(...DATA_SIZE_UNITS),
    fc.constantFrom(...DATA_SIZE_UNITS),
    fc.double({ max: 1e12, min: 1e-6, noNaN: true }),
  ])("round-trips between any two units", (from, to, value) => {
    expect(agrees(convertDataSize(convertDataSize(value, from, to), to, from), value)).toBe(true);
  });

  it("carries a missing value through as IEEE arithmetic does, rather than refusing it", () => {
    expect(convertDataSize(Number.NaN, "megabit", "megabyte")).toBeNaN();
    expect(convertDataSize(Number.POSITIVE_INFINITY, "byte", "bit")).toBe(Number.POSITIVE_INFINITY);
    expect(convertDataSize(-2, "byte", "bit")).toBe(-16);
  });
});

describe("convertProportion", () => {
  it("states a ratio as its percent, and a percent as its ratio", () => {
    expect(convertProportion(0, "ratio", "percent")).toBe(0);
    expect(convertProportion(0.5, "ratio", "percent")).toBe(50);
    expect(convertProportion(1, "ratio", "percent")).toBe(100);
    expect(convertProportion(50, "percent", "ratio")).toBe(0.5);
    expect(convertProportion(100, "percent", "ratio")).toBe(1);
  });

  it("is the one multiplication or division a caller would have written, bit for bit", () => {
    for (const ratio of [0.07, 0.123, 1 / 3, 0.585, 2.5]) {
      expect(convertProportion(ratio, "ratio", "percent")).toBe(ratio * 100);
    }

    for (const percent of [7, 12.3, 33.333, 58.5, 250]) {
      expect(convertProportion(percent, "percent", "ratio")).toBe(percent / 100);
    }
  });

  it("returns the value itself for a unit converted to itself", () => {
    for (const unit of PROPORTION_UNITS) {
      expect(convertProportion(0.42, unit, unit)).toBe(0.42);
    }
  });

  property.prop([
    fc.constantFrom(...PROPORTION_UNITS),
    fc.constantFrom(...PROPORTION_UNITS),
    fc.double({ max: 1e6, min: -1e6, noNaN: true }),
  ])("round-trips between the two units", (from, to, value) => {
    expect(agrees(convertProportion(convertProportion(value, from, to), to, from), value)).toBe(
      true,
    );
  });

  it("carries a missing value through as IEEE arithmetic does, rather than refusing it", () => {
    expect(convertProportion(Number.NaN, "ratio", "percent")).toBeNaN();
    expect(convertProportion(Number.NEGATIVE_INFINITY, "percent", "ratio")).toBe(
      Number.NEGATIVE_INFINITY,
    );
  });
});

describe("an unknown unit", () => {
  it("throws MountayaElementsError naming the function, the parameter, the value and the units", () => {
    // An abbreviation such as "kmh" is not an ECMA-402 id, so a JavaScript caller passing one
    // learns which ids exist here, instead of reading a NaN three screens away.
    const call = () => convertSpeed(1, "kilometer-per-hour", untyped<SpeedUnit>("kmh"));

    expect(call).toThrow(MountayaElementsError);
    expect(call).toThrow(
      'convertSpeed: "to" is "kmh"; use one of "kilometer-per-hour", "meter-per-second", ' +
        '"mile-per-hour", "minute-per-kilometer", "minute-per-mile".',
    );
  });

  it("is refused on either side, by every conversion", () => {
    expect(() => convertLength(1, untyped<LengthUnit>("furlong"), "meter")).toThrow(
      /^convertLength: "from" is "furlong"; use one of /,
    );
    expect(() => convertDuration(1, "second", untyped<DurationUnit>("week"))).toThrow(
      /^convertDuration: "to" is "week"; use one of /,
    );
    expect(() => convertTemperature(1, untyped<UnitTemperature>("kelvin"), "celsius")).toThrow(
      /^convertTemperature: "from" is "kelvin"; use one of "celsius", "fahrenheit"\.$/,
    );
    expect(() => convertSlope(1, "degrees", untyped<SlopeUnit>("percent"))).toThrow(
      /^convertSlope: "to" is "percent"; use one of "degrees", "percentage", "ratio"\.$/,
    );
    // A unit the home states no factor for is refused however real it is, and the units it does
    // state are listed with the two binary ones among them.
    expect(() => convertDataSize(1, "byte", untyped<DataSizeUnit>("gigabyte"))).toThrow(
      'convertDataSize: "to" is "gigabyte"; use one of "bit", "byte", "kibibyte", "kilobit", ' +
        '"kilobyte", "mebibyte", "megabit", "megabyte".',
    );
    expect(() => convertProportion(1, untyped<ProportionUnit>("percentage"), "ratio")).toThrow(
      /^convertProportion: "from" is "percentage"; use one of "percent", "ratio"\.$/,
    );
  });

  it("is stated by its kind when it is not a string, with the article the kind takes", () => {
    expect(() => convertLength(1, untyped<LengthUnit>({}), "meter")).toThrow(
      /^convertLength: "from" is an object; use one of /,
    );
    expect(() => convertLength(1, "meter", untyped<LengthUnit>(["foot"]))).toThrow(
      /^convertLength: "to" is an array; use one of /,
    );
    expect(() =>
      convertDuration(
        1,
        untyped<DurationUnit>(() => "second"),
        "minute",
      ),
    ).toThrow(/^convertDuration: "from" is a function; use one of /);
    expect(() => convertSpeed(1, untyped<SpeedUnit>(undefined), "meter-per-second")).toThrow(
      /^convertSpeed: "from" is undefined; use one of /,
    );
    expect(() => convertSlope(1, "ratio", untyped<SlopeUnit>(null))).toThrow(
      /^convertSlope: "to" is null; use one of /,
    );
    expect(() => convertTemperature(1, untyped<UnitTemperature>(32), "celsius")).toThrow(
      /^convertTemperature: "from" is 32; use one of /,
    );
  });

  it("is refused even when it names a property every object inherits", () => {
    expect(() => convertLength(1, untyped<LengthUnit>("constructor"), "meter")).toThrow(
      MountayaElementsError,
    );
    expect(() => convertSpeed(1, untyped<SpeedUnit>("toString"), "meter-per-second")).toThrow(
      MountayaElementsError,
    );
  });
});

describe("the unit ids", () => {
  it("are ECMA-402 identifiers, so a converted value formats under the id it converted to", () => {
    const binary: readonly DataSizeUnit[] = BINARY_DATA_SIZE_UNITS;

    // A proportion's ratio is the bare number, as a slope's is, so only its percent is an id.
    for (const unit of [
      ...LENGTH_UNITS,
      ...SPEED_UNITS,
      ...DURATION_UNITS,
      ...DATA_SIZE_UNITS.filter((unit) => !binary.includes(unit)),
      "percent",
    ] as const) {
      expect(
        () => new Intl.NumberFormat("en", { style: "unit", unit }),
        `${unit} is not a unit Intl.NumberFormat accepts`,
      ).not.toThrow();
    }
  });

  it("are the IEC names for the binary data units, which Intl formats under no id", () => {
    // The docblock on DataSizeUnit says so, and a reader who formats a size in one learns it
    // from a RangeError. A runtime whose unit list gains either fails here, and the docblock
    // is the sentence to correct.
    for (const unit of BINARY_DATA_SIZE_UNITS) {
      expect(() => new Intl.NumberFormat("en", { style: "unit", unit })).toThrow(RangeError);
    }
  });
});

describe("isPaceUnit", () => {
  it("picks out the two units stated as time per distance", () => {
    expect(SPEED_UNITS.filter((unit) => isPaceUnit(unit))).toEqual([
      "minute-per-kilometer",
      "minute-per-mile",
    ]);
  });
});
