import { expect, test } from "vite-plus/test";

import type { UnitFormatOptions } from "@mountaya/elements/profile";

import { extractOverlayBand, overlayReadoutFor } from "./readout.js";

// Intl.NumberFormat separates the number from the unit with a narrow no-break
// space (U+202F) or a regular no-break space depending on the unit; normalizing
// every Unicode space to an ASCII space lets the assertions read literally.
const normalize = (value: string): string => value.replace(/\s/g, " ");

/** metric is the default viewer preference; the imperial cases override length. */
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
  slope: "degrees",
  // Fahrenheit, not Celsius, because the SCALE is what the formatter reads. An imperial
  // reader whose stored scale is Celsius sees Celsius, as asserted directly below.
  temperature: "fahrenheit",
};

test("extractOverlayBand reads both bounds from the banded feature", () => {
  expect(extractOverlayBand([{ maxValue: 4, minValue: 0 }])).toEqual({ max: 4, min: 0 });
});

test("extractOverlayBand returns a partial band when only one bound is numeric", () => {
  // A feature carrying only the upper bound yields a null lower edge, and vice versa.
  expect(extractOverlayBand([{ maxValue: 4 }])).toEqual({ max: 4, min: null });
  expect(extractOverlayBand([{ minValue: 0 }])).toEqual({ max: null, min: 0 });
});

test("extractOverlayBand ignores a non-numeric bound", () => {
  // A string bound is not a real value, so that edge reads null.
  expect(extractOverlayBand([{ maxValue: "n/a", minValue: 2 }])).toEqual({ max: null, min: 2 });
});

test("extractOverlayBand returns the first feature carrying a band", () => {
  // The always-on terrain sample contributes no band; the weather feature does.
  expect(
    extractOverlayBand([
      { aspect: 135, elevation: 2400 },
      { maxValue: 6, minValue: 3 },
    ]),
  ).toEqual({ max: 6, min: 3 });
});

test("extractOverlayBand returns null when no feature carries either bound", () => {
  expect(extractOverlayBand([{ aspect: 135, elevation: 2400 }])).toBeNull();
  expect(extractOverlayBand([])).toBeNull();
});

test("overlayReadoutFor resolves a known vector overlay slug to a descriptor", () => {
  expect(overlayReadoutFor("temperature-actual")).not.toBeNull();
  expect(overlayReadoutFor("humidity")).not.toBeNull();
  expect(overlayReadoutFor("snowdepth")).not.toBeNull();
  expect(overlayReadoutFor("wind")).not.toBeNull();
});

test("overlayReadoutFor returns null for an unmapped or null slug", () => {
  // A raster/enrichment slug or no active overlay has no humanized readout.
  expect(overlayReadoutFor("hillshade")).toBeNull();
  expect(overlayReadoutFor("unknown")).toBeNull();
  expect(overlayReadoutFor(null)).toBeNull();
});

test.each(["constructor", "toString", "hasOwnProperty", "__proto__", "valueOf"])(
  "overlayReadoutFor answers null for the slug %s, which names a member every object inherits",
  (slug) => {
    // A slug is a free string: a link, a tool input and a host's manifest all write one. The
    // table answers for the slugs it holds, and never for what its prototype does.
    expect(overlayReadoutFor(slug)).toBeNull();
  },
);

test.each([
  [Number.NaN, 4, { max: 4, min: null }],
  [2, Number.POSITIVE_INFINITY, { max: null, min: 2 }],
  [Number.NEGATIVE_INFINITY, 4, { max: 4, min: null }],
])("extractOverlayBand reads a bound of %s to %s as the finite edge alone", (min, max, band) => {
  expect(extractOverlayBand([{ maxValue: max, minValue: min }])).toEqual(band);
});

test("extractOverlayBand passes a feature whose bounds are no finite number for the next that has one", () => {
  expect(
    extractOverlayBand([
      { maxValue: Number.NaN, minValue: Number.POSITIVE_INFINITY },
      { maxValue: 8, minValue: 6 },
    ]),
  ).toEqual({ max: 8, min: 6 });
  expect(extractOverlayBand([{ maxValue: Number.NaN, minValue: Number.NaN }])).toBeNull();
});

test("the temperature readout renders the scale the viewer asked for", () => {
  const readout = overlayReadoutFor("temperature-actual");
  expect(readout).not.toBeNull();
  // 4°C on the Celsius scale, 39°F on Fahrenheit (4 × 9/5 + 32 = 39.2, rounded).
  expect(normalize(readout?.format(4, metric) ?? "")).toBe("4°C");
  expect(normalize(readout?.format(4, imperial) ?? "")).toBe("39°F");
});

test("the temperature readout reads the scale, not the measurement system", () => {
  // A readout deriving the scale from `length` shows an imperial reader °F whatever they
  // stored. This is that case: imperial lengths, Celsius kept.
  const readout = overlayReadoutFor("temperature-actual");
  expect(normalize(readout?.format(4, { ...imperial, temperature: "celsius" }) ?? "")).toBe("4°C");
});

test("the wind readout stays a speed for a reader who asked for pace", () => {
  // `preferred_unit_pace` chooses how a TRAVEL rate is stated; wind is not one, and
  // "2:24 min/km" for a 25 km/h gust is a legal-looking number answering a question nobody
  // asked.
  const readout = overlayReadoutFor("wind");
  expect(readout).not.toBeNull();
  expect(normalize(readout?.format(25, { ...metric, pace: "per-distance" }) ?? "")).toBe("25 km/h");
  // And the imperial reader still gets mph rather than min/mi.
  expect(normalize(readout?.format(25, { ...imperial, pace: "per-distance" }) ?? "")).toBe(
    "15.5 mph",
  );
});

test("the snow-depth readout converts meters to inches for an imperial viewer", () => {
  const readout = overlayReadoutFor("snowdepth");
  expect(readout).not.toBeNull();
  // 1.5 m → 150 cm metric, 59.1 in imperial.
  expect(normalize(readout?.format(1.5, metric) ?? "")).toBe("150 cm");
  expect(normalize(readout?.format(1.5, imperial) ?? "")).toBe("59.1 in");
});

test("the visibility readout renders distance in km / mi by preference", () => {
  const readout = overlayReadoutFor("visibility");
  expect(readout).not.toBeNull();
  // 8000 m → 8 km metric, 5 mi imperial.
  expect(normalize(readout?.format(8000, metric) ?? "")).toBe("8 km");
  expect(normalize(readout?.format(8000, imperial) ?? "")).toBe("5 mi");
});

test("the wind readout renders speed in km/h / mph by preference", () => {
  const readout = overlayReadoutFor("wind");
  expect(readout).not.toBeNull();
  // 20 km/h metric, 12.4 mph imperial.
  expect(normalize(readout?.format(20, metric) ?? "")).toBe("20 km/h");
  expect(normalize(readout?.format(20, imperial) ?? "")).toBe("12.4 mph");
});

test("the humidity readout renders the same percentage for both unit systems", () => {
  const readout = overlayReadoutFor("humidity");
  expect(readout).not.toBeNull();
  // Humidity is dimensionless, so metric and imperial render identically.
  expect(normalize(readout?.format(72, metric) ?? "")).toBe("72%");
  expect(normalize(readout?.format(72, imperial) ?? "")).toBe("72%");
});
