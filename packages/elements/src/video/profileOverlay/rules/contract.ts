import type { ClimbCategory } from "../../../profile/rules/climbs.js";
import { distanceTicks } from "../../../profile/rules/scaleFrame.js";
import {
  distanceUnitFor,
  formatDistance,
  formatElevation,
  formatProportion,
  formatSlope,
  formatSpeed,
  type UnitFormatOptions,
} from "../../../profile/rules/units.js";
import {
  convertLength,
  convertProportion,
  convertSpeed,
} from "../../../units/rules/conversions.js";
import type { UnitLength } from "../../../units/rules/preferences.js";

/**
 * The render-free profile contract the studio produces, re-exported for the renderer that
 * draws it.
 *
 * They live in `@mountaya/elements/camera`, a renderer-free entry of this same package, so the
 * overlay reads the same objects the resolver produces rather than a shape declared here to
 * match them.
 *
 * The measurement vocabulary is the exception, and it is not a twin at all: the formatters,
 * their conversion factors, the options shape they read and the memoized `Intl.NumberFormat`
 * instances behind them come from @mountaya/elements, and core re-exports the very same
 * ones. So the burned-in caption and the panel readout beside it are one function called
 * twice rather than two that agree: there is nothing left here for a rounding tweak on
 * either side to pull apart. contract.test.ts asserts that identity, which is the assertion
 * a value comparison could never make.
 *
 * The two readings this file states differently (a whole-number axis tick, and a climb
 * badge that appends its own `%`) reach the same formatters through
 * `MeasurementFormatOptions` rather than through a second cache. A private copy here would
 * mean two `Intl.NumberFormat` caches in one process, on a path that formats once per
 * readout per frame.
 */

export type { UnitFormatOptions };
/**
 * The four shared formatters this surface calls, re-exported so the overlay, the studio and a
 * host's own elevation profile state a distance the same way.
 *
 * `contract.test.ts` asserts identity rather than equality, so a wrapper here would fail:
 * these must be the published functions, not calls to them.
 *
 * The set is these four and no wider. This module is not an entry point, so nothing outside
 * can reach a name through it, and the conversion factors and `formatNumber` are already
 * published by `@mountaya/elements`'s own barrel off the module that declares them. A word is
 * missing from a vocabulary when the BARREL omits it, which is a question one directory up.
 */
export { formatDistance, formatElevation, formatSlope, formatSpeed };

/**
 * speedKilometersPerHour restates a sample's speed in the unit the shared formatter
 * reads. The overlay's `speed` channel arrives as meters per second, the rate the
 * analysis carries, while a pace is stated in km/h everywhere else in the studio and
 * on the wire, so this is the one place the two meet, through `convertSpeed`. Doing the
 * conversion here rather than at the readout keeps the m/s fact beside the ProfileSample
 * declaration that states it, and leaves formatSpeed the published function it is. A
 * missing or non-finite rate passes through as null, so the formatter's own empty-string
 * fallthrough drops the readout.
 */
export const speedKilometersPerHour = (
  metersPerSecond: number | null | undefined,
): number | null =>
  metersPerSecond != null && Number.isFinite(metersPerSecond)
    ? convertSpeed(metersPerSecond, "meter-per-second", "kilometer-per-hour")
    : null;

/**
 * The overlay's own labels, re-exported from `@mountaya/elements/i18n`, where they are a section
 * of `ElementsStrings` like any other. The docblock of `VideoOverlayStrings` there states why
 * every video language carries them.
 *
 * `./i18n`'s own module is imported rather than its barrel, so drawing an overlay costs a
 * consumer these labels rather than the elements' whole string table.
 */
export {
  type VideoOverlayStrings,
  videoOverlayStringsFor,
} from "../../../i18n/rules/videoOverlay.js";

/**
 * formatClimbBadge composes a climb badge caption from a sample's category and its average
 * grade: `HC · 9%`, `CAT 2 · 7.4%`.
 *
 * The category vocabulary (HC, CAT n) is the international roadbook nomenclature and is not
 * localized. The grade is, as a percent to one decimal with trailing zeros dropped: the video
 * language decides where the sign sits and what separates it from the figure, so French reads
 * `CAT 2 · 7,4 %` on a no-break space and Turkish `CAT 2 · %7,4`. It is stated through
 * `formatProportion`, as the progress drawn beside the badge is. A grade that is null or not
 * finite yields the bare category, so a badge never prints a placeholder.
 *
 * @param avgGradePercent The climb's average grade in percent, where 7.4 is a 7.4 % grade.
 */
export const formatClimbBadge = (
  category: ClimbCategory,
  avgGradePercent: number | null,
  options: UnitFormatOptions,
): string => {
  const label = category === "hc" ? "HC" : `CAT ${category}`;
  if (avgGradePercent === null || !Number.isFinite(avgGradePercent)) {
    return label;
  }

  // The one decimal a roadbook grade carries.
  const grade = formatProportion(convertProportion(avgGradePercent, "percent", "ratio"), options, {
    maximumFractionDigits: 1,
  });

  return `${label} · ${grade}`;
};

/**
 * titleCase upper-cases a category token's first letter and leaves the rest as the wire wrote
 * it, so "asphalt" reads "Asphalt" and "track grade2" reads "Track grade2".
 */
const titleCase = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

/**
 * humanizeCategory turns a raw surface or way-type token into a caption: underscores and
 * hyphens become spaces and the first letter is capitalized, so "paved_smooth" reads "Paved
 * smooth". A null token, a gap between bands, answers null, and so does a token of separators
 * alone, so a design drops the field and prints no placeholder.
 */
const humanizeCategory = (value: string | null): string | null => {
  if (value === null) {
    return null;
  }

  const spaced = value.replace(/[_-]+/g, " ").trim();

  return spaced.length > 0 ? titleCase(spaced) : null;
};

/**
 * joinCategories composes the "surface · way type" caption a design prints from a sample's two
 * category tokens.
 *
 * One rule for every design: declared in each, the strip and the graph of one frame could read
 * one token two ways. Each token is made readable, whichever is absent is dropped with the
 * separator, and null is answered when neither is present so the caption is skipped.
 *
 * @param surface The sample's surface token, or null where no band covers the frame.
 * @param waytype The sample's way-type token, or null likewise.
 */
export const joinCategories = (surface: string | null, waytype: string | null): string | null => {
  const left = humanizeCategory(surface);
  const right = humanizeCategory(waytype);
  if (left && right) {
    return `${left} · ${right}`;
  }

  return left ?? right;
};

/**
 * AXIS_MAX_TICKS caps the interior tick count so the axis never crowds.
 *
 * Stated as interior ticks, which is one fewer than the lattice is asked for: the stop at
 * zero is dropped below, so a target of seven leaves the six this names.
 */
const AXIS_MAX_TICKS = 6;

/**
 * axisDistanceTicks lays the distance axis's interior tick positions for a route
 * extent, returned in METERS so the renderer maps them onto the curve rectangle
 * with the same meters→x scale it plots everything else with.
 *
 * The lattice is the published one, so a burned-in axis and the interactive chart beside it
 * step the same way in the same display unit: an imperial export ticks on whole miles
 * because the step is chosen in miles, not because this file keeps its own table of them.
 *
 * What is narrowed here is the burn-in's own two rules, neither of which a chart shares.
 * `target` is capped at the extent, so a short route steps in whole kilometers or miles
 * rather than refining below one: a burned-in frame has no zoom to justify a finer scale.
 * And both ends are dropped: no stop at zero, and nothing at or past 97 % of the extent,
 * where the route-end label already sits.
 *
 * The step grows with the extent, so a tour of any length gets a scale.
 */
export const axisDistanceTicks = (totalMeters: number, length: UnitLength): number[] => {
  if (!Number.isFinite(totalMeters) || totalMeters <= 0) {
    return [];
  }

  const totalUnits = convertLength(totalMeters, "meter", distanceUnitFor(length));

  return distanceTicks(
    { from: 0, to: totalMeters },
    { length },
    Math.min(AXIS_MAX_TICKS + 1, totalUnits),
  )
    .filter((tick) => tick.value > 0 && tick.value < totalUnits * 0.97)
    .map((tick) => tick.meters);
};

/**
 * formatAxisDistance renders one axis tick label: the distance in the display
 * unit as a whole number, with the unit suffix only when `withUnit` (the last
 * tick carries the unit for the whole axis; the others stay bare so the strip
 * reads as one scale, not six repeated units).
 */
export const formatAxisDistance = (
  meters: number,
  options: UnitFormatOptions,
  withUnit: boolean,
): string => formatDistance(meters, options, { maximumFractionDigits: 0, withUnit });
