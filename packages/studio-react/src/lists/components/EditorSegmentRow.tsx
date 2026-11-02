import { memo, useCallback, useMemo } from "react";

import type { ItinerarySegment } from "@mountaya/elements/data";
import { formatDistance, formatElevation } from "@mountaya/elements/profile";
import {
  beginDraftSegmentEdit,
  type ItineraryDraftSegment,
  importReasonSentence,
  type ToolResult,
} from "@mountaya/studio";
import type {
  SegmentMergeDisabledReason,
  SegmentSplitDisabledReason,
  StudioStrings,
} from "@mountaya/studio/strings";

import { AgentEntityIndicator } from "../../agent/components/AgentEntityIndicator.js";
import { PeerEntityIndicator } from "../../collab/components/PeerEntityIndicator.js";
import { usePeerLockLabel } from "../../collab/hooks/usePeerLockLabel.js";
import {
  useActiveItineraryResource,
  usePeerLockHolderId,
} from "../../headless/hooks/useCollabResources.js";
import {
  type SegmentRowFailure,
  useSegmentRowActions,
} from "../../headless/hooks/useSegmentRowActions.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import {
  type StudioFailureReporter,
  useStudioFailureAlert,
} from "../../headless/hooks/useStudioFailureAlert.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { SegmentIcon } from "../../primitives/components/SegmentIcon.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";
import { joinMetadata } from "../../rows/components/RowMetadata.js";
import {
  SegmentRow,
  type SegmentRowChainOptions,
  type SegmentRowGroupRail,
  type SegmentRowProps,
} from "../../rows/components/SegmentRow.js";
import type { SegmentRowGroupActions } from "../../segments/components/SegmentRowMenu.js";

/**
 * The sections these words come from: this module's own, and the parts it mounts. The group's
 * section is among them for the sentences a refused group verb is worded with
 * ({@link verbFailureSentence}).
 */
const SECTIONS = [
  "agentLock",
  "collab",
  "import",
  "segmentEditor",
  "segmentGroup",
  "segmentMenu",
  "segments",
] as const;

/** An override of the words DraftSegmentRow says. */
export type DraftSegmentRowStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/** The sections a refused verb of a segment list is worded from. */
type SegmentVerbWords = Pick<StudioStrings, "segmentEditor" | "segmentGroup">;

/**
 * verbFailureSentence explains each refusable verb.
 *
 * The published row RETURNS a refusal rather than raising one, because where it belongs on
 * screen is a rendering decision. This tree's answer is the studio's map alert, and this is the
 * mapping that gets it there: the verb says what was refused, the sentence says how this
 * application words it, and the server's own reason is appended by the reporter.
 *
 * Closed over the published union on one side and over the copy bundle's segment-editor and
 * segment-group sections on the other, so a verb the package adds fails to compile until it is
 * given a sentence, and a sentence renamed out of the bundle fails here rather than surfacing as
 * a raw key.
 */
export const verbFailureSentence = (
  words: SegmentVerbWords,
  verb: SegmentRowFailure["verb"],
): string =>
  ({
    editBegin: words.segmentEditor.editGeometryFailed,
    groupDelete: words.segmentGroup.ungroupFailed,
    groupOpen: words.segmentGroup.openFailed,
    groupSetRange: words.segmentGroup.rangeFailed,
    insert: words.segmentEditor.insertFailed,
    merge: words.segmentEditor.mergeFailed,
    recolor: words.segmentEditor.saveFailed,
    remove: words.segmentEditor.deleteFailed,
    rename: words.segmentEditor.saveFailed,
    setMode: words.segmentEditor.setModeFailed,
    setSpeed: words.segmentEditor.saveFailed,
    splitPick: words.segmentEditor.splitFailed,
  })[verb];

/**
 * verbRefusal answers the refusal a surface reports for `failure`: the verb's own answer, but
 * for a delete the chain's shape refused with no sentence, which takes the bundle's.
 *
 * A chain shrinks from its ends, and a delete of a middle segment is refused as a `conflict`:
 * the chain's state forbids it. The API states the rule in the refusal's `detail`. A draft's
 * chain and a persistence seam that states none leave the reader on the code's own line, which
 * speaks of an itinerary changed under the edit, so `segmentEditor.deleteNotEdge` stands as that
 * detail.
 */
const verbRefusal = (words: SegmentVerbWords, failure: SegmentRowFailure): ToolResult => {
  const { result, verb } = failure;

  return verb === "remove" && !result.ok && result.code === "conflict" && !result.detail
    ? { ...result, detail: words.segmentEditor.deleteNotEdge }
    : result;
};

/**
 * reportVerbFailure hands `report` the refusal of a segment list's verb under the sentence of
 * that verb ({@link verbFailureSentence}).
 *
 * The refusal is the verb's own answer, and a delete the chain's shape refused with no sentence
 * is given the bundle's `segmentEditor.deleteNotEdge` as its reason.
 */
export const reportVerbFailure = (
  report: StudioFailureReporter,
  words: SegmentVerbWords,
  failure: SegmentRowFailure,
): void => {
  report(verbRefusal(words, failure), verbFailureSentence(words, failure.verb));
};

/**
 * LockedSegmentRow resolves the holder's NAME and hands the published row the sentence.
 *
 * A component of its own because resolving a name is a hook (an organization member read),
 * and mounting it on every row would issue one for every row nobody is holding. Branching on
 * the holder one level up is how a conditional hook call is spelled in React.
 */
const LockedSegmentRow = ({
  lockHolderId,
  ...props
}: SegmentRowProps & { lockHolderId: string }) => (
  <SegmentRow {...props} peerLockHint={usePeerLockLabel(lockHolderId)} />
);

/**
 * SharedRowProps are the answers BOTH row variants need before they can resolve anything
 * else: which activity the segment belongs to, the speed that activity defaults to, and where
 * the row sits in its chain.
 *
 * They are here rather than restated in each interface because the two variants must agree on
 * them: a persisted row and a draft row of the same itinerary read the same activity, and a
 * pair that drifted would fold a duration one way in the stored list and another in the draft
 * beside it.
 */
interface SharedRowProps {
  activityDefaultSpeed: number | null;
  activitySlug: string | null;
  isFirst: boolean;
  isLast: boolean;
}

/**
 * PersistedSegmentRowProps drive a row of the stored chain.
 *
 * `isCommitted` says the server carries it: the live-aware chain also renders the segment
 * currently being DRAWN, which wears a client-minted id no endpoint has ever seen, so every
 * persisted verb on it is withheld until the draw commits. `isFirst` / `isLast` gate delete to
 * the two ends of the COMMITTED chain, so a row appended at the tail does not take the real
 * tail's Delete with it. `previousSegmentId` is the row above, which an insert-before anchors
 * after: inserting before row N is inserting after row N-1.
 */
export interface PersistedSegmentRowProps extends SharedRowProps {
  groupActions?: SegmentRowGroupActions | undefined;
  groupRail?: SegmentRowGroupRail | undefined;
  /**
   * The engine an insert beside the row opens in, for an activity that offers one engine alone.
   * Null for an activity no engine serves, whose row offers no insert. Omitted, an insert opens
   * in the segment's own engine.
   */
  insertMode?: SegmentRowChainOptions["insertMode"];
  isCommitted: boolean;
  itineraryId: string;
  mergeNextDisabledReason: SegmentMergeDisabledReason | null;
  mergePreviousDisabledReason: SegmentMergeDisabledReason | null;
  /**
   * Downloads a segment, called with this row's id, which puts Download segment in a committed
   * row's menu. It is the published row's own `onExport`, handed down unchanged: the list that
   * holds the viewer passes it to a viewer holding `publish`, and a row given none offers no
   * download.
   */
  onExport?: SegmentRowProps["onExport"];
  previousSegmentId: string | null;
  segment: ItinerarySegment;
  splitDisabledReason: SegmentSplitDisabledReason | null;
}

/**
 * PersistedSegmentRow is the stored chain's row: the published editor row, with this tree's
 * units, copy, collaboration badges and peer-lock name resolved around it.
 *
 * The one thing it decides for itself is which verbs a row may carry at all. A segment still
 * being drawn has an id the chain endpoints have never seen, so its chain bundle and its
 * download are withheld rather than merely disabled: building them is building requests that
 * cannot succeed.
 */
export const PersistedSegmentRow = memo(function PersistedSegmentRow({
  activityDefaultSpeed,
  activitySlug,
  groupActions,
  groupRail,
  insertMode,
  isCommitted,
  isFirst,
  isLast,
  itineraryId,
  mergeNextDisabledReason,
  mergePreviousDisabledReason,
  onExport,
  previousSegmentId,
  segment,
  splitDisabledReason,
}: PersistedSegmentRowProps) {
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();
  const reportFailure = useStudioFailureAlert();
  const resource = useActiveItineraryResource();
  const lockHolderId = usePeerLockHolderId(resource, "segment", segment.id);

  const onFailure = useCallback(
    (failure: SegmentRowFailure) => reportVerbFailure(reportFailure, words, failure),
    [words, reportFailure],
  );

  // Live awareness for this segment: the co-pilot's badge when the active run is editing it,
  // plus a coloured avatar per peer viewing it and a lock badge when one holds it. Each
  // self-hides when it does not apply.
  const indicators = useMemo(
    () => (
      <>
        <AgentEntityIndicator id={segment.id} kind="segment" />
        <PeerEntityIndicator id={segment.id} kind="segment" />
      </>
    ),
    [segment.id],
  );

  // The chain bundle is assembled HERE rather than by the list, and that is the memo boundary
  // working rather than a detail of where the object is written: the published row holds its
  // props by reference, so a list rebuilding this per render would reconcile every row on every
  // hover. Everything the list hands down is a primitive, so this is the single allocation.
  //
  // A row the committed chain does not yet carry gets none of it: its id is client-minted, so
  // each of these verbs would name something no endpoint has seen.
  const chain = useMemo(
    () =>
      isCommitted
        ? ({
            insertMode,
            mergeNextDisabledReason,
            mergePreviousDisabledReason,
            previousSegmentId,
            splitDisabledReason,
          } satisfies SegmentRowChainOptions)
        : undefined,
    [
      insertMode,
      isCommitted,
      mergeNextDisabledReason,
      mergePreviousDisabledReason,
      previousSegmentId,
      splitDisabledReason,
    ],
  );

  // Delete is shown on every row but enabled only on an END of the chain: segments run end to
  // end, so removing the first or the last leaves the rest connected, while removing an
  // interior one would disconnect its two neighbours.
  const rowProps: SegmentRowProps = {
    activityDefaultSpeed,
    // The persisted row opens its geometry edit through the published assembler, which is the
    // same one a click on the segment's line takes, so the two arm the engine identically.
    activitySlug: activitySlug ?? undefined,
    agentLockHint: words.agentLock.rowLocked,
    ascent: formatElevation(segment.ascent, unitFormat),
    chain,
    color: segment.color,
    deleteDisabled: !(isFirst || isLast),
    distance: formatDistance(segment.distance, unitFormat),
    distanceMeters: segment.distance,
    durationSeconds: segment.duration,
    group: groupActions,
    groupRail,
    indicators,
    itineraryId,
    mode: segment.mode,
    name: segment.name,
    onExport,
    onFailure,
    segmentId: segment.id,
    segmentName: segment.name,
    speed: segment.speed,
    // A row the committed chain does not yet carry is inert, and says so: its id is
    // client-minted, so every verb naming it would 404.
    unsavedHint: isCommitted ? null : words.segmentEditor.unsavedRowHint,
  };

  return lockHolderId === null ? (
    <SegmentRow {...rowProps} peerLockHint={null} />
  ) : (
    <LockedSegmentRow {...rowProps} lockHolderId={lockHolderId} />
  );
});

/**
 * DraftSegmentRowProps drive a row of an import or suggest DRAFT.
 *
 * The draft chain lives in the session slice with no server operations behind it, so the row
 * carries no chain verbs and no download. `isOnly` additionally disables delete, so a draft can
 * never be emptied: a suggested route is a single segment that must survive to the create.
 * `liveSegment` is the in-flight routed segment while THIS row is being edited, the draft twin
 * of the persisted list's live-segment overlay.
 */
export interface DraftSegmentRowProps extends SharedRowProps {
  isOnly: boolean;
  liveSegment?: ItinerarySegment | null | undefined;
  previousEnd: [number, number] | null;
  segment: ItineraryDraftSegment;
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows and pickers this surface mounts. Scoped to
   * the sections it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: DraftSegmentRowStrings | undefined;
}

/**
 * DraftSegmentRow is the import preview's row: the same published editor row, with the draft's
 * own metrics and one control the stored chain has no use for.
 *
 * The snap/exact toggle rides the `trailing` slot (a compact, icon-only choice between the
 * routed candidate and the track as recorded) and shows only when the segment carries BOTH and
 * is not snap-locked. Each option's tooltip names the distance IT would produce, so a reader
 * sees what the swap costs before making it rather than watching the row's own number move
 * afterwards.
 */
export const DraftSegmentRow = memo(function DraftSegmentRow({
  activityDefaultSpeed,
  activitySlug,
  isFirst,
  isLast,
  isOnly,
  liveSegment,
  previousEnd,
  segment,
  strings,
}: DraftSegmentRowProps) {
  const { dispatch } = useStudioDispatch();
  const words = useStudioScopedStrings(SECTIONS, strings);
  const unitFormat = useStudioUnits();
  const reportFailure = useStudioFailureAlert();

  // The snap/exact swap is one of the published verbs, taken from the bundle directly because
  // the row that owns the bundle renders the toggle in a slot rather than offering the verb.
  // The scope is empty on purpose: a draft sink keys on the segment's own client id, and there
  // is no itinerary to scope to until the import commits.
  const { toggleImportMode } = useSegmentRowActions({ itineraryId: "", segmentId: segment.id });

  const onFailure = useCallback(
    (failure: SegmentRowFailure) => reportVerbFailure(reportFailure, words, failure),
    [words, reportFailure],
  );

  // A draft chain lives in the draft slice with no server operations behind it, so the row
  // assembles its own begin rather than taking the published assembler's, which reads the
  // stored chain. A null answer means the chosen candidate carries no usable geometry: nothing
  // was dispatched, so there is no refusal to report.
  const onEditGeometry = useCallback(() => {
    void beginDraftSegmentEdit(dispatch, segment, { isFirst, previousEnd }, activitySlug).then(
      (result) => {
        if (result !== null && !result.ok) {
          reportFailure(result, verbFailureSentence(words, "editBegin"));
        }
      },
    );
  }, [activitySlug, dispatch, words, isFirst, previousEnd, reportFailure, segment]);

  // The chosen candidate: the directions one when the segment is in directions mode and carries
  // it, else the always-present linestring.
  const chosen =
    segment.mode === "directions" && segment.directions ? segment.directions : segment.linestring;

  // The freshest gain the candidate can offer: the live-edit gain while THIS segment is being
  // edited, then the elevation block a directions commit recomputed, then the candidate's own
  // measured ascent. That last fallback is what an import candidate carries at rest, and
  // reading only the block would drop the ascent from every import row.
  const ascentMeters = liveSegment?.ascent ?? chosen.elevation?.ascent ?? chosen.ascent ?? null;
  const distance = liveSegment?.distance ?? chosen.distance ?? null;

  const canToggle = segment.directions !== null && !segment.snapLocked;

  const modeTooltip = (mode: "directions" | "linestring") => {
    const verb =
      mode === "directions"
        ? words.import.segmentMode.snapTooltip
        : words.import.segmentMode.exactTooltip;
    const candidate = mode === "directions" ? segment.directions : segment.linestring;
    const measured =
      candidate?.distance != null ? formatDistance(candidate.distance, unitFormat) : "";

    // A metadata line: the shared rule joins the parts and drops the one that is absent.
    return joinMetadata([verb, measured]);
  };

  // A freehand draft segment the server stamped a reason for says WHY it kept the original
  // track, so the user can act on it (switch activity, or judge it on the map). The reason is
  // hidden once the user flips back to routing: the freehand line is then a choice.
  //
  // Every reason is shown. `off-trail` is the common one and the actionable one: the router
  // left the recording over this stretch, so it was cut out and kept as recorded, and the user
  // can judge that on the map. `route-deviates` survives only where a whole piece drifted with
  // nothing worth cutting at, which the excursion split makes rare.
  const reasonMessage =
    segment.mode === "linestring" && segment.recommendationReason !== null
      ? importReasonSentence(words, segment.recommendationReason)
      : null;

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <SegmentRow
        activityDefaultSpeed={activityDefaultSpeed}
        agentLockHint={words.agentLock.rowLocked}
        ascent={formatElevation(ascentMeters, unitFormat)}
        color={segment.color}
        deleteDisabled={!(isFirst || isLast) || isOnly}
        distance={formatDistance(distance, unitFormat)}
        distanceMeters={distance}
        mode={segment.mode}
        name={segment.name}
        onEditGeometry={onEditGeometry}
        onFailure={onFailure}
        peerLockHint={null}
        reasonMessage={reasonMessage}
        segmentId={segment.id}
        segmentName={segment.name}
        speed={segment.speed}
        trailing={
          canToggle ? (
            <StudioSegmentedControl
              data={[
                // Each option is an icon whose sentence is both its tooltip and, visually
                // hidden, its accessible name.
                {
                  label: <SegmentIcon glyph="routed" label={modeTooltip("directions")} />,
                  value: "directions",
                },
                {
                  label: <SegmentIcon glyph="freehand" label={modeTooltip("linestring")} />,
                  value: "linestring",
                },
              ]}
              onChange={toggleImportMode}
              value={segment.mode}
            />
          ) : null
        }
      />
    </StudioStringsScope>
  );
});
