/**
 * What the readout a right-click or a long press opens on a map states, as a model: the point of
 * interest and the zone drawn there, the band the classic overlay draws, the terrain read off the
 * elevation tiles, and the coordinates, each where the map holds it.
 *
 * The rows name their words and hold their values; an element writes each in the reader's words
 * and measures. Nothing here reads the map: the map gathers what stands at the point and hands it
 * in.
 */
import type { DataSchema, RestSchema } from "@mountaya/client";

import { formatLngLat } from "../../geo/rules/formatLngLat.js";
import { aspectCardinal } from "../../geo/rules/terrain.js";
import { slopeRampColor } from "../../profile/rules/slopeRamp.js";
import { omtCategoryToPoiEnum } from "./pois.js";
import { zoneLevelColors } from "./zones.js";

/**
 * The eighth of the compass an aspect faces, as `aspectCardinal` names it. Written here rather
 * than imported, so the readout's declarations name no module of the renderer's chunk.
 */
type ReadoutCardinal = "E" | "N" | "NE" | "NW" | "S" | "SE" | "SW" | "W";

/**
 * READOUT_DETAIL_ZOOM is the zoom from which the readout names the point of interest, the terrain
 * and the zone, and from which a map reads the elevation tiles its terrain needs.
 */
export const READOUT_DETAIL_ZOOM = 13;

/** How many places of a degree a copy writes each coordinate to. */
const COPY_DECIMALS = 5;

/** The measure a classic overlay's band is written in, by its slug. */
export type ReadoutMeasure = "distance" | "humidity" | "snowfall" | "speed" | "temperature";

/**
 * How each classic overlay's band is written: its measure, a scale from the tile's unit to the
 * measure's, and the travel-rate form a speed is written at whatever the reader's pace, since a
 * wind is no travel rate. An overlay this table does not name states its moment alone.
 */
const overlayReadouts: Readonly<
  Record<
    string,
    {
      readonly measure: ReadoutMeasure;
      readonly pace?: "per-time" | undefined;
      readonly scale?: number | undefined;
    }
  >
> = {
  humidity: { measure: "humidity" },
  // A snow depth is stated in meters, and written as a snowfall, in centimeters.
  snowdepth: { measure: "snowfall", scale: 100 },
  "snowfall-daily": { measure: "snowfall" },
  "snowfall-hourly": { measure: "snowfall" },
  "temperature-actual": { measure: "temperature" },
  "temperature-perceived": { measure: "temperature" },
  "temperature-soil": { measure: "temperature" },
  visibility: { measure: "distance" },
  wind: { measure: "speed", pace: "per-time" },
};

/** What the map holds at the point a readout opens on. */
export interface ReadoutInput {
  /** The point, `[longitude, latitude]`. */
  readonly position: readonly [number, number];
  /** The camera's zoom when the readout opened. */
  readonly zoom: number;
  /** The terrain read off the elevation tiles, or `null` where the map holds no reading. */
  readonly terrain: {
    readonly elevation: number | null;
    readonly slope: number | null;
    readonly aspect: number | null;
  } | null;
  /** The topmost point of interest drawn there: its name and the category its tile states. */
  readonly poi: { readonly name: string; readonly category: string } | null;
  /** The topmost zone drawn there, its window's bounds in Unix seconds as its tile states them. */
  readonly zone: {
    readonly name: string;
    readonly description: string;
    readonly level: string;
    readonly startAt: number | null;
    readonly endAt: number | null;
  } | null;
  /** The classic overlay the map draws: its slug, its name, and whether its tiles are vector. */
  readonly overlay: {
    readonly slug: string;
    readonly name: string;
    readonly vector: boolean;
  } | null;
  /** The band of the first of the overlay's features at the point stating one. */
  readonly band: { readonly min: number | null; readonly max: number | null } | null;
  /** The moment the map shows, in epoch milliseconds, or `null`. */
  readonly instant: number | null;
}

/** A terrain reading of the readout. */
export type ReadoutReading =
  | { readonly reading: "altitude"; readonly value: number; readonly word: "readout.altitude" }
  | {
      readonly reading: "slope";
      readonly value: number;
      readonly color: string;
      readonly word: "readout.slope";
    }
  | {
      readonly reading: "aspect";
      readonly value: number;
      readonly cardinal: ReadoutCardinal | null;
      readonly cardinalWord: `readout.aspects.${ReadoutCardinal}` | null;
      readonly word: "readout.aspect";
    };

/** A row of the readout, in the order the readout states them. */
export type ReadoutRow =
  | {
      readonly row: "poi";
      readonly name: string | null;
      readonly category: DataSchema.PoiCategory | null;
      readonly label: string;
    }
  | {
      readonly row: "band";
      readonly overlay: string;
      readonly measure: ReadoutMeasure;
      readonly pace: "per-time" | null;
      readonly values: readonly number[];
      readonly word: "readout.overlayRange" | null;
      readonly time: { readonly moment: number; readonly word: "readout.overlayTime" } | null;
    }
  | { readonly row: "terrain"; readonly readings: readonly ReadoutReading[] }
  | { readonly row: "instant"; readonly moment: number; readonly word: "readout.overlayTime" }
  | {
      readonly row: "coordinates";
      readonly text: string;
      readonly copy: string;
      readonly word: "readout.coordinates";
    }
  | { readonly row: "zoom-in"; readonly word: "readout.zoomInForDetails" }
  | {
      readonly row: "zone";
      readonly name: string | null;
      readonly description: string | null;
      readonly level: string;
      readonly levelWord: `readout.zoneLevels.${RestSchema.ZoneLevel}` | null;
      readonly color: string;
      readonly window: {
        readonly start: number | null;
        readonly end: number | null;
        readonly word:
          | "readout.zoneWindowFrom"
          | "readout.zoneWindowRange"
          | "readout.zoneWindowUntil";
      } | null;
      readonly word: "readout.zone";
    };

/**
 * The word a category is read as: the resolver's, else its English title. Answered by the host,
 * as a search result words its category.
 */
export type ReadoutCategoryLabel = (category: DataSchema.PoiCategory) => string | null | undefined;

/** A wire value made readable: underscores read as spaces and the first letter capitalized. */
const titled = (value: string): string => {
  const cleaned = value.replace(/_/g, " ");

  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
};

/** A text that states nothing reads as none. */
const stated = (text: string): string | null => (text === "" ? null : text);

/** A bound that is a finite number, or none. */
const bound = (value: number | null | undefined): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * A coordinate as a copy writes it: its exact binary value to five places, rounded half away
 * from zero, with no sign where it rounds to zero.
 */
const copied = (value: number): string => {
  const text = value.toFixed(COPY_DECIMALS);

  return /^-0\.0+$/.test(text) ? text.slice(1) : text;
};

/** Whether a wire zone level is one the contract names. */
const isZoneLevel = (level: string): level is RestSchema.ZoneLevel =>
  Object.hasOwn(zoneLevelColors, level);

/** The band row, or null where the overlay states no band the table can write. */
const bandRow = (input: ReadoutInput): ReadoutRow | null => {
  const readout = input.overlay?.vector ? overlayReadouts[input.overlay.slug] : undefined;
  const min = bound(input.band?.min);
  const max = bound(input.band?.max);
  if (input.overlay === null || readout === undefined || (min === null && max === null)) {
    return null;
  }

  const scale = readout.scale ?? 1;
  const values = [min, max]
    .filter((value): value is number => value !== null)
    .map((value) => value * scale);
  const distinct = values.length === 2 && values[0] !== values[1] ? values : values.slice(0, 1);

  return {
    measure: readout.measure,
    overlay: input.overlay.name,
    pace: readout.pace ?? null,
    row: "band",
    time: input.instant === null ? null : { moment: input.instant, word: "readout.overlayTime" },
    values: distinct,
    word: distinct.length === 2 ? "readout.overlayRange" : null,
  };
};

/** The terrain row, or null where the reading states nothing. */
const terrainRow = (terrain: NonNullable<ReadoutInput["terrain"]>): ReadoutRow | null => {
  const readings: ReadoutReading[] = [];
  if (terrain.elevation !== null) {
    readings.push({ reading: "altitude", value: terrain.elevation, word: "readout.altitude" });
  }
  if (terrain.slope !== null) {
    readings.push({
      color: slopeRampColor(terrain.slope),
      reading: "slope",
      value: terrain.slope,
      word: "readout.slope",
    });
  }
  if (terrain.aspect !== null) {
    const cardinal = aspectCardinal(terrain.aspect);
    readings.push({
      cardinal,
      cardinalWord: cardinal === null ? null : `readout.aspects.${cardinal}`,
      reading: "aspect",
      value: terrain.aspect,
      word: "readout.aspect",
    });
  }

  return readings.length === 0 ? null : { readings, row: "terrain" };
};

/** The zone row. */
const zoneRow = (zone: NonNullable<ReadoutInput["zone"]>): ReadoutRow => {
  const start = zone.startAt === null ? null : zone.startAt * 1000;
  const end = zone.endAt === null ? null : zone.endAt * 1000;
  const known = isZoneLevel(zone.level);

  return {
    color: known ? zoneLevelColors[zone.level as RestSchema.ZoneLevel] : zoneLevelColors.info,
    description: stated(zone.description),
    level: zone.level,
    levelWord: known ? `readout.zoneLevels.${zone.level as RestSchema.ZoneLevel}` : null,
    name: stated(zone.name),
    row: "zone",
    window:
      start !== null && end !== null
        ? { end, start, word: "readout.zoneWindowRange" }
        : start !== null
          ? { end: null, start, word: "readout.zoneWindowFrom" }
          : end !== null
            ? { end, start: null, word: "readout.zoneWindowUntil" }
            : null,
    word: "readout.zone",
  };
};

/**
 * readoutRows answers what a map's readout states at a point, each row only where the map holds
 * it, in this order: at the detail zoom, 13 and above, the point of interest; at any zoom, the
 * band the classic overlay draws, for a vector overlay the readout's table names; at the detail
 * zoom, the terrain's altitude, slope and aspect; the moment alone, for a vector overlay whose band
 * is not stated; the coordinates, always; below the detail zoom, an invitation to zoom in; and at
 * the detail zoom, the zone.
 *
 * A row holds no place link, no waypoint action and no street-level view: those are the editor's
 * and the embed page's own.
 *
 * @param input What the map holds at the point.
 * @param categoryLabel The reader's word for a point of interest's category; without it, or for a
 *   category it has no word for, the category's English title.
 * @returns The rows, in order.
 */
export const readoutRows = (
  input: ReadoutInput,
  categoryLabel?: ReadoutCategoryLabel,
): readonly ReadoutRow[] => {
  const detail = input.zoom >= READOUT_DETAIL_ZOOM;
  const rows: ReadoutRow[] = [];

  if (detail && input.poi !== null) {
    const category = omtCategoryToPoiEnum(input.poi.category);
    rows.push({
      category,
      label:
        category === null
          ? titled(input.poi.category)
          : (categoryLabel?.(category) ?? titled(category.toLowerCase())),
      name: stated(input.poi.name),
      row: "poi",
    });
  }

  const band = bandRow(input);
  if (band !== null) {
    rows.push(band);
  }

  if (detail && input.terrain !== null) {
    const terrain = terrainRow(input.terrain);
    if (terrain !== null) {
      rows.push(terrain);
    }
  }

  if (band === null && input.overlay?.vector === true && input.instant !== null) {
    rows.push({ moment: input.instant, row: "instant", word: "readout.overlayTime" });
  }

  const [longitude, latitude] = input.position;
  rows.push({
    copy: `${copied(latitude)}, ${copied(longitude)}`,
    row: "coordinates",
    text: formatLngLat(input.position) ?? "",
    word: "readout.coordinates",
  });

  if (!detail) {
    rows.push({ row: "zoom-in", word: "readout.zoomInForDetails" });
  }

  if (detail && input.zone !== null) {
    rows.push(zoneRow(input.zone));
  }

  return rows;
};
