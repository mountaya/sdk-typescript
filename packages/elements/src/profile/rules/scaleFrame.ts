/**
 * The frame a scale is laid against: the elevation range a stated extent is drawn in, and the
 * stops a distance range is labelled at.
 *
 * These are the two rules of the profile's scale that read no series. They stand apart from
 * `scale.ts`, which projects and colours one, and import nothing of the elevation series' maths:
 * the bundler groups modules by the entries that reach them, so a rule declared beside a series'
 * projection brings the series, and all it imports, into every entry that only frames a curve of
 * its own. `./video` frames its overlay through this module and carries no series maths for it.
 */

import { convertLength } from "../../units/rules/conversions.js";
import type { ProfileRange } from "./elevation.js";
import { distanceUnitFor, type UnitFormatOptions } from "./units.js";

/** The elevation range a curve is drawn against, in meters. */
export interface ElevationDomain {
  readonly min: number;
  readonly max: number;
}

/**
 * The smallest elevation range a profile is drawn against.
 *
 * Without a floor, an itinerary that climbs four meters over ten kilometers is drawn as a
 * mountain: the curve fills the whole plot because the domain collapsed to its own noise.
 * Fifty meters is enough that a genuinely flat itinerary reads as flat.
 */
const MIN_DOMAIN_SPAN_METERS = 50;

/**
 * roundingStep picks how coarsely a domain's ends are rounded outward.
 *
 * Proportional to the span, so an alpine profile gets hundred-meter gridlines and a coastal
 * one gets ten-meter gridlines, rather than one of them getting a domain quantized past
 * usefulness.
 */
const roundingStep = (span: number): number => {
  if (span <= 200) {
    return 10;
  }

  return span <= 1000 ? 50 : 100;
};

/**
 * extentDomain chooses the elevation range a stated extent is drawn against.
 *
 * The rule behind `profileDomain`, which reads a series' extent and hands it here, and the one
 * a renderer with samples of its own reads directly. The range is anchored on the extent's own
 * minimum, never narrower than the floor a flat itinerary is drawn against, and rounded outward
 * at both ends by a step proportional to its span, so it is always wider than a point.
 *
 * @param minElevation The lowest elevation of the extent, in meters, or `null` for none.
 * @param maxElevation The highest elevation of the extent, in meters, or `null` for none.
 * @returns The domain in meters above sea level. An extent with either bound absent gets a
 *   nominal domain, so a caller that draws the frame before the data arrives gets the frame it
 *   keeps.
 */
export const extentDomain = (
  minElevation: number | null,
  maxElevation: number | null,
): ElevationDomain => {
  if (minElevation === null || maxElevation === null) {
    return { max: MIN_DOMAIN_SPAN_METERS, min: 0 };
  }

  const measured = maxElevation - minElevation;
  const padding = Math.max(0, MIN_DOMAIN_SPAN_METERS - measured) / 2;
  const step = roundingStep(Math.max(measured, MIN_DOMAIN_SPAN_METERS));
  const min = Math.floor((minElevation - padding) / step) * step;
  const max = Math.ceil((maxElevation + padding) / step) * step;

  return { max: max > min ? max : min + step, min };
};

/** One labelled stop on the distance scale. */
export interface DistanceTick {
  /** Fraction digits the label needs for neighbouring stops to read as different numbers. */
  readonly fractionDigits: number;
  /** Meters from the start of the itinerary: the position `profileX` projects. */
  readonly meters: number;
  /** The same stop in the display unit, exact on the 1/2/5 lattice. */
  readonly value: number;
}

/**
 * A mantissa times a power of ten, without the drift of multiplying by a fractional step.
 *
 * `3 * 0.1` is `0.30000000000000004` where `3 / 10` is `0.3`, so a negative exponent divides.
 * It matters at both ends of this file's arithmetic: a stop at 19999.999999 formats as 20 km
 * on one axis and 19.9 km on the one beside it, and a loop bound that misses an exact endpoint
 * by one ulp drops the last tick off the scale.
 */
const scaled = (mantissa: number, exponent: number): number =>
  exponent >= 0 ? mantissa * 10 ** exponent : mantissa / 10 ** -exponent;

/**
 * distanceTicks picks the distances a scale is labelled at, on a 1/2/5 step.
 *
 * Takes a range rather than a total, so a zoomed chart gets a scale for what it shows rather
 * than a scale for an itinerary most of which is off-frame.
 *
 * The step is chosen from a 1/2/5 sequence because those are the intervals a reader adds up
 * without thinking: a 25 km tick is arithmetic, a 20 km tick is a glance. `target` is a
 * target and not a count: rounding the step is what makes the labels legible, and it moves
 * how many of them fit.
 *
 * **The lattice is laid in the display unit, which is why `units` is not optional.** A step
 * rounded in meters is only round in meters: 1 000 m stops under an imperial reader become
 * 0.62, 1.24, 1.86 miles, and a label asking for whole miles renders them as 1, 1, 2: a
 * scale that skips numbers and repeats others while every individual label is correct. The
 * same happens metric-side under a zoom window narrow enough for a sub-kilometer step. So the
 * lattice is computed in whatever unit the reader is being shown, and `meters` carries the
 * position back for `profileX`, which knows only distance.
 *
 * `fractionDigits` travels with each stop rather than being left to the caller because it is
 * a property of the step, not of the reader: a 0.5 mile step needs one digit or half its
 * labels collide, and a 20 km step needs none.
 */
export const distanceTicks = (
  range: ProfileRange,
  units: Pick<UnitFormatOptions, "length">,
  target = 6,
): DistanceTick[] => {
  // One reading of the system for the labels and the meters alike, so a system outside the
  // union lays the metric lattice and carries its round meter counts.
  const unit = distanceUnitFor(units.length);
  const metric = unit === "kilometer";
  const unitMeters = convertLength(1, unit, "meter");
  const from = Math.min(range.from, range.to) / unitMeters;
  const to = Math.max(range.from, range.to) / unitMeters;
  const span = to - from;
  if (span <= 0 || target < 1) {
    return [];
  }

  const rough = span / target;
  let exponent = Math.floor(Math.log10(rough));
  const normalized = rough / 10 ** exponent;
  let mantissa = normalized > 5 ? 10 : normalized > 2 ? 5 : normalized > 1 ? 2 : 1;
  // Ten is one, a decade up. Carrying it keeps `fractionDigits` reading off the exponent
  // alone, where a mantissa of 10 would ask for a digit the step does not have.
  if (mantissa === 10) {
    mantissa = 1;
    exponent += 1;
  }

  const step = scaled(mantissa, exponent);
  const fractionDigits = Math.max(0, -exponent);

  const ticks: DistanceTick[] = [];
  for (let count = Math.ceil(from / step); scaled(count * mantissa, exponent) <= to; count += 1) {
    ticks.push({
      fractionDigits,
      // A metric stop is the same mantissa three decades up, so a kilometer lands on a round
      // meter count rather than on the product of two floats.
      meters: metric
        ? scaled(count * mantissa, exponent + 3)
        : scaled(count * mantissa, exponent) * unitMeters,
      value: scaled(count * mantissa, exponent),
    });

    // Past 2^53 a double counts no further multiple, and the next stop would be this one again.
    if (count + 1 === count) {
      break;
    }
  }

  return ticks;
};
