import { Group, Switch, Text } from "@mantine/core";
import { memo, type ReactNode } from "react";

/**
 * StudioToggleRowProps drive one settings line: whether it is `checked`, the
 * localized `label`, the `onToggle` the consumer wires to its own tool, `disabled`
 * so a locked panel freezes it, and an optional `glyph` rendered before the label
 * (the POI categories lead with their tinted map chip; the layer enrichments have no
 * glyph and lead with the label alone).
 */
export interface StudioToggleRowProps {
  readonly checked: boolean;
  readonly disabled?: boolean | undefined;
  readonly glyph?: ReactNode;
  readonly label: string;
  readonly onToggle: (enabled: boolean) => void;
}

/**
 * StudioToggleRow is the one full-width on/off line the studio's floating surfaces
 * are built from: the layers panel's enrichments and the POI picker's categories.
 * Written twice, the row would drift onto two densities (a POI list padding every row by
 * a full `xs` and bleeding it past its dropdown's inset beside layer switches with no
 * padding at all), so the picker reachable from the top-left control would read a whole
 * step looser than its two siblings on the right. One component means a density is
 * changed here or not at all.
 *
 * The label IS the Switch's label, so the entire row is the toggle's hit target and a click
 * anywhere on it flips the value, while keeping the native checkbox semantics and keyboard focus a
 * bare onClick would lose. Its TYPE comes from the Switch as well, since the glyph branch inherits
 * rather than sizing itself: the row reads at one font size whether or not it leads with a chip,
 * and the density tier is what moves it. The hover tint is a rounded row inset within its
 * container's own padding rather than a full-bleed band: the row cannot know whether it sits in an
 * `xs` dropdown or an `sm` panel, and a component that reaches out through its parent's inset only
 * works in the one place it was measured for.
 *
 * Memoized because these render as a list: flipping one POI category must repaint
 * that row, not every row.
 */
export const StudioToggleRow = memo(function StudioToggleRow({
  checked,
  disabled,
  glyph,
  label,
  onToggle,
}: StudioToggleRowProps) {
  return (
    <Switch
      checked={checked}
      classNames={{ body: "mtya-toggle-row-body", root: "mtya-toggle-row" }}
      disabled={disabled}
      label={
        glyph === undefined ? (
          label
        ) : (
          <Group>
            {glyph}
            {/* `inherit` rather than a size of its own: the plain-string branch above IS the
                Switch's label and reads at the control's own `--label-fz`, so a sized Text here
                would make the two branches of one component disagree about how big a row is.
                Bare, it resolved to Mantine's `md`, which is how the POI picker's categories
                came to read a step above the master switch directly over them. */}
            <Text inherit>{label}</Text>
          </Group>
        )
      }
      labelPosition="left"
      onChange={(event) => onToggle(event.currentTarget.checked)}
    />
  );
});
