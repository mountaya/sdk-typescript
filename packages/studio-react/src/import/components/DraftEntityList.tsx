import { Alert, LoadingOverlay, Stack, Text } from "@mantine/core";
import { useMemo } from "react";

import type { ImportWarning } from "@mountaya/client";
import type { ItinerarySegment } from "@mountaya/elements/data";
import { extractLineStrings } from "@mountaya/elements/geo";
import {
  activityForId,
  defaultSpeedForActivity,
  defaultWaypointName,
  EMPTY_SEGMENTS,
  type ItineraryDraft,
  type ItineraryDraftSegment,
  importSegmentCounts,
  importWarningSentence,
  selectActiveDraftSession,
  selectImportSession,
  waypointIconLabel,
  waypointIconOccurrence,
} from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useUiStoreShallow } from "../../headless/hooks/useUiStoreShallow.js";
import { useStudioActivities } from "../../headless/providers/studio.js";
import {
  type ScopedStudioStrings,
  StudioStringsScope,
  useStudioScopedStrings,
} from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { WaypointIconCircle } from "../../itinerary/components/WaypointIconCircle.js";
import { EditorListSection } from "../../lists/components/EditorListSection.js";
import { DraftSegmentRow } from "../../lists/components/EditorSegmentRow.js";
import { WaypointRow } from "../../rows/components/WaypointRow.js";
import { iconSizes } from "../../rules/sizing.js";
import { ImportPreviewLegend } from "./ImportPreviewLegend.js";
import { ImportRoutingGuideLink } from "./ImportPrimer.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = [
  "agentLock",
  "collab",
  "import",
  "segmentEditor",
  "segmentGroup",
  "segmentMenu",
  "segments",
  "waypointEditor",
] as const;

/** An override of the words DraftEntityList says. */
export type DraftEntityListStrings = ScopedStudioStrings<(typeof SECTIONS)[number]>;

/**
 * EMPTY_WAYPOINTS / EMPTY_WARNINGS are stable empty arrays the draft selector falls back to when
 * no draft is open, the waypoint and warning counterparts of EMPTY_SEGMENTS. A fresh `[]` each
 * render would defeat the shallow equality below, a new reference every call, and spin the
 * store snapshot into an endless re-render.
 */
const EMPTY_WARNINGS: ImportWarning[] = [];
const EMPTY_WAYPOINTS: ItineraryDraft["waypoints"] = [];

/**
 * draftSegmentEnd returns the end of a draft segment's CHOSEN geometry (the routed candidate when
 * the segment is routed and carries one, the recording otherwise), read off the last line's last
 * vertex. A following segment's geometry edit pins its start to it, so the draft chain stays
 * continuous the way a saved chain does. It answers null when the chosen geometry draws no line.
 */
const draftSegmentEnd = (segment: ItineraryDraftSegment): [number, number] | null => {
  const chosen =
    segment.mode === "directions" && segment.directions
      ? segment.directions.geojson
      : segment.linestring.geojson;
  const tail = extractLineStrings(chosen).at(-1)?.coordinates.at(-1);
  if (!tail) {
    return null;
  }

  return [tail[0] ?? 0, tail[1] ?? 0];
};

export interface DraftEntityListProps {
  /**
   * Overrides the words this surface says, for this surface only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest of
   * the section alone, and carried down to the rows this surface mounts. Scoped to the sections
   * it renders: a key it never says is a type error rather than a silent no-op.
   */
  readonly strings?: DraftEntityListStrings | undefined;
}

/**
 * DraftEntityList is the body of an import's review: one row per proposed segment and one per
 * proposed waypoint, read off the draft the preview staged.
 *
 * Each segment row carries the choice the import offers: follow the trails (the routed line) or
 * keep the recording exactly, one segment at a time, with the guide to that choice linked from
 * the section's heading. A row also renames, recolours, sets a speed, edits its geometry on the
 * map and, at the end of the chain, deletes. Each waypoint row renames, sets an icon or deletes.
 * Above the rows sit a key to the two strokes the map paints (solid for what will be created,
 * dashed for the option not chosen), a statement of how many segments could not be routed at
 * all and so keep the recording, and what the preview noticed about the file, each only when
 * there is something to say.
 *
 * While a changed option previews again (an activity or a segmentation), the rows are held
 * behind a loader, since an edit made then is lost when the new preview lands.
 *
 * It reads the active draft session, so it serves a suggested route's review as well as an
 * import's. Mount it inside a `MountayaStudioHost`, in the panel beside the studio's map, between
 * an `ItineraryForm` given the draft's flow and a `StagingCreateFooter`, once a draft is staged:
 *
 * @example
 * ```tsx
 * import { ItineraryForm, StagingCreateFooter } from "@mountaya/studio-react";
 * import { DraftEntityList } from "@mountaya/studio-react/import";
 *
 * export const ImportReview = () => (
 *   <>
 *     <ItineraryForm draftFlow="import" itinerary={null} />
 *     <DraftEntityList />
 *     <StagingCreateFooter draftFlow="import" />
 *   </>
 * );
 * ```
 */
export const DraftEntityList = ({ strings }: DraftEntityListProps) => {
  const words = useStudioScopedStrings(SECTIONS, strings);

  // While a changed import option previews again, the rows wait behind a loader: from the change
  // on, while it settles and while its request is out, since an edit made in either is lost when
  // the preview lands. Only the import previews again; a suggested route is shaped once, so its
  // review never locks.
  const previewing = useUiStore((state) => {
    const kind = selectActiveDraftSession(state)?.status.kind;

    return kind === "settling" || kind === "previewing";
  });

  // Narrow selectors over the draft's two lists and what the preview reported, kept shallow so
  // a status flip or a name edit on the session re-renders nothing here; a new list does.
  const { hasDashedTwin, segments, unroutableCount, warnings, waypoints } = useUiStoreShallow(
    (state) => {
      const draft = selectActiveDraftSession(state)?.draft;
      const draftSegments = draft?.segments ?? EMPTY_SEGMENTS;

      return {
        // Whether the map paints a second stroke to explain. A segment shows its dashed
        // alternative only when it carries both candidates, and every segment carries the
        // recording, so one routed candidate anywhere is one dashed twin. Read off the import's
        // session: a suggested route's two candidates are the same routed line.
        hasDashedTwin:
          importSegmentCounts(selectImportSession(state)?.draft?.segments ?? EMPTY_SEGMENTS)
            .routable > 0,
        segments: draftSegments,
        // The segments the routing produced no candidate at all for: they have one answer only,
        // so the list states their count and offers nothing.
        unroutableCount: importSegmentCounts(draftSegments).unroutable,
        // An import's preview carries them; a suggested route has no preview.
        warnings: selectImportSession(state)?.preview?.warnings ?? EMPTY_WARNINGS,
        waypoints: draft?.waypoints ?? EMPTY_WAYPOINTS,
      };
    },
  );

  // The segment being edited on the map, and the tick its edits bump, so the row being edited
  // shows the live distance and ascent while every other row keeps its own.
  const { editDirtyTick, liveSegment } = useUiStoreShallow((state) => ({
    editDirtyTick: state.editDirtyTick,
    liveSegment: state.segmentEditSession?.liveSegment ?? null,
  }));
  const liveSegmentFor = useMemo(() => {
    // Read so a change to the live segment's fields under the same id still matches again.
    void editDirtyTick;

    return (segmentId: string): ItinerarySegment | null =>
      liveSegment && liveSegment.id === segmentId ? liveSegment : null;
  }, [editDirtyTick, liveSegment]);

  // The draft's activity is the routing profile a routed segment's edit runs under, and its
  // default speed seeds the speed control of a segment that states none.
  const activityId = useUiStore(
    (state) => selectActiveDraftSession(state)?.draft?.activityId ?? null,
  );
  const categories = useStudioActivities();
  const { activityDefaultSpeed, activitySlug } = useMemo(() => {
    const activity = activityId ? activityForId(categories, activityId) : null;

    return {
      activityDefaultSpeed: defaultSpeedForActivity(activity?.capabilities),
      activitySlug: activity?.slug ?? null,
    };
  }, [activityId, categories]);

  // The preview reports each warning as a code of the contract's closed set; the sentence is the
  // studio's, in the reader's language.
  const warningMessages = useMemo(
    () => warnings.map((warning) => importWarningSentence(words, warning)),
    [words, warnings],
  );

  return (
    <StudioStringsScope sections={SECTIONS} strings={strings}>
      <Stack gap="md" pos="relative">
        <LoadingOverlay visible={previewing} />

        {warningMessages.length > 0 ? (
          <Alert title={words.import.review.warningsTitle} variant="light">
            <Stack gap="xxs">
              {warningMessages.map((message) => (
                <Text key={message} size="xs">
                  {message}
                </Text>
              ))}
            </Stack>
          </Alert>
        ) : null}

        {segments.length > 0 ? (
          <Stack>
            {unroutableCount > 0 ? (
              // A statement and not an offer: these segments carry no routed candidate, so there
              // is nothing to choose for them, and a nudge would promise what the routing refused.
              <Alert
                color="gray"
                icon={<Glyph name="suggest" size={iconSizes.sm} />}
                title={words.import.review.unroutableTitle(unroutableCount)}
                variant="light"
              >
                <Text size="xs">{words.import.review.unroutableDetail(unroutableCount)}</Text>
              </Alert>
            ) : null}

            {/* The key to the two strokes, above the rows it belongs to: a reader meets the
                second stroke on the map while scanning the list. Absent when nothing paints one. */}
            {hasDashedTwin ? <ImportPreviewLegend /> : null}

            <EditorListSection
              // Each row carries its own choice, so the guide to it sits on the list's heading.
              action={<ImportRoutingGuideLink />}
              count={segments.length}
              label={words.segmentEditor.listLabel}
            >
              {segments.map((segment, index) => {
                const previous = index > 0 ? segments[index - 1] : undefined;

                return (
                  <DraftSegmentRow
                    activityDefaultSpeed={activityDefaultSpeed}
                    activitySlug={activitySlug}
                    isFirst={index === 0}
                    isLast={index === segments.length - 1}
                    isOnly={segments.length === 1}
                    key={segment.id}
                    liveSegment={liveSegmentFor(segment.id)}
                    previousEnd={previous === undefined ? null : draftSegmentEnd(previous)}
                    segment={segment}
                  />
                );
              })}
            </EditorListSection>
          </Stack>
        ) : null}

        {waypoints.length > 0 ? (
          <EditorListSection count={waypoints.length} label={words.waypointEditor.listLabel}>
            {waypoints.map((waypoint, index) => (
              <WaypointRow
                iconCircle={
                  // A draft waypoint carries no colour until the import is confirmed, so the disk
                  // offers the glyph alone, in the default tint.
                  <WaypointIconCircle
                    color={null}
                    colorless
                    icon={waypoint.icon}
                    label={words.waypointEditor.iconCircleLabel}
                    waypointId={waypoint.id}
                  />
                }
                key={waypoint.id}
                mode={waypoint.mode}
                name={
                  waypoint.name !== null && waypoint.name !== ""
                    ? waypoint.name
                    : defaultWaypointName(
                        waypointIconLabel(waypoint.icon, words.waypointEditor.iconName),
                        waypointIconOccurrence(waypoints, index),
                      )
                }
                waypointId={waypoint.id}
              />
            ))}
          </EditorListSection>
        ) : null}
      </Stack>
    </StudioStringsScope>
  );
};
