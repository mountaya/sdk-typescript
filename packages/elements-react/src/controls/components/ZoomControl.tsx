import { useCallback, useSyncExternalStore } from "react";

import type { MountayaMap } from "@mountaya/elements";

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

/** Which end of its zoom window the camera stands at: one end, both (a window of one zoom), or neither. */
type ZoomLimitReached = "ceiling" | "floor" | "both" | "none";

/** What a tree with no map unsubscribes with: it subscribed to nothing, so it releases nothing. */
const releaseNothing = (): void => undefined;

/** What a tree with no map reads: no window, so no end is reached. */
const reachedNothing = (): ZoomLimitReached => "none";

/**
 * useZoomLimitReached reads which end of the map's zoom window the camera stands at, and renders
 * its caller again when that answer changes and for no other frame.
 *
 * It follows both things that move the answer: the camera's zoom (`move`, every frame of a pinch)
 * and the window itself (`zoomlimitschange`, a window that moved with the camera standing still).
 * The answer is a word React compares by value, so a pinch between the two ends redraws nothing.
 */
const useZoomLimitReached = (map: MountayaMap | null): ZoomLimitReached => {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (map === null) {
        return releaseNothing;
      }

      const releaseMove = map.on("move", onChange);
      const releaseLimits = map.on("zoomlimitschange", onChange);

      return () => {
        releaseMove();
        releaseLimits();
      };
    },
    [map],
  );
  const read = useCallback((): ZoomLimitReached => {
    if (map === null) {
      return "none";
    }

    const { zoom } = map.getCamera();
    const { max, min } = map.getZoomLimits();
    const atCeiling = zoom >= max;
    const atFloor = zoom <= min;
    if (atCeiling && atFloor) {
      return "both";
    }

    return atCeiling ? "ceiling" : atFloor ? "floor" : "none";
  }, [map]);

  return useSyncExternalStore(subscribe, read, reachedNothing);
};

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
 * With a map in context, each half follows the map's zoom window: zoom in is disabled while the
 * camera stands at the window's ceiling, and zoom out while it stands at its floor, as the map's
 * `constraints` or a later `setConstraints` set them. Both follow the camera through a pinch and
 * a window that moves with the camera standing still. `disabled` disables both whatever the
 * window.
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
  const reached = useZoomLimitReached(map);
  const atCeiling = reached === "ceiling" || reached === "both";
  const atFloor = reached === "floor" || reached === "both";

  // Inert while there is nothing to drive AND nothing to call. A control whose default is
  // suppressed is not waiting for a map, so gating it on one would render a presentational
  // stack (the studio's, an application's own) permanently dead with no error anywhere. A
  // handler drives the map in context all the same, so the map's window gates it too.
  return (
    <ControlGroup className={className} style={style}>
      <ControlTooltip description={tooltips.zoomIn.description} title={tooltips.zoomIn.title}>
        <ControlButton
          disabled={disabled || atCeiling || (map === null && onZoomIn === undefined)}
          glyph="zoom-in"
          kind="zoom-in"
          label={controls.zoomIn}
          onClick={() => (onZoomIn === undefined ? map?.zoomIn() : onZoomIn())}
        />
      </ControlTooltip>
      <ControlTooltip description={tooltips.zoomOut.description} title={tooltips.zoomOut.title}>
        <ControlButton
          disabled={disabled || atFloor || (map === null && onZoomOut === undefined)}
          glyph="zoom-out"
          kind="zoom-out"
          label={controls.zoomOut}
          onClick={() => (onZoomOut === undefined ? map?.zoomOut() : onZoomOut())}
        />
      </ControlTooltip>
    </ControlGroup>
  );
};
