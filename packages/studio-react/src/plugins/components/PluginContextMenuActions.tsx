import { Box, Button, Tooltip } from "@mantine/core";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { PluginSlotItems } from "./PluginSlotItems.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * PluginContextMenuActions draws a slot's contributions as rows in the map context menu's footer.
 *
 * Buttons rather than menu items, because that footer is a stack of full-width buttons rather
 * than a dropdown: the popup is a card with a readout above it and its actions below, and a
 * plugin row has to read as one of those.
 *
 * Always `variant="default"`, never the filled primary, and that is a decision rather than an
 * oversight: the package's own first footer action takes the filled treatment (adding a waypoint
 * at the clicked point), and a plugin row sits below every action the package ships. A second
 * filled button in one footer would be two primary actions.
 *
 * The disabled posture is hand-built rather than reaching for `DisabledMenuItem`, for the reason
 * that component's own docblock gives: a disabled `<button>` swallows pointer events, so the
 * Tooltip goes on a wrapper. It is the same elements around a `Button` instead of a
 * `Menu.Item`.
 *
 * `destructive` is the TEXT colour rather than `color`, and that follows from the variant above:
 * Mantine resolves every one of `default`'s channels to `--mantine-color-default*`, so a `color`
 * here is a prop that reads as honoured and is dropped. Red text on the neutral chip is what a
 * destructive row looks like when it is not allowed to be a filled button.
 */
export const PluginContextMenuActions = ({
  items,
}: {
  readonly items: readonly StudioPluginItem<"map.contextMenu">[];
}) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <PluginSlotItems
      items={items}
      renderAction={(item) =>
        item.disabled ? (
          <Tooltip label={words.agentLock.rowLocked} withinPortal>
            <Box>
              <Button
                c={item.entry.destructive ? "red" : undefined}
                disabled
                fullWidth
                leftSection={item.entry.icon}
                variant="default"
              >
                {item.label}
                <DisabledReason>{words.agentLock.rowLocked}</DisabledReason>
              </Button>
            </Box>
          </Tooltip>
        ) : (
          <Button
            c={item.entry.destructive ? "red" : undefined}
            fullWidth
            leftSection={item.entry.icon}
            onClick={item.run}
            variant="default"
          >
            {item.label}
          </Button>
        )
      }
    />
  );
};
