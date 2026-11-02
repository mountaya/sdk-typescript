import { Anchor, Group, Stack, Text } from "@mantine/core";
import type { ReactNode } from "react";

import {
  bitrateForOutput,
  type CameraPlan,
  estimatedVideoSizeMb,
  planDurationMs,
} from "@mountaya/elements/camera";
import { languageEndonym } from "@mountaya/elements/i18n";
import { MILLISECONDS_PER_SECOND } from "@mountaya/elements/units";
import { defaultVideoExportProfile, type VideoStep } from "@mountaya/studio";
import { FORMAT_OPTIONS, QUALITY_OPTIONS } from "@mountaya/studio/strings";

import { useStudioDispatch } from "../../headless/hooks/useStudioDispatch.js";
import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { type RecordOutcome, RecordProgress } from "./RecordProgress.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["preferences", "video"] as const;

/**
 * SummaryRow is one read-only label/value pair in the review summary, hoisted so
 * it is not redefined per render. The label is already localized by the caller;
 * the value is the resolved plan field (preset name, length, container, bitrate).
 */
const SummaryRow = ({ label, value }: { label: string; value: string }) => (
  <Group justify="space-between">
    <Text c="dimmed">{label}</Text>
    <Text>{value}</Text>
  </Group>
);

/**
 * ReviewSectionProps carry one grouped block's title, the rows it wraps, and its
 * Edit affordance: `editLabel` is the accessible label naming which group the
 * anchor edits, and `onEdit` jumps the wizard back to that group's step (through
 * the bus, like every other transition). `children` are the section's SummaryRows.
 */
interface ReviewSectionProps {
  children: ReactNode;
  editLabel: string;
  onEdit: () => void;
  title: string;
}

/**
 * ReviewSection groups the summary under a labelled heading (Format / Overlay /
 * Camera) with an inline Edit affordance that jumps the wizard back to that
 * block's step: the shared section-label heading beside an Edit button-anchor
 * whose visible text is the shared "Edit" verb and whose accessible name spells
 * out the group it edits, so each anchor reads distinctly to assistive tech, then
 * the caller's rows, in the plain labelled-group rhythm the studio panels use.
 * Hoisted so the section is not redefined per render; it is
 * presentational and dispatches nothing itself: the caller's `onEdit` owns the
 * bus dispatch.
 */
const ReviewSection = ({ children, editLabel, onEdit, title }: ReviewSectionProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="sm">
      <Group justify="space-between">
        <Text variant="section-label">{title}</Text>
        <Anchor aria-label={editLabel} component="button" onClick={onEdit} size="xs" type="button">
          {words.video.review.edit}
        </Anchor>
      </Group>
      {children}
    </Stack>
  );
};

/**
 * ReviewStepProps are what the wizard's Review step takes: the plan the summary reads, and the
 * terminal outcome of the record run, which the shell owns. The exported itinerary is named in
 * the wizard header, so the summary carries no identity row.
 *
 * The wizard's footer and its shell own the Record action and its async outcome, so this step
 * neither dispatches the record nor holds the outcome state: it reads `outcome` into the
 * progress view.
 */
interface ReviewStepProps {
  outcome: RecordOutcome;
  plan: CameraPlan;
}

/**
 * ReviewStep is the wizard's final-step rail content: a complete, grouped, editable
 * summary of the plan and the live record progress. The summary groups every
 * setting in the wizard's own step order: Format
 * (preset, length, aspect, resolution, frame rate, container, quality when custom,
 * bitrate, and the estimated file size), Camera (the mode, plus the shot count when
 * the AI director drives it), and Overlay (on/off, and when on the design, units,
 * and language), so the review mirrors the walk-through. Each group carries an
 * Edit affordance that jumps the wizard back to that
 * group's step through the bus: the same studio.video.step.set the header rail
 * dispatches, so the tool bus stays the sole mutation surface. The overlay rows
 * read the live profile from the store (falling back to the default seed before the
 * open flow has seeded it); the encoder rows read the plan, and the container label
 * resolves the chosen format back through the shared option table rather than
 * assuming MP4. The Record action itself lives in the wizard footer; pressing
 * it there dispatches studio.video.record and lifts the terminal outcome into the
 * shell, which threads it back here as `outcome` so RecordProgress reveals the
 * Download button on a finished run or an inline error on a failure (the live
 * capture/encode progress comes from the store's recording status). This step holds
 * no state; the authoritative plan and progress live in the store, and the recorded
 * blob lives in the tool's run singleton the Download reads.
 *
 * The recording captures the PUBLISHED itinerary. When the draft has moved ahead, the
 * caveat saying so rides on the preview stage rather than here: the preview is the
 * thing that is stale, and stating it only on this final step would leave the steps
 * before it composing a shot against a snapshot with no signal at all.
 */
export const ReviewStep = ({ outcome, plan }: ReviewStepProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const { dispatch } = useStudioDispatch();

  // The live profile overlay settings drive the Overlay group. The fallback covers
  // the brief moment before the open flow seeds the block, so the rows never read a
  // null profile.
  const profile = useUiStore((state) => state.videoExport?.profile ?? defaultVideoExportProfile);

  const output = plan.output;

  // Each Edit affordance jumps the wizard back to its group's step through the same
  // bus tool the header rail uses, so the tool bus stays the sole mutation surface.
  const editStep =
    (step: VideoStep): (() => void) =>
    () => {
      void dispatch("studio.video.step.set", { step });
    };

  // The bitrate is the plan's explicit Mbps when set (a custom output), otherwise
  // the value derived from the resolution + fps + quality (the same figure the
  // Format step shows), so the bitrate and the estimated size always agree with the
  // chosen fidelity.
  const bitrate =
    output.bitrateMbps ?? bitrateForOutput(output.resolution, output.fps, output.quality);

  // The container label resolves the chosen format back through the shared option
  // table (falling back to the raw value for a format with no entry), so a WebM
  // custom output reads as WebM rather than a hardcoded MP4.
  const formatEntry = FORMAT_OPTIONS.find((option) => option.value === output.format);
  const containerLabel = formatEntry
    ? words.video.format.matrix[formatEntry.labelKey]
    : output.format;

  const qualityEntry = QUALITY_OPTIONS.find((option) => option.value === output.quality);

  return (
    <Stack gap="xl">
      <ReviewSection
        editLabel={words.video.review.editSection(words.video.review.sections.format)}
        onEdit={editStep("format")}
        title={words.video.review.sections.format}
      >
        <SummaryRow
          label={words.video.review.preset}
          value={words.video.format.preset[output.preset].title}
        />
        <SummaryRow
          label={words.video.review.length}
          value={words.video.format.lengthSeconds(
            // The real file length: the chosen duration plus every hold the mode
            // (or the director) dwells on: what the preview and the export last.
            Math.round(planDurationMs(plan) / MILLISECONDS_PER_SECOND),
          )}
        />
        <SummaryRow label={words.video.format.matrix.aspectLabel} value={output.aspect} />
        <SummaryRow label={words.video.format.matrix.resolutionLabel} value={output.resolution} />
        <SummaryRow
          label={words.video.format.matrix.fpsLabel}
          value={words.video.review.fpsValue(output.fps)}
        />
        <SummaryRow label={words.video.format.matrix.formatLabel} value={containerLabel} />
        {output.preset === "custom" && qualityEntry ? (
          <SummaryRow
            label={words.video.format.matrix.qualityLabel}
            value={words.video.format.matrix[qualityEntry.labelKey]}
          />
        ) : null}
        <SummaryRow
          label={words.video.format.matrix.bitrateLabel}
          value={words.video.format.matrix.bitrateValue(bitrate)}
        />
        <SummaryRow
          label={words.video.review.estimatedSize}
          value={words.video.review.estimatedSizeValue(
            Math.round(estimatedVideoSizeMb(bitrate, planDurationMs(plan))),
          )}
        />
      </ReviewSection>

      <ReviewSection
        editLabel={words.video.review.editSection(words.video.review.sections.camera)}
        onEdit={editStep("camera")}
        title={words.video.review.sections.camera}
      >
        <SummaryRow label={words.video.review.mode} value={words.video.mode[plan.mode].title} />
        {plan.mode === "director" ? (
          <SummaryRow
            label={words.video.review.shotsLabel}
            value={words.video.review.shots(plan.shots.length)}
          />
        ) : null}
      </ReviewSection>

      <ReviewSection
        editLabel={words.video.review.editSection(words.video.review.sections.overlay)}
        onEdit={editStep("profile")}
        title={words.video.review.sections.overlay}
      >
        <SummaryRow
          label={words.video.review.overlay}
          value={profile.enabled ? words.video.review.on : words.video.review.off}
        />
        {profile.enabled ? (
          <>
            <SummaryRow
              label={words.video.profile.designLabel}
              value={words.video.profile.design[profile.design].title}
            />
            <SummaryRow
              label={words.video.profile.lengthLabel}
              value={words.preferences.units[profile.length].name}
            />
            <SummaryRow
              label={words.video.profile.slopeLabel}
              value={words.preferences.units[profile.slope].name}
            />
            <SummaryRow
              label={words.video.profile.languageLabel}
              value={languageEndonym[profile.language]}
            />
          </>
        ) : null}
      </ReviewSection>

      <RecordProgress outcome={outcome} />
    </Stack>
  );
};
