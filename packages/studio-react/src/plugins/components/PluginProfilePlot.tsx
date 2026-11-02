import { Box, Button, Tooltip } from "@mantine/core";
import type { CSSProperties } from "react";
import { memo, useMemo } from "react";

import type { StudioPluginItem } from "../../headless/hooks/usePluginSlot.js";
import { useStudioScopedStrings } from "../../headless/providers/studioStrings.js";
import { DisabledReason } from "../../primitives/components/DisabledReason.js";
import { PluginBoundary } from "./PluginBoundary.js";
import { PluginHeldView } from "./PluginHeldView.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["agentLock"] as const;

/**
 * actionStackStyle places the action-form fallback where it can be clicked.
 *
 * The plot layer is POINTER-TRANSPARENT by design (`ItineraryProfile` says so of its
 * `children`), and it is absolutely positioned over the curve with no flow of its own. So a chip
 * dropped in unpositioned would render at the layer's origin and swallow no clicks. Both are
 * opted back out of here, and nowhere else: a `view` positions itself.
 *
 * Hoisted so the stack is one reference across the frames the chart re-renders on a scrub.
 */
const actionStackStyle = {
  display: "flex",
  flexDirection: "column",
  gap: "var(--mantine-spacing-xxs)",
  insetBlockStart: 0,
  insetInlineStart: 0,
  pointerEvents: "auto",
  position: "absolute",
} satisfies CSSProperties;

/**
 * PluginProfilePlot draws a slot's contributions as a layer over the elevation curve.
 *
 * **This slot is for VIEWS.** A `view` renders unwrapped, inside the plot's context, so it
 * positions itself with `useProfilePlot()` against the same scale the curve was drawn with,
 * exactly as `WaypointMarkers` does, and the only way a mark and the line under it cannot
 * disagree. An avalanche-risk band, a drop line, a hover target wider than its glyph: all of
 * them are that shape.
 *
 * An ACTION contribution has nowhere on a curve to be, and `profile.header` one row up is where
 * one belongs. It is still drawn (as a chip in the plot's top corner) rather than dropped,
 * because a contribution that installed cleanly and then rendered nothing is the failure mode
 * this whole seam exists to avoid: the author has no way to tell it from a gate they got wrong.
 *
 * **Memoised, and it partitions once.** This is the one renderer mounted inside a component that
 * re-renders per animation frame while a reader scrubs the curve, the same reason
 * `actionStackStyle` is hoisted. `items` is already one identity from `usePluginSlot` between
 * installs, so the memo boundary skips every scrub frame outright; the partition below is what
 * the frames that DO get through pay, and it is one pass rather than two full filters.
 *
 * `destructive` is the TEXT colour rather than `color`, for the reason the context-menu footer
 * gives: Mantine resolves every channel of `variant="default"` to `--mantine-color-default*`, so
 * a `color` here would read as honoured and be dropped.
 *
 * It is the one slot renderer that does not go through `PluginSlotItems`: the two forms are not
 * interleaved here, they are two REGIONS (every view in the pointer-transparent layer, every
 * action inside one positioned stack), so the shared loop's "one wrapper per item, in order" is
 * the wrong shape rather than a shape this could adopt.
 */
export const PluginProfilePlot = memo(
  ({ items }: { readonly items: readonly StudioPluginItem<"profile.plot">[] }) => {
    const words = useStudioScopedStrings(SECTIONS);

    const { actions, views } = useMemo(() => {
      const partitioned: {
        actions: StudioPluginItem<"profile.plot">[];
        views: StudioPluginItem<"profile.plot">[];
      } = { actions: [], views: [] };

      for (const item of items) {
        if (item.entry.view === undefined || item.entry.view === null) {
          partitioned.actions.push(item);
        } else {
          partitioned.views.push(item);
        }
      }

      return partitioned;
    }, [items]);

    return (
      <>
        {views.map((item) => (
          <PluginBoundary contribution={item.entry} key={item.entry.qualifiedId}>
            <PluginHeldView item={item} />
          </PluginBoundary>
        ))}
        {actions.length === 0 ? null : (
          // mantine:exempt (see actionStackStyle): the plot layer is pointer-transparent and
          // absolutely positioned, and both have to be opted out of for a chip to be clickable.
          <Box style={actionStackStyle}>
            {actions.map((item) => (
              <PluginBoundary contribution={item.entry} key={item.entry.qualifiedId}>
                {item.disabled ? (
                  // The Box is the tooltip's target, not decoration: a disabled `<button>`
                  // swallows pointer events, so a Tooltip on the Button itself never opens.
                  <Tooltip label={words.agentLock.rowLocked} withinPortal>
                    <Box>
                      <Button
                        c={item.entry.destructive ? "red" : undefined}
                        disabled
                        leftSection={item.entry.icon}
                        size="compact-xs"
                        variant="default"
                      >
                        {item.label}
                        <DisabledReason>{words.agentLock.rowLocked}</DisabledReason>
                      </Button>
                    </Box>
                  </Tooltip>
                ) : (
                  <Button
                    c={item.entry.destructive ? "red" : undefined}
                    leftSection={item.entry.icon}
                    onClick={item.run}
                    size="compact-xs"
                    variant="default"
                  >
                    {item.label}
                  </Button>
                )}
              </PluginBoundary>
            ))}
          </Box>
        )}
      </>
    );
  },
);

PluginProfilePlot.displayName = "PluginProfilePlot";
