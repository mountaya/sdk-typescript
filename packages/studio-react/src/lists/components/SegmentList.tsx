import { Stack } from "@mantine/core";
import { Fragment, type ReactNode, useMemo, useRef } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import {
  defaultUnits,
  formatDistance,
  formatElevation,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import type { ItineraryViewSource } from "@mountaya/studio";
import { segmentGroupDissolvesOnLeave } from "@mountaya/studio";

import {
  type SegmentListModel,
  type SegmentSeamModel,
  type UseSegmentListOptions,
  useSegmentList,
} from "../../headless/hooks/useSegmentList.js";
import { ReadOnlySegmentRow } from "../../rows/components/ReadOnlySegmentRow.js";
import {
  SegmentRow,
  type SegmentRowChainOptions,
  type SegmentRowGroupRail,
} from "../../rows/components/SegmentRow.js";
import type { SegmentRowGroupActions } from "../../segments/components/SegmentRowMenu.js";
import { AddSegmentButton } from "./AddSegmentButton.js";
import { EditorListSection } from "./EditorListSection.js";
import { SegmentSeam, type SegmentSeamGroup } from "./SegmentSeam.js";

/**
 * groupChipId is the stable id a group's chip carries and every member row points
 * `aria-describedby` at, so the association survives a re-render without a generated id per row.
 */
const groupChipId = (groupId: string): string => `mtya-segment-group-${groupId}`;

/**
 * SegmentListRow is everything the list resolved about one rendered row, handed to a host that
 * renders its own.
 *
 * `chain` is undefined for a row the server has never seen, which is the same gate the published
 * row applies to itself, so a host's row can pass it straight through. `lockHolderId` is the PEER
 * holding the row, unresolved: turning an id into a name is a directory read, and this is the
 * one question the list deliberately does not answer.
 */
export interface SegmentListRow {
  readonly chain: SegmentRowChainOptions | undefined;
  readonly deleteDisabled: boolean;
  readonly groupActions: SegmentRowGroupActions | undefined;
  readonly groupRail: SegmentRowGroupRail | undefined;
  readonly isCommitted: boolean;
  /** The two ends of the COMMITTED chain, which is not the same as the two ends of the list. */
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly lockHolderId: string | null;
  readonly segment: ItineraryViewSource["segments"][number];
}

/**
 * SegmentListProps drive the editable segment list: what the chain IS, and everything about it
 * a package cannot answer for itself.
 *
 * The answers a host owns are copy, a ceiling of its own and identity. Copy arrives as resolved
 * sentences (`agentLockHint`, `unsavedHint`, `limitTooltip`), because phrasing one needs the
 * translation runtime this package deliberately does not carry. A ceiling arrives as `limit`: the
 * studio holds an itinerary to no number of segments, so the list shows one only where a host
 * states its own.
 * Identity arrives as `peerLockHint`, a plain function rather than a hook: the list resolves
 * WHICH rows are held from the store it already reads, and asks the host only who a holder is.
 *
 * `renderIndicators` is the one slot, and it is per row: live-awareness badges (who is looking
 * at this segment, whether a run is touching it) are a host's own surfaces, and a list that
 * took them as one node could not place them.
 */
export interface SegmentListProps extends UseSegmentListOptions {
  readonly activityDefaultSpeed?: number | null | undefined;
  readonly agentLockHint?: string | null | undefined;
  /** Shown in place of the rows when the chain is empty AND nothing is being drawn. */
  readonly emptyState?: ReactNode;
  /** True when the activity can be authored either way, so the inserts offer the choice. */
  readonly engineChoice?: boolean | undefined;
  readonly label: string;
  /**
   * A ceiling the host holds the list to, shown as a persistent `count/limit` beside the section
   * label. The studio sets none: omitted, the label carries the bare count.
   */
  readonly limit?: number | undefined;
  /** The sentence the info glyph beside a `limit` explains it with, shown only with a `limit`. */
  readonly limitTooltip?: string | undefined;
  /**
   * The engine a single-engine activity authors in, as the first entry of
   * `availableEnginesForActivity` names it. `null` for an activity the catalog gives no engine:
   * nothing can be drawn for it, so the list renders no add control and no insert pill.
   */
  readonly mode: SegmentEditMode | null;
  readonly onExplainEngines?: (() => void) | undefined;
  /**
   * Downloads a segment, called with its id, which the published rows offer as their Download
   * item once the chain carries them. Omitted, no row offers a download. Downloading is a Map
   * Publishing act, which the viewer's `publish` entitlement answers: a host passes it to a
   * viewer holding `publish`.
   */
  readonly onExport?: ((segmentId: string) => void) | undefined;
  /** Resolves a peer's id to the sentence a held row speaks with. */
  readonly peerLockHint?: ((holderId: string) => string | null) | undefined;
  /**
   * Host badges for one row, such as who is looking at the segment.
   *
   * Called once for each segment while the slot's reference stands, and for every row again
   * when the reference changes: the default row keeps what the slot drew for it until then. So a
   * slot that reads a value outside its argument changes identity with that value, as a
   * `useCallback` that lists it does.
   */
  readonly renderIndicators?: ((segmentId: string) => ReactNode) | undefined;
  /**
   * Renders one row, replacing the published one entirely.
   *
   * The escape hatch for a host whose row is genuinely its own: Mountaya's carries
   * live-awareness badges, a localized sentence per refusable verb, and a peer's display name
   * resolved from an organization directory. Everything the list derived arrives resolved, so
   * a custom row re-derives nothing and cannot disagree with the gutter beside it.
   *
   * Omit it and the list renders the published row, which is the whole point of the default:
   * `units`, `renderIndicators` and `peerLockHint` cover the ordinary host without one.
   */
  readonly renderRow?: ((row: SegmentListRow) => ReactNode) | undefined;
  readonly units?: UnitFormatOptions | undefined;
  /** What a row the server has never seen says about itself. */
  readonly unsavedHint?: string | null | undefined;
}

/** SegmentGrouping is the grouping fold in the shapes the row and the gutter render. */
interface SegmentGrouping {
  /** The rail each grouped row wears, by segment id. */
  readonly rails: ReadonlyMap<string, SegmentRowGroupRail>;
  /** The group verbs of each row's menu, by segment id. */
  readonly rowActions: ReadonlyMap<string, SegmentRowGroupActions>;
  /** The chip the first gutter of each run introduces, by the id of the run's first segment. */
  readonly seamChips: ReadonlyMap<string, SegmentSeamGroup>;
}

/**
 * useSegmentGrouping turns the grouping fold into the two shapes the row and the gutter render:
 * the row's menu verbs plus its rail, and the chip the run's first gutter introduces.
 *
 * Resolved once for the whole chain so a row receives objects it can compare by reference, and
 * re-derived only when the grouping or one of the three callbacks moves.
 */
const useSegmentGrouping = ({
  actions,
  groupRuns,
}: Pick<SegmentListModel, "actions" | "groupRuns">): SegmentGrouping =>
  useMemo(() => {
    const rails = new Map<string, SegmentRowGroupRail>();
    const rowActions = new Map<string, SegmentRowGroupActions>();
    const seamChips = new Map<string, SegmentSeamGroup>();

    for (const [segmentId, run] of groupRuns) {
      if (run.group === null) {
        rowActions.set(segmentId, {
          // Grouping needs a free neighbour: with none the verb is shown refused rather than
          // hidden, so the absence explains itself.
          groupDisabled: !run.hasFreeNeighbour,
          grouped: false,
          onEditGroup: () => {},
          onGroup: () => actions.groupSegment(segmentId),
          onRemoveFromGroup: () => {},
          removeDisabled: false,
          removeDissolves: false,
        });

        continue;
      }

      const groupId = run.group.id;
      rails.set(segmentId, {
        chipId: groupChipId(groupId),
        color: run.group.color,
        isFirst: run.isFirst,
        isLast: run.isLast,
      });
      rowActions.set(segmentId, {
        groupDisabled: false,
        grouped: true,
        onEditGroup: () => actions.editGroup(groupId),
        onGroup: () => {},
        onRemoveFromGroup: () => actions.removeFromGroup(segmentId),
        // A group is a run, so only its two ends can leave without splitting it.
        removeDisabled: !run.isFirst && !run.isLast,
        removeDissolves: segmentGroupDissolvesOnLeave(run.memberCount),
      });

      if (run.isFirst) {
        seamChips.set(segmentId, {
          chipId: groupChipId(groupId),
          color: run.group.color,
          id: groupId,
          name: run.group.name,
        });
      }
    }

    return { rails, rowActions, seamChips };
  }, [actions, groupRuns]);

/** sameChain says two chain bundles carry the same answers, whatever their identity. */
const sameChain = (
  left: SegmentRowChainOptions | undefined,
  right: SegmentRowChainOptions | undefined,
): boolean =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    left.insertMode === right.insertMode &&
    left.mergeNextDisabledReason === right.mergeNextDisabledReason &&
    left.mergePreviousDisabledReason === right.mergePreviousDisabledReason &&
    left.previousSegmentId === right.previousSegmentId &&
    left.splitDisabledReason === right.splitDisabledReason);

/** sameRow says two resolved rows hand a row the same props: the segment by reference. */
const sameRow = (left: SegmentListRow, right: SegmentListRow): boolean =>
  left.segment === right.segment &&
  sameChain(left.chain, right.chain) &&
  left.deleteDisabled === right.deleteDisabled &&
  left.groupActions === right.groupActions &&
  left.groupRail === right.groupRail &&
  left.isCommitted === right.isCommitted &&
  left.isFirst === right.isFirst &&
  left.isLast === right.isLast &&
  left.lockHolderId === right.lockHolderId;

/**
 * useSegmentListRows resolves every rendered row once for the whole chain, outside the render's
 * `.map`.
 *
 * `SegmentRow` is memoised with a shallow compare, and `chain` is an object, so a literal built
 * per render would make the memo do nothing: every row would re-render on every render of the
 * list, whatever had changed. The rows are resolved again only when the chain, the locks, the
 * merges, the grouping or the open edit move, so a render caused by anything else (a POI toggle,
 * a hover, a panel opening) reuses every object and commits no row. A resolved row equal to the
 * one it replaces keeps the earlier object: a peer's draft or a live edit is a new chain at each
 * frame with one segment moved, and only that segment's row is handed anything new.
 *
 * @param insertMode The engine a row's insert opens in, undefined for the segment's own, or null
 * for an activity no engine serves, whose rows offer no insert.
 */
const useSegmentListRows = (
  {
    chainEnds,
    isEditing,
    liveSegments,
    lockHolderIds,
    merges,
    seams,
  }: Pick<
    SegmentListModel,
    "chainEnds" | "isEditing" | "liveSegments" | "lockHolderIds" | "merges" | "seams"
  >,
  grouping: SegmentGrouping,
  insertMode: SegmentEditMode | null | undefined,
): SegmentListRow[] => {
  // The rows last handed out, by segment id. Written inside the memo, which runs only when an
  // input moved; a render React discards leaves rows behind that are equal by value, which is
  // all a later reuse compares.
  const previousRows = useRef<ReadonlyMap<string, SegmentListRow>>(new Map());

  return useMemo(() => {
    const rows = liveSegments.map((segment, index): SegmentListRow => {
      const seam: SegmentSeamModel | undefined = seams[index];
      const isCommitted = chainEnds.committedIds.has(segment.id);
      // A `null` reason is a LIVE merge, so a missing entry and a live one are distinguished
      // explicitly rather than coalesced: `?? "tail"` would refuse every mergeable row.
      const foldsDown = merges.byFolded.get(segment.id);
      const absorbs = merges.byAbsorber.get(segment.id);
      const row: SegmentListRow = {
        // A row the server has never seen wears none of the chain verbs: every one of them
        // names an id the endpoints would answer with a 404.
        chain: isCommitted
          ? {
              insertMode,
              mergeNextDisabledReason: foldsDown === undefined ? "tail" : foldsDown.disabledReason,
              mergePreviousDisabledReason: absorbs === undefined ? "head" : absorbs.disabledReason,
              previousSegmentId: seam?.afterSegmentId ?? null,
              // Split's own reason is only ever the open edit: it arms a map gesture of its
              // own and cannot do so over an armed engine.
              splitDisabledReason: isEditing ? "editing" : null,
            }
          : undefined,
        // The ends of the CHAIN, not the ends of the rendered list. A draft row appended at
        // the tail must not take the real tail's Delete with it.
        deleteDisabled:
          segment.id !== chainEnds.firstCommittedId && segment.id !== chainEnds.lastCommittedId,
        groupActions: grouping.rowActions.get(segment.id),
        groupRail: grouping.rails.get(segment.id),
        isCommitted,
        isFirst: segment.id === chainEnds.firstCommittedId,
        isLast: segment.id === chainEnds.lastCommittedId,
        lockHolderId: lockHolderIds.get(segment.id) ?? null,
        segment,
      };
      const previous = previousRows.current.get(segment.id);

      return previous !== undefined && sameRow(previous, row) ? previous : row;
    });
    previousRows.current = new Map(rows.map((row) => [row.segment.id, row]));

    return rows;
  }, [chainEnds, grouping, insertMode, isEditing, liveSegments, lockHolderIds, merges, seams]);
};

/**
 * useSegmentIndicators draws the host's indicators once per segment for as long as the host's
 * slot stands: a node built in the render's map is a new element at each render of the list,
 * and the default row's memo then never holds. A segment the slot has drawn for keeps its node
 * across a new chain, so a peer's draft frame draws nothing again.
 */
const useSegmentIndicators = (
  liveSegments: SegmentListModel["liveSegments"],
  renderIndicators: SegmentListProps["renderIndicators"],
): ReadonlyMap<string, ReactNode> => {
  const drawn = useRef<{
    readonly nodes: ReadonlyMap<string, ReactNode>;
    readonly slot: SegmentListProps["renderIndicators"];
  }>({ nodes: new Map(), slot: renderIndicators });

  return useMemo(() => {
    const kept = drawn.current.slot === renderIndicators ? drawn.current.nodes : new Map();
    const nodes = new Map(
      liveSegments.map(
        (segment) =>
          [
            segment.id,
            kept.has(segment.id) ? kept.get(segment.id) : renderIndicators?.(segment.id),
          ] as const,
      ),
    );
    drawn.current = { nodes, slot: renderIndicators };

    return nodes;
  }, [liveSegments, renderIndicators]);
};

/**
 * SegmentListRoot renders the studio's segment editor: the chain as two-line editor rows, a
 * hover gutter between each pair carrying the insert and merge accelerators, and the add control
 * at the foot.
 *
 * **The list renders the live-aware chain and reasons about the committed one.** A segment being
 * drawn from scratch appears at the tail and an insert appears in the gap it is bound for, so
 * what is on screen is not what the server holds, and every chain verb is a server operation.
 * The gutters are positional over what is rendered, because a gutter is a divider between two
 * rendered rows; everything else is keyed by id off the committed chain.
 *
 * **Each row is preceded by its gutter as a SIBLING rather than a child.** The list section
 * gives every direct child paint containment, so an affordance drawn inside a row and offset
 * above it would be clipped. The gutter inherits the divider it replaces, so the list's height
 * is unchanged. The gap BELOW the last row belongs to the add control, which carries the engine
 * picker and the ceiling's gate a bare gutter has no room for.
 */
const SegmentListRoot = ({
  activityDefaultSpeed = null,
  activitySlug,
  agentLockHint = null,
  emptyState,
  engineChoice = false,
  itineraryId,
  label,
  limit,
  limitTooltip,
  mode,
  onExplainEngines,
  onExport,
  onFailure,
  peerLockHint,
  renderIndicators,
  renderRow,
  segments,
  units = defaultUnits,
  unsavedHint = null,
}: SegmentListProps) => {
  const list = useSegmentList({ activitySlug, itineraryId, onFailure, segments });
  const { actions, agentDriving, liveSegments, seams, seamsEnabled } = list;

  const grouping = useSegmentGrouping(list);
  // A row's insert opens in the segment's own engine where the activity offers both, in the
  // activity's one engine where it offers one, and nowhere where it offers none.
  const rows = useSegmentListRows(list, grouping, engineChoice ? undefined : mode);
  const indicators = useSegmentIndicators(liveSegments, renderIndicators);

  return (
    <Stack>
      <EditorListSection
        // The counter states the COMMITTED chain against the committed cap, because the two
        // have to be the same chain: an in-flight draft row is a segment the itinerary does not
        // have yet, and counting it against the ceiling reads "4/3" for as long as the draw
        // is open.
        count={segments.length}
        label={label}
        limit={limit}
        limitTooltip={limitTooltip}
      >
        {liveSegments.length === 0 && emptyState !== undefined ? (
          // The empty-state explainer is static copy, not a selectable row, so it opts out of
          // the section's row hover and pointer affordance.
          <div className="mtya-editor-list-empty">{emptyState}</div>
        ) : null}
        {rows.map((row, index) => {
          const segment = row.segment;
          const seam: SegmentSeamModel | undefined = seams[index];
          const holderId = row.lockHolderId;

          return (
            <Fragment key={segment.id}>
              {/* The seam is ALWAYS rendered: it is the divider between two rows, and it
                  carries a group's chip, which must stay visible while a run drives or an edit
                  is open. Only its accelerator pills stand down. */}
              <SegmentSeam
                afterSegmentId={seam?.afterSegmentId ?? null}
                controlsEnabled={seamsEnabled}
                group={grouping.seamChips.get(segment.id) ?? null}
                // The chip is inert for exactly one reason (a run holding the workspace), so it
                // speaks with the same sentence every other affordance the run holds does.
                groupChipDisabledHint={agentDriving ? agentLockHint : null}
                insertEngineChoice={engineChoice}
                insertMode={mode}
                merge={seam?.merge ?? null}
                onEditGroup={actions.editGroup}
                onInsert={actions.insert}
                onMerge={actions.merge}
                onMergePreview={actions.previewMerge}
              />
              {renderRow ? (
                renderRow(row)
              ) : (
                <SegmentRow
                  activityDefaultSpeed={activityDefaultSpeed}
                  activitySlug={activitySlug}
                  agentLockHint={agentLockHint}
                  ascent={formatElevation(segment.ascent, units)}
                  chain={row.chain}
                  color={segment.color}
                  deleteDisabled={row.deleteDisabled}
                  distance={formatDistance(segment.distance, units)}
                  distanceMeters={segment.distance}
                  durationSeconds={segment.duration}
                  group={row.groupActions}
                  groupRail={row.groupRail}
                  indicators={indicators.get(segment.id)}
                  itineraryId={itineraryId}
                  mode={segment.mode}
                  name={segment.name}
                  onExport={onExport}
                  onFailure={onFailure}
                  peerLockHint={holderId === null ? null : (peerLockHint?.(holderId) ?? null)}
                  segmentId={segment.id}
                  segmentName={segment.name}
                  speed={segment.speed}
                  unsavedHint={row.isCommitted ? null : unsavedHint}
                />
              )}
            </Fragment>
          );
        })}
      </EditorListSection>

      <AddSegmentButton
        activitySlug={activitySlug}
        agentLockHint={agentLockHint}
        engineChoice={engineChoice}
        mode={mode}
        onExplainEngines={onExplainEngines}
        onRefused={(result) => onFailure?.({ result, verb: "insert" })}
      />
    </Stack>
  );
};

/**
 * The list's parts, reachable through the list that composes them.
 *
 * Attached for the case this list exists to serve: a host replacing one piece of the studio's
 * segment editor while keeping the rest. `renderRow` hands back everything a row needs, so a
 * caller who wants their own row markup writes `<SegmentList.Row {...row} />` with one thing
 * changed rather than rebuilding a row from its props.
 *
 * `AddButton` and `Seam` are ALIASES (the same objects the flat exports name), and
 * `compound.test.tsx` allowlists this element beside `MapControls` for exactly that. `Row` is
 * not one: it is the only spelling of the row, because a bare `SegmentRow` export is a component
 * nothing outside this package places on its own. Its props type stays published, since that
 * is what a caller supplying `renderRow` has to name.
 */
export const SegmentList = Object.assign(SegmentListRoot, {
  AddButton: AddSegmentButton,
  Row: SegmentRow,
  Seam: SegmentSeam,
});

/**
 * ReadOnlySegmentListProps drive the list a surface with no editor capability renders: the
 * itinerary its rows scope their hover emphasis by, the chain in order, and the section's label.
 *
 * `emphasisSegmentIds` covers a row standing for a whole collapsed group (the projection is the
 * host's, because whether a run collapses at all is a display decision) and names the real ids
 * a hover lights up, the row's own id being synthetic in that case.
 */
export interface ReadOnlySegmentListProps {
  readonly emptyState?: ReactNode;
  readonly emphasisSegmentIds?: ((segmentId: string) => readonly string[] | undefined) | undefined;
  readonly itineraryId: string;
  readonly label: string;
  readonly segments: ItineraryViewSource["segments"];
  readonly units?: UnitFormatOptions | undefined;
}

/**
 * ReadOnlySegmentList is the segment list a surface that grants no editor capability renders,
 * such as the public share view. It is the SAME section chrome over read-only rows: no gutters,
 * no add control, no live-edit overlay, no per-row menu.
 *
 * It skips the editor list's store reads entirely rather than rendering their results inert. A
 * visitor holds none of those verbs, the bus would deny each one, and subscribing to a lock map
 * to decide the appearance of controls that are not there is work with no output.
 */
export const ReadOnlySegmentList = ({
  emptyState,
  emphasisSegmentIds,
  itineraryId,
  label,
  segments,
  units = defaultUnits,
}: ReadOnlySegmentListProps) => (
  <EditorListSection count={segments.length} label={label}>
    {segments.length === 0 && emptyState !== undefined ? (
      <div className="mtya-editor-list-empty">{emptyState}</div>
    ) : null}
    {segments.map((segment) => (
      <ReadOnlySegmentRow
        ascent={formatElevation(segment.ascent, units)}
        color={segment.color}
        distance={formatDistance(segment.distance, units)}
        emphasisSegmentIds={emphasisSegmentIds?.(segment.id)}
        itineraryId={itineraryId}
        key={segment.id}
        name={segment.name}
        segmentId={segment.id}
      />
    ))}
  </EditorListSection>
);
