import { Group, Stack, Text, Tooltip } from "@mantine/core";
import type { ReactNode } from "react";

import type { SegmentEditMode } from "@mountaya/elements/data";
import { segmentEditModeSchema } from "@mountaya/studio";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { Glyph } from "../../internal/components/Glyph.js";
import { StudioSegmentedControl } from "../../primitives/components/StudioSegmentedControl.js";
import { iconSizes } from "../../rules/sizing.js";
import { SegmentRowPopover } from "./SegmentRowPopover.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["segments"] as const;

/**
 * SegmentModeControlProps drive the engine popover: whether it is `opened`, the
 * `onClose` the consumer wires to its own popover state, the segment's current
 * `mode`, the `onChange` reporting a NEW engine (it never fires for the engine the
 * segment already uses, so a look-and-close writes nothing), and the `children`
 * (the row's menu trigger) rendered inside the shared row-end wrapper.
 */
interface SegmentModeControlProps {
  children: ReactNode;
  mode: SegmentEditMode;
  onChange: (mode: SegmentEditMode) => void;
  onClose: () => void;
  opened: boolean;
}

/**
 * SegmentModeControl is the engine editor the segment row opens from its `…` menu:
 * a two-option control that switches the segment between routed and freehand
 * geometry. It is a popover rather than a menu submenu for the same reason the speed
 * editor is: the two engines are a CHOICE with a current value, and a segmented
 * control shows which one is in force where a submenu would only offer two verbs and
 * say nothing about the present state.
 *
 * The two options carry the same `routed` / `freehand` glyph pairing the import draft row
 * uses for exactly this distinction, so a user who has met one meets the other
 * already knowing it.
 *
 * A change is consequential (the geometry is re-derived and a routing failure is
 * possible), so it must never be raised by a no-op tap. Tapping the engine already in
 * force raises nothing AND closes nothing: the segmented control is backed by radio
 * inputs, and a checked radio fires no change event, so `pick` never runs. The popover
 * stays open and is dismissed the usual ways (Escape, or a press outside). The
 * no-change guard below is therefore unreachable by pointer; it is kept because it is
 * what makes the no-change case correct for any caller that does report the current
 * value.
 */
export const SegmentModeControl = ({
  children,
  mode,
  onChange,
  onClose,
  opened,
}: SegmentModeControlProps) => {
  const strings = useStudioScopedStrings(SECTIONS).segments;

  const pick = (next: string) => {
    onClose();

    // The control reports a bare string, so the engine is PARSED back into the union
    // rather than asserted into it: the two option values below are the schema's own
    // members, and parsing is what keeps that true if either list is ever edited alone.
    const engine = segmentEditModeSchema.safeParse(next);
    if (engine.success && engine.data !== mode) {
      onChange(engine.data);
    }
  };

  return (
    <SegmentRowPopover
      dropdown={
        <Stack gap="xs">
          <Text c="dimmed" fw={500} fz="xs">
            {strings.engineHeading}
          </Text>
          <StudioSegmentedControl
            data={[
              {
                label: (
                  <Tooltip label={strings.engineRouted}>
                    <Group justify="center">
                      <Glyph name="routed" size={iconSizes.sm} />
                    </Group>
                  </Tooltip>
                ),
                value: "directions",
              },
              {
                label: (
                  <Tooltip label={strings.engineFreehand}>
                    <Group justify="center">
                      <Glyph name="freehand" size={iconSizes.sm} />
                    </Group>
                  </Tooltip>
                ),
                value: "linestring",
              },
            ]}
            onChange={pick}
            value={mode}
          />
        </Stack>
      }
      // The engine is committed by the pick itself, so there is nothing pending for
      // either ending to keep or drop: both just close.
      label={strings.engineHeading}
      onCancel={onClose}
      onDismiss={onClose}
      opened={opened}
    >
      {children}
    </SegmentRowPopover>
  );
};
