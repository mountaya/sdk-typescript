import { type FloatingPosition, Stack, Text, Tooltip } from "@mantine/core";
import type { ReactElement, RefObject } from "react";

/**
 * MapControlTooltipProps describe the two-line label rendered beside the map control
 * this wrapper serves. Title and description are passed by the caller so the tooltip
 * can flip its copy on the control's enabled/disabled state without the wrapper owning
 * that logic. `disabled` hides the bubble entirely, for the stretch while the control's
 * own panel or modal is open so the tooltip never overlaps it.
 *
 * A control attaches the tooltip one of two ways. The `children` form wraps the trigger
 * element directly; the `target` form points at a ref instead and renders no child, for
 * a trigger that must stay the direct child of another Mantine target. The POI control
 * takes the `target` form: its Menu.Target keeps its Button as the popover reference so
 * `aria-expanded` lands on the button rather than on a tooltip wrapper.
 *
 * `position` defaults to `left`, the inward direction for a control in the map's top
 * RIGHT stack. The POI button is anchored on the opposite corner and passes `right` for
 * that same inward read, so the default describes the orientation a top-right caller
 * would take rather than one any current render resolves.
 */
interface MapControlTooltipProps {
  /** The trigger the tooltip wraps. Omitted in the `target` form. */
  children?: ReactElement | undefined;
  /** The second line: what the control does, or why it is held. */
  description: string;
  /** Hides the bubble, for the stretch while the control's own panel or modal is open. */
  disabled?: boolean | undefined;
  /**
   * The side the bubble opens on.
   *
   * @default "left"
   */
  position?: FloatingPosition | undefined;
  /** The trigger by ref, for one that must stay the direct child of another Mantine target. */
  target?: RefObject<HTMLElement | null> | undefined;
  /** The first line: the control's name. */
  title: string;
}

/**
 * MapControlTooltip is the two-line tooltip on the POI overlay trigger, the one map
 * control the studio draws itself. The first line is the control title in white; the
 * second is a condensed, dimmed description. Arrow, radius, font, and wrapping come from
 * the theme defaults, so this wrapper only handles the label layout: the caller swaps
 * copy when the control is enabled vs. disabled and passes `disabled` while a sibling
 * panel or modal is open so the tooltip never overlaps it.
 *
 * Every control in the published stack carries `@mountaya/elements-react`'s
 * `ControlTooltip` instead, which says the same two lines from the same strings. The POI
 * trigger cannot: `ControlTooltip` styles itself from the `--mtya-*` tokens, and those
 * resolve inside the control stack and nowhere else. The POI button sits in the studio's
 * own top-left chrome, outside that block, so its bubble would render untokened.
 *
 * Direction is the wrapper's own, not the theme's. It pins `left` (inward, over the map)
 * rather than inheriting the app-wide `right`, which is aimed at the left-anchored
 * sidenav, and the top-left POI control passes `right` back for that same inward read.
 */
export const MapControlTooltip = ({
  children,
  description,
  disabled,
  position = "left",
  target,
  title,
}: MapControlTooltipProps) => (
  <Tooltip
    disabled={disabled}
    label={
      <Stack gap="xxs">
        <Text c="white" fw={600} size="xs">
          {title}
        </Text>
        <Text c="dimmed" size="xs">
          {description}
        </Text>
      </Stack>
    }
    position={position}
    target={target}
  >
    {children}
  </Tooltip>
);
