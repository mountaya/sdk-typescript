import { Box, Menu, Stack, Text } from "@mantine/core";
import type { CSSProperties, ReactNode } from "react";
import { useState } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * chevronHiddenStyle / chevronVisibleStyle drive the row's hover-reveal chevron
 * through an opacity transition wired off local hover state; Mantine has no
 * hover-state prop. Both keep the transition so the fade animates in each
 * direction; hoisted so a hover swaps references rather than rebuilding either.
 */
const chevronHiddenStyle = {
  opacity: 0,
  transition: "opacity 150ms ease",
} satisfies CSSProperties;
const chevronVisibleStyle = {
  opacity: 1,
  transition: "opacity 150ms ease",
} satisfies CSSProperties;

/**
 * DescriptiveMenuItemProps shape one descriptive row in a dropdown: an icon glyph,
 * a main title, a dimmed sub-description, and the click handler the row runs. The
 * row hover-reveals a right chevron so the affordance reads as "this opens
 * something" rather than as a terminal action.
 */
export interface DescriptiveMenuItemProps {
  icon: ReactNode;
  onClick: () => void;
  sub: string;
  title: string;
}

/**
 * DescriptiveMenuItem renders one dropdown row that explains the action it
 * triggers: a left-side icon, a two-line text block (title over a dimmed
 * sub-description), and a chevron on the right that fades in while the row is
 * hovered. The chevron is driven by a local hover flag so the row reads as an
 * opening action rather than a terminal one. It is shared by the create-or-import
 * menu and the add-waypoint menu so both descriptive dropdowns read as one family.
 *
 * It states `fz="xs"` like every other item in the studio's menus: Mantine's `Menu` carries no
 * `size`, so `Menu.Item` pins `--mantine-font-size-sm` in its own stylesheet and each item has
 * to say otherwise. `boundary.test.ts` holds every item in this package to that, because the
 * one that forgets is invisible until it is read beside one that did not.
 */
export const DescriptiveMenuItem = ({ icon, onClick, sub, title }: DescriptiveMenuItemProps) => {
  const [hovered, setHovered] = useState(false);

  return (
    <Menu.Item
      fz="xs"
      leftSection={icon}
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      rightSection={
        // mantine:exempt (see chevronHiddenStyle / chevronVisibleStyle): hover-reveal
        // chevron via an opacity transition wired off local hover state.
        <Box style={hovered ? chevronVisibleStyle : chevronHiddenStyle}>
          <Glyph name="chevron-right" size={iconSizes.xs} />
        </Box>
      }
    >
      <Stack gap="xxs">
        {/* `inherit` rather than a size: the title IS the item's own line, and the row is the
            only one in the studio's menus whose label is a Text rather than a bare string. Sized
            on its own it resolved to Mantine's `md`, which read a full two steps above every
            plain item in the same dropdown. The sub keeps its explicit `xs`: it is a second
            line rather than the item's label, dimmed for the reason a row's metadata line is. */}
        <Text inherit>{title}</Text>
        <Text c="dimmed" size="xs">
          {sub}
        </Text>
      </Stack>
    </Menu.Item>
  );
};
