/**
 * What the stat strip over a profile states, as figures before any of them is written for a
 * reader.
 *
 * The strip is one row that states the whole itinerary and follows the cursor while a scrub
 * stands, rather than a second row that appears beside it. Which figures, in which order, and
 * which of them the cursor takes over are the rule; how each is written is the formatters'. It
 * renders nothing.
 */

import type { ResolvedCharacteristics } from "./sections.js";

/** One figure the stat strip can state. */
export type StatStripStat =
  | "ascent"
  | "descent"
  | "difficulty"
  | "distance"
  | "duration"
  | "elevation"
  | "grade";

/**
 * DEFAULT_STAT_STRIP_STATS is what the strip states where its caller names nothing: the
 * itinerary's length, its climb, its loss and its highest point.
 *
 * The steepest grade is not among them, since a maximum stated beside three totals reads as an
 * average, and neither is the duration nor the difficulty, which no geometry implies.
 */
export const DEFAULT_STAT_STRIP_STATS: readonly StatStripStat[] = [
  "distance",
  "ascent",
  "descent",
  "elevation",
];

/**
 * One figure the strip states: which it is, and its value in meters, seconds or degrees, but the
 * difficulty, which is the itinerary's own word as written.
 */
export type StatStripCell =
  | { readonly key: Exclude<StatStripStat, "difficulty">; readonly value: number }
  | { readonly key: "difficulty"; readonly value: string };

/** Where a scrub stands, as the strip reads it. */
export interface StatStripCursor {
  /** Meters from the start of the itinerary, of the sample the cursor stands on. */
  readonly distance: number;
  /** Meters above sea level, of that sample. */
  readonly elevation: number;
  /** The grade there, in degrees, or `null` where none reads. */
  readonly grade: number | null;
}

/** A figure, or nothing where it has no value. */
const figure = (
  key: Exclude<StatStripStat, "difficulty">,
  value: number | null | undefined,
): StatStripCell[] => (value === null || value === undefined ? [] : [{ key, value }]);

/**
 * statStripCells answers the figures the stat strip states, in the order asked.
 *
 * Each is the itinerary's: its length, its duration, its climb and its loss, its highest
 * altitude, its steepest grade and its hardest difficulty. While a scrub stands the cursor takes
 * over three of them, the distance, the altitude and the grade, each the cursor's own and never
 * the itinerary's in its place. A figure with no value takes no cell, so a 2D itinerary states no
 * climb rather than a climb of zero.
 *
 * @param characteristics The itinerary's figures, stated over derived.
 * @param cursor Where a scrub stands, or `null` where none does.
 * @param stats The figures asked for, in the order the strip states them.
 * @default stats {@link DEFAULT_STAT_STRIP_STATS}
 * @returns One cell per figure asked that has a value.
 */
export const statStripCells = (
  characteristics: ResolvedCharacteristics,
  cursor: StatStripCursor | null,
  stats: readonly StatStripStat[] = DEFAULT_STAT_STRIP_STATS,
): StatStripCell[] =>
  stats.flatMap((key): StatStripCell[] => {
    switch (key) {
      case "distance":
        return figure(key, cursor === null ? characteristics.distance : cursor.distance);
      case "duration":
        return figure(key, characteristics.duration);
      case "ascent":
        return figure(key, characteristics.ascent);
      case "descent":
        return figure(key, characteristics.descent);
      case "elevation":
        return figure(key, cursor === null ? characteristics.altitudeMax : cursor.elevation);
      case "grade":
        return figure(key, cursor === null ? characteristics.slopeMax : cursor.grade);
      case "difficulty": {
        const difficulty = characteristics.trailDifficultyMax;

        return difficulty === null || difficulty === undefined ? [] : [{ key, value: difficulty }];
      }
      default:
        return [];
    }
  });
