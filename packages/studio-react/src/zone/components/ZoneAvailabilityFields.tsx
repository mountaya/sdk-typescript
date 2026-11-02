import { Collapse, Stack, Switch, Text } from "@mantine/core";
import { useState } from "react";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DateTimeInput } from "../../primitives/components/DateTimeInput.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["zoneForm"] as const;

/**
 * ZoneAvailabilityFieldsProps are the temporal window a zone applies over, plus the
 * callbacks reporting each change. Controlled: the panel owns the values and
 * persists them on its single Save.
 */
interface ZoneAvailabilityFieldsProps {
  dateError?: string | undefined;
  disabled?: boolean | undefined;
  endAt: Date | null;
  onEndChange: (endAt: Date | null) => void;
  onStartChange: (startAt: Date | null) => void;
  onWindowToggle: (enabled: boolean) => void;
  startAt: Date | null;
  windowOpen: boolean;
}

/**
 * ZoneAvailabilityFields is when a zone applies: a toggle, and behind it the two
 * bounds it opens and closes on.
 *
 * The toggle IS the section. Most zones apply from the moment they exist, so two date
 * pickers permanently occupying the panel is weight most users never need, and a
 * heading above the switch would be a section title for a single control, which at
 * sidenav width costs a field's worth of height to say the switch's own label twice
 * over. So the concept rides on the switch's label and what turning it on does rides
 * on its description, the same label-plus-help shape every other toggle in the studio
 * uses. A zone that DOES expire opens with the bounds already revealed, because a
 * bound is set.
 *
 * It is a component of its own rather than a flag on the metadata group because only
 * the caller knows whether the question applies at all: a computed zone is generated
 * from a travel budget and has no window to speak of, so the panel omits this entirely
 * rather than showing a toggle that means nothing there.
 */
export const ZoneAvailabilityFields = ({
  dateError,
  disabled,
  endAt,
  onEndChange,
  onStartChange,
  onWindowToggle,
  startAt,
  windowOpen,
}: ZoneAvailabilityFieldsProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  // The bounds render from the first time the window opens, and stay from then on. A date field
  // asks for the calendar's chunk as it renders, folded away or not, so a window nobody opens
  // asks for nothing, and one that closes keeps its fields for the collapse to fold.
  const [revealed, setRevealed] = useState(windowOpen);
  if (windowOpen && !revealed) {
    setRevealed(true);
  }

  return (
    <>
      <Switch
        checked={windowOpen}
        description={words.zoneForm.availabilityToggle}
        disabled={disabled}
        label={words.zoneForm.sectionAvailability}
        onChange={(event) => onWindowToggle(event.currentTarget.checked)}
      />

      <Collapse expanded={windowOpen}>
        {revealed ? (
          <Stack gap="md">
            <DateTimeInput
              disabled={disabled}
              label={words.zoneForm.startLabel}
              onChange={onStartChange}
              value={startAt}
            />
            <DateTimeInput
              disabled={disabled}
              error={dateError}
              label={words.zoneForm.endLabel}
              onChange={onEndChange}
              value={endAt}
            />
            <Text c="dimmed" size="xs">
              {words.zoneForm.timeBoundDescription}
            </Text>
          </Stack>
        ) : null}
      </Collapse>
    </>
  );
};
