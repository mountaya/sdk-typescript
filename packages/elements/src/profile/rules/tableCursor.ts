/**
 * What an itinerary's tables write to the map beside them, and which of their rows they light.
 *
 * A table is read a row at a time. The row a reader points at pins the table's cursor marker on
 * the map: a segment row at the sample nearest the end of its leg, lighting the leg on the map's
 * emphasis slot, and a waypoint row at the sample nearest the place's pass, lighting none. The
 * map's own cursor lights the segment row of the leg it is over, unless the app names the row lit.
 * Each answer is given once here, for every binding of the tables. It renders nothing.
 */

import type { LineString } from "geojson";

import { activePointAt, type ElevationPoint, lineBetween, type ProfileRange } from "./elevation.js";
import { rowStandsFor } from "./rowMatch.js";
import type { ItinerarySegmentRow } from "./sections.js";

/** What a table writes to its map for the row a reader points at. */
export interface TableCursor {
  /** The sample the table's cursor marker is pinned at, or `null` where none is pinned. */
  readonly marker: ElevationPoint | null;
  /** The stretch lit on the map's emphasis slot, or `null` where none is lit. */
  readonly stretch: LineString | null;
}

/** The cursor of a table a reader points at no row of. */
const noRowCursor: TableCursor = { marker: null, stretch: null };

/**
 * segmentRowCursor answers what a segment table writes to its map for the row a reader points at:
 * its cursor marker at the sample of the series nearest the end of the row's leg, the earlier of
 * two as near, and the leg lit, the series cut between the leg's two ends.
 *
 * The stretch is cut out of the series rather than read off the leg's geometry, so a collapsed
 * group, one row standing for several legs, lights the run it stands for.
 *
 * @param points The itinerary's series.
 * @param row The row pointed at, or `null` for none.
 */
export const segmentRowCursor = (
  points: readonly ElevationPoint[],
  row: ProfileRange | null,
): TableCursor =>
  row === null
    ? noRowCursor
    : { marker: activePointAt(points, row.to), stretch: lineBetween(points, row.from, row.to) };

/**
 * waypointRowCursor answers what a waypoint table writes to its map for the row a reader points
 * at: its cursor marker at the sample of the series nearest the place's pass, the earlier of two
 * as near, and no leg lit.
 *
 * @param points The itinerary's series.
 * @param row The row pointed at, its `to` the meter the itinerary passes the place at, or `null`.
 */
export const waypointRowCursor = (
  points: readonly ElevationPoint[],
  row: Pick<ProfileRange, "to"> | null,
): TableCursor =>
  row === null ? noRowCursor : { marker: activePointAt(points, row.to), stretch: null };

/**
 * litSegmentId answers the segment whose row a segment table lights for its map: the one the app
 * names, which it goes on naming, and otherwise the one the map's cursor is over.
 *
 * @param highlighted The segment the app names, `null` where it names none to light, or
 *   `undefined` where it leaves the row to the map's cursor.
 * @param hovered The segment the map's cursor is over, or `null`.
 */
export const litSegmentId = (
  highlighted: string | null | undefined,
  hovered: string | null,
): string | null => (highlighted === undefined ? hovered : highlighted);

/**
 * isSegmentRowLit reports whether a segment table lights a row: the reader points at it, or it
 * stands for the lit segment ({@link litSegmentId}), a collapsed group's row standing for each of
 * its members.
 *
 * @param row The row.
 * @param pointedKey The key of the row the reader points at, or `null`.
 * @param litId The lit segment, or `null`.
 */
export const isSegmentRowLit = (
  row: Pick<ItinerarySegmentRow, "id" | "key" | "memberIds">,
  pointedKey: string | null,
  litId: string | null,
): boolean => row.key === pointedKey || rowStandsFor(row, litId);
