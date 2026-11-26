/**
 * Which table row a reader is pointing at, from a segment the map names or from a profile's
 * cursor.
 *
 * A map names the segment its tiles carry, and a profile's cursor stands at a distance; both light
 * one row of a segment table and one leg on the map, so each is answered once here. It renders
 * nothing.
 */

import type { ProfileRange } from "./elevation.js";
import { classAt } from "./scale.js";
import type { ItinerarySegmentRow } from "./sections.js";

/**
 * rowStandsFor reports whether a row answers to a segment's id: its own, or, where the row is a
 * collapsed group, one of the segments it stands for.
 *
 * A map reports the segment its tiles carry, which for a group is always a member and never the id
 * the row was given, so a row matched on its own id alone would light nothing on exactly the
 * itineraries that most need it.
 *
 * @param row The row.
 * @param id The segment's id, or nothing.
 */
export const rowStandsFor = (
  row: Pick<ItinerarySegmentRow, "id" | "memberIds">,
  id: string | null | undefined,
): boolean =>
  id !== null && id !== undefined && (row.id === id || row.memberIds?.includes(id) === true);

/**
 * rowAt answers the row a profile's cursor stands in: the one whose span holds the cursor's
 * distance, read as {@link classAt} reads a stretch.
 *
 * So the later of two rows holds the meter they share, the last meter of a row nothing follows
 * stays in that row, a row of no length holds nothing, and a distance in no row answers none. The
 * row the map lights and the stretch the hover card names are then one answer.
 *
 * @param rows The rows, each spanning its stretch of the distance axis.
 * @param distance Meters from the start of the itinerary.
 * @returns The row as given, or `null`.
 */
export const rowAt = <T extends ProfileRange>(rows: readonly T[], distance: number): T | null => {
  const found = classAt(
    rows.map((row, index) => ({ from: row.from, index, to: row.to })),
    distance,
  );

  return found === null ? null : (rows[found.index] ?? null);
};
