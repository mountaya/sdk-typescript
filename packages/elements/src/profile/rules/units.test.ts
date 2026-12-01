import { fc, test as property } from "@fast-check/vitest";
import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { UnitLength, UnitPace, UnitSlope } from "@mountaya/client";

import { convertSpeed, type SpeedUnit } from "../../units/rules/conversions.js";
import * as profileEntry from "../index.js";
import {
  defaultUnits,
  displayToKilometersPerHour,
  distanceUnitFor,
  elevationUnitFor,
  formatDistance,
  formatDuration,
  formatElevation,
  formatHumidity,
  formatNavDistance,
  formatNumber,
  formatPaceClock,
  formatProportion,
  formatSlope,
  formatSnowDepth,
  formatSnowfall,
  formatSpeed,
  formatTemperature,
  kilometersPerHourToDisplay,
  type MeasurementFormatOptions,
  paceClockNumberToMinutes,
  paceMinutesToClockNumber,
  parseAscentToMeters,
  parseDistanceToMeters,
  parsePaceClock,
  parseSpeedToKmh,
  splitDuration,
  type UnitFormatOptions,
} from "./units.js";

const metric: UnitFormatOptions = {
  language: "en",
  length: "metric",
  pace: "per-time",
  slope: "degrees",
  temperature: "celsius",
};
const imperial: UnitFormatOptions = {
  language: "en",
  length: "imperial",
  pace: "per-time",
  slope: "percentage",
  temperature: "celsius",
};
/** The same two readers, asking for the reciprocal form instead of a speed. */
const metricPace: UnitFormatOptions = { ...metric, pace: "per-distance" };
const imperialPace: UnitFormatOptions = { ...imperial, pace: "per-distance" };

/**
 * Intl separates a number from its unit with a narrow no-break space (U+202F) or a regular
 * no-break one depending on the unit; normalizing every Unicode space to an ASCII one lets
 * the assertions below read literally.
 */
const normalize = (value: string): string => value.replaceAll(/\s/gu, " ");

describe("UnitFormatOptions", () => {
  it("spells its unit options the way the contract does", () => {
    // The doc comment promises an application can pass its stored preference straight in.
    // Nothing else checks that promise: a union that drifts from the contract still
    // compiles here, and `formatSlope` answers a contract value by falling through to its
    // degrees branch: an angle where a grade was asked for, which looks like a plausible
    // number rather than like a bug.
    //
    // Assignability in this direction is what matters: every value the API can hold
    // must be one this package accepts.
    expectTypeOf<UnitSlope>().toExtend<UnitFormatOptions["slope"]>();
    expectTypeOf<UnitLength>().toExtend<UnitFormatOptions["length"]>();
    expectTypeOf<UnitPace>().toExtend<UnitFormatOptions["pace"]>();
  });
});

describe("defaultUnits", () => {
  it("is metric, in English, with grades in degrees, a rate per hour and Celsius", () => {
    // The one default every element and the studio fall back to. A second copy elsewhere is how
    // a chart in kilometers ends up beside a speed control in miles.
    expect(defaultUnits).toEqual({
      language: "en",
      length: "metric",
      pace: "per-time",
      slope: "degrees",
      temperature: "celsius",
    });
    expectTypeOf(defaultUnits).toEqualTypeOf<UnitFormatOptions>();
  });

  it("is the reading a formatter states with it", () => {
    expect(formatDistance(12_430, defaultUnits)).toBe("12.4 km");
    expect(formatSlope(12, defaultUnits)).toBe("12°");
    expect(formatSpeed(12.43, defaultUnits)).toBe("12.4 km/h");
  });
});

describe("formatDistance", () => {
  it("states kilometers or miles, to one decimal", () => {
    expect(formatDistance(12_430, metric)).toBe("12.4 km");
    expect(formatDistance(12_430, imperial)).toBe("7.7 mi");
  });

  it("localizes the separator and the unit together", () => {
    // The reason no "km" key lives in the strings contract: Intl already knows this in
    // every locale, and a hand-translated copy would be wrong first where nobody looks.
    expect(formatDistance(12_430, { ...metric, language: "fr" })).toContain("12,4");
  });
});

describe("formatElevation", () => {
  it("states meters or feet, whole", () => {
    expect(formatElevation(1400, metric)).toBe("1,400 m");
    expect(formatElevation(1400, imperial)).toBe("4,593 ft");
  });
});

describe("the preferences a formatter takes", () => {
  it("is only the members it reads", () => {
    // A caller formatting an elevation states a language and a length, and nothing it does not use.
    expect(formatElevation(1200, { language: "fr", length: "metric" })).toBe("1\u202f200\u202fm");
    expect(formatDistance(12_430, { language: "en", length: "imperial" })).toBe("7.7 mi");
    expect(formatNavDistance(300, { language: "en", length: "metric" })).toBe("300 m");
    expect(formatSnowfall(12, { language: "en", length: "metric" })).toBe("12 cm");
    expect(formatSnowDepth(0.5, { language: "en", length: "metric" })).toBe("50 cm");
    expect(formatSlope(10, { language: "en", slope: "percentage" })).not.toBe("");
    expect(formatSpeed(12, { language: "en", length: "metric", pace: "per-time" })).toBe("12 km/h");
    expect(formatTemperature(20, { language: "en", temperature: "celsius" })).toBe("20°C");
    expect(formatNumber(1200, { language: "en" })).toBe("1,200");
    expect(formatHumidity(54, { language: "en" })).toBe("54%");
    expect(formatProportion(0.54, { language: "en" })).toBe("54%");
  });
});

describe("formatSlope", () => {
  it("states an angle when the reader asked for degrees", () => {
    expect(formatSlope(12, metric)).toBe("12°");
  });

  it("converts through the tangent when the reader asked for percent", () => {
    // The conversion people get wrong in both directions: 45° is 100%, not 45%.
    expect(formatSlope(45, imperial)).toBe("100%");
    expect(formatSlope(0, imperial)).toBe("0%");
  });

  it("reads the SDK's own vocabulary, which is `percentage` and not `percent`", () => {
    // A near-miss here does not fail: it silently falls through to degrees, and every
    // slope in the product is stated in the wrong unit with no error anywhere.
    expect(formatSlope(45, { ...metric, slope: "percentage" })).toBe("100%");
  });

  it("keeps the sign, so a descent does not read like a climb", () => {
    expect(formatSlope(-12, metric)).toBe("-12°");
    expect(formatSlope(-45, imperial)).toBe("-100%");
  });
});

describe("formatSpeed", () => {
  it("states km/h or miles per hour, to one decimal", () => {
    expect(formatSpeed(12.43, metric)).toBe("12.4 km/h");
    expect(formatSpeed(100, imperial)).toBe("62.1 mph");
  });

  it("converts through the one published conversion", () => {
    // A speed of exactly one mile per hour, stated in km/h, must come back as exactly that,
    // which pins the factor and the direction of the conversion at once.
    expect(formatSpeed(convertSpeed(1, "mile-per-hour", "kilometer-per-hour"), imperial)).toBe(
      "1 mph",
    );
  });

  it("localizes the separator and the unit together", () => {
    expect(formatSpeed(12.43, { ...metric, language: "fr" })).toContain("12,4");
  });

  it("states the reciprocal as mm:ss when the reader asked for a pace", () => {
    // 4.5 km/h is 60/4.5 = 13.333… minutes per kilometer, and 13:20 is what a runner reads.
    // The same rate per mile is that figure through the mile factor: 21.46… minutes.
    expect(normalize(formatSpeed(4.5, metricPace))).toBe("13:20 min/km");
    expect(normalize(formatSpeed(4.5, imperialPace))).toBe("21:27 min/mi");
  });

  it("carries a remainder that rounds to a full minute into the minutes", () => {
    // 60/4.28572 is 13.99997… minutes, 839.998 seconds. Rounding the parts separately
    // prints "13:60"; rounding the total first carries it, which is the whole reason the
    // clock is built from a second count rather than from a floor and a remainder.
    expect(normalize(formatSpeed(60 / 13.99999, metricPace))).toBe("14:00 min/km");
  });

  it("localizes the pace unit without localizing the clock", () => {
    // The suffix comes from Intl on this arm too, so a locale that spaces or abbreviates
    // the unit differently gets its own answer; the mm:ss digits are the form's own.
    expect(normalize(formatSpeed(4.5, { ...metricPace, language: "fr" }))).toBe("13:20 min/km");
    expect(normalize(formatSpeed(4.5, { ...metricPace, language: "de" }))).toBe("13:20 Min./km");
  });

  it("drops the unit for a caller that states it itself", () => {
    expect(formatSpeed(4.5, metricPace, { withUnit: false })).toBe("13:20");
  });

  it("states nothing for a rate with no reciprocal", () => {
    // A rate of zero or less has no pace, and neither does an absent one. The per-time arm
    // still captions a zero, which is why this cannot be folded into the shared case below.
    for (const absent of [null, undefined, Number.NaN, 0, -4.5]) {
      expect(formatSpeed(absent, metricPace)).toBe("");
      expect(formatSpeed(absent, imperialPace)).toBe("");
    }
  });
});

describe("formatPaceClock", () => {
  it("states decimal minutes as mm:ss", () => {
    expect(formatPaceClock(13 + 20 / 60)).toBe("13:20");
    expect(formatPaceClock(4 + 5 / 60)).toBe("4:05");
  });

  it("carries a 60-second remainder rather than printing it", () => {
    expect(formatPaceClock(13.99999)).toBe("14:00");
  });

  it("does not cap the minutes at an hour", () => {
    // A 1 km/h rate is sixty minutes per kilometer, and "60:00" reads better on a pace
    // than an hours field nobody expects there.
    expect(formatPaceClock(60)).toBe("60:00");
  });

  it("states nothing for a value that is not a pace", () => {
    for (const absent of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 0, -3]) {
      expect(formatPaceClock(absent)).toBe("");
    }
  });
});

describe("parsePaceClock", () => {
  it("reads mm:ss and m:ss back into decimal minutes", () => {
    expect(parsePaceClock("13:20")).toBeCloseTo(13 + 20 / 60, 9);
    expect(parsePaceClock("4:05")).toBeCloseTo(4 + 5 / 60, 9);
    expect(parsePaceClock("  13:20  ")).toBeCloseTo(13 + 20 / 60, 9);
  });

  it("reads a bare number of minutes, in either decimal notation", () => {
    expect(parsePaceClock("13")).toBe(13);
    expect(parsePaceClock("13.5")).toBe(13.5);
    expect(parsePaceClock("13,5")).toBe(13.5);
  });

  it("rejects anything it cannot read as a pace", () => {
    // A one-digit second is ambiguous between 5 and 50; sixty seconds is not a second
    // count; an hours field is not a pace; and zero has no reciprocal. Null rather than a
    // fallback, because every one of these would otherwise become a DIFFERENT legal pace.
    for (const rejected of ["13:5", "13:60", "1:02:03", "", "   ", "abc", "-3", "0", "0:00"]) {
      expect(parsePaceClock(rejected)).toBeNull();
    }
  });

  it("round-trips the clock form exactly", () => {
    for (const clock of ["4:05", "13:20", "21:27", "60:00"]) {
      expect(formatPaceClock(parsePaceClock(clock))).toBe(clock);
    }
  });
});

/** A pace in decimal minutes, from a hundredth of a second to a week per unit of distance. */
const paceMinutes = fc.double({ max: 10_080, min: 1 / 6000, noNaN: true });

/** The pace a clock states for `minutes`: the nearest whole second, in decimal minutes. */
const toTheSecond = (minutes: number): number => Math.round(minutes * 60) / 60;

describe("the pace round trip", () => {
  property.prop([paceMinutes])(
    "reads a stated clock back as the pace to the nearest second",
    (minutes) => {
      const clock = formatPaceClock(minutes);
      fc.pre(clock !== "");

      expect(clock).toMatch(/^\d+:[0-5]\d$/u);
      expect(parsePaceClock(clock)).toBeCloseTo(toTheSecond(minutes), 9);
    },
  );

  property.prop([paceMinutes])(
    "states nothing for a pace that rounds to no second, rather than a clock no parser reads",
    (minutes) => {
      // `0:00` is a pace of no time at all, which `parsePaceClock` refuses: a formatter that
      // printed it would hand a rate control a value its own parser cannot take back.
      expect(formatPaceClock(minutes) === "").toBe(Math.round(minutes * 60) === 0);
      expect(paceMinutesToClockNumber(minutes) === null).toBe(Math.round(minutes * 60) === 0);
    },
  );

  property.prop([paceMinutes])(
    "decodes the clock number it encoded, to the nearest second",
    (minutes) => {
      const encoded = paceMinutesToClockNumber(minutes);
      fc.pre(encoded !== null);

      expect(paceClockNumberToMinutes(encoded)).toBeCloseTo(toTheSecond(minutes), 9);
    },
  );

  property.prop([paceMinutes])(
    "encodes the number whose two decimals are the clock's seconds",
    (minutes) => {
      const encoded = paceMinutesToClockNumber(minutes);
      fc.pre(encoded !== null);

      // What makes one number input serve both arms: the encoded value printed to two
      // decimals with a colon for its separator IS the clock.
      expect((encoded ?? 0).toFixed(2).replace(".", ":")).toBe(formatPaceClock(minutes));
    },
  );

  property.prop([
    fc.double({ max: 400, min: 0.05, noNaN: true }),
    fc.constantFrom<SpeedUnit>(
      "kilometer-per-hour",
      "mile-per-hour",
      "minute-per-kilometer",
      "minute-per-mile",
    ),
  ])("carries a rate out to a reader's unit and back to the wire's", (kmh, unit) => {
    const back = displayToKilometersPerHour(kilometersPerHourToDisplay(kmh, unit), unit);

    expect(back).not.toBeNull();
    expect(Math.abs((back ?? 0) - kmh)).toBeLessThanOrEqual(kmh * 1e-12);
  });

  property.prop([
    fc.double({ max: 400, min: 0.05, noNaN: true }),
    fc.constantFrom<UnitFormatOptions>(metricPace, imperialPace),
  ])(
    "parses the pace formatSpeed stated back to the rate, to the second it showed",
    (kmh, units) => {
      const clock = formatSpeed(kmh, units, { withUnit: false });
      fc.pre(clock !== "");

      const minutes = parsePaceClock(clock);
      const unit = units.length === "imperial" ? "minute-per-mile" : "minute-per-kilometer";

      expect(minutes).not.toBeNull();
      expect(minutes).toBeCloseTo(toTheSecond(kilometersPerHourToDisplay(kmh, unit) ?? 0), 9);
      expect(parseSpeedToKmh(minutes ?? 0, units.length, units.pace)).toBeCloseTo(
        displayToKilometersPerHour(toTheSecond(kilometersPerHourToDisplay(kmh, unit) ?? 0), unit) ??
          0,
        9,
      );
    },
  );
});

describe("the pace clock number", () => {
  it("encodes decimal minutes as minutes, a point and the seconds", () => {
    expect(paceMinutesToClockNumber(13 + 20 / 60)).toBe(13.2);
    expect(paceMinutesToClockNumber(4 + 5 / 60)).toBe(4.05);
    expect(paceMinutesToClockNumber(60)).toBe(60);
  });

  it("carries a remainder that rounds to sixty seconds into the minutes", () => {
    expect(paceMinutesToClockNumber(13.99999)).toBe(14);
  });

  it("decodes the two decimals as seconds, not as a fraction of a minute", () => {
    expect(paceClockNumberToMinutes(13.2)).toBeCloseTo(13 + 20 / 60, 9);
    expect(paceClockNumberToMinutes(4.05)).toBeCloseTo(4 + 5 / 60, 9);
  });

  it("carries seconds above fifty-nine into the minutes, as a stepper hands them over", () => {
    // `13:55` stepped up by five seconds arrives as 13.60, which is fourteen minutes flat.
    expect(paceClockNumberToMinutes(13.6)).toBeCloseTo(14, 9);
    expect(paceClockNumberToMinutes(13.95)).toBeCloseTo(13 + 95 / 60, 9);
  });

  it("has no reading for a value that is not a pace", () => {
    for (const absent of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, 0, -3]) {
      expect(paceMinutesToClockNumber(absent)).toBeNull();
      expect(paceClockNumberToMinutes(absent)).toBeNull();
    }
  });

  property.prop([fc.integer({ max: 10_000, min: 0 }), fc.integer({ max: 99, min: 0 })])(
    "decodes every two-digit second count a number input can hold",
    (minutes, seconds) => {
      fc.pre(minutes + seconds > 0);

      expect(paceClockNumberToMinutes(minutes + seconds / 100)).toBeCloseTo(
        minutes + seconds / 60,
        9,
      );
    },
  );
});

describe("the display converters", () => {
  it("invert each other exactly on all four units", () => {
    // The wire is km/h on every one of them, so a rate converted out to the reader's unit
    // and back is the rate the wire carried. The reciprocal units are their own inverse
    // and so are the most likely to be written once and read the other way round.
    for (const unit of [
      "kilometer-per-hour",
      "mile-per-hour",
      "minute-per-kilometer",
      "minute-per-mile",
    ] as const satisfies readonly SpeedUnit[]) {
      const display = kilometersPerHourToDisplay(12.5, unit);
      expect(display).not.toBeNull();
      expect(displayToKilometersPerHour(display, unit)).toBeCloseTo(12.5, 9);
    }
  });

  it("states the reciprocal in decimal minutes, not as a clock", () => {
    // The arithmetic half and the display half are deliberately apart: rounding here
    // would cost the round-trip its exactness.
    expect(kilometersPerHourToDisplay(4.5, "minute-per-kilometer")).toBeCloseTo(60 / 4.5, 9);
    expect(kilometersPerHourToDisplay(4.5, "minute-per-mile")).toBeCloseTo(21.45792, 9);
  });

  it("has no reading at or below zero on the reciprocal units", () => {
    // The display edge, where `convertSpeed` answers the infinity IEEE division produces.
    for (const unit of ["minute-per-kilometer", "minute-per-mile"] as const) {
      for (const absent of [0, -4.5, Number.NaN, Number.POSITIVE_INFINITY]) {
        expect(kilometersPerHourToDisplay(absent, unit)).toBeNull();
        expect(displayToKilometersPerHour(absent, unit)).toBeNull();
      }
    }
  });

  it("passes a null through, on every unit", () => {
    for (const unit of [
      "kilometer-per-hour",
      "mile-per-hour",
      "minute-per-kilometer",
      "minute-per-mile",
    ] as const) {
      expect(kilometersPerHourToDisplay(null, unit)).toBeNull();
      expect(displayToKilometersPerHour(null, unit)).toBeNull();
    }
  });
});

describe("distanceUnitFor and elevationUnitFor", () => {
  it("resolve the unit each measurement system reads a length in", () => {
    expect(distanceUnitFor("metric")).toBe("kilometer");
    expect(distanceUnitFor("imperial")).toBe("mile");
    expect(elevationUnitFor("metric")).toBe("meter");
    expect(elevationUnitFor("imperial")).toBe("foot");
  });

  it("are the units the formatters state a length in and the parsers read one back from", () => {
    // One choice, made once: a length typed in the unit a reader was shown converts back to
    // the meters it was formatted from.
    expect(formatDistance(1609.344, imperial)).toBe("1 mi");
    expect(parseDistanceToMeters(1, "imperial")).toBe(1609.344);
    expect(formatElevation(426.72, imperial)).toBe("1,400 ft");
    expect(parseAscentToMeters(1400, "imperial")).toBe(426.72);
  });
});

describe("parseSpeedToKmh", () => {
  it("inverts what formatSpeed rendered, on all four combinations", () => {
    // Format and re-parse over the product of the two preferences. The pace arms go
    // through parsePaceClock, which is the path the rate control actually takes, so this
    // is the round-trip a reader performs by reading a value off the screen and typing it
    // back.
    //
    // The assertion is that the value RE-RENDERS identically, not that it returns the
    // original float. It cannot return the float: a speed is shown to one decimal and a
    // pace to the second, so both displays discard precision before the reader ever sees
    // them. Asserting closeness to the original would only measure how coarse the display
    // is; asserting the display is stable measures the thing that would actually break:
    // a control that shifts a value every time it is opened and saved.
    for (const options of [metric, imperial, metricPace, imperialPace]) {
      const rendered = formatSpeed(4.5, options, { withUnit: false });
      const typed =
        options.pace === "per-distance"
          ? parsePaceClock(rendered)
          : Number(rendered.replace(",", "."));

      expect(typed).not.toBeNull();

      const parsed = parseSpeedToKmh(typed as number, options.length, options.pace);
      expect(parsed).not.toBeNull();
      expect(formatSpeed(parsed, options, { withUnit: false })).toBe(rendered);
    }
  });

  it("returns the wire value exactly for a rate the display did not round", () => {
    // 4.5 km/h and 13:20 per kilometer are the same rate to the second, so this pair
    // pins the arithmetic rather than the display's tolerance.
    expect(parseSpeedToKmh(4.5, "metric", "per-time")).toBe(4.5);
    expect(parseSpeedToKmh(13 + 20 / 60, "metric", "per-distance")).toBeCloseTo(4.5, 9);
  });
});

describe("a missing metric", () => {
  it("formats as an empty string rather than NaN, in every formatter", () => {
    for (const absent of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatDistance(absent, metric)).toBe("");
      expect(formatElevation(absent, metric)).toBe("");
      expect(formatNumber(absent, metric)).toBe("");
      expect(formatSlope(absent, metric)).toBe("");
      expect(formatSpeed(absent, metric)).toBe("");
    }
  });
});

describe("MeasurementFormatOptions", () => {
  it("drops the unit for a caller that states it once, or states its own", () => {
    // The axis case: six ticks share one unit, so five of them are bare. The value has to
    // round identically either way: a bare `12` beside a suffixed `12 km` is one scale.
    expect(formatDistance(12_430, metric, { maximumFractionDigits: 0 })).toBe("12 km");
    expect(formatDistance(12_430, metric, { maximumFractionDigits: 0, withUnit: false })).toBe(
      "12",
    );

    expect(formatElevation(1_842, metric, { withUnit: false })).toBe("1,842");
    expect(formatSpeed(14.26, metric, { withUnit: false })).toBe("14.3");
  });

  it("drops the degree sign too", () => {
    // The degree sign is a unit's pattern like a percentage's, so the opt-out drops it alike. A
    // branch that ignored it would render a suffix the caller asked not to have, in exactly one
    // of two slope modes.
    expect(formatSlope(8, metric)).toBe("8°");
    expect(formatSlope(8, metric, { withUnit: false })).toBe("8");
    expect(formatSlope(8, imperial, { withUnit: false })).toBe("14");
  });

  it("states a positive sign on request, so a climb and a loss read as a pair", () => {
    // `+595 m` beside `-34 m`. Without the sign the second reads as a second climb, which is
    // the whole reason this member exists.
    expect(formatElevation(595, metric, { signDisplay: "always" })).toBe("+595 m");
    expect(formatElevation(-34, metric, { signDisplay: "always" })).toBe("-34 m");
    expect(formatDistance(9_600, metric, { signDisplay: "always" })).toBe("+9.6 km");
    expect(formatSlope(8, metric, { signDisplay: "always" })).toBe("+8°");
    expect(formatSlope(8, imperial, { signDisplay: "always" })).toBe("+14%");
  });

  it("keeps a signed reading and an unsigned one on separate memoized formatters", () => {
    // The cache key has to carry `signDisplay`, not just the options handed to Intl. A key
    // that could not tell them apart would answer the second caller with the first's
    // formatter, and the symptom is a sign that appears or vanishes depending on which
    // surface rendered first, which reproduces in no test that calls one of them alone.
    expect(formatElevation(595, metric)).toBe("595 m");
    expect(formatElevation(595, metric, { signDisplay: "always" })).toBe("+595 m");
    expect(formatElevation(595, metric)).toBe("595 m");
  });

  it("leaves the sign off by default, so nothing already rendered moves", () => {
    expect(formatElevation(595, metric, { signDisplay: "auto" })).toBe("595 m");
    expect(formatElevation(595, metric)).toBe("595 m");
  });

  it("leaves every reading default in place when it is omitted", () => {
    // The overrides are opt-in. A default that moved would move every readout in every
    // consuming surface at once, which is the reason this is asserted rather than assumed.
    expect(formatDistance(12_430, metric, {})).toBe(formatDistance(12_430, metric));
    expect(formatElevation(1_842, metric, {})).toBe(formatElevation(1_842, metric));
    expect(formatSlope(8, metric, {})).toBe(formatSlope(8, metric));
    expect(formatSpeed(14.26, metric, {})).toBe(formatSpeed(14.26, metric));
  });
});

describe("a language Intl refuses", () => {
  it("formats as the tag it spells, or in the default's language, and never throws", () => {
    // The module's promise for every other preference: one outside what it knows reads as a
    // member it does know, so a readout renders.
    expect(formatDistance(12_430, { ...metric, language: "fr_CA" })).toBe(
      formatDistance(12_430, { ...metric, language: "fr-CA" }),
    );
    expect(formatDistance(12_430, { ...metric, language: "" })).toBe("12.4 km");
    expect(formatSlope(12, { ...metric, language: "not a tag" })).toBe("12°");
    expect(formatDuration(9320, { language: "fr_FR" })).toBe(
      formatDuration(9320, { language: "fr-FR" }),
    );
    expect(formatTemperature(4, { ...metric, language: "" })).toBe("4°C");
  });

  it("falls back to the language defaultUnits holds", () => {
    expect(formatProportion(0.54, { ...metric, language: "" })).toBe(
      formatProportion(0.54, defaultUnits),
    );
  });
});

describe("a value that rounds to zero", () => {
  const percentage: UnitFormatOptions = { ...metric, slope: "percentage" };

  it("is stated without a sign, whichever side of zero it rounded from", () => {
    // A slope of a third of a degree downhill is level ground to the whole degree it is
    // stated to. `-0°` reads as a descent that is not there.
    expect(formatSlope(-0.3, metric)).toBe("0°");
    expect(formatSlope(-0.2, percentage)).toBe("0%");
    expect(formatElevation(-0.4, metric)).toBe("0 m");
    expect(formatDistance(-40, metric)).toBe("0 km");
    expect(formatSpeed(-0.04, metric)).toBe("0 km/h");
    expect(formatNumber(-0.4, metric, 0)).toBe("0");
    expect(formatTemperature(-0.4, metric)).toBe("0°C");
    expect(formatTemperature(-17.9, { ...metric, temperature: "fahrenheit" })).toBe("0°F");
    expect(formatHumidity(-0.4, metric)).toBe("0%");
    expect(formatProportion(-0.004, metric)).toBe("0%");
    expect(formatSnowfall(-0.4, metric)).toBe("0 cm");
    expect(formatSnowDepth(-0.004, metric)).toBe("0 cm");
    expect(formatNavDistance(-0.4, metric)).toBe("0 m");
  });

  it("writes a bare number to three fraction digits where the caller states none", () => {
    // ECMA-402's own default for a number, which every SDK writes a number to where nothing says
    // otherwise: 1.23456 is 1.235, never 1.
    expect(formatNumber(1.234_56, metric)).toBe("1.235");
    expect(formatNumber(2.5, { language: "fr" })).toBe("2,5");
    expect(formatNumber(1.234_56, metric, 0)).toBe("1");
  });

  it("keeps the sign of a value that is still negative once rounded", () => {
    expect(formatSlope(-0.6, metric)).toBe("-1°");
    expect(formatElevation(-0.6, metric)).toBe("-1 m");
    expect(formatDistance(-60, metric)).toBe("-0.1 km");
    expect(formatTemperature(-0.6, metric)).toBe("-1°C");
    expect(formatNumber(-0.04, metric, 1)).toBe("0");
    expect(formatNumber(-0.06, metric, 1)).toBe("-0.1");
  });

  it("takes no sign where a caller asked for one on every figure", () => {
    // A section's climb and its loss read as a pair with their signs. A climb that rounds to
    // nothing is neither: `+0 m` and `-0 m` both state a direction the figure does not have.
    expect(formatElevation(0.4, metric, { signDisplay: "always" })).toBe("0 m");
    expect(formatElevation(-0.4, metric, { signDisplay: "always" })).toBe("0 m");
    expect(formatElevation(0, metric, { signDisplay: "always" })).toBe("0 m");
    expect(formatSlope(-0.3, metric, { signDisplay: "always" })).toBe("0°");
    expect(formatElevation(0.6, metric, { signDisplay: "always" })).toBe("+1 m");
  });
});

describe("formatNumber", () => {
  it("states a bare localized number for a caption carrying its own notation", () => {
    // The climb badge reads `HC · 9.4%`: the roadbook form, not a localized percentage.
    expect(formatNumber(9.42, metric, 1)).toBe("9.4");
    expect(formatNumber(9.42, { ...metric, language: "fr" }, 1)).toBe("9,4");
    expect(formatNumber(1_842.6, metric, 0)).toBe("1,843");
  });

  it("rounds as the measurements beside it do", () => {
    // Half away from zero on the decimal value, as a measurement's figure, so a caption cannot
    // disagree with the panel it sits under by one digit.
    expect(formatNumber(12.43, { ...metric, language: "de" }, 1)).toBe(
      formatDistance(12_430, { ...metric, language: "de" }, { withUnit: false }),
    );
    expect(formatNumber(0.85, { ...metric, language: "en" }, 1)).toBe(
      formatDistance(850, metric, { withUnit: false }),
    );
  });
});

describe("formatProportion", () => {
  it("states a ratio as a whole percent, with the sign where the language writes it", () => {
    // Read without normalizing the space, because where the sign sits IS the assertion:
    // English sets it against the figure, French and German put a no-break space before it,
    // and Turkish writes the sign first. Which no-break space is the runtime's locale data to
    // say, regular or narrow, so either reads as right and a breaking one does not.
    expect(formatProportion(0.54, metric)).toBe("54%");
    expect(formatProportion(0.54, { ...metric, language: "fr" })).toMatch(/^54[\u00a0\u202f]%$/u);
    expect(formatProportion(0.54, { ...metric, language: "de" })).toMatch(/^54[\u00a0\u202f]%$/u);
    expect(formatProportion(0.54, { ...metric, language: "tr" })).toBe("%54");
  });

  it("takes the ratio as it is and rounds the percent to a whole number", () => {
    expect(formatProportion(0, metric)).toBe("0%");
    expect(formatProportion(1, metric)).toBe("100%");
    expect(formatProportion(0.585, metric)).toBe("59%");
    expect(formatProportion(0.004, metric)).toBe("0%");
    // The caller owns the range: a ratio past the whole reads as the percent it is.
    expect(formatProportion(1.5, metric)).toBe("150%");
  });

  it("states the percent to the decimals a caller asks for, with trailing zeros dropped", () => {
    // A roadbook grade carries one decimal where a progress readout carries none.
    const oneDecimal = { maximumFractionDigits: 1 };
    expect(formatProportion(0.074, metric, oneDecimal)).toBe("7.4%");
    expect(formatProportion(0.09, metric, oneDecimal)).toBe("9%");
    expect(formatProportion(0.074, { ...metric, language: "fr" }, oneDecimal)).toMatch(
      /^7,4[\u00a0\u202f]%$/u,
    );
    expect(formatProportion(0.074, { ...metric, language: "tr" }, oneDecimal)).toBe("%7,4");
    // A figure that rounds to zero at those decimals keeps no sign.
    expect(formatProportion(-0.0004, metric, oneDecimal)).toBe("0%");
    expect(formatProportion(-0.074, metric, oneDecimal)).toBe("-7.4%");
  });

  it("takes the format object its siblings take, and reads every member of it", () => {
    // One shape for every formatter: a caller that forwards a format to a distance forwards the
    // same one to a proportion.
    const format: MeasurementFormatOptions = { maximumFractionDigits: 1, signDisplay: "always" };

    expect(formatProportion(0.074, metric, format)).toBe("+7.4%");
    expect(formatProportion(-0.074, metric, format)).toBe("-7.4%");
    // A figure that rounds to zero has no direction to state.
    expect(formatProportion(0.0004, metric, format)).toBe("0%");
    // The bare figure of the percent, for a caller that states the sign itself.
    expect(formatProportion(0.074, metric, { maximumFractionDigits: 1, withUnit: false })).toBe(
      "7.4",
    );
    expect(formatProportion(0.54, { ...metric, language: "fr" }, { withUnit: false })).toBe("54");
    expect(formatProportion(0.54, metric, {})).toBe("54%");
    expectTypeOf(formatProportion)
      .parameter(2)
      .toEqualTypeOf<MeasurementFormatOptions | undefined>();
  });

  it("states nothing for a missing ratio, as every formatter here does", () => {
    expect(formatProportion(null, metric)).toBe("");
    expect(formatProportion(undefined, metric)).toBe("");
    expect(formatProportion(Number.NaN, metric)).toBe("");
    expect(formatProportion(Number.POSITIVE_INFINITY, metric)).toBe("");
  });

  it("is published from the profile entry, so a surface outside the package states a percent by it", () => {
    // A progress readout written as a figure before a `%` reads `54%` in French beside a
    // recording that reads `54 %`. The entry is where a studio surface reaches this rule.
    expect(profileEntry).toHaveProperty("formatProportion", formatProportion);
  });
});

describe("the formatter cache", () => {
  it("writes the figure constructing an Intl.NumberFormat inline would", () => {
    // The cache only avoids the construction. If it ever changed the figure, every
    // readout in the product would drift from the rest of the platform at once.
    const inline = new Intl.NumberFormat("de", { maximumFractionDigits: 1 }).format(12.43);

    expect(formatDistance(12_430, { ...metric, language: "de" })).toBe(`${inline} km`);
    expect(formatDistance(12_430, { ...metric, language: "de" })).toBe(`${inline} km`);
  });
});

describe("the contract's unit patterns", () => {
  it("write each unit as CLDR 48 writes it in the reader's language", () => {
    // The runtime's own unit data is its CLDR version: Node 22 writes a German hour `2 Std.`.
    expect(formatDuration(9320, { language: "de" })).toBe("2h 35 Min.");
    expect(formatDistance(24_300, { ...metric, language: "zh" })).toBe("24.3公里");
    expect(formatSpeed(4.5, { ...metricPace, language: "ja" })).toBe("13:20 分/km");
    expect(formatElevation(1531, { ...metric, language: "es" })).toBe("1531 m");
    expect(formatElevation(15_310, { ...metric, language: "it" })).toBe("15.310 m");
    expect(formatNavDistance(8650, { ...metric, language: "fr" })).toBe("8,65 km");
    expect(formatHumidity(54, { language: "de" })).toBe("54 %");
  });

  it("write the English unit for a language outside the table, around the language's own figure", () => {
    expect(formatDuration(9320, { language: "pl" })).toBe("2h 35m");
    expect(formatDistance(24_300, { ...metric, language: "pl" })).toBe("24,3 km");
    expect(formatTemperature(4, { ...metric, language: "ru" })).toBe("4°C");
  });

  it("group a measurement as its language does, whatever region the tag names", () => {
    // Mexican Spanish groups 1,531 where Spanish does not: the table's figure is the language's.
    expect(formatElevation(1531, { ...metric, language: "es-MX" })).toBe("1531 m");
  });
});

describe("formatDuration", () => {
  it("renders hours and minutes with narrow unit labels", () => {
    // 9000 s = 2 h 30 min; the narrow English units are "h" and "m".
    expect(normalize(formatDuration(9000, { language: "en" }))).toBe("2h 30m");
  });

  it("shows only minutes under an hour", () => {
    // 2700 s = 45 min.
    expect(normalize(formatDuration(2700, { language: "en" }))).toBe("45m");
  });

  it("drops a zero-minute remainder for a whole-hour duration", () => {
    // Exactly 1 h reads as just the hours, with no "0 min" tail.
    expect(normalize(formatDuration(3600, { language: "en" }))).toBe("1h");
  });

  it("carries a rounded 60-minute remainder up into the next hour", () => {
    // 3599 s rounds the leftover seconds to a full hour, so it reads "1h", not "60m".
    expect(normalize(formatDuration(3599, { language: "en" }))).toBe("1h");
  });

  it("localizes the minute unit for the locale", () => {
    // French's narrow minute unit is "min", so 9000 s reads "2h 30min".
    expect(normalize(formatDuration(9000, { language: "fr" }))).toBe("2h 30min");
  });

  it("returns an empty string for null, undefined, NaN, zero, or negative", () => {
    expect(formatDuration(null, { language: "en" })).toBe("");
    expect(formatDuration(undefined, { language: "en" })).toBe("");
    expect(formatDuration(Number.NaN, { language: "en" })).toBe("");
    expect(formatDuration(0, { language: "en" })).toBe("");
    expect(formatDuration(-120, { language: "en" })).toBe("");
  });

  it("states nothing for a duration that rounds to no minutes, rather than a zero", () => {
    // The docblock's promise: printing "0m" is a claim about a duration, and twenty seconds
    // rounds to none. Thirty seconds is the first duration that rounds to a minute.
    expect(formatDuration(20, { language: "en" })).toBe("");
    expect(formatDuration(29, { language: "en" })).toBe("");
    expect(normalize(formatDuration(30, { language: "en" }))).toBe("1m");
  });

  it("carries a remainder that rounds to sixty minutes into the hours", () => {
    // 7,170 s is one hour and 59.5 minutes, which rounds to two hours flat.
    expect(normalize(formatDuration(7170, { language: "en" }))).toBe("2h");
    expect(normalize(formatDuration(7169, { language: "en" }))).toBe("1h 59m");
  });
});

describe("splitDuration", () => {
  it("splits whole hours from the minutes, rounded to the nearest minute", () => {
    expect(splitDuration(9320)).toEqual({ hours: 2, minutes: 35 });
    expect(splitDuration(7169)).toEqual({ hours: 1, minutes: 59 });
    expect(splitDuration(42)).toEqual({ hours: 0, minutes: 1 });
  });

  it("carries a remainder that rounds to sixty minutes into the hours", () => {
    // Rounding the remainder on its own gives {1, 60} for the first and {0, 60} for the
    // second, which a surface prints as "1 h 60 min" and "60 min".
    expect(splitDuration(7170)).toEqual({ hours: 2, minutes: 0 });
    expect(splitDuration(3570)).toEqual({ hours: 1, minutes: 0 });
    expect(splitDuration(3599)).toEqual({ hours: 1, minutes: 0 });
  });

  it("rounds a duration under thirty seconds to no hours and no minutes", () => {
    expect(splitDuration(20)).toEqual({ hours: 0, minutes: 0 });
  });

  it("has no split for a duration that is missing, non-finite, zero or negative", () => {
    for (const absent of [
      null,
      undefined,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      0,
      -120,
    ]) {
      expect(splitDuration(absent)).toBeNull();
    }
  });

  property.prop([fc.double({ max: 1e9, min: 1e-3, noNaN: true })])(
    "states minutes under sixty and loses no minute between the two parts",
    (seconds) => {
      const split = splitDuration(seconds);

      expect(split).not.toBeNull();
      expect(Number.isInteger(split?.hours)).toBe(true);
      expect(Number.isInteger(split?.minutes)).toBe(true);
      expect(split?.hours).toBeGreaterThanOrEqual(0);
      expect(split?.minutes).toBeGreaterThanOrEqual(0);
      expect(split?.minutes).toBeLessThan(60);
      expect((split?.hours ?? 0) * 60 + (split?.minutes ?? 0)).toBe(Math.round(seconds / 60));
    },
  );

  property.prop([fc.integer({ max: 100_000, min: 0 }), fc.integer({ max: 59, min: 0 })])(
    "rolls a remainder within half a minute of the hour into the hours",
    (hours, secondsShort) => {
      // The last thirty seconds before an hour round to sixty minutes, which is the next hour.
      const seconds = (hours + 1) * 3600 - secondsShort / 2;

      expect(splitDuration(seconds)).toEqual({ hours: hours + 1, minutes: 0 });
    },
  );

  property.prop([fc.double({ max: 1e7, min: 1e-3, noNaN: true })])(
    "never reaches a reader as sixty minutes, through formatDuration",
    (seconds) => {
      expect(normalize(formatDuration(seconds, { language: "en" }))).not.toMatch(/\b60m\b/u);
    },
  );

  it("is the split formatDuration states", () => {
    // One rule read from two places: the figure a chart states and the one a control builds
    // its own label from cannot disagree about where a minute rolls over.
    const stated = (hours: number, minutes: number): string => {
      if (hours === 0) {
        return `${minutes}m`;
      }

      return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
    };

    for (const seconds of [42, 2700, 3599, 3600, 7169, 7170, 9000, 9320]) {
      const split = splitDuration(seconds);

      expect(split).not.toBeNull();
      expect(normalize(formatDuration(seconds, { language: "en" }))).toBe(
        stated(split?.hours ?? 0, split?.minutes ?? 0),
      );
    }
  });
});

describe("formatNavDistance", () => {
  it("states whole meters under a kilometer and kilometers to two decimals from one", () => {
    expect(normalize(formatNavDistance(300, metric))).toBe("300 m");
    expect(normalize(formatNavDistance(8650, metric))).toBe("8.65 km");
  });

  it("states kilometers for a distance whose meters round to a thousand", () => {
    // 999.6 m rounds to 1,000 m, and a turn-by-turn reading never states a thousand meters:
    // it is a kilometer.
    expect(normalize(formatNavDistance(999.6, metric))).toBe("1.00 km");
    expect(normalize(formatNavDistance(999.4, metric))).toBe("999 m");
  });

  it("states whole feet under a tenth of a mile and miles to two decimals from one", () => {
    expect(normalize(formatNavDistance(100, imperial))).toBe("328 ft");
    expect(normalize(formatNavDistance(8650, imperial))).toBe("5.37 mi");
  });

  it("states nothing for a missing distance", () => {
    for (const absent of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(formatNavDistance(absent, metric)).toBe("");
    }
  });
});
