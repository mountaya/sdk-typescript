import { ActionIcon, Tooltip, type TooltipProps, VisuallyHidden } from "@mantine/core";
import type { ReactElement } from "react";

import { Glyph } from "../../internal/components/Glyph.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { iconSizes } from "../../rules/sizing.js";

/**
 * lockTooltipStyles renders the newline a lock sentence may carry as a real line break,
 * so every surface that explains one (the disabled trigger, the inert row body, the
 * presence badges) reads as the same two lines rather than one wrapped run.
 *
 * Exported because a consumer composing their own lock surface needs the same treatment for
 * the same sentence; a second `whiteSpace` somewhere else is how the two drift.
 */
export const lockTooltipStyles: TooltipProps["styles"] = {
  tooltip: { whiteSpace: "pre-line" },
};

// A lock sentence carries a newline for its two-line tooltip; an accessible name is a single
// run, so the newline is flattened to a space when it feeds one.
const lockLabelNewline = /\n/g;

/**
 * flattenLockLabel collapses a lock sentence's newline to a space so it can feed a
 * single-run accessible name, while the visible tooltip keeps the break.
 *
 * @example
 * ```ts
 * flattenLockLabel("Held by Ana\nShe is editing it."); // "Held by Ana She is editing it."
 * ```
 */
export const flattenLockLabel = (label: string): string => label.replace(lockLabelNewline, " ");

/**
 * LockTooltipProps carry the resolved sentence and the surface it explains.
 *
 * A resolved sentence, not an identity to look up: WHO holds a lock is the application's
 * question (a member list, a presence channel, an agent), and answering it is a fetch this
 * package does not make. The same seam every other piece of copy crosses.
 */
interface LockTooltipProps {
  children: ReactElement;
  label: string;
}

/**
 * LockTooltip explains why a surface is inert, on hover AND on focus.
 *
 * `events.focus` is off by default in Mantine, and turning it on is the point: tabbing onto an
 * inert row has to surface the same explanation a hovering pointer gets, or a keyboard user
 * meets a control that refuses to act and never learns why.
 */
export const LockTooltip = ({ children, label }: LockTooltipProps): ReactElement => (
  <Tooltip
    events={{ focus: true, hover: true, touch: false }}
    label={label}
    position="right"
    styles={lockTooltipStyles}
    withArrow
  >
    {children}
  </Tooltip>
);

/**
 * DisabledActionsButtonProps carry the action's own accessible name and the sentence that
 * explains the refusal. The sentence is BOTH the tooltip content and a suffix on the
 * accessible name, so assistive tech hears the reason rather than only that a control is
 * disabled.
 */
export interface DisabledActionsButtonProps {
  ariaLabel: string;
  tooltipLabel: string;
}

/**
 * DisabledActionsButton is the inert `…` trigger a row shows in place of its live menu.
 *
 * A greyed, non-opening trigger that keeps the affordance legible while refusing to act. The
 * button is disabled NATIVELY (it can never open a menu), so a focusable span shim restores
 * the hover surface a disabled control otherwise swallows, and the row mounts no real
 * `Menu.Target` for it, side-stepping the aria drop a Tooltip wrapping one causes.
 *
 * Every reason renders through this one component (a peer's lock, an agent driving, a segment
 * ceiling) because they differ only in the sentence. That is what keeps one refusal
 * treatment across surfaces that each learned their reason somewhere else.
 */
export const DisabledActionsButton = ({
  ariaLabel,
  tooltipLabel,
}: DisabledActionsButtonProps): ReactElement => (
  <LockTooltip label={tooltipLabel}>
    {/* The span shim restores the hover surface the disabled ActionIcon swallows. The
        ActionIcon's name is its content: the action, then the reason through DisabledReason as
        every disabled control of the studio states it, flattened to one line, a name being a
        single run. */}
    <span>
      <ActionIcon disabled variant="subtle">
        <Glyph name="more" size={iconSizes.sm} />
        <VisuallyHidden>{ariaLabel}</VisuallyHidden>
        <DisabledReason>{flattenLockLabel(tooltipLabel)}</DisabledReason>
      </ActionIcon>
    </span>
  </LockTooltip>
);
