import { Box, Button, Group, Stack, Text, Tooltip } from "@mantine/core";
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
 * why in a tooltip. `banner`, when set, renders inside the sticky footer directly above the
 * button, so a prompt that unblocks the action sits with it rather than scrolling away in the
 * body. `hint` is an optional dimmed line below the button. `secondary`, when set, sits on the
 * button's row before it, for the flow's lesser verbs (the zone draft's Undo and Redo), and the
 * button takes the rest of the row.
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
  /** The flow's lesser verbs, on the button's row before it. */
  secondary?: ReactNode;
}

/**
 * SidenavFormActions is the bottom-pinned primary action a sidenav flow renders in its panel's
 * footer: one button carrying the flow's explicit verb, full width unless the flow's lesser verbs
 * share its row, with an optional dimmed hint beneath.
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
  secondary,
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
        {banner ? (
          // A banner is a full-bleed row, whose own inline padding would otherwise inset it
          // past the button; the negative inline margin cancels the footer's inset so it spans
          // flush to the footer edges, aligned with the full-width button below it.
          <Box className="mtya-sidenav-footer-bleed">{banner}</Box>
        ) : null}
        {secondary ? (
          <Group gap="xs" wrap="nowrap">
            {secondary}
            <Box flex={1}>{primary}</Box>
          </Group>
        ) : (
          primary
        )}
        {hint ? (
          <Text c="dimmed" size="xs">
            {hint}
          </Text>
        ) : null}
      </Stack>
    </SidenavContentFooter>
  );
};
