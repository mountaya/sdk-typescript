import { useId } from "react";

import { ControlButton, ControlTooltip, type ElementStyle } from "@mountaya/elements-react";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { PluginSlotItems } from "./PluginSlotItems.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * destructiveControlStyle is the rail's answer to `destructive`.
 *
 * The chip is an element-package `<button>` with no `color` prop and no danger class, because no
 * control this package ships is destructive, so the tone comes from the design system's own red
 * token on the one property that carries it. Hoisted, so the style is one reference across every
 * render of the rail.
 */
const destructiveControlStyle = { color: "var(--mantine-color-red-6)" } satisfies ElementStyle;

/**
 * PluginControlChip draws one contributed action as a chip, and while the agent lock holds it,
 * the reason as the chip's description.
 *
 * A component of its own so that each chip names its description node with an id of its own.
 */
const PluginControlChip = ({
  item,
  lockedReason,
}: {
  readonly item: StudioPluginItem<"map.controls">;
  readonly lockedReason: string;
}) => {
  const reasonId = useId();
  const chip = (
    <ControlButton
      aria-describedby={item.disabled ? reasonId : undefined}
      disabled={item.disabled}
      label={item.label}
      onClick={item.run}
      style={item.entry.destructive ? destructiveControlStyle : undefined}
    >
      {item.entry.icon}
    </ControlButton>
  );

  if (!item.disabled) {
    return chip;
  }

  return (
    <>
      <ControlTooltip description={lockedReason} title={item.label}>
        {chip}
      </ControlTooltip>
      <span hidden id={reasonId}>
        {lockedReason}
      </span>
    </>
  );
};

/**
 * PluginControls draws a slot's contributions as chips in the map control rail.
 *
 * The action form becomes a {@link ControlButton}, the same square chip every shipped control
 * is built from, which is what makes a plugin's button sit in the stack rather than on top of
 * it. The button takes `children` in place of a glyph role, because a plugin's icon is a node it
 * brought rather than a name in the studio's own table.
 *
 * `label` is the accessible name and it is required by the chip, which is why a contribution with
 * no label and no view is refused at install: a control rail of unlabelled squares is unusable,
 * and a plugin is exactly the thing that would add one.
 *
 * A `view` renders unwrapped, and it is the reason this slot is worth having at all: a control
 * with its own popover, its own held state or its own coverage probe is what `StreetViewControl`
 * is, and a plugin wanting that shape needs somewhere to put a component rather than a button.
 *
 * **The lock reads twice, and only while it is on.** `ControlTooltip` is the rail's own bubble:
 * it opens on hover and focus, and it puts its handlers on a wrapper, which is what lets it fire
 * over a disabled `<button>` that swallows pointer events. The reason is also the chip's
 * description, read with its name by assistive technology that never opens the bubble. Neither
 * is mounted while the chip is live.
 */
export const PluginControls = ({
  items,
}: {
  readonly items: readonly StudioPluginItem<"map.controls">[];
}) => {
  const words = useStudioScopedStrings(SECTIONS);

  return (
    <PluginSlotItems
      items={items}
      renderAction={(item) => (
        <PluginControlChip item={item} lockedReason={words.agentLock.rowLocked} />
      )}
    />
  );
};
