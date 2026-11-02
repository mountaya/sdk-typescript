import { ActionIcon, Group, Stack, Text, Tooltip, VisuallyHidden } from "@mantine/core";
import type { ReactNode } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * SidenavContentHeaderBaseProps is the chrome every sidenav panel header shares regardless of
 * its leading affordance: a title, an optional dimmed description, an optional `subtitle` node
 * rendered below the title (an editor mounts its publication badge, activity and live
 * distance/ascent there), and an optional `actions` node pinned to the top-right of the title
 * row (a contextual menu, a presence roster).
 *
 * `description` is a string because the header owns its treatment: it paints the one second
 * line every panel's second line resolves to. A caller needing nodes on that line builds them
 * in `subtitle`, which is the same box.
 *
 * `title` takes a node as well as a string so a surface whose title is itself editable can
 * mount its own field in the slot: an itinerary's name is renamed in place there rather than
 * from a duplicate form field below. A plain string is wrapped in the shared heading treatment;
 * a node is rendered as given and owns that treatment itself.
 */
interface SidenavContentHeaderBaseProps {
  actions?: ReactNode;
  description?: string | undefined;
  subtitle?: ReactNode;
  title: ReactNode;
}

/**
 * SidenavContentHeaderBackProps drive the back-affordance leading slot: a back-arrow icon
 * button whose `onBack` handler is a pure callback, so the caller decides what leaving this
 * panel means.
 *
 * `backDisabled` freezes the affordance (an agent driving the editor uses it, so the surface
 * cannot be left mid-run) and turns the arrow into a disabled, tooltip-explained control
 * rather than a live button. `backDisabledLabel` is the resolved reason the tooltip shows and
 * the suffix merged onto the button's accessible name; it is read only while `backDisabled`
 * holds, and without it the frozen arrow carries no tooltip. The `icon` slot is forbidden here
 * so a caller cannot mix a static icon with a back button.
 */
interface SidenavContentHeaderBackProps extends SidenavContentHeaderBaseProps {
  backDisabled?: boolean | undefined;
  backDisabledLabel?: string | undefined;
  backLabel: string;
  icon?: undefined;
  onBack: () => void;
}

/**
 * SidenavContentHeaderIconProps drive a static leading slot: an arbitrary `icon` node in place
 * of the back button, for a surface whose dismiss lives in `actions` instead. The back
 * affordance is forbidden here so a caller cannot mix the two.
 */
interface SidenavContentHeaderIconProps extends SidenavContentHeaderBaseProps {
  backDisabled?: undefined;
  backDisabledLabel?: undefined;
  backLabel?: undefined;
  icon: ReactNode;
  onBack?: undefined;
}

/**
 * SidenavContentHeaderProps is the discriminated union of the two leading-slot shapes: a caller
 * passes EITHER the back affordance (`onBack` + `backLabel`, and optionally the disabled-freeze
 * pair) OR a static `icon` node, never a mix, so a nonsense "icon and onBack" combination is a
 * compile error rather than four independently-optional fields that would allow it.
 */
export type SidenavContentHeaderProps =
  | SidenavContentHeaderBackProps
  | SidenavContentHeaderIconProps;

/**
 * FrozenBackArrowProps carry the arrow's own name and the reason it is frozen, where one is given.
 */
interface FrozenBackArrowProps {
  readonly backLabel: string;
  readonly reason: string | undefined;
}

/**
 * FrozenBackArrow is the back arrow while the surface cannot be left: it looks disabled, calls
 * nothing, and explains itself.
 *
 * It is frozen by its state (`aria-disabled`) and never natively disabled. A disabled button
 * takes no focus and no hover, so the tooltip that explains it would open for nobody: a keyboard
 * skips the control and a pointer meets a surface that swallows its events. Left a tab stop, the
 * arrow opens its tooltip on focus as on hover, and assistive technology reads the reason off
 * its accessible name, "Back (Wait for the run to finish.)", through {@link DisabledReason} as
 * every disabled control of the studio words it. With no reason there is nothing to explain, and
 * no tooltip is raised.
 */
const FrozenBackArrow = ({ backLabel, reason }: FrozenBackArrowProps) => {
  const arrow = (
    <ActionIcon aria-disabled data-disabled variant="subtle">
      <Glyph name="back" size={iconSizes.sm} />
      <VisuallyHidden>{backLabel}</VisuallyHidden>
      {reason ? <DisabledReason>{reason}</DisabledReason> : null}
    </ActionIcon>
  );

  return reason ? (
    <Tooltip events={{ focus: true, hover: true, touch: false }} label={reason} withArrow>
      {arrow}
    </Tooltip>
  ) : (
    arrow
  );
};

/**
 * SidenavContentHeader is the chrome a sidenav panel mounts at its top.
 *
 * A leading affordance on the left (a back arrow, or a static `icon` node for a surface whose
 * dismiss lives in `actions`), then a title, an optional dimmed description, and an optional
 * actions node on the right. It is sticky chrome pinned to the panel top, the mirror of
 * the panel's footer at the other edge: it sticks to the top of the panel's own
 * scrolling viewport so the affordance and title stay reachable while the fields scroll beneath
 * it, the page background occludes that content, and a hairline bottom divider matches the
 * footer's top one.
 *
 * Negative top and inline margins break it out of the panel's inset so the divider spans the
 * panel's full width, which is why it must be the first child of a
 * {@link SidenavContentBody}: the breakout cancels exactly that body's padding.
 *
 * `backLabel` and `backDisabledLabel` arrive resolved. This package ships no i18n runtime, so
 * the words are the caller's in whichever language they chose.
 */
export const SidenavContentHeader = ({
  actions,
  backDisabled,
  backDisabledLabel,
  backLabel,
  description,
  icon,
  onBack,
  subtitle,
  title,
}: SidenavContentHeaderProps) => (
  <Group align="flex-start" className="mtya-sidenav-header" justify="space-between">
    <Group align="flex-start" className="mtya-sidenav-title-group">
      {icon !== undefined ? (
        // A static leading affordance stands in for the back button; the caller boxes it to the
        // ActionIcon's geometry so the row reads at the same height as a back-arrow header.
        icon
      ) : backDisabled ? (
        <FrozenBackArrow backLabel={backLabel} reason={backDisabledLabel} />
      ) : (
        <ActionIcon aria-label={backLabel} onClick={onBack} variant="subtle">
          <Glyph name="back" size={iconSizes.sm} />
        </ActionIcon>
      )}
      <Stack className="mtya-sidenav-title-column" gap="xxs">
        {typeof title === "string" ? <Text fw={500}>{title}</Text> : title}
        {/* The description renders through the SAME dimmed flex line-box a `subtitle` caller
            builds. A block Text and a flex Group resolve a single line to heights that differ
            by a sub-pixel, which is enough to knock two adjacent panels' bottom dividers off
            each other's y, so the header owns one treatment for its second line rather than
            leaving each caller to reproduce it. A long description still wraps: the lone Text
            child shrinks to the column, which the column's own `min-width: 0` already allows. */}
        {description ? (
          <Group c="dimmed" gap="xxs">
            <Text size="xs">{description}</Text>
          </Group>
        ) : null}
        {subtitle}
      </Stack>
    </Group>
    {actions}
  </Group>
);
