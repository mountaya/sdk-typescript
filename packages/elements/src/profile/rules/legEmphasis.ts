/**
 * The leg a reader points at, lit on the map beside a profile or a table.
 *
 * The map holds one emphasis slot, written by whichever element a pointer is over, so which
 * element may write it and which may clear it is decided here, against the emphasis calls a map
 * answers. The stretch lit is the series cut between the leg's two ends (`lineBetween`), the same
 * line the chart drew. It renders nothing.
 */

import type { Feature, Geometry } from "geojson";

/** The emphasis calls of a map an element lights a leg through. */
export interface LegEmphasisMap {
  setEmphasis(
    feature: Feature | null,
    options?: { readonly color?: string | undefined } | undefined,
  ): void;
  clearEmphasis(): void;
}

/**
 * writeLegEmphasis lights the stretch an element points at on the map's emphasis slot, or takes
 * down what the element lit where it points at none, and answers whether the slot holds the
 * element's stretch afterwards.
 *
 * An element clears only a slot it wrote: two elements over one map would otherwise take turns
 * clearing each other's stretch as a pointer left one for the other, and an element that never
 * pointed at a leg leaves the slot as it found it.
 *
 * @param map The map whose emphasis slot is written.
 * @param lit Whether the slot holds this element's stretch.
 * @param stretch The stretch pointed at, or `null` where the element points at none.
 * @param color The colour the stretch is lit in, or `undefined` for the map's own.
 * @returns Whether the slot holds this element's stretch after the write.
 */
export const writeLegEmphasis = (
  map: LegEmphasisMap,
  lit: boolean,
  stretch: Geometry | null,
  color?: string,
): boolean => {
  if (stretch === null) {
    if (lit) {
      map.clearEmphasis();
    }

    return false;
  }

  map.setEmphasis({ geometry: stretch, properties: {}, type: "Feature" }, { color });

  return true;
};
