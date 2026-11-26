import type { ReactNode } from "react";

import {
  DEFAULT_SEGMENT_TABLE_COLUMNS,
  type ItinerarySegmentRow,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

/**
 * One column the table draws for itself.
 *
 * Each key names a `strings.table` entry, so a caller choosing which columns appear is choosing
 * from a list they can also translate.
 */
export type ItinerarySegmentTableColumnKey =
  | "segment"
  | "profile"
  | "distance"
  | "elevation"
  | "altitude"
  | "duration"
  | "difficulty";

/** A column of the caller's own, rendered exactly where they put it. */
export interface ItinerarySegmentTableColumn {
  /** Keys the React child, and distinguishes a caller's column from a built-in key. */
  readonly id: string;
  /**
   * The column's heading and, in the stacked layout, the label half of its label/value pair.
   *
   * A plain string rather than a `strings` key, unlike ours: this is the caller's column for the
   * caller's data, and they hold their own translations. Ours are ours.
   */
  readonly header: string;
  /**
   * What the cell holds. Return `null` for a row this column has nothing for.
   *
   * Handed the whole row AND the units the table is drawing in: a cut-off time is computed from
   * `row.metrics.distance` and a pace, and a column stating a pace in km/h beside a distance in
   * miles is not two choices, it is one table contradicting itself. `row.id` is the leg's own id,
   * which is what a caller keys their data by.
   */
  readonly cell: (row: ItinerarySegmentRow, units: UnitFormatOptions) => ReactNode;
  /**
   * Which way the contents sit in the cell.
   *
   * @default "start"
   */
  readonly align?: "start" | "center" | "end" | undefined;
}

/**
 * A column, ours or theirs.
 *
 * One list rather than ours-then-yours, so a caller can reorder, drop or interleave. A string is
 * a built-in and an object is the caller's, which TypeScript narrows on `typeof` with no
 * discriminant field and no predicate helper.
 */
export type ItinerarySegmentTableColumnSpec =
  | ItinerarySegmentTableColumnKey
  | ItinerarySegmentTableColumn;

/**
 * DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS is the columns shown when a caller does not choose.
 *
 * The leg's name, its shape, how far and how much: what a roadbook is read for. `altitude`,
 * `duration` and `difficulty` ship and are off by default for the same reason: each is empty on an
 * itinerary that does not carry it, and three blank columns read as a broken table where three
 * absent ones read as a table about distance and climb. A caller who has them lists them.
 *
 * A caller's own columns are appended, interleaved or substituted by passing this list back with
 * theirs in it.
 */
export const DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS: readonly ItinerarySegmentTableColumnSpec[] =
  DEFAULT_SEGMENT_TABLE_COLUMNS;
