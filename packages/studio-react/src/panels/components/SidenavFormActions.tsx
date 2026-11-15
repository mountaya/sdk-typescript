import { Box, Button, Stack, Text, Tooltip } from "@mantine/core";
import type { ReactNode } from "react";

import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { SidenavContentFooter } from "./SidenavContentFooter.js";

/**
 * SidenavFormActionsProps describe the single primary verb a sidenav flow pins to the bottom of
 * its body: a full-width button carrying the flow's explicit verb ("Create itinerary", "Import
 * itinerary", "Create zone").
 *
 * `primaryLabel` is the resolved verb and `onPrimary` runs it; `primaryDisabled` and
 * `primaryLoading` gate it. `primaryDisabledReason`, when set, disables the button and explains
 * why in a tooltip. `banner`, when set, renders inside the sticky footer above the button and
 * within the footer's inset, so a prompt that unblocks the action sits with it, aligned with the
 * button, rather than scrolling away in the body. `shortcuts`, when set, is the line of keyboard
 * shortcuts the flow answers, right above the button. `hint` is an optional dimmed line below
 * the button.
 *
 * There is no cancel here: the panel header's back affordance is the discard path for every one
 * of these flows, which is why {@link SidenavContentHeader} and this component are a pair.
 */
export interface SidenavFormActionsProps {
  banner?: ReactNode;
  hint?: ReactNode;
  onPrimary: () => void;
  primaryDisabled?: boolean | undefined;
  primaryDisabledReason?: string | undefined;
  primaryLabel: string;
  primaryLoading?: boolean | undefined;
  /** The keyboard shortcuts the flow answers, on a dimmed line right above the button. */
  shortcuts?: ReactNode | undefined;
}

/**
 * SidenavFormActions is the bottom-pinned primary action a sidenav flow renders in its panel's
 * footer: one full-width button carrying the flow's explicit verb, with an optional line of
 * keyboard shortcuts above it and an optional dimmed hint beneath.
 *
 * The button is filled and takes no glyph: the verb carries the meaning. `onPrimary` is a pure
 * callback, so each flow decides what its verb drives. A flow needing a second, louder primary
 * alongside this one composes a footer of its own instead.
 */
export const SidenavFormActions = ({
  banner,
  hint,
  onPrimary,
  primaryDisabled,
  primaryDisabledReason,
  primaryLabel,
  primaryLoading,
  shortcuts,
}: SidenavFormActionsProps) => {
  const button = (
    <Button
      disabled={primaryDisabled || primaryDisabledReason !== undefined}
      fullWidth
      loading={primaryLoading}
      onClick={onPrimary}
      size="sm"
    >
      {primaryLabel}
      {/* The tooltip opens on hover alone, so the reason also rides the button's name. */}
      {primaryDisabledReason === undefined ? null : (
        <DisabledReason>{primaryDisabledReason}</DisabledReason>
      )}
    </Button>
  );

  const primary = primaryDisabledReason ? (
    <Tooltip label={primaryDisabledReason}>
      {/* A disabled Button does not bubble pointer events to its Tooltip parent, so the
          reason stays unreachable. The Box shim restores the hover surface without
          changing the disabled affordance, and Box is a block element, so the full-width
          button keeps its width. */}
      <Box>{button}</Box>
    </Tooltip>
  ) : (
    button
  );

  return (
    <SidenavContentFooter>
      <Stack gap="xxs">
        {banner ?? null}
        {shortcuts ?? null}
        {primary}
        {hint ? (
          <Text c="dimmed" size="xs">
            {hint}
          </Text>
        ) : null}
      </Stack>
    </SidenavContentFooter>
  );
};
