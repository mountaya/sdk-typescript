import { Menu } from "@mantine/core";

import type { StudioPluginSlot } from "@mountaya/studio/plugins";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DisabledMenuItem } from "../../primitives/components/DisabledMenuItem.js";
import { PluginSlotItems } from "./PluginSlotItems.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * PluginMenuItems draws a slot's contributions as rows in a contextual menu.
 *
 * The studio's contextual menus mount it (the itinerary's, a segment row's, a waypoint row's and
 * the zone panel's), and each hands it the items its own `usePluginSlot` read produced. It is
 * the whole reason a plugin author can add a native-looking menu item without installing the
 * design system: a `label`, an `icon` and a `run` are enough, and the chrome around them is the
 * same chrome the shipped verbs get.
 *
 * A contribution carrying a `view` renders that instead, unwrapped: {@link PluginSlotItems}
 * owns that branch for every slot. A menu is a list of rows, so a view here IS a row: a
 * `Menu.Item` of the plugin's own, a `Menu.Sub`, whatever it needs. Putting it inside a
 * `Menu.Item` would make every such contribution a row inside a row.
 *
 * The gating is the package's own two-state posture, which is why it looks asymmetric: a
 * capability, entitlement or predicate refusal never reaches this component at all (the hook
 * dropped it, the way `canExportVideo` hides the video item from a viewer who cannot have it),
 * and the agent lock DIMS with the same sentence every other row-level control speaks.
 */
export const PluginMenuItems = <TSlot extends StudioPluginSlot>({
  items,
}: {
  readonly items: readonly StudioPluginItem<TSlot>[];
}) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <PluginSlotItems
      items={items}
      renderAction={(item) =>
        item.disabled ? (
          <DisabledMenuItem
            color={item.entry.destructive ? "red" : undefined}
            icon={item.entry.icon}
            label={item.label}
            reason={words.agentLock.rowLocked}
          />
        ) : (
          <Menu.Item
            color={item.entry.destructive ? "red" : undefined}
            fz="xs"
            leftSection={item.entry.icon}
            onClick={item.run}
          >
            {item.label}
          </Menu.Item>
        )
      }
    />
  );
};
