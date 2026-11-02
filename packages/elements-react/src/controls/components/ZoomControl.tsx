import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { ControlButton } from "../../primitives/components/ControlButton.js";
import { ControlGroup, ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import type { ElementStyle } from "../../rules/elementStyle.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "tooltips"] as const;

/** An override of the words {@link ZoomControl} renders. */
export type ZoomControlStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/** The props of {@link ZoomControl}. */
export interface ZoomControlProps {
  readonly className?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Overrides what a press does.
   *
   * Left unset, the control drives the map directly, which is what a consumer wants. Set,
   * the control becomes presentational and the handler decides, which is how Mountaya's
   * own studio routes every action through its tool bus while sharing this exact component.
   *
   * Supplying one also makes that half of the pair live with no map in context, because a
   * handler that suppresses the default has nothing left to wait for. The two halves are
   * gated separately: a stack that overrides only zoom-in must not carry a live zoom-out
   * whose default it never wired.
   */
  readonly onZoomIn?: (() => void) | undefined;
  readonly onZoomOut?: (() => void) | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ZoomControlStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ZoomControl is the +/- pair, as one flush chip.
 *
 * MapLibre ships a NavigationControl that does this, and it is deliberately not used,
 * here or anywhere else in the package. Its markup, its focus ring and its a11y decisions
 * are its own, and a map wearing both MapLibre's chrome and ours reads as two products
 * bolted together.
 */
export const ZoomControl = ({
  className,
  disabled = false,
  onZoomIn,
  onZoomOut,
  strings,
  style,
}: ZoomControlProps) => {
  const map = useMountayaMap();
  const { controls, tooltips } = useMountayaScopedStrings(SECTIONS, strings);

  // Inert while there is nothing to drive AND nothing to call. A control whose default is
  // suppressed is not waiting for a map, so gating it on one would render a presentational
  // stack (the studio's, an application's own) permanently dead with no error anywhere.
  return (
    <ControlGroup className={className} style={style}>
      <ControlTooltip description={tooltips.zoomIn.description} title={tooltips.zoomIn.title}>
        <ControlButton
          disabled={disabled || (map === null && onZoomIn === undefined)}
          glyph="zoom-in"
          kind="zoom-in"
          label={controls.zoomIn}
          onClick={() => (onZoomIn === undefined ? map?.zoomIn() : onZoomIn())}
        />
      </ControlTooltip>
      <ControlTooltip description={tooltips.zoomOut.description} title={tooltips.zoomOut.title}>
        <ControlButton
          disabled={disabled || (map === null && onZoomOut === undefined)}
          glyph="zoom-out"
          kind="zoom-out"
          label={controls.zoomOut}
          onClick={() => (onZoomOut === undefined ? map?.zoomOut() : onZoomOut())}
        />
      </ControlTooltip>
    </ControlGroup>
  );
};
