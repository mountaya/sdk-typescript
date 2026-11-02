import { Box, Group, Stack, Text } from "@mantine/core";
import type { CSSProperties } from "react";
import { useMemo } from "react";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * dotBaseStyle is the slope-tint dot's fixed chrome: an 8px round dot no theme
 * token covers. The rendered dot spreads this and adds the runtime slope `color`.
 * Hoisted so the fixed chrome is a stable reference across renders.
 */
const dotBaseStyle = { borderRadius: "50%", height: 8, width: 8 } satisfies CSSProperties;

/**
 * dimmedGlyphStyle tints the caption glyph to match the caption beside it.
 *
 * A style rather than a prop, because the published `<Glyph>` paints from `currentColor`
 * and takes no colour of its own, which is the right shape for a seam and means every
 * tinted glyph in this tree states its colour the same way. Hoisted so the object is one
 * stable reference rather than a fresh literal on every stat in the strip.
 */
const dimmedGlyphStyle = { color: "var(--mantine-color-dimmed)" } satisfies CSSProperties;

/**
 * StatProps drive one cell in a profile stat strip: a small `glyph` role + dimmed
 * caption above the formatted value. An optional color paints a small slope-tint dot
 * immediately before the value, mirroring the floating tooltip's dot.
 */
interface StatProps {
  color?: string | undefined;
  glyph: UiGlyph;
  label: string;
  value: string;
}

/**
 * Stat is one label/value pair in a profile stat strip: a small glyph +
 * dimmed caption above the formatted value. It renders nothing when the value is
 * empty (the metric was absent), so a 2D segment with no elevation simply drops the
 * altitude/slope stats rather than showing blanks. When color is set, a small
 * slope-tint dot sits immediately before the value.
 */
export const Stat = ({ color, glyph, label, value }: StatProps) => {
  // mantine:exempt: a runtime slope-tint dot; no token covers an 8px dot. The
  // fixed chrome is hoisted; only the slope color varies per stat.
  const dotStyle = useMemo(
    (): CSSProperties => ({ ...dotBaseStyle, backgroundColor: color }),
    [color],
  );

  if (value.length === 0) {
    return null;
  }

  return (
    <Stack gap={0}>
      <Group gap="xxs">
        <Glyph name={glyph} size={iconSizes.xs} style={dimmedGlyphStyle} />
        {/* The caption sits a step below `xs` on the theme's smallest font token
            (`xxs`, 10px) so the icon + label line stays tight under the value. */}
        <Text c="dimmed" fw={500} fz="xxs">
          {label}
        </Text>
      </Group>
      <Group gap="xxs">
        {color ? <Box style={dotStyle} /> : null}
        <Text fw={600} size="xs">
          {value}
        </Text>
      </Group>
    </Stack>
  );
};
