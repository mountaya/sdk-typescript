import { useCallback, useMemo } from "react";

import { applySegmentGroups, segmentGroupOptionId } from "@mountaya/elements/data";
import {
  activityForId,
  availableEnginesForActivity,
  defaultSpeedForActivity,
  type ItinerarySegmentGroup,
  type ItineraryViewSource,
} from "@mountaya/studio";
import type { StudioStrings } from "@mountaya/studio/strings";

import { usePeerLockLabels } from "../../collab/hooks/usePeerLockLabel.js";
import type { SegmentRowFailure } from "../../headless/hooks/useSegmentRowActions.js";
import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioEntitlement } from "../../headless/hooks/useStudioEntitlement.js";
import { useStudioFailureAlert } from "../../headless/hooks/useStudioFailureAlert.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { useOpenItineraryEditable } from "../../itinerary/hooks/useOpenItineraryEditable.js";
import { useActivityGuide } from "../../itinerary/providers/ActivityGuideProvider.js";
import { useItineraryView } from "../../itinerary/providers/ItineraryViewProvider.js";
import { EmptyState } from "../../primitives/components/EmptyState.js";
import { iconSizes } from "../../rules/sizing.js";
import { PersistedSegmentRow, reportVerbFailure } from "./EditorSegmentRow.js";
import {
  ReadOnlySegmentList,
  SegmentList as SegmentListElement,
  type SegmentListRow,
} from "./SegmentList.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "agentLock",
  "collab",
  "import",
  "segmentEditor",
  "segmentGroup",
  "segmentMenu",
  "segmentSeam",
  "segments",
] as const;

/**
 * NO_GROUPS is the empty group list an ungrouped itinerary reads. Hoisted so the store selector
 * hands back one stable reference and the narrow read settles.
 */
const NO_GROUPS: ItinerarySegmentGroup[] = [];

/**
 * emptySegmentListSentence is what the editable list says under its empty title, by the engines
 * the activity offers a new segment: both (the explainer names the choice), one (the neutral
 * explainer), or none, where nothing can be drawn and no add control stands under the sentence.
 *
 * An activity the catalog has not resolved is offered the freehand engine, so it counts one and
 * keeps the neutral explainer.
 */
const emptySegmentListSentence = (
  words: Pick<StudioStrings, "segmentEditor" | "segments">,
  engineCount: number,
): string => {
  if (engineCount === 0) {
    return words.segments.addUnavailable;
  }

  return engineCount > 1
    ? words.segmentEditor.emptyDescriptionChoice
    : words.segmentEditor.emptyDescription;
};

/**
 * SegmentListSectionProps carry the resolved itinerary the editable list qualifies every verb by.
 */
interface SegmentListSectionProps {
  itineraryId: string;
  segments: ItineraryViewSource["segments"];
}

/**
 * EditorSegmentList binds the `SegmentList` primitive to the studio's own state: what things are
 * CALLED, what the viewer's AGREEMENT allows, which ACTIVITY the router follows, and who a lock
 * HOLDER is.
 *
 * Every one of those arrives through a seam a host answers (the copy bundle, the viewer's
 * entitlement, the activity catalogue, the peer-name directory), which is what separates this
 * composition from the primitive underneath it. The chain folds, the gutters, the live-edit
 * overlay and the chain verbs are the primitive's, and none of them is restated here.
 */
const EditorSegmentList = ({ itineraryId, segments }: SegmentListSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();
  const activityId = useUiStore((state) => state.activeItinerary?.activity_id ?? null);
  const reportFailure = useStudioFailureAlert();
  const { open: openActivityGuide } = useActivityGuide();
  const resolvePeerLockLabel = usePeerLockLabels();

  const categories = useStudioActivities();

  // The activity's authoring engine, routing slug and default speed, resolved once per
  // catalog/activity change so the rows, the gutters and the add control share one engine, one
  // slug and one seed speed. Null until the catalog resolves, or for an activity not in it.
  const activity = useMemo(
    () => (activityId ? activityForId(categories, activityId) : null),
    [activityId, categories],
  );

  // The engines a new segment of the activity may open in, built once per activity: this
  // component re-renders on every peer-lock frame and every throttled tick of an open edit. Two
  // is a choice, one is the engine, and none is an activity nothing can be drawn for, which the
  // list reads as no add control and no insert.
  const engines = useMemo(() => availableEnginesForActivity(activity?.capabilities), [activity]);
  const engineChoice = engines.length > 1;

  // A chain verb and a group verb alike: each refusal the list hears is reported under the
  // sentence of its verb.
  const onFailure = useCallback(
    (failure: SegmentRowFailure) => reportVerbFailure(reportFailure, words, failure),
    [words, reportFailure],
  );

  // A segment's download is a Map Publishing act, which the viewer's `publish` entitlement
  // answers, read live so an agreement that changes mid-session shows or hides it at once. One
  // function serves every row, so the rows' memo holds. It is the same `export.open` the
  // itinerary menu dispatches, carrying the segment's id so the dialog opens scoped to it. The
  // verb itself stays ungated: the embed's download control serves visitors the published copy.
  const { dispatch } = useStudioDispatch();
  const publishHeld = useStudioEntitlement("publish");
  const exportSegment = useCallback(
    (segmentId: string) => {
      void dispatch("studio.itinerary.export.open", { itineraryId, segmentId });
    },
    [dispatch, itineraryId],
  );
  const onExport = publishHeld ? exportSegment : undefined;

  // This tree renders its own row, and the three things it adds are the reason: live-awareness
  // badges, a localized sentence per refusable verb, and a peer's display name resolved from the
  // organization's member list. Everything the list derived arrives resolved on `row`, so the
  // row re-derives nothing and cannot disagree with the gutter beside it.
  const renderRow = useCallback(
    (row: SegmentListRow) => (
      <PersistedSegmentRow
        activityDefaultSpeed={defaultSpeedForActivity(activity?.capabilities)}
        activitySlug={activity?.slug ?? null}
        groupActions={row.groupActions}
        groupRail={row.groupRail}
        insertMode={row.chain?.insertMode}
        isCommitted={row.isCommitted}
        isFirst={row.isFirst}
        isLast={row.isLast}
        itineraryId={itineraryId}
        mergeNextDisabledReason={row.chain?.mergeNextDisabledReason ?? null}
        mergePreviousDisabledReason={row.chain?.mergePreviousDisabledReason ?? null}
        onExport={onExport}
        previousSegmentId={row.chain?.previousSegmentId ?? null}
        segment={row.segment}
        splitDisabledReason={row.chain?.splitDisabledReason ?? null}
      />
    ),
    [activity, itineraryId, onExport],
  );

  // The empty-state copy depends on the authoring engines the activity offers. A both-engine
  // activity reaches this state with the Add segment menu offering Smart routing and Freehand, so
  // the explainer names the two the reader is about to choose between. An activity no engine
  // serves has no add control under the explainer, so the empty state says why.
  const emptyDescription = emptySegmentListSentence(words, engines.length);

  return (
    <SegmentListElement
      activityDefaultSpeed={defaultSpeedForActivity(activity?.capabilities)}
      activitySlug={activity?.slug ?? undefined}
      agentLockHint={words.agentLock.rowLocked}
      emptyState={
        <EmptyState
          description={emptyDescription}
          icon={<Glyph name="itinerary" size={iconSizes.lg} />}
          size="inline"
          title={words.segmentEditor.emptyTitle}
        />
      }
      engineChoice={engineChoice}
      itineraryId={itineraryId}
      label={words.segmentEditor.listLabel}
      mode={engines[0] ?? null}
      onExplainEngines={openActivityGuide}
      onFailure={onFailure}
      peerLockHint={resolvePeerLockLabel}
      renderRow={renderRow}
      segments={segments}
      units={unitFormat}
      unsavedHint={words.segmentEditor.unsavedRowHint}
    />
  );
};

/**
 * VisitorSegmentList is the read-only list, with the one projection a package cannot make for
 * itself: whether a run of grouped segments collapses into a single row.
 *
 * Collapsing is a DISPLAY decision (the share view shows a group as one line, the editor shows
 * every member), so the projection happens here and the published list renders its result. What
 * it hands down alongside is the run's real chain ids: a collapsed row's own id is the group's
 * synthetic one, which matches no feature on the map, so a hover sending it would dim the whole
 * itinerary instead of lighting the run.
 */
const VisitorSegmentList = ({ itineraryId, segments }: SegmentListSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const unitFormat = useStudioUnits();
  const groups = useUiStore((state) => state.activeItinerary?.groups ?? NO_GROUPS);

  const { memberIds, rows } = useMemo(() => {
    const rows = applySegmentGroups(segments, groups);

    // The chain bucketed by the synthetic id its group is collapsed under, in ONE pass.
    // Resolving each collapsed row against the chain separately would rescan it once per group,
    // which is quadratic on exactly the itineraries this projection exists for. Keying through
    // the shared option-id builder is what lets a projected row be matched by its own id, with
    // no second spelling of the sentinel here.
    const idsByOption = new Map<string, string[]>();
    for (const segment of segments) {
      if (segment.group_id === null) {
        continue;
      }

      const optionId = segmentGroupOptionId(segment.group_id);
      const bucket = idsByOption.get(optionId);
      if (bucket) {
        bucket.push(segment.id);
      } else {
        idsByOption.set(optionId, [segment.id]);
      }
    }

    // Only a collapsed row stands for several chain entries; every other row is its own segment
    // and needs no translation, so it matches no bucket.
    const memberIds = new Map<string, string[]>();
    for (const row of rows) {
      const ids = idsByOption.get(row.id);
      if (ids) {
        memberIds.set(row.id, ids);
      }
    }

    return { memberIds, rows };
  }, [groups, segments]);

  const emphasisSegmentIds = useCallback(
    (segmentId: string) => memberIds.get(segmentId),
    [memberIds],
  );

  return (
    <ReadOnlySegmentList
      emphasisSegmentIds={emphasisSegmentIds}
      emptyState={
        <EmptyState
          description={words.segmentEditor.emptyDescription}
          icon={<Glyph name="itinerary" size={iconSizes.lg} />}
          size="inline"
          title={words.segmentEditor.emptyTitle}
        />
      }
      itineraryId={itineraryId}
      label={words.segmentEditor.listLabel}
      segments={rows}
      units={unitFormat}
    />
  );
};

/**
 * ItinerarySegmentList is the studio's segment editor for the OPEN itinerary.
 *
 * Named for what it resolves rather than for what it draws: the published `<SegmentList>` it mounts
 * takes a chain, and this is the component that decides WHICH chain and, from the granted
 * capabilities, which of the two lists reads it. It reads the itinerary from the nearest
 * {@link ItineraryViewProvider}, or from the studio's store where none is mounted, and renders
 * nothing with none open, the same empty case the editor bails on.
 *
 * The read-only signal is the granted capabilities and the itinerary's scope together
 * (`useOpenItineraryEditable`): a surface that withholds "editor" (the public share view), and an
 * itinerary whose organization's agreement does not include Map Studio, get the read-only list
 * instead, the same rows with every mutating affordance absent. The bus would refuse each write
 * anyway, so the UI never offers one it cannot dispatch.
 */
export const ItinerarySegmentList = () => {
  const canEdit = useOpenItineraryEditable();
  const { source } = useItineraryView();

  if (source.id === null) {
    return null;
  }

  const List = canEdit ? EditorSegmentList : VisitorSegmentList;

  return <List itineraryId={source.id} segments={source.segments} />;
};
