import { describe, expect, test } from "vite-plus/test";

import {
  unitLengthSchema,
  unitPaceSchema,
  unitSlopeSchema,
  unitTemperatureSchema,
} from "../../search/rules/params.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import { studioStrings } from "./studioCopy.js";
import {
  lengthUnitOptions,
  paceUnitOptions,
  slopeUnitOptions,
  temperatureUnitOptions,
} from "./unitOptions.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * The unit pickers' options: each value a preference stores, with the name and the symbol the
 * copy gives it. The values are the wire's and their order is the picker's, so both are held.
 */

const units = studioStrings.en.preferences.units;

describe("the values each picker offers", () => {
  test("are the ones a preference stores, in a fixed order, and all its schema takes", () => {
    const offered = [
      [lengthUnitOptions(units), ["metric", "imperial"], unitLengthSchema.options],
      [paceUnitOptions(units, "metric"), ["per-time", "per-distance"], unitPaceSchema.options],
      [slopeUnitOptions(units), ["degrees", "percentage"], unitSlopeSchema.options],
      [temperatureUnitOptions(units), ["celsius", "fahrenheit"], unitTemperatureSchema.options],
    ] as const;

    for (const [options, values, taken] of offered) {
      expect(options.map((option) => option.value)).toEqual(values);
      expect([...values].sort()).toEqual([...taken].sort());
    }
  });
});

describe("the names and the symbols", () => {
  test.each(TRANSLATED)("are the ones the %s copy gives each unit", (language) => {
    const copy = translated[language].preferences.units;

    expect(lengthUnitOptions(copy)).toEqual([
      { name: copy.metric.name, symbol: copy.metric.symbol, value: "metric" },
      { name: copy.imperial.name, symbol: copy.imperial.symbol, value: "imperial" },
    ]);
    expect(slopeUnitOptions(copy)).toEqual([
      { name: copy.degrees.name, symbol: copy.degrees.symbol, value: "degrees" },
      { name: copy.percentage.name, symbol: copy.percentage.symbol, value: "percentage" },
    ]);
    expect(temperatureUnitOptions(copy)).toEqual([
      { name: copy.celsius.name, symbol: copy.celsius.symbol, value: "celsius" },
      { name: copy.fahrenheit.name, symbol: copy.fahrenheit.symbol, value: "fahrenheit" },
    ]);
  });

  test.each(TRANSLATED)("say something for every option, in the %s copy", (language) => {
    const copy = translated[language].preferences.units;
    const options = [
      ...lengthUnitOptions(copy),
      ...paceUnitOptions(copy, "metric"),
      ...paceUnitOptions(copy, "imperial"),
      ...slopeUnitOptions(copy),
      ...temperatureUnitOptions(copy),
    ];

    for (const option of options) {
      expect(option.name, option.value).toMatch(/\S/);
      expect(option.symbol, option.value).toMatch(/\S/);
    }
  });
});

describe("paceUnitOptions", () => {
  test("states a pace in kilometers for a metric reader: km/h, and minutes per kilometer", () => {
    expect(paceUnitOptions(units, "metric").map((option) => option.symbol)).toEqual([
      "km/h",
      "min/km",
    ]);
  });

  test("states a pace in miles for an imperial reader: mph, and minutes per mile", () => {
    expect(paceUnitOptions(units, "imperial").map((option) => option.symbol)).toEqual([
      "mph",
      "min/mi",
    ]);
  });

  test("keeps the names and the values whatever the length unit: the symbols alone follow it", () => {
    const metric = paceUnitOptions(units, "metric");
    const imperial = paceUnitOptions(units, "imperial");

    expect(imperial.map(({ name, value }) => [name, value])).toEqual(
      metric.map(({ name, value }) => [name, value]),
    );
    expect(imperial.map((option) => option.symbol)).not.toEqual(
      metric.map((option) => option.symbol),
    );
  });

  test("reads its symbols off the copy it is handed", () => {
    for (const language of TRANSLATED) {
      const copy = translated[language].preferences.units;

      expect(paceUnitOptions(copy, "imperial").map((option) => option.symbol)).toEqual([
        copy.perTime.symbolImperial,
        copy.perDistance.symbolImperial,
      ]);
      expect(paceUnitOptions(copy, "metric").map((option) => option.symbol)).toEqual([
        copy.perTime.symbol,
        copy.perDistance.symbol,
      ]);
    }
  });
});
