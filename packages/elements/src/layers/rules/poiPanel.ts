/** One row a points-of-interest picker offers: a drawn manifest key, or a curated group of them. */
export interface PoiPanelRow {
  /** The manifest key, or the group's id. */
  readonly id: string;
  /** A group's own label, a key's from the labels handed in, else the key itself. */
  readonly label: string;
  /** The glyph role a group names to draw beside its label, where it names one. */
  readonly glyph: string | undefined;
  /** The drawn keys the row's toggle drives, and none that is not drawn. */
  readonly keys: readonly string[];
  /** Whether the row is on: while any key it drives is shown. */
  readonly visible: boolean;
}

/** What a points-of-interest picker reads: what the map draws and shows, and how it is curated. */
export interface PoiPanelRowsInput {
  /** The manifest keys drawn at the points-of-interest rank, in the order drawn. */
  readonly drawn: readonly string[];
  /** Whether a drawn key is shown, as the map answers it. */
  readonly isKeyVisible: (key: string) => boolean;
  /** Restricts the rows to these keys, in this order. Every drawn key, where omitted. */
  readonly keys?: readonly string[] | undefined;
  /** Curated groups, a row each, in this order. They supersede `keys`. */
  readonly groups?:
    | readonly {
        readonly id: string;
        readonly label: string;
        readonly keys: readonly string[];
        readonly glyph?: string | undefined;
      }[]
    | undefined;
  /**
   * The ids of the groups an application holds on, where it holds that state itself: a group row
   * then reads it rather than the map.
   */
  readonly activeGroups?: readonly string[] | undefined;
  /** A label per manifest key, for a row of a key. A key with no entry is labelled by itself. */
  readonly labels?: Readonly<Record<string, string>> | undefined;
}

/** The rows a points-of-interest picker offers, and its master row. */
export interface PoiPanelRows {
  /** The rows, in order. None where nothing is drawn, and the picker then shows nothing. */
  readonly rows: readonly PoiPanelRow[];
  /** Whether the master row, which turns the whole overlay on and off, is on: while any row is. */
  readonly anyVisible: boolean;
}

/**
 * poiPanelRows resolves the rows a points-of-interest picker offers and whether each is on.
 *
 * A row is offered only for what is drawn. A curated key whose overlay is not drawn would render
 * a toggle that reports success and changes nothing. A group survives on any of its keys being
 * drawn and then drives the drawn ones alone, where the alternative drops a whole concept
 * because one of the layers behind it is absent, which is the manifest's business and not the
 * reader's. The master row reads the rows rather than a flag of its own, so it can never say the
 * overlay is off while a row under it is on.
 *
 * @example
 * ```ts
 * import { poiPanelRows } from "@mountaya/elements/layers";
 *
 * const { anyVisible, rows } = poiPanelRows({
 *   drawn: ["spring", "parking"],
 *   groups: [{ id: "water", keys: ["spring", "fountain"], label: "Water" }],
 *   isKeyVisible: () => true,
 * });
 * ```
 */
export const poiPanelRows = ({
  activeGroups,
  drawn,
  groups,
  isKeyVisible,
  keys,
  labels,
}: PoiPanelRowsInput): PoiPanelRows => {
  const rows: readonly PoiPanelRow[] =
    groups === undefined
      ? (keys === undefined ? drawn : keys.filter((key) => drawn.includes(key))).map((key) => ({
          glyph: undefined,
          id: key,
          keys: [key],
          // The key is the manifest's, so the label is read as the record's own entry: a concept
          // named `constructor` is labelled by its key and not by what every object inherits.
          label: labels !== undefined && Object.hasOwn(labels, key) ? (labels[key] ?? key) : key,
          visible: isKeyVisible(key),
        }))
      : groups
          .map((group) => {
            const groupKeys = group.keys.filter((key) => drawn.includes(key));

            return {
              glyph: group.glyph,
              id: group.id,
              keys: groupKeys,
              label: group.label,
              visible:
                activeGroups === undefined
                  ? groupKeys.some(isKeyVisible)
                  : activeGroups.includes(group.id),
            };
          })
          .filter((row) => row.keys.length > 0);

  return { anyVisible: rows.some((row) => row.visible), rows };
};

/**
 * poiPanelNoteZoom answers the zoom below which a points-of-interest picker says the overlay draws
 * nothing: the overlay's floor zoom, and no zoom at all where it states none or one that is no
 * number, so the note is never raised there.
 *
 * The note is what the picker says while the camera stands below it, never at it.
 *
 * @param minZoom The zoom below which the overlay draws nothing.
 */
export const poiPanelNoteZoom = (minZoom: number | undefined): number =>
  minZoom === undefined || Number.isNaN(minZoom) ? Number.NEGATIVE_INFINITY : minZoom;
