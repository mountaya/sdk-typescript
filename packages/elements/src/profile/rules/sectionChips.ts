/**
 * What a section chip under a profile states about its leg, as figures before any of them is
 * written for a reader.
 *
 * A chip is as wide as its leg and says a few figures about it; which figures, in which order, and
 * what its grade is are the rule, and how each is written is the formatters'. It renders nothing.
 */

import { convertSlope } from "../../units/rules/conversions.js";
import type { ItinerarySegmentRowMetrics } from "./sections.js";

/** One figure a section chip can state, each about its leg alone. */
export type SectionChipStat = "ascent" | "descent" | "distance" | "grade";

/**
 * DEFAULT_SECTION_CHIP_STATS is what a chip states where its caller names nothing: its leg's
 * length and climb, the two a reader compares two legs on.
 */
export const DEFAULT_SECTION_CHIP_STATS: readonly SectionChipStat[] = ["distance", "ascent"];

/** One figure a chip states: which it is, and its value in meters or degrees. */
export interface SectionChipCell {
  readonly key: SectionChipStat;
  readonly value: number;
}

/** The figures of a leg a chip reads. */
type SectionFigures = Pick<
  ItinerarySegmentRowMetrics,
  "sectionAscent" | "sectionDescent" | "sectionDistance"
>;

/**
 * sectionGrade states a leg's average slope, in degrees: its climb less its loss, over its
 * length.
 *
 * The average rather than the steepest meter: a chip a few characters wide is read as "how hard
 * is this leg", and a maximum stated in that space reads as an average anyway. The itinerary's
 * true maximum is the stat strip's, where there is room to name it.
 *
 * @returns The grade, or `null` where a figure is missing or the leg has no length.
 */
export const sectionGrade = ({
  sectionAscent,
  sectionDescent,
  sectionDistance,
}: SectionFigures): number | null =>
  sectionDistance === null ||
  sectionDistance <= 0 ||
  sectionAscent === null ||
  sectionDescent === null
    ? null
    : convertSlope((sectionAscent - sectionDescent) / sectionDistance, "ratio", "degrees");

/**
 * sectionChipCells answers the figures a section chip states about its leg, in the order asked.
 *
 * Each is the leg's own: its length, its climb and its loss, stated positive as the wire states
 * them, and its average grade ({@link sectionGrade}). A figure with no value takes no cell, so a
 * leg of an itinerary with no elevation states its length alone.
 *
 * @param metrics The leg's figures, as a segment row states them.
 * @param stats The figures asked for, in the order the chip states them.
 * @default stats {@link DEFAULT_SECTION_CHIP_STATS}
 * @returns One cell per figure asked that has a value.
 */
export const sectionChipCells = (
  metrics: SectionFigures,
  stats: readonly SectionChipStat[] = DEFAULT_SECTION_CHIP_STATS,
): SectionChipCell[] => {
  const values: Record<SectionChipStat, number | null> = {
    ascent: metrics.sectionAscent,
    descent: metrics.sectionDescent,
    distance: metrics.sectionDistance,
    grade: sectionGrade(metrics),
  };

  return stats.flatMap((key) => {
    const value = values[key];

    return value === null ? [] : [{ key, value }];
  });
};
