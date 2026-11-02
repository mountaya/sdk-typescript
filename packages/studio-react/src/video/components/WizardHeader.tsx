import { Stepper } from "@mantine/core";

import { VIDEO_STEP_ORDER } from "@mountaya/studio";

import { FullscreenHeader as FullscreenHeaderBar } from "../../fullscreen/components/FullscreenHeader.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import type { ItinerarySubject } from "../../itinerary/hooks/useItinerarySubject.js";
import { DialogSubject } from "../../primitives/components/DialogSubject.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["actions", "video"] as const;

/**
 * STEPPER_MAX_WIDTH caps the compact centered Stepper so it reads as a tidy rail
 * between the title and the close, rather than stretching the full header width.
 */
const STEPPER_MAX_WIDTH = 520;

/**
 * WizardHeaderProps carry the active step index (the Stepper's `active`), the
 * `directing` flag (which locks rail jumps while the director drives the camera),
 * the `recording` flag (which locks them while a capture runs, since a rail jump
 * mid-capture would navigate away from the progress view), the exported
 * itinerary's name shown beside the title (null until its detail loads, when the
 * name + its separator are hidden), the close handler the X dispatches, and the
 * step-click handler a reachable rail step dispatches through.
 */
interface WizardHeaderProps {
  activeIndex: number;
  directing?: boolean | undefined;
  itinerarySubject: ItinerarySubject | null;
  onClose: () => void;
  onStepClick: (index: number) => void;
  recording?: boolean | undefined;
}

/**
 * WizardHeader is the editor-style top bar of the export-as-video wizard: the shared
 * full-screen FullscreenHeader (title + itinerary name + close, the same chrome the
 * embed wizard and the Street View viewer use) carrying a compact centered Stepper as
 * its slot. The Stepper is labels-only (no descriptions), generated from the shared
 * VIDEO_STEP_ORDER so the rail can never desync from the shell's panels, and is the
 * navigation rail: a click on a reached step dispatches a step change through
 * onStepClick, with forward jumps disabled (allowNextStepsSelect={false}) so a user
 * steps through in order, and per-step selection disabled entirely while the
 * director drives the camera or a recording runs (allowStepSelect) so a rail jump
 * cannot fight either. The Stepper is hidden in a studio narrower than the small
 * breakpoint, where the row is too narrow for it; the footer shows a step counter instead. The
 * close X dispatches studio.video.close through onClose. The header holds no state:
 * the active index and the flags are passed in from the shell, which reads them off
 * the slice + the director provider + the record status.
 */
export const WizardHeader = ({
  activeIndex,
  directing,
  itinerarySubject,
  onClose,
  onStepClick,
  recording,
}: WizardHeaderProps) => {
  const words = useStudioScopedStrings(SECTIONS);
  const allowStepSelect = !directing && !recording;

  return (
    <FullscreenHeaderBar
      closeLabel={words.actions.close}
      onClose={onClose}
      subject={itinerarySubject ? <DialogSubject {...itinerarySubject} /> : undefined}
      title={words.video.title}
    >
      <Stepper
        active={activeIndex}
        allowNextStepsSelect={false}
        className={"mtya-studio-visible-from-sm"}
        maw={STEPPER_MAX_WIDTH}
        onStepClick={onStepClick}
        size="xs"
        w="100%"
      >
        {VIDEO_STEP_ORDER.map((step) => (
          <Stepper.Step
            allowStepSelect={allowStepSelect}
            key={step}
            label={words.video.steps[step].label}
          />
        ))}
      </Stepper>
    </FullscreenHeaderBar>
  );
};
