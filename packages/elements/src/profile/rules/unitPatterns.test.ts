import { describe, expect, it } from "vite-plus/test";

import { MAP_LANGUAGES } from "../../i18n/rules/language.js";
import {
  minimumGroupingDigits,
  rangePatterns,
  unitFigure,
  unitPatterns,
  unitPatternWidths,
  unitText,
} from "./unitPatterns.js";

/**
 * The contract's unit table, as the formatters read it.
 *
 * `geo.profile.unit-formatting` holds every pattern to the contract's own copy of the table, and
 * the patterns are CLDR 48's, which the contract checks against ICU 78. What is here is how the
 * table is READ: by a language's primary subtag, English for a language outside it, the figure
 * written by the locale services and set where the placeholder stands.
 */

describe("unitPatterns", () => {
  it("holds a pattern for every unit in every language the map labels in", () => {
    expect(Object.keys(unitPatterns).sort()).toEqual([...MAP_LANGUAGES].sort());

    for (const language of MAP_LANGUAGES) {
      expect(Object.keys(unitPatterns[language]).sort(), language).toEqual(
        Object.keys(unitPatternWidths).sort(),
      );
    }
  });

  it("stands the number in each pattern once", () => {
    for (const language of MAP_LANGUAGES) {
      for (const [unit, pattern] of Object.entries(unitPatterns[language])) {
        expect(pattern.split("{0}"), `${language} ${unit}`).toHaveLength(2);
      }
    }
  });

  it("states a minimum grouping for every language of the table", () => {
    expect(Object.keys(minimumGroupingDigits).sort()).toEqual([...MAP_LANGUAGES].sort());
  });
});

describe("unitText", () => {
  it("sets a figure in the pattern of the reader's language", () => {
    expect(unitText("24.3", "kilometer", "zh")).toBe("24.3公里");
    expect(unitText("35", "minute", "de")).toBe("35 Min.");
    expect(unitText("13:20", "minute-per-kilometer", "ja")).toBe("13:20 分/km");
    expect(unitText("12,4", "kilometer", "fr")).toBe("12,4 km");
  });

  it("reads a language by its primary subtag, whatever its case or separator", () => {
    expect(unitText("35", "minute", "de-AT")).toBe("35 Min.");
    expect(unitText("35", "minute", "DE_ch")).toBe("35 Min.");
    // Compared whole, never as a prefix: `frr` is North Frisian, not French.
    expect(unitText("12", "kilometer", "frr")).toBe("12 km");
  });

  it("writes the English pattern for a language outside the table", () => {
    expect(unitText("35", "minute", "pl")).toBe("35m");
    expect(unitText("2", "hour", "ru-RU")).toBe("2h");
    expect(unitText("4", "celsius", "")).toBe("4°C");
  });

  it("writes the figure as given, never as a replacement pattern", () => {
    expect(unitText("$&", "meter", "en")).toBe("$& m");
  });
});

describe("unitFigure", () => {
  const whole = { maximumFractionDigits: 0, signDisplay: "negative" } as const;

  it("groups no number under 10,000 in a language whose minimum grouping digits are 2", () => {
    expect(unitFigure(1531, "es", whole)).toBe("1531");
    expect(unitFigure(15_310, "it", whole)).toBe("15.310");
    // The table's figure is the language's, so a region whose locale groups from 1,000 writes
    // what its language writes.
    expect(unitFigure(1531, "es-MX", whole)).toBe("1531");
  });

  it("groups as the locale does in every other language, one outside the table among them", () => {
    expect(unitFigure(1531, "en", whole)).toBe("1,531");
    expect(unitFigure(1531, "fr", whole)).toBe("1 531");
    // Polish groups from 10,000 itself, and writes the English pattern with its own number.
    expect(unitFigure(1531, "pl", whole)).toBe("1531");
  });

  it("rounds half away from zero on the decimal a reader writes", () => {
    const tenth = { maximumFractionDigits: 1, signDisplay: "negative" } as const;

    // 0.85 is held as a double a hair under the half, and still reads 0.9.
    expect(unitFigure(0.85, "en", tenth)).toBe("0.9");
    expect(unitFigure(-0.85, "en", tenth)).toBe("-0.9");
    expect(unitFigure(2.5, "en", whole)).toBe("3");
    expect(unitFigure(-2.5, "en", whole)).toBe("-3");
  });

  it("writes the fraction digits asked for, and a sign on request", () => {
    expect(
      unitFigure(8, "en", {
        maximumFractionDigits: 2,
        minimumFractionDigits: 2,
        signDisplay: "negative",
      }),
    ).toBe("8.00");
    expect(unitFigure(595, "en", { maximumFractionDigits: 0, signDisplay: "exceptZero" })).toBe(
      "+595",
    );
    expect(unitFigure(-0.4, "en", { maximumFractionDigits: 0, signDisplay: "exceptZero" })).toBe(
      "0",
    );
  });

  it("writes the locale's own digits", () => {
    expect(unitFigure(1531, "ar-EG", whole)).toBe("١٬٥٣١");
  });
});

describe("rangePatterns", () => {
  it("holds CLDR 48's range and approximately patterns for each language of the table", () => {
    // The two patterns a band of altitudes is written in, value for value as the contract states
    // them, so a band reads as one language writes it whatever CLDR a runtime carries.
    expect(rangePatterns).toEqual({
      de: { approximately: "≈{0}", range: "{0}–{1}" },
      en: { approximately: "~{0}", range: "{0}–{1}" },
      es: { approximately: "~{0}", range: "{0}-{1}" },
      fr: { approximately: "≃{0}", range: "{0}–{1}" },
      it: { approximately: "~{0}", range: "{0}-{1}" },
      ja: { approximately: "約{0}", range: "{0}～{1}" },
      zh: { approximately: "~{0}", range: "{0}-{1}" },
    });
  });
});
