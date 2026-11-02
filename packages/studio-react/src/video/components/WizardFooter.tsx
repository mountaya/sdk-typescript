import { Box, Button, Group, Text, Tooltip } from "@mantine/core";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";
import { RecordProgressBar } from "./RecordProgress.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["publish", "video"] as const;

/**
 * WizardFooterProps carry the active step index (driving the Back disable + the
 * step counter + the Next-vs-Record split), the `directing` flag that locks the
 * controls while the director drives the camera, the Back/Next handlers, the
 * `onRecord` the review-step primary fires, the `recordDisabled` flag that stands the
 * Record action down when there is nothing publishable to capture, the `recording`
 * flag that puts the Record button in its loading state, and the total `stepCount`
 * the step counter reads.
 */
interface WizardFooterProps {
  activeIndex: number;
  directing?: boolean | undefined;
  onBack: () => void;
  onNext: () => void;
  onRecord: () => void;
  /**
   * recordDisabled blocks the capture while the itinerary has no publication: a video
   * records the published snapshot, so a run here would encode an empty flight. The
   * button explains itself on hover as well as standing down, because a disabled
   * primary action with no reason is the same dead end the empty file would have been.
   */
  recordDisabled?: boolean | undefined;
  recording: boolean;
  stepCount: number;
}

/**
 * WizardFooter is the editor-style bottom bar of the export-as-video wizard: a Back
 * button, a step counter shown only in a studio narrower than the small breakpoint (where
 * the header Stepper is hidden), the live record-progress bar (on the review step, left of
 * the primary action; it self-subscribes to the recording status, so it needs no prop and
 * shows only while a record runs, taking the counter's place then), and the primary action. The
 * primary is Next on every step but the last, and the Record
 * action on the review step: pressing Record fires onRecord, which the shell owns
 * (it dispatches studio.video.record and lifts the terminal outcome), and the button
 * shows its loading state while a recording runs. Back steps to the previous step and
 * is disabled on the first step, while directing, or while recording (a step change
 * mid-capture would tear down the run). The whole footer goes inert while the director
 * drives the camera. The footer holds no state: the indices + flags are passed in
 * from the shell, which reads them off the slice + the director provider + the record
 * status.
 */
export const WizardFooter = ({
  activeIndex,
  directing,
  onBack,
  onNext,
  onRecord,
  recordDisabled,
  recording,
  stepCount,
}: WizardFooterProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  const onReview = activeIndex === stepCount - 1;

  return (
    <Box className="mtya-fullscreen-footer" px="md" py="sm">
      <Group justify="space-between" wrap="nowrap">
        <Button
          disabled={activeIndex === 0 || directing || recording}
          onClick={onBack}
          variant="default"
        >
          {words.video.footer.back}
        </Button>

        {/* The narrow studio's step counter yields to the record progress bar while a
            recording runs, so the two never fight for the footer's narrow middle. */}
        {!recording ? (
          <Text c="dimmed" className={"mtya-studio-hidden-from-sm"} size="xs">
            {words.video.steps.progress(activeIndex + 1, stepCount)}
          </Text>
        ) : null}

        {/* On the review step the live record progress sits left of Record: it
            self-subscribes to the recording status and renders nothing until a record
            runs, so it needs no prop and stays absent on every other step. */}
        {onReview ? <RecordProgressBar /> : null}

        {onReview ? (
          recordDisabled ? (
            <Tooltip label={words.publish.blockedByUnpublished} position="top" withinPortal>
              {/* A disabled Button does not bubble pointer events to its Tooltip
                  parent, so the reason would stay unreachable; the span shim restores
                  the hover surface without changing the disabled affordance. */}
              <span>
                <Button disabled leftSection={<Glyph name="video" size={iconSizes.sm} />}>
                  {words.video.record.start}
                </Button>
              </span>
            </Tooltip>
          ) : (
            <Button
              disabled={directing}
              leftSection={<Glyph name="video" size={iconSizes.sm} />}
              loading={recording}
              onClick={onRecord}
            >
              {words.video.record.start}
            </Button>
          )
        ) : (
          <Button disabled={directing} onClick={onNext}>
            {words.video.footer.next}
          </Button>
        )}
      </Group>
    </Box>
  );
};
