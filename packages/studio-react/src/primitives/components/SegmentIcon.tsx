import { Center, Tooltip, VisuallyHidden } from "@mantine/core";

import type { UiGlyph } from "@mountaya/elements/icons";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * SegmentIconProps drive one icon-only segment of a studio SegmentedControl: the
 * `glyph` role it renders, the localized `label` that serves as BOTH the hover
 * tooltip and the segment's accessible name (a screen reader announces it and it is
 * the text role queries match), and an optional `color` that tints the glyph (the
 * zone severity palette); the glyph inherits the control's text color when unset.
 */
interface SegmentIconProps {
  readonly color?: string | undefined;
  readonly glyph: UiGlyph;
  readonly label: string;
}

/**
 * SegmentIcon is the icon a studio SegmentedControl segment shows in place of a text
 * label, so a many-option picker (the zone shape's primitives, the zone severity's
 * levels) stays compact and locale-proof: a row of that many text labels never fits the
 * sidenav width, and a glyph reads at a glance where a truncated word does not. The
 * localized name rides along twice so nothing is lost to the icon: a Tooltip reveals it
 * on hover, and a VisuallyHidden span gives the underlying radio its accessible name (the
 * segment carries no visible text), keeping the control screen-reader-legible. Used as the
 * `label` of a SegmentedControl data item, it is the one place the icon + tooltip +
 * accessible-name treatment lives, so every icon segment across the studio reads
 * identically.
 *
 * The tooltip's target is the Center rather than the glyph, so the hover surface covers the
 * glyph and its hidden name together.
 */
export const SegmentIcon = ({ color, glyph, label }: SegmentIconProps) => (
  <Tooltip label={label} position="bottom">
    <Center>
      <Glyph name={glyph} size={iconSizes.sm} style={color === undefined ? undefined : { color }} />
      <VisuallyHidden>{label}</VisuallyHidden>
    </Center>
  </Tooltip>
);
