import { Box } from "@mantine/core";
import type { CSSProperties, Ref } from "react";

import type { StudioConfig } from "@mountaya/studio";

import { useUiStore } from "../../headless/hooks/useUiStore.js";
import { StudioLayersPanel } from "./StudioLayersPanel.js";
import { StudioPreferencesPanel } from "./StudioPreferencesPanel.js";

/**
 * PanelStyle is the anchor style plus the `--mtya-panel-top` custom property the
 * stylesheet reads to cap the panel's height on a narrow viewport. The
 * intersection keeps the custom property typed so it can ride the same object as
 * the standard inset fields.
 */
type PanelStyle = CSSProperties & Record<`--${string}`, string>;

/**
 * CONTROL_SIZE and CONTROL_GAP are the control column's own geometry, read as the custom
 * properties `@mountaya/elements-react` declares for it rather than restated as numbers here.
 *
 * That is what keeps a panel attached to the column it is anchored beside: a consumer who
 * resizes their controls moves the panel with them, where a literal would leave it hanging in
 * the gap the resize opened. The fallbacks are the published defaults, and they are not
 * optional: a `var()` with no fallback whose property nobody declared makes the whole
 * declaration invalid at computed-value time, so the browser drops it and the panel loses its
 * anchor entirely rather than drawing at the wrong offset.
 */
const CONTROL_SIZE = "var(--mtya-control-size, 36px)";
const CONTROL_GAP = "var(--mtya-control-gap, 4px)";

/**
 * CONTROL_STACK_CLEARANCE positions the floating panels to the left of the
 * top-right control stack so a panel sits beside its trigger button without
 * overlapping the stack, independent of how many buttons the config renders.
 * The first term clears the control column (one control width) plus its md inset
 * from the map edge; the second term is the small gap between the column and the
 * panel, kept tight (xs) so the panel reads as attached to the controls.
 */
const CONTROL_STACK_CLEARANCE = `calc(${CONTROL_SIZE} + var(--mantine-spacing-md) + var(--mantine-spacing-xs))`;

/**
 * PANEL_TOP_WITH_ZOOM drops the panel's top edge past the zoom group so it lines
 * up with the top of the layers/preferences cluster rather than the top of the
 * whole stack. The zoom group is the only control that ever precedes the cluster:
 * two stacked controls (2 × control size), then the stack's own gap to the cluster,
 * after the md inset from the map edge. Reading both terms off the stack's own custom
 * properties keeps the panel aligned with the cluster instead of drifting by the
 * difference between the panel's offset and the stack's gap.
 */
const PANEL_TOP_WITH_ZOOM = `calc(var(--mantine-spacing-md) + 2 * ${CONTROL_SIZE} + ${CONTROL_GAP})`;

/**
 * PANEL_TOP_AT_TOP is the anchor when there is no zoom group above the cluster:
 * the cluster is the first item, so the panel sits at the stack top (the md
 * inset).
 */
const PANEL_TOP_AT_TOP = "var(--mantine-spacing-md)";

/**
 * panelStyleWithZoom anchors the panel when navigation controls are on: the top
 * inset drops it past the zoom group to align with the layers/preferences cluster,
 * and the right inset is the calc() clearance Mantine has no shortcut for. The top
 * inset is published as `--mtya-panel-top` so the stylesheet's narrow-viewport
 * height cap subtracts the SAME value the anchor uses. Hoisted so the object is a
 * stable reference rather than rebuilt per render.
 */
const panelStyleWithZoom = {
  "--mtya-panel-top": PANEL_TOP_WITH_ZOOM,
  position: "absolute",
  right: CONTROL_STACK_CLEARANCE,
  top: PANEL_TOP_WITH_ZOOM,
} satisfies PanelStyle;

/**
 * panelStyleAtTop anchors the panel at the stack top, publishing the same
 * `--mtya-panel-top` the height cap reads. Hoisted so the object is a stable
 * reference rather than rebuilt per render.
 */
const panelStyleAtTop = {
  "--mtya-panel-top": PANEL_TOP_AT_TOP,
  position: "absolute",
  right: CONTROL_STACK_CLEARANCE,
  top: PANEL_TOP_AT_TOP,
} satisfies PanelStyle;

/**
 * PanelRouterProps carry the resolved config, threaded to the layers panel for
 * its terrain/overlay allowlists.
 */
interface PanelRouterProps {
  config: StudioConfig;
  /**
   * panelRef forwards a ref to the outer positioned panel Box so a caller can measure
   * the open panel's rendered box: the embed reads its bottom edge to keep the docked
   * elevation profile clear of it. The in-app studio passes nothing, so the ref is
   * undefined and the panel is unmeasured.
   */
  panelRef?: Ref<HTMLDivElement> | undefined;
}

/**
 * PanelRouter renders whichever floating panel the open-panel state names, one
 * at a time, anchored at the top-right beside the control stack. A closed panel
 * is not mounted at all (the ternary renders null), so it costs nothing until the
 * store opens it. The open-panel state is driven through the bus, so the agent
 * opens these panels the same way the buttons do.
 */
export const PanelRouter = ({ config, panelRef }: PanelRouterProps) => {
  const openPanel = useUiStore((state) => state.openPanel);

  if (!openPanel) {
    return null;
  }

  return (
    // mantine:exempt (see panelStyleWithZoom / panelStyleAtTop): the top inset
    // aligns the panel with its control group (dropping past the zoom group when
    // navigation controls are on); the right inset is a calc() clearance. The class
    // adds what a media query owns: the narrow-viewport left inset and height cap. The
    // `-studio-` infix keeps it off `@mountaya/elements-react`'s own `.mtya-panel-anchor`,
    // which this stylesheet bundles and which wraps the CONTROL BUTTON a panel opens from,
    // a different box entirely, positioned `relative` where this one is `absolute`.
    <Box
      className={"mtya-studio-panel-anchor"}
      ref={panelRef}
      style={config.withNavigationControl ? panelStyleWithZoom : panelStyleAtTop}
    >
      {openPanel === "layers" ? <StudioLayersPanel config={config} /> : null}
      {openPanel === "preferences" ? <StudioPreferencesPanel /> : null}
    </Box>
  );
};
