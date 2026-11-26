import { Skeleton, Stack, Text } from "@mantine/core";
import { useCallback, useMemo, useState } from "react";

import { extractPoint, extractVias, formatLngLat } from "@mountaya/elements/geo";
import { placeGlyph } from "@mountaya/elements/icons";
import {
  formatDuration,
  formatElevation,
  formatNavDistance,
  projectWaypoints,
} from "@mountaya/elements/profile";
import { convertSpeed, METERS_PER_KILOMETER } from "@mountaya/elements/units";
import { useMountayaMarkerIcons, useMountayaUiIcons } from "@mountaya/elements-react";
import {
  buildExportFilename,
  type DirectionsTarget,
  exportFileStem,
  type ManeuverType,
  type StudioToolContext,
  selectDirections,
} from "@mountaya/studio";
import { maneuverText } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioDispatchSlice, useStudioMapSeams } from "../../headless/providers/studio.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import {
  scopeSubjectToSegment,
  useItinerarySubject,
} from "../../itinerary/hooks/useItinerarySubject.js";
import { AppModal } from "../../modals/components/AppModal.js";
import { ModalFooter } from "../../modals/components/ModalFooter.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { PublicationNotice } from "../../publication/components/PublicationNotice.js";
import { UnpublishedPanel } from "../../publication/components/UnpublishedPanel.js";
import { usePublishedItinerary } from "../../publication/hooks/usePublishedItinerary.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { SegmentSelect } from "../../segments/components/SegmentSelect.js";
import type { DirectionsPdfEntry, DirectionsPdfSection } from "./directionsPdf.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "directions", "maneuver", "publish"] as const;

/** The type of the sheet's file, as the host's `saveFile` is handed it. */
const PDF_CONTENT_TYPE = "application/pdf";

/**
 * continueManeuver relabels an intermediate leg's opening depart: the router starts every leg
 * between two vias with a depart, which is a continue through the via rather than the route's
 * true start (see the step clean-up in the controller's generate).
 */
const continueManeuver: ManeuverType = "continue";

/**
 * DirectionsIcon is the directions glyph, read from the registry the menu item that opens this
 * dialog reads, so the trigger and the header cannot drift apart.
 */
const DirectionsIcon = menuActionIcons.directions;

/**
 * pdfText reads a formatted figure as the PDF's standard fonts can draw it. `Intl` separates
 * thousands and a unit with a no-break space in some languages (French among them), which the
 * standard Helvetica cannot encode and draws as a stray glyph, so each becomes a plain space.
 */
const pdfText = (value: string): string => value.replace(/[\u00a0\u202f]/g, " ");

/**
 * DirectionsModalController is the open directions dialog for a known target. It generates a
 * printable turn-by-turn PDF for the whole itinerary or for one segment: a segment id scopes the
 * sheet to that segment (titled for it, with no scope chooser), and a null id opens it at the
 * itinerary level, where the chooser appears once more than one segment carries directions.
 *
 * Only a directions-mode segment with routing vias contributes, since a freehand line has no
 * turn-by-turn, so an itinerary with none shows an empty state and Generate stands disabled. On
 * generate it reads the turn-by-turn steps and route metrics stored on each segment in scope,
 * words each maneuver from its type and way name, formats every figure in the reader's units,
 * loads the PDF renderer, and hands the file to the host's `saveFile`. A failure keeps the dialog
 * open and says so inline. Split from the mount guard so every fresh target resets this state.
 */
const DirectionsModalController = ({ target }: { target: DirectionsTarget }) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();
  const unitFormat = useStudioUnits();
  const markerIcons = useMountayaMarkerIcons();
  const uiIcons = useMountayaUiIcons();
  // Where the file goes: the tool context's seam where the studio names one, and the host's
  // otherwise, which is the same answer a handler that saves a file reaches.
  const seams = useStudioMapSeams();
  const saveFile = useStudioDispatchSlice<StudioToolContext>().context?.saveFile ?? seams.saveFile;

  // The sheet is printed from the PUBLISHED itinerary, like every other artifact the studio
  // hands to somebody else, so one button prints one document wherever it is pressed. A pending
  // read shows a skeleton and a failed one an error, so neither is mistaken for the empty state.
  const {
    failed: itineraryLoadFailed,
    itinerary,
    loading: loadingItinerary,
    organizationId,
    publication,
  } = usePublishedItinerary(target.itineraryId);

  // The sheet covers only the directions-mode segments that carry routing vias (a routed line
  // with a MultiPoint of control points); a freehand line has no turn-by-turn.
  const routableSegments = useMemo(
    () =>
      itinerary?.segments.filter(
        (segment) => segment.mode === "directions" && extractVias(segment.geojson).length >= 2,
      ) ?? [],
    [itinerary],
  );

  // A target carrying a segment id opens scoped to that segment, so the chooser is hidden and
  // the scope is fixed to it. A null id opens at the itinerary level, where the chooser lets the
  // reader pick, but only when more than one segment carries directions.
  const segmentScoped = target.segmentId !== null;
  const segmentOptions = useMemo(
    () => routableSegments.map((segment) => ({ label: segment.name, value: segment.id })),
    [routableSegments],
  );
  const showSegmentSelector = !segmentScoped && segmentOptions.length > 1;

  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(target.segmentId);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  // The segments the scope covers: the one selected, or every routable one.
  const scopedSegments = useMemo(
    () =>
      selectedSegmentId === null
        ? routableSegments
        : routableSegments.filter((segment) => segment.id === selectedSegmentId),
    [routableSegments, selectedSegmentId],
  );

  const hasDirections = scopedSegments.length > 0;

  // The header names the PUBLICATION the sheet is printed from, narrowed by the chosen scope:
  // the pair the file's name is composed from below, so the header and the file agree on what
  // was generated. The measurements follow the scope, because they are what the sheet covers.
  const subject = scopeSubjectToSegment(
    useItinerarySubject(itinerary, loadingItinerary),
    selectedSegmentId === null ? null : (scopedSegments[0] ?? null),
    unitFormat,
  );

  const close = useCallback(() => {
    void dispatch("studio.itinerary.directions.close", {});
  }, [dispatch]);

  const onGenerate = useCallback(async () => {
    // The publication carries the stored steps and route metrics the sheet is drawn from;
    // without it there is nothing to generate, so the dialog fails rather than saves an empty
    // sheet. Generate stands disabled until a segment in scope carries directions, so this
    // guards a state the footer does not offer.
    if (!itinerary) {
      setFailed(true);

      return;
    }

    setPending(true);
    setFailed(false);

    try {
      // Distances use the turn-by-turn scale (meters for a short leg) rather than always
      // kilometers.
      const dist = (meters: number): string => pdfText(formatNavDistance(meters, unitFormat));
      const dur = (seconds: number): string => pdfText(formatDuration(seconds, unitFormat));
      const elev = (meters: number): string => pdfText(formatElevation(meters, unitFormat));

      // The itinerary's waypoints by id: each segment projects them onto its own route line to
      // interleave the ones it passes.
      const waypoints = itinerary.waypoints;
      const waypointById = new Map(waypoints.map((waypoint) => [waypoint.id, waypoint]));

      // Each segment's block is built from its stored turn-by-turn steps and route metrics, the
      // figures the server kept when the route was last computed, so nothing is routed again
      // and the sheet generates on a read-only embed too.
      const built = scopedSegments.map((segment) => {
        const meters = segment.distance ?? 0;
        const durationSeconds = segment.duration ?? 0;
        const ascent = segment.ascent ?? 0;
        const descent = segment.descent ?? 0;

        // A maneuver's time comes from an effective speed in m/s: the segment's chosen speed
        // where it has one, and its stored duration over its distance otherwise. The distance is
        // exact; the time is the estimate a reader plans around.
        const speedMps =
          segment.speed && segment.speed > 0
            ? convertSpeed(segment.speed, "kilometer-per-hour", "meter-per-second")
            : durationSeconds > 0
              ? meters / durationSeconds
              : 0;

        // The stored steps are the router's own maneuvers: every leg between two consecutive
        // vias opens with a depart and closes with a goal, which reads as a spurious arrival in
        // the middle of the route. Each intermediate goal is dropped (it is zero-length, so the
        // running distance is unaffected) and each intermediate depart relabelled a continue
        // through the via (it keeps its leg's distance). A segment with no stored steps
        // contributes its block without a maneuver list rather than failing.
        const rawSteps = segment.steps ?? [];
        const lastRaw = rawSteps.length - 1;
        const legSteps = rawSteps
          .filter((step, index) => step.type !== "goal" || index === lastRaw)
          .map((step, index) =>
            index > 0 && step.type === "depart" ? { ...step, type: continueManeuver } : step,
          );

        // A run of straight-through steps (a continue, or a relabelled via depart) folds into
        // the preceding maneuver's leg, so the sheet reads "turn, then continue X to the next
        // turn" rather than "continue straight" once per via.
        const mergedSteps: typeof legSteps = [];
        for (const step of legSteps) {
          const previous = mergedSteps.at(-1);
          if (step.type === "continue" && previous) {
            mergedSteps[mergedSteps.length - 1] = {
              ...previous,
              distance: previous.distance + step.distance,
            };
          } else {
            mergedSteps.push(step);
          }
        }

        // A row's sort key is the running distance (m) at which it happens, so the maneuvers
        // and the projected waypoints interleave in travel order.
        const rows: { entry: DirectionsPdfEntry; meters: number }[] = [];

        // A step's distance is the leg travelled after the maneuver, so the running distance at
        // a maneuver is the sum of the legs before it. Steps keep a sequential number of their
        // own, apart from the interleaved waypoints.
        let cumulativeMeters = 0;
        mergedSteps.forEach((step, index) => {
          const atMeters = cumulativeMeters;
          cumulativeMeters += step.distance;
          rows.push({
            entry: {
              cumulative: dist(atMeters),
              cumulativeTime: speedMps > 0 ? dur(atMeters / speedMps) : "",
              id: `${segment.id}-${index}`,
              kind: "step",
              leg: step.distance > 0 ? words.directions.legTo(dist(step.distance)) : "",
              number: index + 1,
              text: maneuverText(words.maneuver, step.type, step.name, step.exit_number ?? 0),
              type: step.type,
            },
            meters: atMeters,
          });
        });

        // Each waypoint the route passes is placed on the same distance axis by the projection
        // the elevation profile uses: the route line, the nearest-pass rule, and the threshold
        // that skips a waypoint the route never comes near. A named waypoint becomes a row.
        projectWaypoints([segment], waypoints).forEach((projection, index) => {
          const waypoint = waypointById.get(projection.waypointId);
          if (!waypoint?.name || waypoint.name.trim().length === 0) {
            return;
          }

          const atMeters = projection.distanceKm * METERS_PER_KILOMETER;
          // Spelled out as every coordinate a person reads in the studio is, latitude first
          // with its hemisphere, so the sheet and the map's right-click state one place alike.
          const [lng, lat] = extractPoint(waypoint.geojson)?.coordinates ?? [];
          const coordinates =
            lng === undefined || lat === undefined ? null : formatLngLat([lng, lat]);
          rows.push({
            entry: {
              coordinates: coordinates ?? "",
              cumulative: dist(atMeters),
              cumulativeTime: speedMps > 0 ? dur(atMeters / speedMps) : "",
              // The place's own glyph where the host's marker set draws it, and the pin
              // otherwise, the mark the map gives the same place.
              glyph: placeGlyph(markerIcons, waypoint.icon ?? undefined),
              id: `wp-${segment.id}-${projection.waypointId}-${index}`,
              kind: "waypoint",
              name: waypoint.name,
            },
            meters: atMeters,
          });
        });

        const section: DirectionsPdfSection = {
          entries: rows.sort((a, b) => a.meters - b.meters).map((row) => row.entry),
          id: segment.id,
          name: segment.name,
          stats: {
            ascent: ascent > 0 ? `+${elev(ascent)}` : "",
            descent: descent > 0 ? `-${elev(descent)}` : "",
            distance: dist(meters),
            duration: dur(durationSeconds),
          },
        };

        return { ascent, descent, durationSeconds, meters, section };
      });

      const totalMeters = built.reduce((sum, entry) => sum + entry.meters, 0);
      const totalDuration = built.reduce((sum, entry) => sum + entry.durationSeconds, 0);
      const totalAscent = built.reduce((sum, entry) => sum + entry.ascent, 0);
      const totalDescent = built.reduce((sum, entry) => sum + entry.descent, 0);

      const { buildDirectionsPdf } = await import("./directionsPdf.js");
      const bytes = await buildDirectionsPdf(
        {
          sections: built.map((entry) => entry.section),
          stats: {
            ascent: totalAscent > 0 ? `+${elev(totalAscent)}` : "",
            descent: totalDescent > 0 ? `-${elev(totalDescent)}` : "",
            distance: dist(totalMeters),
            duration: dur(totalDuration),
          },
          subtitle: words.directions.subtitle,
          title: itinerary.name,
        },
        { markers: markerIcons, ui: uiIcons },
      );

      // The file is named by the export's own rule: "<itinerary>.pdf", or
      // "<itinerary> - <segment>.pdf" for a sheet scoped to one segment.
      saveFile(
        { bytes, contentType: PDF_CONTENT_TYPE },
        buildExportFilename(exportFileStem(itinerary, selectedSegmentId), "pdf"),
      );

      close();
    } catch {
      // A failed render keeps the dialog open and says so inline; the successful path closes
      // through the tool above.
      setPending(false);
      setFailed(true);
    }
  }, [
    close,
    itinerary,
    markerIcons,
    saveFile,
    scopedSegments,
    selectedSegmentId,
    uiIcons,
    unitFormat,
    words,
  ]);

  // An itinerary with no publication has no sheet to print: the whole document is drawn from
  // the published route, and there is none. The dialog says so and offers the one act that
  // fixes it, in the words the export, the embed and the video use.
  const unpublished = publication === "unpublished";

  return (
    <AppModal
      closeLabel={words.actions.close}
      // WHAT the sheet will cover, not a sentence restating the title. A never-published
      // itinerary has no publication to name, so the header states the dialog's scope instead.
      description={
        subject ? (
          <DialogSubject {...subject} />
        ) : segmentScoped ? (
          words.directions.descriptionSegment
        ) : (
          words.directions.description
        )
      }
      footer={
        // Nothing to generate means no action row at all: the corner X closes the dialog, and a
        // footer restating it would give the reader two controls for one outcome.
        unpublished ? undefined : (
          <ModalFooter
            cancelLabel={words.actions.cancel}
            confirmDisabled={!hasDirections || loadingItinerary}
            confirmLabel={words.directions.generate}
            onCancel={close}
            onConfirm={() => void onGenerate()}
            pending={pending}
          />
        )
      }
      icon={<DirectionsIcon size={iconSizes.md} />}
      onClose={close}
      opened
      size="md"
      title={segmentScoped ? words.directions.titleSegment : words.directions.title}
    >
      {failed ? (
        <ErrorAlert title={words.directions.errorTitle}>{words.directions.error}</ErrorAlert>
      ) : null}
      {unpublished ? (
        <UnpublishedPanel itineraryId={target.itineraryId} organizationId={organizationId} />
      ) : loadingItinerary ? (
        <Skeleton height={60} />
      ) : itineraryLoadFailed ? (
        <ErrorAlert title={words.directions.errorTitle}>{words.directions.loadError}</ErrorAlert>
      ) : hasDirections ? (
        <Stack gap="sm">
          {/* The caveat leads the sheet it qualifies: what prints is the published route,
              which is not what the editor is looking at. */}
          {publication === "dirty" ? (
            <PublicationNotice
              itineraryId={target.itineraryId}
              organizationId={organizationId}
              state="dirty"
            />
          ) : null}

          <Text c="dimmed">{words.directions.body}</Text>
          {showSegmentSelector ? (
            <SegmentSelect
              allSegmentsLabel={words.directions.scope.whole}
              dropdownPosition="bottom"
              flip
              label={words.directions.scope.label}
              onChange={setSelectedSegmentId}
              options={segmentOptions}
              value={selectedSegmentId}
            />
          ) : null}
        </Stack>
      ) : (
        <Text c="dimmed">{words.directions.empty}</Text>
      )}
    </AppModal>
  );
};

/**
 * DirectionsModal mounts the directions dialog whenever the UI store holds a directions target.
 * The target carries the itinerary and an optional segment, so one dialog seeds its scope from
 * either entry point. Reading the target with the narrow selector keeps the rest of the studio
 * from re-rendering as it opens and closes; keying the controller on both the itinerary and the
 * segment resets its scope, pending and error state for each fresh target.
 */
export const DirectionsModal = () => {
  const target = useUiStore(selectDirections);
  if (!target) {
    return null;
  }

  return (
    <DirectionsModalController
      key={`${target.itineraryId}:${target.segmentId ?? "all"}`}
      target={target}
    />
  );
};
