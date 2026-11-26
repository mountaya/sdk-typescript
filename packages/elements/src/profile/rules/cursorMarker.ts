/**
 * The map marker an element's cursor stands under: a profile's, and each table's.
 *
 * An element that a reader scrubs pins the point it stands on to the map beside it, as one marker
 * under an id of its own. Which write the marker takes as the cursor moves, and which marker the
 * element may take down, are decided here, against the marker calls a map answers. The cadence
 * of the writes is the binding's own. It renders nothing.
 */

import { MountayaElementsNotFoundError } from "../../errors/rules/errors.js";

/**
 * CURSOR_MARKER_GLYPH is the glyph an element's cursor marker is drawn with where its caller names
 * none: the filled pin.
 */
export const CURSOR_MARKER_GLYPH = "pin-filled";

/**
 * cursorMarkerIds are the ids each element pins its cursor marker under, unless its caller names
 * another: one each, so a profile and two tables over one map never move or take down each
 * other's pin.
 */
export const cursorMarkerIds = {
  profile: "mtya-profile-cursor",
  segmentTable: "mtya-segment-table-cursor",
  waypointTable: "mtya-waypoint-table-cursor",
} as const;

/** The marker calls of a map an element's cursor writes through. */
export interface CursorMarkerMap {
  addMarker(marker: {
    readonly color?: string | undefined;
    readonly glyph: string;
    readonly id: string;
    readonly lngLat: [number, number];
  }): void;
  /**
   * Moves the marker pinned under `id`.
   *
   * @throws {MountayaElementsNotFoundError} When no marker is pinned under `id`.
   */
  editMarker(id: string, patch: { readonly lngLat: [number, number] }): void;
  removeMarker(id: string): void;
}

/** What the marker an element added is drawn with. */
export interface CursorMarkerPin {
  readonly color: string | undefined;
  readonly glyph: string;
}

/** Where an element's cursor stands, and how its marker is drawn. */
export interface CursorMarkerPoint {
  /** The colour of the pin, or `undefined` for the map's own. */
  readonly color: string | undefined;
  readonly glyph: string;
  /** The id the marker is pinned under. */
  readonly id: string;
  /** Where the cursor stands, as `[longitude, latitude]`. */
  readonly lngLat: readonly [number, number];
}

/**
 * showCursorMarker pins an element's cursor marker where the cursor stands, and answers what the
 * pin is drawn with.
 *
 * A marker the element already added is moved by editing its position, so a popup opened on it
 * stays open; one whose colour or glyph changed is added again, since an edit cannot take a colour
 * off. A marker something else took down (another holder of the id, a host clearing the map) is
 * added again where the edit finds none.
 *
 * @param map The map the marker is pinned to.
 * @param pinned What the marker this element added is drawn with, or `null` where it added none.
 * @param point Where the cursor stands, and how its marker is drawn.
 * @returns What the marker is drawn with now.
 * @throws What the map throws for a write it refuses, but a missing marker on an edit.
 */
export const showCursorMarker = (
  map: CursorMarkerMap,
  pinned: CursorMarkerPin | null,
  point: CursorMarkerPoint,
): CursorMarkerPin => {
  const lngLat: [number, number] = [point.lngLat[0], point.lngLat[1]];

  if (pinned !== null && pinned.color === point.color && pinned.glyph === point.glyph) {
    try {
      map.editMarker(point.id, { lngLat });

      return pinned;
    } catch (error) {
      // The marker is gone, and is added again below. Any other failure is the map's own.
      if (!(error instanceof MountayaElementsNotFoundError)) {
        throw error;
      }
    }
  }

  map.addMarker({ color: point.color, glyph: point.glyph, id: point.id, lngLat });

  return { color: point.color, glyph: point.glyph };
};

/**
 * hideCursorMarker takes an element's cursor marker down where the cursor no longer stands, and
 * only where the element added it: a marker another holder of the id pinned is never its to take.
 *
 * @param map The map the marker is pinned to.
 * @param pinned What the marker this element added is drawn with, or `null` where it added none.
 * @param id The id the marker is pinned under.
 * @returns `null`: the element holds no marker after it.
 */
export const hideCursorMarker = (
  map: Pick<CursorMarkerMap, "removeMarker">,
  pinned: CursorMarkerPin | null,
  id: string,
): null => {
  if (pinned !== null) {
    map.removeMarker(id);
  }

  return null;
};
