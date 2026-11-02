import { Tooltip, VisuallyHidden } from "@mantine/core";
import { type CSSProperties, type ReactNode, useRef } from "react";

import type { StudioPluginSlot } from "@mountaya/studio/plugins";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * unboxedStyle leaves an element in the tree and takes it out of the layout: it generates no
 * box, and its children lay out as children of its parent.
 *
 * Inline rather than a class, so a view is laid out as its slot lays it out whether or not the
 * studio's sheet has loaded. Hoisted so the two elements around a view read one object.
 */
const unboxedStyle = { display: "contents" } satisfies CSSProperties;

/**
 * PluginHeldView draws a contribution's own `view`, and holds it inert while an agent run drives.
 *
 * A view is the plugin's node: the studio hands it no prop, so it cannot be told of the lock,
 * and left alone it stays a live control that dispatches under the run. The studio holds it
 * instead, as it holds every action it draws for a plugin. While `item.disabled` is set the
 * view sits in an `inert` element, which takes its whole subtree out of the pointer's reach, the
 * tab order and the accessibility tree, and is dimmed. The reason is said twice, as every lock
 * says it: a tooltip for a pointer, and a sentence outside the inert element for a screen
 * reader, which no longer reads the view itself.
 *
 * The view stays mounted across the lock: it keeps the state it holds, and no effect of its
 * own runs again when a run starts or ends. So the two elements that hold it stand around it at
 * every time, the tooltip's target and the element that turns inert. With the lock off each
 * generates no box ({@link unboxedStyle}) and the view lays out as a child of the slot: a
 * contribution that carries one claims the whole slot position for itself. Under the lock each
 * takes a box of its own, since what is inert takes no hover and the tooltip needs a target the
 * pointer finds.
 *
 * The tooltip is mounted beside the two elements and for the length of the lock alone, pointed
 * at its target by ref: nothing of the tooltip's stands around a view the lock does not hold.
 */
export const PluginHeldView = <TSlot extends StudioPluginSlot>({
  item,
}: {
  /** The contribution to draw. Its `entry.view` is the node, and `disabled` is the agent lock. */
  readonly item: StudioPluginItem<TSlot>;
}): ReactNode => {
  const words = useStudioScopedStrings(SECTIONS);
  const target = useRef<HTMLDivElement>(null);
  const held = item.disabled;

  // One tree around the view in both states. An element that came and went around it would be
  // another parent to React, which unmounts what sits under a parent that changes and mounts it
  // again. What the lock adds is a sibling, after the view and after its two elements.
  return (
    <>
      {/* mantine:exempt, see unboxedStyle: two plain elements, so nothing of the design
          system's stands around a view until the lock holds it. */}
      <div
        className={held ? "mtya-plugin-held" : undefined}
        ref={target}
        style={held ? undefined : unboxedStyle}
      >
        <div
          className={held ? "mtya-plugin-held-view" : undefined}
          inert={held}
          style={held ? undefined : unboxedStyle}
        >
          {item.entry.view}
        </div>
        {held ? <VisuallyHidden>{words.agentLock.rowLocked}</VisuallyHidden> : null}
      </div>
      {held ? <Tooltip label={words.agentLock.rowLocked} target={target} withinPortal /> : null}
    </>
  );
};
