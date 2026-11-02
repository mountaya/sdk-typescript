import { ActionIcon, SimpleGrid, Stack, Text, Tooltip } from "@mantine/core";

import { type UserWaypointIcon, WAYPOINT_ICON_GROUPS } from "@mountaya/elements/icons";

import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { iconSizes } from "../../rules/sizing.js";
import { waypointGlyphTable } from "../rules/waypointGlyphs.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["waypointEditor"] as const;

/**
 * PICKER_COLUMNS is chosen so every group in WAYPOINT_ICON_GROUPS lands on exactly
 * one row. The grid then reads as one labelled line per question the user is
 * asking (markers, access, stay, facilities, safety) rather than as a block of
 * glyphs they have to scan end to end.
 */
const PICKER_COLUMNS = 7;

/**
 * WaypointIconPickerProps drive the icon grid. value is the currently-selected
 * icon (null when the waypoint carries no explicit one, in which case the grid renders the
 * default fallback); onChange fires when the user picks an icon.
 */
interface WaypointIconPickerProps {
  onChange: (icon: UserWaypointIcon) => void;
  value: UserWaypointIcon | null;
}

/**
 * WaypointIconPicker is the grid of user-pickable waypoint glyphs shown inside
 * the icon-circle popover. It walks WAYPOINT_ICON_GROUPS from `@mountaya/elements/icons`,
 * which partitions the user vocabulary (the renderer enum minus the reserved
 * flag-start / flag-end endpoints) into labelled sections, so adding a
 * user-pickable icon is a one-line change there. The active icon is highlighted
 * (filled variant); the others render as subtle buttons. Each button dispatches
 * onChange with the chosen icon: persistence rides through the bus at the call
 * site, never through the picker itself.
 *
 * Every glyph carries its localized name as both the tooltip and the accessible
 * name. At this size a shape alone does not say what a marker means (a ladder
 * and a gate read alike at 18px), and the wire value a label without a table
 * interpolates ("cable-car") is not copy anyone should be shown.
 *
 * The tooltip opens BELOW its glyph rather than at the theme's default right. The
 * glyphs sit in a seven-column grid, so a tooltip to the right of any of them lands
 * on the next glyph in the row and covers the very thing the user is scanning
 * towards; under the row it covers only the gap.
 */
export const WaypointIconPicker = ({ onChange, value }: WaypointIconPickerProps) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <Stack gap="xs">
      {WAYPOINT_ICON_GROUPS.map((group) => (
        <Stack gap="xxs" key={group.id}>
          <Text variant="section-label">{words.waypointEditor.iconGroup[group.id]}</Text>
          <SimpleGrid cols={PICKER_COLUMNS} spacing="xxs">
            {group.icons.map((icon) => {
              const Glyph = waypointGlyphTable[icon];
              const isActive = value === icon;
              const name = words.waypointEditor.iconName[icon];

              return (
                <Tooltip key={icon} label={name} position="bottom">
                  <ActionIcon
                    aria-label={name}
                    aria-pressed={isActive}
                    onClick={() => onChange(icon)}
                    variant={isActive ? "filled" : "subtle"}
                  >
                    <Glyph size={iconSizes.sm} />
                  </ActionIcon>
                </Tooltip>
              );
            })}
          </SimpleGrid>
        </Stack>
      ))}
    </Stack>
  );
};
