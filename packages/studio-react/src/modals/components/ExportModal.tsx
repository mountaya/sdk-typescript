import { Badge, Box, Group, Input, Radio, Skeleton, Stack, Text, ThemeIcon } from "@mantine/core";
import { useCallback, useState } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";
import {
  buildExportFilename,
  EXPORT_FORMATS,
  EXPORT_VARIANTS,
  type ExportFormat,
  type ExportTarget,
  type ExportVariant,
  exportExtension,
  exportFileStem,
  exportFormatVariants,
} from "@mountaya/studio";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useStudioUnits } from "../../headless/hooks/useStudioUnits.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import {
  scopeSubjectToSegment,
  useItinerarySubject,
} from "../../itinerary/hooks/useItinerarySubject.js";
import { RadioOptionCard } from "../../panels/components/RadioOptionCard.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";
import { ErrorAlert } from "../../primitives/components/ErrorAlert.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";
import { PublicationNotice } from "../../publication/components/PublicationNotice.js";
import { UnpublishedPanel } from "../../publication/components/UnpublishedPanel.js";
import { usePublishedItinerary } from "../../publication/hooks/usePublishedItinerary.js";
import { menuActionIcons } from "../../rules/menuActions.js";
import { iconSizes } from "../../rules/sizing.js";
import { SegmentSelect } from "../../segments/components/SegmentSelect.js";
import { AppModal } from "./AppModal.js";
import { ModalFooter } from "./ModalFooter.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "export", "publish"] as const;

/**
 * formatGlyphs maps each export format to its role: GPX reads as a GPS satellite
 * track, FIT as the watch that navigates it, TCX as a training trace, GeoJSON as the
 * braces of structured mapping data, KML as the globe of Google Earth, KMZ as that globe
 * archived, CSV as a table of numbers. Exhaustive over ExportFormat so a new format fails
 * the type until its glyph is chosen.
 */
const formatGlyphs: Record<ExportFormat, UiGlyph> = {
  csv: "format-csv",
  fit: "format-fit",
  geojson: "format-geojson",
  gpx: "format-gpx",
  kml: "format-kml",
  kmz: "format-kmz",
  tcx: "format-tcx",
};

/**
 * ExportIcon is the download glyph, read from the registry the menu item that opens
 * this dialog reads, so the trigger and the header cannot drift apart.
 */
const ExportIcon = menuActionIcons.export;

/**
 * RECOMMENDED_FORMAT is the format the pane marks for a user who does not know which one
 * to take. It is deliberately the registry's first entry (the same one the dialog opens
 * on), so the recommendation always sits on the selection already made rather than
 * drifting away from it.
 */
const RECOMMENDED_FORMAT = EXPORT_FORMATS[0];

/**
 * RAIL_FORMATS is the rail's render order: every format in one alphabetical column, so a
 * user looking for the extension their device asked for reads down the list to it rather
 * than working out which category it was filed under. Sorted from the registry rather
 * than hand-listed, so a new format takes its own place the moment it joins.
 */
const RAIL_FORMATS = [...EXPORT_FORMATS].sort((left, right) => left.localeCompare(right));

/**
 * isExportFormat narrows the rail's string value back to ExportFormat by membership in
 * EXPORT_FORMATS, so the selection updates without an assertion and a future format is
 * covered the moment it joins the list.
 */
const isExportFormat = (value: string): value is ExportFormat =>
  EXPORT_FORMATS.some((format) => format === value);

/**
 * isExportVariant narrows the variant control's string value the same way.
 */
const isExportVariant = (value: string): value is ExportVariant =>
  EXPORT_VARIANTS.some((variant) => variant === value);

/** ExportFormatRailProps carry the selected format and what a pick does. */
interface ExportFormatRailProps {
  readonly format: ExportFormat;
  readonly onFormatChange: (format: ExportFormat) => void;
}

/**
 * ExportFormatRail is the left rail of the export dialog: every format as a dense selectable
 * row, in one alphabetical column, so a user told to bring a .fit file reads down to FIT with no
 * category heading to work through.
 */
const ExportFormatRail = ({ format, onFormatChange }: ExportFormatRailProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Radio.Group
      aria-label={words.export.formatLabel}
      className={"mtya-export-rail"}
      onChange={(value) => {
        if (isExportFormat(value)) {
          onFormatChange(value);
        }
      }}
      value={format}
    >
      <Stack gap="xxs">
        {RAIL_FORMATS.map((entry) => {
          const railGlyph = formatGlyphs[entry];
          const checked = entry === format;

          return (
            <RadioOptionCard
              checked={checked}
              key={entry}
              // The rail is a dense list of names, so its tile sits a size below the
              // leading affordance a described option card carries; the media slot is
              // how a card takes a ready-made one. The filled/light variant keeps the
              // same selection language either way.
              media={
                <ThemeIcon size="md" variant={checked ? "filled" : "light"}>
                  <Glyph name={railGlyph} size={iconSizes.sm} />
                </ThemeIcon>
              }
              title={words.export.format[entry]}
              value={entry}
            />
          );
        })}
      </Stack>
    </Radio.Group>
  );
};

/** ExportScopeChoice is the segment chooser of an itinerary-level export, where one is shown. */
interface ExportScopeChoice {
  readonly onChange: (segmentId: string | null) => void;
  readonly options: readonly { label: string; value: string }[];
  readonly value: string | null;
}

/**
 * ExportDetailPaneProps carry what the pane describes: the selected format and variant, the
 * scope chooser where there is a choice to make, and the file the download produces.
 */
interface ExportDetailPaneProps {
  /** The file that will land, or null where no name can be promised. */
  readonly filename: string | null;
  readonly format: ExportFormat;
  /** True while the publication resolves, when the receipt holds the name's place. */
  readonly loading: boolean;
  readonly onVariantChange: (variant: ExportVariant) => void;
  /** The scope chooser, or null where the dialog's scope is fixed. */
  readonly scope: ExportScopeChoice | null;
  readonly variant: ExportVariant;
}

/**
 * ExportDetailPane is the right pane of the export dialog: the selected format with its hint,
 * the scope chooser, the variant of a time-series format, and the receipt naming the file,
 * anchored to the pane's bottom directly above the button that produces it.
 */
const ExportDetailPane = ({
  filename,
  format,
  loading,
  onVariantChange,
  scope,
  variant,
}: ExportDetailPaneProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  // Only the time-series formats have a variant; every other format ignores the parameter,
  // and the bus rejects one supplied anyway.
  const variants = exportFormatVariants[format];

  return (
    <Stack className={"mtya-export-detail"} gap="md">
      {/* The selected format is a SECTION of the body, so it reads at the body's
          section rank: the shared section label, with the format's glyph beside it
          and its dimmed hint below. It deliberately does not restate the dialog
          header's own treatment (a light lg ThemeIcon over a 600 md title), which
          would put a second dialog heading inside the dialog. */}
      <Stack gap="xxs">
        <Group gap="xs">
          <Glyph name={formatGlyphs[format]} size={iconSizes.sm} />
          <Text variant="section-label">{words.export.format[format]}</Text>
          {/* The recommendation rides the pane rather than the rail row: the rail
              is too narrow to seat the label without clipping it, and the pane
              opens on this format anyway, so the badge is on screen exactly when a
              user who does not know which format to take is deciding. */}
          {format === RECOMMENDED_FORMAT ? <Badge>{words.export.recommendedBadge}</Badge> : null}
        </Group>
        <Text c="dimmed" size="xs">
          {words.export.formatHint[format]}
        </Text>
      </Stack>

      {/* The scope chooser leads the pane's fields. Whether it is shown at all is
          settled when the dialog opens (by the target and the segment count), so
          putting it first pins it directly under the heading for the whole session,
          and the variant below can come and go with the format without ever moving
          it. The reverse order would shift the chooser by a field every time the
          selection crossed into or out of FIT/TCX. */}
      {scope === null ? null : (
        <SegmentSelect
          allSegmentsLabel={words.export.scope.whole}
          dropdownPosition="bottom"
          flip
          label={words.export.scope.label}
          onChange={scope.onChange}
          options={scope.options}
          value={scope.value}
        />
      )}

      {/* Only the two time-series formats carry a variant, and no space is reserved
          for it: it is the last field, and the receipt below is bottom-anchored, so
          this block appears and disappears inside the pane's slack without moving
          anything above or below it. */}
      {variants ? (
        <Stack gap="xxs">
          {/* The variant is a field like the scope chooser above it, so it wears the
              same clothes: an Input.Wrapper label over a full-width control, with its
              hint beneath. Splitting the label and the control to opposite edges of
              the pane reads as a different kind of control than its neighbour, and at
              this width it strands the two ends of one field. */}
          <Input.Wrapper label={words.export.variantLabel}>
            <StudioSegmentedControl
              data={variants.map((value) => ({
                label: words.export.variant[value],
                value,
              }))}
              onChange={(next) => {
                if (isExportVariant(next)) {
                  onVariantChange(next);
                }
              }}
              value={variant}
            />
          </Input.Wrapper>
          <Text c="dimmed" size="xs">
            {words.export.variantHint[variant]}
          </Text>
        </Stack>
      ) : null}

      {/* mantine:exempt. A tinted inset band, anchored to the bottom of the pane
          whose height the rail fixes: the file that will land sits at exactly the
          same place for every format, directly above the download button that
          produces it. Paper is the nearest primitive but carries an elevation shadow
          by default, the opposite of the recessed surface a receipt needs. */}
      <Box className={`${"mtya-export-outcome"} ${"mtya-export-receipt"}`}>
        <Text c="dimmed" size="xs">
          {words.export.filenameLabel}
        </Text>
        {/* The file that will land, not just its extension, so the format and the
            scope both read back as one concrete answer. While the itinerary is still
            resolving the name is unknown, and a failed load leaves it unknowable, so
            both fall back to the extension alone rather than guessing a name. */}
        {loading ? (
          <Skeleton height={16} mt="xxs" width={180} />
        ) : (
          <Text className={"mtya-export-filename"} fw={500} title={filename ?? undefined} truncate>
            {filename ?? `.${exportExtension[format]}`}
          </Text>
        )}
      </Box>
    </Stack>
  );
};

/** holdOpen is what the dialog's own ways out do while a download is out: nothing. */
const holdOpen = (): void => {};

/**
 * ExportModalController is the open export dialog for a known target. The target's
 * segment id sets the dialog's shape: a segment id scopes the download to that one
 * segment (titled for it, with no scope chooser), a null id opens it at the itinerary
 * level where the chooser appears once there is more than one segment. It owns the
 * modal's state (the selected format, the selected variant, the locally-chosen download
 * scope, the pending flag and the failed flag) and the single bus dispatch each download
 * takes (studio.itinerary.export, the same path an agent export takes).
 *
 * The body is a split panel: a rail listing every format on the left as a dense
 * selectable row, in one alphabetical column, and a detail pane on the right describing
 * the selected one and ending in the file it produces. The whole set is visible at once
 * with no category headings to work through: a user told to bring a .fit file reads
 * down to FIT. The pane ends in a receipt anchored to its bottom, directly above the
 * button that produces the file, and the body is pinned to the height of its tallest
 * state (the two formats that carry a variant row), so the dialog is one size whichever
 * format is being browsed: this also opens inside an embedded studio iframe, where a
 * footer that moved as the selection changed could land outside the frame.
 *
 * A successful export downloads the file and clears the target through the tool,
 * unmounting this body; a failure keeps the dialog open and surfaces the reason inline.
 * Split from the mount guard so every fresh target resets this state.
 *
 * A target's segment is one of the editor's chain, and the file is rendered from the
 * publication. Once the publication has resolved, a segment it does not hold (added, split or
 * merged since the last publish) is held back: the download is disabled and the receipt names
 * no file, since the whole itinerary's is not what was asked for and the segment's is one the
 * publication cannot produce. The header then states `export.segmentUnpublished` where the
 * subject would stand, and the disabled download gives the same sentence as its reason.
 */
const ExportModalController = ({ target }: { target: ExportTarget }) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The PUBLISHED itinerary, because that is the one the server renders into the file.
  // The dialog opens from any itinerary's menu (a list row, the sidenav header, the
  // embed control), so it reads by id rather than from the store. Preferring the
  // live editor draft whenever the target happens to be open puts the draft in
  // charge of two things it should never decide: the segment chooser offers a
  // segment the publication does not contain (an export scope that yields nothing), and
  // the receipt would promise a filename the download does not carry.
  const {
    itinerary,
    loading: loadingItinerary,
    organizationId,
    publication,
  } = usePublishedItinerary(target.itineraryId);

  // A target carrying a segment id opens the dialog scoped to that one segment (the
  // segment row's "Download segment"), so the chooser is hidden and the scope is fixed to
  // it. A null segment id opens at the itinerary level, where the chooser lets the user
  // pick, but only when there is a real choice, so a single-segment itinerary shows none
  // and exports whole.
  const segmentScoped = target.segmentId !== null;

  const segmentOptions =
    itinerary?.segments.map((segment) => ({ label: segment.name, value: segment.id })) ?? [];
  const showSegmentSelector = !segmentScoped && segmentOptions.length > 1;

  // The download scope is local to this dialog: it seeds from the target (a segment row
  // pre-selects its segment; an itinerary-level open seeds the whole itinerary) and the
  // chooser, when shown, changes it freely. Changing it never dispatches a selection or a
  // map fit: unlike the elevation panel's chooser, this only steers which slice the next
  // export covers.
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(target.segmentId);
  const [format, setFormat] = useState<ExportFormat>(EXPORT_FORMATS[0]);
  const [variant, setVariant] = useState<ExportVariant>(EXPORT_VARIANTS[0]);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  // The scope looked up in the publication, the copy the file is rendered from. A scope the
  // resolved publication does not hold is no file it can produce. Before the publication has
  // resolved, or where its read failed, nothing says so and the server answers for the id.
  const scopedSegment =
    selectedSegmentId === null
      ? undefined
      : itinerary?.segments.find((segment) => segment.id === selectedSegmentId);
  const segmentUnpublished =
    selectedSegmentId !== null && itinerary !== null && scopedSegment === undefined;

  // The file that will land, under the stem the export tool hands the download: the studio's
  // exportFileStem states it once, and buildExportFilename sanitizes it and appends the
  // extension, so what is shown here is what is saved. It tracks both the format and the
  // scope, which is what makes the chooser's effect visible. Null until the itinerary
  // resolves, when the receipt falls back to the bare extension, and null for a scope the
  // publication does not hold.
  const filename =
    itinerary && !segmentUnpublished
      ? buildExportFilename(exportFileStem(itinerary, selectedSegmentId), exportExtension[format])
      : null;

  // The header names the PUBLICATION the file will be rendered from, narrowed by the
  // chosen scope: the same pair the receipt above composes into the filename, so the
  // two cannot disagree about what is being downloaded. The measurements follow the
  // scope, because they are what the file will actually contain.
  const unitFormat = useStudioUnits();
  const subject = scopeSubjectToSegment(
    useItinerarySubject(itinerary, loadingItinerary),
    scopedSegment ?? null,
    unitFormat,
  );

  const onDownload = useCallback(async () => {
    setPending(true);
    setFailed(false);

    // The dispatch never rejects: a host's bus that does is answered as a refusal.
    const result = await dispatch("studio.itinerary.export", {
      format,
      itineraryId: target.itineraryId,
      segmentId: selectedSegmentId,
      variant: exportFormatVariants[format] ? variant : undefined,
    });

    // A successful export clears the target through the tool, unmounting this body; only a
    // failure runs past here, and the dialog reflects it inline.
    if (!result.ok) {
      setPending(false);
      setFailed(true);
    }
  }, [dispatch, format, selectedSegmentId, target.itineraryId, variant]);

  const close = useCallback(() => {
    void dispatch("studio.itinerary.export.close", {});
  }, [dispatch]);

  // A format change resets the variant rather than carrying a stale one across, so
  // switching FIT → TCX always starts from the default course form.
  const onFormatChange = useCallback((next: ExportFormat) => {
    setFormat(next);
    setVariant(EXPORT_VARIANTS[0]);
  }, []);

  // An itinerary with no publication has no file to produce: the server renders the
  // publication, and there is not one. The dialog says so and offers the one act that
  // fixes it, in the same words the printed sheet, the embed frame and the recording use.
  const unpublished = publication === "unpublished";

  // What the header says under the title. A segment the publication does not hold has no
  // subject: the whole itinerary is not what was asked for, so the header says why nothing
  // downloads. Otherwise it names the subject where there is a record to name, and with none
  // it states the sentence of the dialog's own scope.
  const scopeSentence = segmentScoped ? words.export.descriptionSegment : words.export.description;
  const subjectLine = subject ? <DialogSubject {...subject} /> : scopeSentence;
  const description = segmentUnpublished ? words.export.segmentUnpublished : subjectLine;

  return (
    <AppModal
      closeLabel={words.actions.close}
      // WHAT is being downloaded, not a sentence restating the title. A never-published
      // itinerary has no publication to name, so the blocked dialog states its sentence
      // instead.
      description={description}
      footer={
        // Nothing to download means no action row at all. A filled Close is the corner X
        // spelled a second time; the blocked dialog ends on
        // the sentence explaining what to publish, and the X is the single way out.
        unpublished ? undefined : (
          <ModalFooter
            cancelLabel={words.actions.cancel}
            confirmDisabled={loadingItinerary}
            // The refused download says why where the reader reaches for it.
            confirmDisabledReason={segmentUnpublished ? words.export.segmentUnpublished : undefined}
            confirmLabel={words.export.download(words.export.format[format])}
            onCancel={close}
            onConfirm={() => void onDownload()}
            pending={pending}
          />
        )
      }
      icon={<ExportIcon size={iconSizes.md} />}
      // While the file is being made, the X, Escape and the overlay are held with the footer's
      // Cancel.
      onClose={pending ? holdOpen : close}
      opened
      size="xl"
      title={segmentScoped ? words.export.titleSegment : words.export.title}
    >
      {failed ? (
        <ErrorAlert title={words.export.errorTitle}>{words.export.error}</ErrorAlert>
      ) : null}

      {unpublished ? (
        <UnpublishedPanel itineraryId={target.itineraryId} organizationId={organizationId} />
      ) : null}

      {/* The caveat leads the body, under a live failure but above the controls: what
          downloads is the published file, not what the editor is holding. It adds a
          constant row to a dialog whose height is deliberately pinned (see the doc
          comment above), which is safe because the row can only ever DISAPPEAR (by
          publishing) and never appear mid-session. */}
      {publication === "dirty" ? (
        <PublicationNotice
          itineraryId={target.itineraryId}
          organizationId={organizationId}
          state="dirty"
        />
      ) : null}

      {/* mantine:exempt. A two-column split whose left rail is intrinsically sized and
          separated by a hairline, with both columns stretched to the taller one. No
          Mantine layout prop expresses the divider or the fill-remaining behaviour, and
          the stretch is what lets the pane anchor its own outcome group. */}
      {unpublished ? null : (
        <Box className={"mtya-export-split"}>
          <ExportFormatRail format={format} onFormatChange={onFormatChange} />
          <ExportDetailPane
            filename={filename}
            format={format}
            loading={loadingItinerary}
            onVariantChange={setVariant}
            scope={
              showSegmentSelector
                ? {
                    onChange: setSelectedSegmentId,
                    options: segmentOptions,
                    value: selectedSegmentId,
                  }
                : null
            }
            variant={variant}
          />
        </Box>
      )}
    </AppModal>
  );
};

/**
 * ExportModal mounts the export dialog at the studio level whenever the UI store holds an
 * export target. The target carries the itinerary and an optional segment, so the same
 * dialog seeds its scope from either entry point. Reading the target with a narrow
 * selector keeps the rest of the studio from re-rendering as it opens and closes; keying
 * the controller on both the itinerary id and the target segment resets its
 * format/scope/pending/error state for each fresh target, so a re-open scoped to a
 * different segment of the same itinerary remounts with the new seed rather than reusing
 * the prior mount's scope.
 */
export const ExportModal = () => {
  const target = useUiStore((state) => state.exportTarget);
  if (!target) {
    return null;
  }

  return (
    <ExportModalController
      key={`${target.itineraryId}:${target.segmentId ?? "all"}`}
      target={target}
    />
  );
};
