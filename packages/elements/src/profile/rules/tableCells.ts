/**
 * What each cell of an itinerary's tables states, as a model before any of it is written or drawn:
 * the segment table, a row per leg, and the waypoint table, a row per place.
 *
 * A cell's figures are numbers and its words are keys, so a table in any language, and a binding
 * in any framework, states the same facts in the same column. Formatting each figure is the
 * formatters'. It renders nothing.
 */

import { placeGlyph } from "../../icons/rules/fallback.js";
import type { IconProvider } from "../../icons/rules/provider.js";
import type { ProfileRange } from "./elevation.js";
import { formattedInstant } from "./instant.js";
import type { ItinerarySegmentRow, ItineraryWaypointRow } from "./sections.js";
import type { UnitFormatOptions } from "./units.js";
import { waypointPropertyValue } from "./waypointCard.js";

/** One column the segment table draws for itself. */
export type SegmentTableColumn =
  | "altitude"
  | "difficulty"
  | "distance"
  | "duration"
  | "elevation"
  | "profile"
  | "segment";

/**
 * DEFAULT_SEGMENT_TABLE_COLUMNS is the columns a segment table draws where its caller names
 * none: the leg's name, its shape, how far and how much, which is what a roadbook is read for.
 */
export const DEFAULT_SEGMENT_TABLE_COLUMNS: readonly SegmentTableColumn[] = [
  "segment",
  "profile",
  "distance",
  "elevation",
];

/**
 * What one cell of a segment row states. Figures are in meters and seconds, stated positive as
 * the wire states them, and `null` where the row has none.
 */
export type SegmentRowCell =
  | { readonly column: "segment"; readonly name: string }
  | {
      readonly column: "profile";
      /** The leg's stretch of the whole itinerary's sparkline, lit. */
      readonly lit: ProfileRange;
      /** The colour the stretch is lit in, or `null` for the table's own. */
      readonly color: string | null;
    }
  | {
      readonly column: "distance";
      /** The leg's own length. */
      readonly leg: number | null;
      /** The running distance at the leg's end, under it. */
      readonly total: number | null;
    }
  | {
      readonly column: "elevation";
      readonly ascent: number | null;
      readonly descent: number | null;
      /** The running ascent at the leg's end, under them: the climb alone. */
      readonly totalAscent: number | null;
    }
  | {
      readonly column: "altitude";
      /** The leg's altitude band, where both its ends are known. */
      readonly band: { readonly min: number; readonly max: number } | null;
      /** The one end known, the lower first, where the band is not. */
      readonly single: number | null;
    }
  | { readonly column: "duration"; readonly seconds: number | null }
  | { readonly column: "difficulty"; readonly text: string | null };

/** Whether a figure is a number a cell can state. */
const finite = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * segmentRowCell answers what one of the segment table's own columns states about a leg.
 *
 * The name; the whole itinerary's sparkline with the leg's own stretch lit in its colour; the
 * leg's distance over the running distance; its ascent and descent over the running ascent alone;
 * its altitude band, or the one end known where the other is not; its duration; and its
 * difficulty as the itinerary writes it, never translated, since the taxonomy is the itinerary's.
 *
 * @param row The leg's row.
 * @param column The column.
 * @returns The cell's model.
 */
export const segmentRowCell = (
  row: ItinerarySegmentRow,
  column: SegmentTableColumn,
): SegmentRowCell => {
  const { metrics } = row;

  switch (column) {
    case "segment":
      return { column, name: row.name };
    case "profile":
      return { color: row.color ?? null, column, lit: { from: row.from, to: row.to } };
    case "distance":
      return { column, leg: metrics.sectionDistance, total: metrics.distance };
    case "elevation":
      return {
        ascent: metrics.sectionAscent,
        column,
        descent: metrics.sectionDescent,
        totalAscent: metrics.ascent,
      };
    case "altitude": {
      const { altitudeMax: max, altitudeMin: min } = metrics;
      if (finite(min) && finite(max)) {
        return { band: { max, min }, column, single: null };
      }

      return { band: null, column, single: finite(min) ? min : finite(max) ? max : null };
    }
    case "duration":
      return { column, seconds: metrics.duration };
    case "difficulty":
      return { column, text: metrics.difficulty };
  }
};

/** One column the waypoint table draws for itself. */
export type WaypointTableColumn =
  | "altitude"
  | "amenities"
  | "cutoff"
  | "distance"
  | "elevation"
  | "profile"
  | "properties"
  | "waypoint";

/**
 * DEFAULT_WAYPOINT_TABLE_COLUMNS is the columns a waypoint table draws where its caller names
 * none: the place, its shape, how far, how much climb, and what is there.
 */
export const DEFAULT_WAYPOINT_TABLE_COLUMNS: readonly WaypointTableColumn[] = [
  "waypoint",
  "profile",
  "distance",
  "elevation",
  "amenities",
];

/**
 * What one cell of a waypoint row states. Figures are in meters, stated positive as the wire
 * states them, and `null` where the row has none.
 */
export type WaypointRowCell =
  | {
      readonly column: "waypoint";
      /** The glyph the place is marked with: its own where the set draws it, else the pin. */
      readonly glyph: string;
      /** The place's name, or the `profile` word an unnamed place is listed under. */
      readonly label: { readonly name: string } | { readonly word: "unlabelledWaypoint" };
    }
  | {
      readonly column: "profile";
      /** The stretch reaching the place, lit on the whole itinerary's sparkline. */
      readonly lit: ProfileRange;
    }
  | { readonly column: "distance"; readonly total: number }
  | {
      readonly column: "elevation";
      /** The climb since the previous place. */
      readonly ascent: number | null;
      /** The loss since the previous place. */
      readonly descent: number | null;
    }
  | { readonly column: "altitude"; readonly altitude: number | null }
  | {
      readonly column: "amenities";
      /** The services the place offers, in the order it states them. */
      readonly services: readonly string[];
    }
  | {
      readonly column: "cutoff";
      /** The place's cut-off as the caller's formatter writes it, or `null`. */
      readonly moment: string | null;
    }
  | {
      readonly column: "properties";
      /** The custom fields: each key, its author's label and its value by its declared format. */
      readonly fields: readonly {
        readonly key: string;
        readonly label: string;
        readonly value: string;
      }[];
    };

/** What a waypoint row's cells read beside the row. */
export interface WaypointRowCellOptions {
  /**
   * Writes a cut-off's instant, and a `date` field's, handed the instant each names. Without it
   * neither is stated; a value that names no instant is stated as it stands.
   */
  readonly formatCutoffAt?: ((instant: Date) => string) | undefined;
  /** The glyph set the table marks its places with. */
  readonly icons: Pick<IconProvider, "has">;
  /** The reader's language and length unit, which a custom field's value is written in. */
  readonly units: Pick<UnitFormatOptions, "language" | "length">;
}

/**
 * waypointRowCell answers what one of the waypoint table's own columns states about a place.
 *
 * The place's glyph, the fallback pin where the set cannot draw its own, and its name, or the
 * word an unnamed place is listed under; the whole itinerary's sparkline with the stretch reaching
 * the place lit; its running distance; the ascent and descent since the previous place; its
 * altitude; its services in the order it states them; its cut-off only through the caller's
 * formatter, since an instant needs a time zone only the caller holds; and its custom fields, each
 * written by the format its author declared.
 *
 * @param row The place's row.
 * @param column The column.
 * @param options The glyph set, the cut-off's formatter and the reader's units.
 * @returns The cell's model.
 */
export const waypointRowCell = (
  row: ItineraryWaypointRow,
  column: WaypointTableColumn,
  { formatCutoffAt, icons, units }: WaypointRowCellOptions,
): WaypointRowCell => {
  const { details, metrics } = row;

  switch (column) {
    case "waypoint":
      return {
        column,
        glyph: placeGlyph(icons, row.glyph),
        label: row.name === undefined ? { word: "unlabelledWaypoint" } : { name: row.name },
      };
    case "profile":
      return { column, lit: { from: row.from, to: row.to } };
    case "distance":
      return { column, total: metrics.distance };
    case "elevation":
      return { ascent: metrics.sectionAscent, column, descent: metrics.sectionDescent };
    case "altitude":
      return { altitude: metrics.altitude, column };
    case "amenities":
      return { column, services: details?.amenities ?? [] };
    case "cutoff": {
      const cutoffAt = details?.timing?.cutoffAt;

      return {
        column,
        moment:
          cutoffAt === undefined || formatCutoffAt === undefined
            ? null
            : formattedInstant(cutoffAt, formatCutoffAt),
      };
    }
    case "properties":
      return {
        column,
        fields: (details?.properties ?? []).map((property) => ({
          key: property.key,
          label: property.label,
          value: waypointPropertyValue(property, units, formatCutoffAt),
        })),
      };
  }
};
