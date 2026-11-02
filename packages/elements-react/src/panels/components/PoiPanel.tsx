import { memo, useCallback } from "react";

import { LayerRank, type MountayaMap } from "@mountaya/elements";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import { useZoomAtLeast } from "../../hooks/useCamera.js";
import { useDrawnLayerKeys } from "../../hooks/useDrawnLayerKeys.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { OptionRow } from "../../primitives/components/OptionRow.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope, useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/**
 * One curated concept, drawn by however many manifest keys it takes.
 *
 * A group is DATA, not a published taxonomy: the labels are the application's copy and the keys are
 * the manifest's, and both belong to the surface that curates them. The assembled studio folds a
 * long manifest into a handful of these; another application groups differently, or not at all.
 */
export interface PoiPanelGroup {
  /** Identifies the group to `activeGroups` and `onToggleGroup`. */
  readonly id: string;
  readonly label: string;
  /** The manifest keys this concept is drawn by. A row appears when any of them is drawn. */
  readonly keys: readonly string[];
  /** A glyph role drawn beside the label, for a group whose concept has an icon. */
  readonly glyph?: string | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["pois"] as const;

/** An override of the words {@link PoiPanel} renders. */
export type PoiPanelStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link PoiPanel}: which concepts it offers (every drawn key, a curated subset, or
 * curated groups), how they are labelled, and the handlers that take a toggle over from the map.
 */
export interface PoiPanelProps {
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: PoiPanelStrings | undefined;
  readonly style?: ElementStyle | undefined;
  /**
   * A label per manifest key. A key with no entry is shown as the key itself.
   *
   * The keys come from the layers manifest at runtime, so they cannot live in the static
   * `strings` contract the way the rest of this package's copy does. `"parking"` is legible
   * where a blank row is not, which is why the fallback is the key rather than an empty
   * string: the same call `localizedName` in `@mountaya/elements/i18n` makes for a slug.
   */
  readonly labels?: Readonly<Record<string, string>> | undefined;
  /**
   * Restricts the panel to these keys, in this order.
   *
   * For a consumer offering a curated subset (the assembled studio groups a few concepts out of a
   * longer manifest) rather than whatever the manifest happens to carry today.
   *
   * @default Every POI key drawn.
   */
  readonly keys?: readonly string[] | undefined;
  /**
   * Curated groups, one row each. Supersedes {@link keys}.
   *
   * The unit a user reasons about is rarely the manifest's: "water" is a spring, a drinking
   * tap and a fountain, and offering the three separately asks them to know which of the
   * three the map drew. A group collapses that into one row whose toggle drives every key it
   * names.
   */
  readonly groups?: readonly PoiPanelGroup[] | undefined;
  /**
   * The groups currently on, when the application owns that state.
   *
   * Unset, the panel reads the map. Set, it only renders what it is told: the pair `onToggleGroup`
   * completes, for a surface whose group state lives somewhere the map cannot answer for.
   */
  readonly activeGroups?: readonly string[] | undefined;
  /** Overrides what a group's toggle does, on the terms {@link onToggle} states. */
  readonly onToggleGroup?: ((id: string, visible: boolean) => void) | undefined;
  /**
   * Adds the master row above the categories, which turns the whole overlay on and off.
   *
   * Off by default: a panel offering one concept has nothing to master, and the row would read as a
   * duplicate of the only toggle under it.
   *
   * @default false
   */
  readonly showAllToggle?: boolean | undefined;
  /** Overrides what the master row does, on the terms {@link onToggle} states. */
  readonly onToggleAll?: ((visible: boolean) => void) | undefined;
  /**
   * The zoom below which the overlay draws nothing, so the panel can say so.
   *
   * Points of interest are tiled at street zooms, so a user who switched them on at country
   * scale sees an empty map and a panel full of lit toggles. The note names the reason; it
   * does not disable anything, because the toggles are still what the map will honour once
   * the camera arrives.
   */
  readonly minZoom?: number | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Overrides what a toggle does.
   *
   * Left unset, the panel drives the map. Set, it becomes presentational and the handler decides:
   * the same seam every control here offers.
   *
   * A write the handler makes to the map shows as the map reports it, whether the handler makes it
   * before it returns or after.
   */
  readonly onToggle?: ((key: string, visible: boolean) => void) | undefined;
}

/** One row the panel offers: a manifest key, or a curated group of them. */
interface PoiPanelRowModel {
  /** The manifest key, or the group's id. */
  readonly id: string;
  readonly label: string;
  readonly glyph: string | undefined;
  /** The drawn keys the row's toggle drives. */
  readonly keys: readonly string[];
  readonly visible: boolean;
}

/** What {@link poiPanelRows} reads: the three props that choose the rows, and the map's answers. */
interface PoiPanelRowsInput {
  readonly activeGroups: readonly string[] | undefined;
  /** The keys drawn at the points-of-interest rank, in the order drawn. */
  readonly drawn: readonly string[];
  readonly groups: readonly PoiPanelGroup[] | undefined;
  readonly keys: readonly string[] | undefined;
  readonly labels: Readonly<Record<string, string>> | undefined;
  readonly map: MountayaMap | null;
}

/**
 * poiPanelRows resolves the rows a panel offers and whether each is on.
 *
 * A row is offered only for what is drawn. A curated key whose overlay is not mounted would
 * render a toggle that reports success and changes nothing. A group survives on any of its keys
 * being drawn and then drives the drawn ones alone, where the alternative drops a whole concept
 * because one of the layers behind it is absent, which is the manifest's business and not the
 * user's.
 */
const poiPanelRows = ({
  activeGroups,
  drawn,
  groups,
  keys,
  labels,
  map,
}: PoiPanelRowsInput): readonly PoiPanelRowModel[] => {
  const isKeyVisible = (key: string): boolean => map?.isKeyVisible(key) ?? true;

  if (groups !== undefined) {
    return groups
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
  }

  const shown = keys === undefined ? drawn : keys.filter((key) => drawn.includes(key));

  return shown.map((key) => ({
    glyph: undefined,
    id: key,
    keys: [key],
    // The key is the manifest's, so the label is read as the record's own entry: a concept
    // named `constructor` is labelled by its key and not by what every object inherits.
    label: labels !== undefined && Object.hasOwn(labels, key) ? (labels[key] ?? key) : key,
    visible: isKeyVisible(key),
  }));
};

interface PoiPanelRowProps {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly glyph?: string | undefined;
  /** Handed back to `onToggle`, so one handler serves every row. */
  readonly id: string;
  readonly label: string;
  /** Called with the row's id and the state a press asks for. One identity for the panel's life. */
  readonly onToggle: (id: string, visible: boolean) => void;
}

/**
 * One row of the panel, behind a memo boundary of its own.
 *
 * `OptionRow` is memoized and takes a handler and children, which a list cannot hand it with one
 * identity per row. This row takes what compares by value (its id, its label, its state) and one
 * handler shared by every row, so a render of the panel reaches the rows that changed and no
 * other.
 */
const PoiPanelRow = memo(function PoiPanelRow({
  checked,
  disabled,
  glyph,
  id,
  label,
  onToggle,
}: PoiPanelRowProps) {
  return (
    <OptionRow
      checked={checked}
      disabled={disabled}
      kind="checkbox"
      label={label}
      onSelect={() => onToggle(id, !checked)}
    >
      {glyph === undefined ? null : <Glyph name={glyph} size={14} />}
      {checked ? <Glyph name="check" size={14} /> : null}
    </OptionRow>
  );
});

/**
 * PoiPanel toggles what the points-of-interest overlay draws, one concept at a time.
 *
 * The unit is the manifest's **key**, not the layer. A key is the wire's stable slug for a map
 * concept, and its own field description says clients group and toggle by it, because a single
 * concept is regularly drawn by more than one layer, a fill plus the symbol that labels it.
 * Offering layers instead would let a user hide the fill and leave the labels floating over
 * nothing, which reads as a rendering fault rather than a half-finished toggle.
 *
 * Rows come from what is actually drawn, so a manifest that gains a concept gains a row with no
 * release here. A map drawing no points of interest renders nothing rather than an empty panel
 * frame.
 *
 * The rows and their state are read off the map, and the panel follows the map's `displaychange`:
 * it renders again whenever the map reports a change of what it draws or shows, whoever made it. So
 * an overlay another surface mounts is listed as it is asked for, a key another surface hides reads
 * as hidden at once, and so does a write a handler makes after it returns, all with the camera at
 * rest. A camera move is no such change and costs the panel nothing, apart from the one render in
 * which the zoom crosses `minZoom`.
 *
 * The default list is the keys drawn **at the points-of-interest rank**. An unranked walk would
 * offer hillshade and slope beside the huts, which are not points of interest and are not what this
 * panel promises to toggle.
 */
export const PoiPanel = ({
  activeGroups,
  className,
  disabled = false,
  groups,
  keys,
  labels,
  minZoom,
  onToggle,
  onToggleAll,
  onToggleGroup,
  showAllToggle = false,
  strings,
  style,
}: PoiPanelProps) => {
  const map = useMountayaMap();
  const { pois } = useMountayaScopedStrings(SECTIONS, strings);
  const rootStyle = useMountayaTokenStyle(style);
  // The comparison rather than the zoom: the note below is all the camera decides here, so the
  // panel re-renders when the zoom crosses the threshold and not on every frame of a pinch. No
  // threshold is one every zoom has reached, which never flips.
  const zoomedIn = useZoomAtLeast(minZoom ?? Number.NEGATIVE_INFINITY);
  // The subscription that renders the panel again: the list is a new array after each change of
  // what the map draws or shows, so the visibility read below is as current as the list.
  const drawn = useDrawnLayerKeys(LayerRank.POI);

  const rows = poiPanelRows({ activeGroups, drawn, groups, keys, labels, map });
  // Read when a press lands and not captured when the handlers are built, so both keep one
  // identity for the panel's life and a row's memo holds across a render of the panel.
  const latest = useLatestRef({
    grouped: groups !== undefined,
    map,
    onToggle,
    onToggleAll,
    onToggleGroup,
    rows,
  });

  const toggle = useCallback(
    (id: string, visible: boolean) => {
      const current = latest.current;
      const override = current.grouped ? current.onToggleGroup : current.onToggle;

      if (override !== undefined) {
        override(id, visible);

        return;
      }

      for (const key of current.rows.find((row) => row.id === id)?.keys ?? []) {
        current.map?.setKeyVisibility(key, visible);
      }
    },
    [latest],
  );

  const toggleAll = useCallback(
    (_id: string, visible: boolean) => {
      const current = latest.current;

      if (current.onToggleAll !== undefined) {
        current.onToggleAll(visible);

        return;
      }

      for (const key of current.rows.flatMap((row) => row.keys)) {
        current.map?.setKeyVisibility(key, visible);
      }
    },
    [latest],
  );

  if (rows.length === 0) {
    return null;
  }

  // The master row reads the rows under it rather than holding a flag of its own, so it can
  // never claim the overlay is off while a category below it is lit.
  const anyVisible = rows.some((row) => row.visible);
  // A threshold that is not a number names no zoom to be below, so it raises no note.
  const zoomedOut = !zoomedIn && !Number.isNaN(minZoom);

  return (
    <ElementTokenScope>
      <div className={cx("mtya-panel", className)} style={rootStyle}>
        {showAllToggle ? (
          <div className="mtya-panel-section">
            <PoiPanelRow
              checked={anyVisible}
              disabled={disabled}
              id=""
              label={pois.displayOnMap}
              onToggle={toggleAll}
            />
          </div>
        ) : null}

        {zoomedOut ? (
          <p className="mtya-panel-note">
            <Glyph name="info" size={14} /> {pois.zoomWarning}
          </p>
        ) : null}

        <fieldset className="mtya-panel-section">
          <legend className="mtya-panel-heading">{pois.categories}</legend>
          {rows.map((row) => (
            <PoiPanelRow
              checked={row.visible}
              disabled={disabled}
              glyph={row.glyph}
              id={row.id}
              key={row.id}
              label={row.label}
              onToggle={toggle}
            />
          ))}
        </fieldset>
      </div>
    </ElementTokenScope>
  );
};
