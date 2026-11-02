import { ActionIcon, Box, Tooltip } from "@mantine/core";
import { memo } from "react";

import { formatSpeed, type UnitFormatOptions } from "@mountaya/elements/profile";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { SpeedInput } from "../../primitives/components/SpeedInput.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * The sections these words come from: this module's own, and the parts it mounts. The rate
 * field labels itself "Speed" or "Pace" and names its unit from `segments`, so that section has
 * to be in scope wherever it is mounted.
 */
const SECTIONS = ["profile", "segments"] as const;

/** The rate field behind a memo boundary, skipped by a render that moves none of its props. */
const PaceInput = memo(SpeedInput);

/**
 * PACE_INPUT_MAX_WIDTH bounds the rate field so it stays a control in a control row.
 *
 * A NumberInput fills whatever it is given, and the header's right-hand group is sized by
 * what it holds, so unbounded, the field would push the segment chooser and the actions
 * menu toward the figures it is supposed to sit beside. Wide enough for the longest thing
 * it shows, which is the placeholder's clock form with its unit ("13:20 min/km").
 */
const PACE_INPUT_MAX_WIDTH = "11rem";

/** ProfilePaceControlProps are what the reader's own rate field is drawn from. */
interface ProfilePaceControlProps {
  /** The itinerary's committed pace in km/h, or null where its segments carry no timing. */
  readonly committedPaceKmh: number | null;
  readonly onPaceKmhChange: (paceKmh: number | null) => void;
  readonly paceKmh: number | null;
  readonly unitFormat: UnitFormatOptions;
}

/**
 * ProfilePaceControl is the reader's own travel rate, with the way back to the author's figures.
 */
export const ProfilePaceControl = ({
  committedPaceKmh,
  onPaceKmhChange,
  paceKmh,
  unitFormat,
}: ProfilePaceControlProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The committed pace as the reader's own unit states it, for the field's resting
  // placeholder. Null while the segments carry no timing to derive one from, in which
  // case SpeedInput falls back to its own generic copy rather than naming a number
  // nothing computed.
  const committedPlaceholder =
    committedPaceKmh === null
      ? null
      : words.profile.paceAuthorPlaceholder(formatSpeed(committedPaceKmh, unitFormat));

  return (
    <>
      <Box maw={PACE_INPUT_MAX_WIDTH}>
        <PaceInput
          compact
          defaultSpeedKmh={committedPaceKmh}
          kmh={paceKmh}
          length={unitFormat.length}
          onChange={onPaceKmhChange}
          pace={unitFormat.pace}
          // Not SpeedInput's own "(activity default)" copy. At rest this
          // profile is showing the AUTHOR's numbers, so a placeholder naming
          // the activity would print a pace beside a duration that was not
          // computed at it.
          placeholder={committedPlaceholder === null ? undefined : committedPlaceholder}
        />
      </Box>
      {/* The way back, and it is a visible affordance rather than a rule the
          reader has to discover: emptying the field clears the override, and
          nothing on screen says so. An icon rather than a labelled button,
          which is what a control row takes, and the same reset glyph the embed
          wizard's section reset carries. Shown only while an override is set,
          so the row holds one control at rest. */}
      {paceKmh === null ? null : (
        <Tooltip label={words.profile.paceUseAuthor} position="top-end">
          <ActionIcon
            aria-label={words.profile.paceUseAuthor}
            c="dimmed"
            onClick={() => onPaceKmhChange(null)}
            variant="subtle"
          >
            <Glyph name="action-reset" size={iconSizes.sm} />
          </ActionIcon>
        </Tooltip>
      )}
    </>
  );
};
