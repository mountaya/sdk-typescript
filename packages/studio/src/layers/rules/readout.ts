import type { UiGlyph } from "@mountaya/elements/icons";
import {
  formatDistance,
  formatHumidity,
  formatSnowDepth,
  formatSnowfall,
  formatSpeed,
  formatTemperature,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

/**
 * OverlayReadout pairs a vector weather overlay with the glyph that fronts its right-click
 * readout and the formatter that renders its band bounds in the reader's preferred unit. The
 * formatter takes the value in the overlay's native unit plus the viewer's UnitFormatOptions,
 * so the readout follows the metric/imperial preference with the same conversion the
 * elevation panel applies.
 *
 * It names no framework. What an overlay's sampled value MEANS (which band it falls in, what
 * unit it is in, what glyph stands for it) is the studio's rule; drawing it in a popup is the
 * binding's.
 */
export interface OverlayReadout {
  format: (value: number, options: UnitFormatOptions) => string;
  glyph: UiGlyph;
}

/**
 * MIN_VALUE_KEY / MAX_VALUE_KEY name the band-bound properties a vector weather
 * overlay feature carries (the lower and upper edge of the value band under the
 * cursor, in the overlay's native unit). Named so the band extractor reads the
 * feature by a single source of truth rather than repeating the literals.
 */
const MIN_VALUE_KEY = "minValue";
const MAX_VALUE_KEY = "maxValue";

/**
 * overlayReadouts maps each vector weather overlay slug to its readout glyph and unit
 * formatter. Temperature variants share the thermometer and the temperature formatter;
 * humidity reads as a droplet percentage with no conversion; snow depth and the snowfall
 * accumulations share the snow glyphs and the centimeter formatters; visibility reuses the
 * distance formatter (km/mi) and wind the speed formatter (km/h or mph), so the readout's
 * unit handling matches the rest of the studio. A slug absent from this map has no humanized
 * readout, and the band block is skipped for it.
 *
 * Wind is the one datum that overrides the viewer's own options, and it pins `pace`.
 * `preferred_unit_pace` chooses how a TRAVEL rate is stated: the reciprocal form a runner
 * reads a route in. Wind is not a travel rate: nobody asks how many minutes the air takes to
 * cross a kilometer, and a readout that answered `2:24 min/km` for a 25 km/h gust would be a
 * legal-looking number stating something nobody asked. The temperature datums need no such
 * pin: they inherit the viewer's stated scale.
 */
const overlayReadouts: Record<string, OverlayReadout> = {
  humidity: { format: formatHumidity, glyph: "datum-humidity" },
  snowdepth: { format: formatSnowDepth, glyph: "datum-snow-depth" },
  "snowfall-daily": { format: formatSnowfall, glyph: "datum-snowfall" },
  "snowfall-hourly": { format: formatSnowfall, glyph: "datum-snowfall" },
  "temperature-actual": { format: formatTemperature, glyph: "datum-temperature" },
  "temperature-perceived": { format: formatTemperature, glyph: "datum-temperature" },
  "temperature-soil": { format: formatTemperature, glyph: "datum-temperature" },
  visibility: { format: formatDistance, glyph: "datum-visibility" },
  wind: {
    format: (value, options) => formatSpeed(value, { ...options, pace: "per-time" }),
    glyph: "datum-wind",
  },
};

/**
 * overlayReadoutFor resolves the readout descriptor for an overlay slug, or null when the slug
 * has no humanized readout (a raster overlay, an enrichment, or an unmapped vector overlay),
 * in which case the caller skips the band block. A null slug (no active overlay) yields null
 * directly.
 */
export const overlayReadoutFor = (slug: string | null): OverlayReadout | null =>
  // An own member alone: a slug is a free string, and `constructor` names what every object
  // inherits, which is no readout.
  slug && Object.hasOwn(overlayReadouts, slug) ? (overlayReadouts[slug] ?? null) : null;

/**
 * extractOverlayBand pulls the value band a vector weather overlay contributes from the
 * features under the cursor: the first feature carrying a numeric lower or upper bound yields
 * `{ min, max }`, with either edge null when that bound is not a finite number on the feature.
 * Returns null when no feature carries either bound (the always-on terrain sample alone, or a
 * feature with no band), so the caller can skip the band block. Reads only the first such
 * feature: a single vector weather overlay contributes one banded feature.
 */
export const extractOverlayBand = (
  features: ReadonlyArray<Record<string, string | number | boolean | null>>,
): { max: number | null; min: number | null } | null => {
  for (const feature of features) {
    const min = feature[MIN_VALUE_KEY];
    const max = feature[MAX_VALUE_KEY];
    // Finite, as the docblock states: NaN and an infinity are numbers a formatter cannot word.
    const hasMin = typeof min === "number" && Number.isFinite(min);
    const hasMax = typeof max === "number" && Number.isFinite(max);
    if (hasMin || hasMax) {
      return { max: hasMax ? max : null, min: hasMin ? min : null };
    }
  }

  return null;
};
