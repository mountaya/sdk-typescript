import type { ReactNode } from "react";

import type { StudioPluginSlot } from "@mountaya/studio/plugins";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { PluginBoundary } from "./PluginBoundary.js";
import { PluginHeldView } from "./PluginHeldView.js";

/**
 * PluginSlotItems is the loop every slot renderer shares, with the chrome left to the caller.
 *
 * Every slot renderer answers the same questions: a boundary per contribution, keyed on the
 * contribution; `view` winning over the action form; the action drawn in this surface's own
 * chrome. Asked here once, they cannot drift apart the way copies do (one renderer losing
 * `destructive`, one drawing a tooltip on a disabled `<button>` where it can never fire, one
 * dimming with no reason at all), and the one question that differs is a render prop.
 *
 * What stays with each renderer is what is genuinely its own: a menu row, a full-width footer
 * button, a control-rail chip, a compact header button, a chip on a pointer-transparent layer.
 * That is the `vercel-composition-patterns` split (shared behaviour, caller-owned markup), and
 * it is why this takes a function rather than a `variant` prop.
 *
 * **Internal.** A consumer driving their own surfaces takes `usePluginSlot` and writes their own
 * loop; publishing this would make the renderers' shared shape a contract, and the shape is ours
 * to change.
 */
export const PluginSlotItems = <TSlot extends StudioPluginSlot>({
  items,
  renderAction,
}: {
  readonly items: readonly StudioPluginItem<TSlot>[];
  /**
   * Draws ONE action-form contribution in this surface's chrome.
   *
   * Called only for a contribution with no `view`: a view renders unwrapped, because the
   * contribution that carries one is claiming the whole slot position for itself. `item.disabled`
   * is the agent lock, and a renderer that ignores it draws a live control during an agent run.
   * A view is held under the same lock by {@link PluginHeldView}, since no renderer draws it:
   * the two elements it stands in generate no box until the lock holds it, and it stays mounted
   * across the lock.
   */
  readonly renderAction: (item: StudioPluginItem<TSlot>) => ReactNode;
}) => (
  <>
    {items.map((item) => (
      <PluginBoundary contribution={item.entry} key={item.entry.qualifiedId}>
        {item.entry.view === undefined || item.entry.view === null ? (
          renderAction(item)
        ) : (
          <PluginHeldView item={item} />
        )}
      </PluginBoundary>
    ))}
  </>
);
