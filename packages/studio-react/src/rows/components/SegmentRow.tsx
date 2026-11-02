import { Group, type MantineStyleProp } from "@mantine/core";
import { memo, type ReactNode, useCallback, useMemo } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import type {
  SegmentMergeDisabledReason,
  SegmentSplitDisabledReason,
} from "@mountaya/studio/strings";

import { type UseSegmentRowOptions, useSegmentRow } from "../../headless/hooks/useSegmentRow.js";
import { useStudioDispatchUnsafe } from "../../headless/hooks/useStudioDispatchUnsafe.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { SegmentColorCircle } from "../../segments/components/SegmentColorCircle.js";
import type { SegmentRowGroupActions } from "../../segments/components/SegmentRowMenu.js";
import { SegmentRowActions, type SegmentRowSpeed } from "./SegmentRowActions.js";
import { SegmentRowBody, type SegmentRowRename } from "./SegmentRowBody.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock", "segmentMenu", "segments"] as const;

/**
 * SegmentRowGroupRail is the chrome a GROUPED segment carries: the group's colour, where the
 * row sits in the run so the rail rounds off at its two ends, and the id of the group's chip,
 * which the row points `aria-describedby` at.
 *
 * Grouped rows are deliberately NOT nested, collapsed or accordioned. Every member stays a
 * full, individually editable row (that is the entire promise of grouping), so the only thing
 * membership adds to a row is a rail and a description.
 */
export interface SegmentRowGroupRail {
  readonly chipId?: string | undefined;
  readonly color: string;
  readonly isFirst: boolean;
  readonly isLast: boolean;
}

/**
 * SegmentRowChainOptions are what the verbs that reshape the chain AROUND the segment need:
 * insert, split and merge.
 *
 * **Its PRESENCE is the switch**: omit it and the row carries none of them, and no download
 * either, which is the honest state for an import draft and for a segment still being drawn,
 * whose callbacks would close over an id no endpoint has seen. The row suppresses them again on
 * its own while `unsavedHint` is set, for the same reason.
 */
export interface SegmentRowChainOptions {
  /**
   * The engine an insert beside the row opens in, for an activity that offers one engine alone.
   * Null for an activity no engine serves, whose row offers no insert. Omitted, an insert opens
   * in the segment's own engine, which an activity that offers both always serves.
   */
  readonly insertMode?: SegmentEditMode | null | undefined;
  readonly mergeNextDisabledReason?: SegmentMergeDisabledReason | null | undefined;
  readonly mergePreviousDisabledReason?: SegmentMergeDisabledReason | null | undefined;
  /**
   * The row above this one, null at the head.
   *
   * Inserting BEFORE row N is inserting after row N-1, and merging with the PREVIOUS segment
   * folds the row above into this one (the same server call aimed one step up the chain), so
   * both verbs resolve through this id rather than through a second prop each.
   */
  readonly previousSegmentId?: string | null | undefined;
  readonly splitDisabledReason?: SegmentSplitDisabledReason | null | undefined;
}

/**
 * SegmentRowProps are {@link UseSegmentRowOptions} plus what the row RENDERS.
 *
 * `ascent` and `distance` arrive formatted, `name` is the segment's own, and the three hints
 * are the resolved sentences the posture speaks with. Everything else the row needs (its
 * verbs, the rename machine, the hover surfaces) it derives.
 *
 * Two slots keep host concerns out of the row without a second component: `indicators` sits
 * between the name column and the actions (live-awareness badges, such as who is looking at
 * this segment or whether a run is touching it), and `trailing` sits just left of the `…` menu
 * for a control only some surfaces have.
 *
 * `chain` is the {@link SegmentRowChainOptions}: its presence is the switch for the verbs that
 * reshape the chain around the segment. `onExport` is the switch for the download, which a row
 * whose chain is carried offers only where it is given.
 */
export interface SegmentRowProps extends UseSegmentRowOptions {
  readonly ascent: string;
  readonly chain?: SegmentRowChainOptions | undefined;
  readonly color?: string | null | undefined;
  readonly deleteDisabled?: boolean | undefined;
  readonly distance: string;
  readonly distanceMeters?: number | null | undefined;
  readonly durationSeconds?: number | null | undefined;
  readonly group?: SegmentRowGroupActions | undefined;
  readonly groupRail?: SegmentRowGroupRail | undefined;
  readonly indicators?: ReactNode;
  readonly mode: SegmentEditMode;
  readonly name: string;
  /**
   * Downloads a segment, called with the row's own segment id. Present, a row whose chain is
   * carried offers Download segment in its menu; omitted, the row offers no download.
   *
   * Downloading a segment is a Map Publishing act, which the viewer's `publish` entitlement
   * answers and a row cannot read: the parent that holds the viewer passes it to a viewer holding
   * `publish` and leaves it out for any other. One function serves every row, so a list hands
   * the same reference to each and its rows' memo holds.
   */
  readonly onExport?: ((segmentId: string) => void) | undefined;
  readonly reasonMessage?: string | null | undefined;
  readonly speed?: number | null | undefined;
  readonly activityDefaultSpeed?: number | null | undefined;
  readonly trailing?: ReactNode;
}

/** The verbs `useSegmentRow` hands the row, two of which the chain bundle wires. */
type SegmentRowVerbs = ReturnType<typeof useSegmentRow>["actions"];

/** SegmentRowChainSource is what the row's chain verbs are built from. */
interface SegmentRowChainSource {
  readonly activitySlug: UseSegmentRowOptions["activitySlug"];
  /** The chain bundle, or undefined for a row that carries no chain verb. */
  readonly chain: SegmentRowChainOptions | undefined;
  readonly itineraryId: UseSegmentRowOptions["itineraryId"];
  readonly merge: SegmentRowVerbs["merge"];
  /** The segment's own engine, which both inserts open in where the chain names no other. */
  readonly mode: SegmentEditMode;
  readonly onFailure: UseSegmentRowOptions["onFailure"];
  readonly segmentId: string;
  readonly splitPick: SegmentRowVerbs["splitPick"];
}

/**
 * useSegmentRowChain builds the verbs that reshape the chain around one row: the two inserts,
 * the two merges and the split, with the reason each is refused.
 *
 * Both inserts open in THIS segment's engine, deliberately unlike the gutter, which asks. A
 * row-menu insert is aimed at the gap beside a specific segment, and that neighbour's engine is
 * almost always the one wanted; "change engine" is one item away when the guess is wrong. Where
 * the chain bundle names an `insertMode`, the activity offers that engine alone and both inserts
 * open in it: a segment kept in another engine is no reason to draw in one the activity lacks.
 * Where it names null, the activity offers no engine and the bundle carries neither insert.
 *
 * @returns The bundle the row's menu reads, held while its parts stand, or undefined for a row
 * with no chain bundle.
 */
const useSegmentRowChain = ({
  activitySlug,
  chain,
  itineraryId,
  merge,
  mode,
  onFailure,
  segmentId,
  splitPick,
}: SegmentRowChainSource) => {
  const { dispatch } = useStudioDispatchUnsafe();
  const previousSegmentId = chain?.previousSegmentId ?? null;
  // Null is an activity no engine serves, distinct from an omitted engine.
  const insertMode = chain?.insertMode === null ? null : (chain?.insertMode ?? mode);

  const insert = useCallback(
    async (afterSegmentId: string | null) => {
      if (insertMode === null) {
        return;
      }

      const result = await dispatch("studio.itinerary.segment.insertBegin", {
        activitySlug,
        afterSegmentId,
        itineraryId,
        mode: insertMode,
      });

      if (!result.ok) {
        onFailure?.({ result, verb: "insert" });
      }
    },
    [activitySlug, dispatch, insertMode, itineraryId, onFailure],
  );

  const chainable = chain !== undefined;

  return useMemo(
    () =>
      chainable
        ? {
            mergeNextDisabledReason: chain?.mergeNextDisabledReason ?? null,
            mergePreviousDisabledReason: chain?.mergePreviousDisabledReason ?? null,
            // Both gaps or neither: an activity no engine serves offers no insert.
            ...(insertMode === null
              ? {}
              : {
                  onInsertAfter: () => insert(segmentId),
                  onInsertBefore: () => insert(previousSegmentId),
                }),
            onMergeNext: () => {
              void merge(segmentId);
            },
            onMergePrevious: () => {
              if (previousSegmentId !== null) {
                void merge(previousSegmentId);
              }
            },
            onSplit: splitPick,
            splitDisabledReason: chain?.splitDisabledReason ?? null,
          }
        : undefined,
    [
      chain?.mergeNextDisabledReason,
      chain?.mergePreviousDisabledReason,
      chain?.splitDisabledReason,
      chainable,
      insert,
      insertMode,
      merge,
      previousSegmentId,
      segmentId,
      splitPick,
    ],
  );
};

/**
 * SegmentRow renders one segment as a two-line editor row.
 *
 * A colour circle spanning both lines at the left, the segment name on line one (double-click
 * to rename, persisting on Enter and cancelling on Escape or blur), the distance and ascent on
 * a dimmed second line, and a `…` menu carrying the verbs that act on the segment and on the
 * chain around it.
 *
 * **It is memoised, and that is a contract with whoever renders the list.** Hand each row the
 * same props back when nothing about it moved (the published live-aware fold returns unchanged
 * segments by reference for exactly this reason), and a chain re-render reconciles only the
 * rows whose own segment, speed or lock actually changed. Rebuild the props objects per render
 * and the boundary never holds.
 */
export const SegmentRow = memo(function SegmentRow({
  activityDefaultSpeed = null,
  ascent,
  chain,
  color = null,
  deleteDisabled = false,
  distance,
  distanceMeters = null,
  durationSeconds = null,
  group,
  groupRail,
  indicators,
  mode,
  name,
  onExport,
  reasonMessage = null,
  speed = null,
  trailing,
  ...options
}: SegmentRowProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const row = useSegmentRow({ ...options, segmentName: name });
  const locked = row.posture.kind === "peerLocked" || row.posture.kind === "agentDriving";
  // A row the server has never seen carries no chain verbs and no download: every one of them
  // names an id the endpoints would 404 on. Gating the BUNDLE rather than only the menu is
  // deliberate: the callbacks close over that id, so building them is building doomed requests.
  const chainable = chain !== undefined && row.posture.kind !== "unsaved";

  const { itineraryId, segmentId } = options;
  const chainActions = useSegmentRowChain({
    activitySlug: options.activitySlug,
    chain: chainable ? chain : undefined,
    itineraryId,
    merge: row.actions.merge,
    mode,
    onFailure: options.onFailure,
    segmentId,
    splitPick: row.actions.splitPick,
  });

  // The rename bundle changes per keystroke, which is exactly when the body has to re-render;
  // memoising it keeps the body OUT of every other render (a row hover, a map hover, the menu
  // opening).
  const rename = useMemo<SegmentRowRename>(
    () => ({
      ariaLabel: words.segments.renameLabel,
      errorMessage: words.segments.renameError,
      onBlur: row.rename.inputProps.onBlur,
      onChange: row.rename.setValue,
      onKeyDown: row.rename.inputProps.onKeyDown,
      value: row.rename.value,
    }),
    [
      row.rename.inputProps.onBlur,
      row.rename.inputProps.onKeyDown,
      row.rename.setValue,
      row.rename.value,
      words.segments.renameError,
      words.segments.renameLabel,
    ],
  );

  // The download the parent offers, bound to this row's segment. Bound once per function and
  // segment, so the menu's memo holds across the list's renders.
  const exportSegment = useMemo(
    () => (onExport === undefined ? undefined : () => onExport(segmentId)),
    [onExport, segmentId],
  );

  // The speed editor's figures, memoised for the same reason: they move when the geometry does,
  // not when the row's chrome does.
  const speedProps = useMemo<SegmentRowSpeed>(
    () => ({ activityDefaultSpeed, distanceMeters: distanceMeters, durationSeconds, speed }),
    [activityDefaultSpeed, distanceMeters, durationSeconds, speed],
  );

  // The group's colour reaches the stylesheet through a custom property: the rail's geometry
  // belongs in CSS, but the hex is the user's own and cannot be a token.
  const groupStyle = useMemo<MantineStyleProp | undefined>(
    () => (groupRail ? { "--group-color": groupRail.color } : undefined),
    [groupRail],
  );

  return (
    <Group
      align="center"
      // aria-describedby points a grouped row at its group's chip, so an assistive reader hears
      // the group's name after the row's own. It is ONE extra tab stop per group rather than
      // per row: the chip is the tab stop, every member merely references it.
      aria-describedby={groupRail?.chipId}
      // aria-disabled marks the whole row inert while something else holds it: its interactive
      // children stop dispatching and its menu is disabled, but the row stays in the a11y tree
      // (focusable but inert), so a keyboard or AT user still reaches it and reads why.
      aria-disabled={locked || undefined}
      // data-menu-open holds the row's hover highlight while the `…` menu is open so the
      // surface does not flicker out from under the dropdown; data-map-hovered takes the same
      // highlight while the pointer is over this segment's line ON THE MAP, so the two surfaces
      // answer each other; data-editing drops the pointer cursor while the rename owns it;
      // data-grouped paints the group's rail, rounded off at the run's two ends.
      data-editing={row.rename.editing || undefined}
      data-group-first={groupRail?.isFirst || undefined}
      data-group-last={groupRail?.isLast || undefined}
      data-grouped={groupRail ? true : undefined}
      data-map-hovered={row.mapHovered || undefined}
      data-menu-open={row.menuOpen || undefined}
      style={groupStyle}
      {...row.rowProps}
    >
      <SegmentColorCircle
        color={color}
        disabled={locked}
        label={words.segments.recolor}
        onRecolor={row.actions.recolor}
      />

      <SegmentRowBody
        ascent={ascent}
        distance={distance}
        name={name}
        onEditGeometry={row.editGeometry}
        onStartRename={row.startRename}
        posture={row.posture}
        reasonMessage={reasonMessage}
        rename={rename}
      />

      {indicators}
      {trailing}

      <SegmentRowActions
        chain={chainActions}
        deleteDisabled={deleteDisabled}
        group={group}
        mode={mode}
        onDelete={row.actions.remove}
        onEditGeometry={row.editGeometry}
        onExport={chainable ? exportSegment : undefined}
        onMenuOpenChange={row.setMenuOpen}
        onSetMode={row.actions.setMode}
        onSetSpeed={row.actions.setSpeed}
        onStartRename={row.startRename}
        pluginTarget={row.pluginTarget}
        posture={row.posture}
        speed={speedProps}
        triggerVisible={row.active || row.menuOpen}
      />
    </Group>
  );
});
