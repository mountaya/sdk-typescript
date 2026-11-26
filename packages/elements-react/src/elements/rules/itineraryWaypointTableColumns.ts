import type { ReactNode } from "react";

import {
  DEFAULT_WAYPOINT_TABLE_COLUMNS,
  type ItineraryWaypointRow,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

/**
 * One column the waypoint table draws for itself.
 *
 * Each key names a `strings.table` entry, so a caller choosing which columns appear is choosing
 * from a list they can also translate.
 *
 * `waypoint` rather than `segment`, and that is the whole difference between this list and the
 * segment table's: a row is a PLACE here, so the naming column names a place. The measuring columns
 * are the same words on purpose: `distance`, `elevation`, `altitude` mean the same thing whichever
 * table states them, and giving them two vocabularies would make one product read as two.
 */
export type ItineraryWaypointTableColumnKey =
  | "waypoint"
  | "profile"
  | "distance"
  | "elevation"
  | "altitude"
  | "amenities"
  | "cutoff"
  | "properties";

/** A column of the caller's own, rendered exactly where they put it. */
export interface ItineraryWaypointTableColumn {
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
   * Handed the whole row AND the units the table is drawing in, for the same reason the segment
   * table's is: a column stating a pace in km/h beside a distance in miles is not two choices, it
   * is one table contradicting itself. `row.id` is the waypoint's own id, NOT unique across rows on
   * a loop, where one place is passed twice. Key by `row.key` and look data up by `row.id`.
   */
  readonly cell: (row: ItineraryWaypointRow, units: UnitFormatOptions) => ReactNode;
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
export type ItineraryWaypointTableColumnSpec =
  | ItineraryWaypointTableColumnKey
  | ItineraryWaypointTableColumn;

/**
 * DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS is the columns shown when a caller does not choose.
 *
 * The place, its shape, how far, how much climb, and what is there, which is the column this table
 * exists for and the one a segment table cannot have.
 *
 * `altitude`, `cutoff` and `properties` ship and are off by default, on the same reasoning the
 * segment table's optional columns use: each is empty on an itinerary that does not carry it, and
 * three blank columns read as a broken table where three absent ones read as a table about
 * distance, climb and services. A race publishing cut-offs lists them.
 */
export const DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS: readonly ItineraryWaypointTableColumnSpec[] =
  DEFAULT_WAYPOINT_TABLE_COLUMNS;
