/**
 * What a profile says about the sample its cursor stands on: the hover card and the readout a
 * screen reader hears, as figures before any of them is written.
 *
 * Both state one reading of one sample, so it is answered once: the card shows it and the chart
 * speaks it, and neither can say a figure the other does not. It renders nothing.
 */

import {
  type CumulativeElevation,
  type ElevationPoint,
  type ElevationSeries,
  gradeAt,
  type ProfileRange,
  rangeTotals,
} from "./elevation.js";
import { classAt } from "./scale.js";

/** One figure a cursor's readout can state. */
export type ReadoutStat = "ascent" | "descent" | "distance" | "elevation";

/**
 * DEFAULT_READOUT_STATS is what a readout states where its caller names nothing: where the cursor
 * stands, then what it took to get there.
 */
export const DEFAULT_READOUT_STATS: readonly ReadoutStat[] = [
  "distance",
  "elevation",
  "ascent",
  "descent",
];

/** One figure a readout states: which it is, and its value in meters. */
export interface ReadoutCell {
  readonly key: ReadoutStat;
  readonly value: number;
}

/** What a readout states about the sample a cursor stands on. */
export interface ProfileReadout<T> {
  /** The figures asked for, in the order asked, each with a value. */
  readonly cells: readonly ReadoutCell[];
  /** The grade at the sample, in degrees, negative for a descent, or `null` where none reads. */
  readonly grade: number | null;
  /** The stretch the sample stands in, which names it and colours it, or `null` in none. */
  readonly stretch: T | null;
}

/** What a readout reads beside the sample: the figures asked for and the stretches it names. */
export interface ProfileReadoutOptions<T> {
  /**
   * The figures asked for, in the order the readout states them.
   *
   * @default {@link DEFAULT_READOUT_STATS}
   */
  readonly stats?: readonly ReadoutStat[] | undefined;
  /** The stretches the curve is classified into, one of which may hold the sample. */
  readonly stretches?: readonly T[] | undefined;
}

/**
 * profileReadout answers what a readout states about the sample a cursor stands on.
 *
 * Its distance and its altitude are the sample's own, never a point read between two samples. The
 * ascent and the descent are cumulative from the itinerary's start, read off the one scan of the
 * whole series (`rangeTotals`), so the figure and the last row of a table beside it are the same
 * number. The grade is the slope across the 100 m centred on the sample (`gradeAt`), and the
 * stretch is the one the sample's distance reads (`classAt`), the later of two at the meter they
 * share. A figure with no value is left out.
 *
 * @param series The series the cursor stands on.
 * @param cumulative The series' one cumulative scan.
 * @param point The sample the cursor stands on.
 * @param options The figures asked for, and the stretches the curve is classified into.
 * @returns The readout.
 */
export const profileReadout = <T extends ProfileRange>(
  series: ElevationSeries,
  cumulative: CumulativeElevation,
  point: ElevationPoint,
  { stats = DEFAULT_READOUT_STATS, stretches = [] }: ProfileReadoutOptions<T> = {},
): ProfileReadout<T> => {
  // Read only where a climb is asked for: a scrub reads one sample at a time.
  const reached =
    stats.includes("ascent") || stats.includes("descent")
      ? rangeTotals(series, cumulative, { from: 0, to: point.distance })
      : null;
  const values: Record<ReadoutStat, number | null> = {
    ascent: reached?.ascent ?? null,
    descent: reached?.descent ?? null,
    distance: point.distance,
    elevation: point.elevation,
  };

  return {
    cells: stats.flatMap((key) => {
      const value = values[key];

      return value === null ? [] : [{ key, value }];
    }),
    grade: gradeAt(series.points, point.distance),
    stretch: classAt(stretches, point.distance),
  };
};
