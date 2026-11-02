import {
  ActionIcon,
  type ActionIconProps,
  CopyButton,
  type FloatingPosition,
  Tooltip,
} from "@mantine/core";

import type { ElementStyle } from "@mountaya/elements-react";

import { Glyph } from "../../internal/components/Glyph.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * CopyIconButtonProps drive the copy-to-clipboard icon button: the value to copy, the tooltip
 * wording for the idle and copied states, and the accessible label.
 *
 * The three words arrive resolved (this package ships no i18n runtime), so a caller passes them
 * in whichever language they chose, and `ariaLabel` is separate from `copyLabel` because a
 * tooltip may say "Copy" where a screen reader needs "Copy the embed snippet".
 *
 * `size` and `iconSize` let a call site match its surrounding density (a key row uses a small
 * button with an `xs` glyph; a code block uses the default button with an `sm` one). `variant`
 * defaults to `subtle`. `style` positions the button: a snippet overlays it in the code block's
 * corner, which is the one thing about this control only the surface around it knows.
 * `tooltipPosition` moves the tooltip off a row it would otherwise cover.
 */
export interface CopyIconButtonProps {
  ariaLabel: string;
  copiedLabel: string;
  copyLabel: string;
  iconSize?: number | undefined;
  size?: ActionIconProps["size"];
  readonly style?: ElementStyle | undefined;
  tooltipPosition?: FloatingPosition | undefined;
  value: string;
  variant?: ActionIconProps["variant"];
}

/**
 * CopyIconButton is the copy-to-clipboard affordance a studio uses wherever a value (an API
 * key, an embed snippet, a share link) is copied from an icon button.
 *
 * A Mantine `CopyButton` around an `ActionIcon` whose glyph swaps the copy mark for a check and
 * whose colour turns teal for the brief copied window, with a portalled tooltip flipping its
 * label idle to copied. One component rather than the pattern re-derived per call site, so
 * every copy affordance in a studio confirms itself the same way.
 */
export const CopyIconButton = ({
  ariaLabel,
  copiedLabel,
  copyLabel,
  iconSize = iconSizes.sm,
  size,
  style,
  tooltipPosition,
  value,
  variant = "subtle",
}: CopyIconButtonProps) => (
  <CopyButton value={value}>
    {({ copied, copy }) => (
      <Tooltip label={copied ? copiedLabel : copyLabel} position={tooltipPosition} withinPortal>
        <ActionIcon
          aria-label={ariaLabel}
          color={copied ? "teal" : undefined}
          onClick={copy}
          size={size}
          style={style}
          variant={variant}
        >
          {copied ? (
            <Glyph name="check" size={iconSize} />
          ) : (
            <Glyph name="action-copy" size={iconSize} />
          )}
        </ActionIcon>
      </Tooltip>
    )}
  </CopyButton>
);
