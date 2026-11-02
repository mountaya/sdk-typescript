import type { OverlayFeature } from "@mountaya/elements/map-client";

/**
 * The terrain readings a right-click states, in the order it states them: the elevation
 * profile's reading order (altitude, slope, aspect), then the class the steepness overlay puts
 * the slope in.
 *
 * It is the readout's allow-list as well as its order. A property outside it never becomes a
 * row: a vector overlay's features carry their own band bounds and metadata (`minValue`,
 * `unit`, `isLowestContour`), which the overlay's band sentence states and a bare row would
 * only repeat without a unit.
 */
const READOUT_KEYS = ["elevation", "slope", "aspect", "steepness_class"] as const;

/** ContextMenuReadoutKey names one terrain reading a right-click can state. */
export type ContextMenuReadoutKey = (typeof READOUT_KEYS)[number];

/**
 * ContextMenuReadoutRow is one terrain reading under a right-click: which reading it is, and
 * its value as the map resolved it.
 *
 * The value is raw. `elevation` is in meters, `slope` in degrees, `aspect` a compass bearing in
 * degrees and `steepness_class` the class's own label, and a surface formats each in the
 * reader's units and language.
 */
export interface ContextMenuReadoutRow {
  /** Which reading the row states. */
  readonly key: ContextMenuReadoutKey;
  /** The reading's value, never null. */
  readonly value: string | number | boolean;
}

/**
 * contextMenuReadout picks the terrain readings a right-click states out of the features under
 * the cursor, in the order it states them.
 *
 * `features` is the context menu's `overlayFeatures`: the terrain sample, which carries these
 * readings, among whatever the active overlay painted at the point. Each reading is taken from
 * the first feature that holds it with a value other than null, so a reading appears once even
 * when two features carry it, and a reading no feature holds has no row. The answer is empty
 * when no terrain is loaded under the cursor.
 *
 * @example
 * ```ts
 * declare const features: OverlayFeature[];
 * declare const show: (text: string) => void;
 *
 * for (const row of contextMenuReadout(features)) {
 *   if (row.key === "elevation" && typeof row.value === "number") {
 *     show(formatElevation(row.value, { language: "en", length: "metric" }));
 *   }
 * }
 * ```
 */
export const contextMenuReadout = (
  features: readonly OverlayFeature[],
): ContextMenuReadoutRow[] => {
  const rows: ContextMenuReadoutRow[] = [];
  for (const key of READOUT_KEYS) {
    const value = features.find((feature) => feature[key] != null)?.[key];
    if (value != null) {
      rows.push({ key, value });
    }
  }

  return rows;
};
