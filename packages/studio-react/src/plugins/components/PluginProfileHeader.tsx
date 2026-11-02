import { Box, Button, Tooltip } from "@mantine/core";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { PluginSlotItems } from "./PluginSlotItems.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * PluginProfileHeader draws a slot's contributions in the elevation panel's header row, beside
 * the segment chooser and the actions menu.
 *
 * A compact subtle Button rather than an icon-only `ActionIcon`, and the reason is the contract:
 * an action contribution is REQUIRED to carry a label and its icon is optional, so an icon-only
 * chip would render an empty square for the common case. The label reads, with the glyph beside
 * it when there is one.
 *
 * The header row is `wrap="nowrap"`, so a long label costs horizontal space the stat strip
 * shrinks out of. That is the plugin author's to keep short, the same way it is for the menu
 * items, where a long label widens the dropdown instead.
 *
 * The dimmed arm is a whole separate branch rather than a `disabled` prop on one Button, for the
 * reason `DisabledMenuItem` exists: a disabled native `<button>` swallows pointer events, so a
 * Tooltip placed on it never fires, and the tooltip here is enabled exactly when the button is
 * disabled, which is precisely when it could not open. The Box takes the hover instead, and
 * {@link DisabledReason} carries the same sentence into the accessible name for a reader who
 * hovers nothing.
 */
export const PluginProfileHeader = ({
  items,
}: {
  readonly items: readonly StudioPluginItem<"profile.header">[];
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
                color={item.entry.destructive ? "red" : undefined}
                disabled
                leftSection={item.entry.icon}
                size="compact-xs"
                variant="subtle"
              >
                {item.label}
                <DisabledReason>{words.agentLock.rowLocked}</DisabledReason>
              </Button>
            </Box>
          </Tooltip>
        ) : (
          <Button
            color={item.entry.destructive ? "red" : undefined}
            leftSection={item.entry.icon}
            onClick={item.run}
            size="compact-xs"
            variant="subtle"
          >
            {item.label}
          </Button>
        )
      }
    />
  );
};
