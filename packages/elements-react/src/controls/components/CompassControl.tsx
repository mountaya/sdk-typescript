import { type CSSProperties, useMemo } from "react";

import { useMountayaMap } from "../../headless/providers/MountayaElementsProvider.js";
import { useBearing } from "../../hooks/useCamera.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { ControlButton } from "../../primitives/components/ControlButton.js";
import { ControlTooltip } from "../../primitives/components/ControlTooltip.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { CompassRose } from "./CompassRose.js";

/** Removes the button's inner padding so the rose fills the disc edge to edge. */
const discStyle: CSSProperties = { borderRadius: "999px", padding: 0 };

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["controls", "tooltips"] as const;

/** An override of the words CompassControl renders. */
export type CompassControlStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/** The props of {@link CompassControl}. */
export interface CompassControlProps {
  readonly className?: string | undefined;
  readonly disabled?: boolean | undefined;
  /**
   * Overrides the reset. Unset, the control resets the map's bearing and pitch itself.
   *
   * Supplying one also makes the control live with no map in context: the default is what
   * needed one, and a handler that replaces it does not. The rose then reads the identity
   * bearing, because there is no camera to track.
   */
  readonly onResetNorth?: (() => void) | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: CompassControlStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * CompassControl resets the bearing to north, and doubles as an orientation readout.
 *
 * The rose **counter-rotates** by the live bearing, which is the part that is easy to get
 * backwards: a bearing of 90° turns the map clockwise, so a rose that is to keep pointing
 * at true north must turn 90° anticlockwise. Rotating it the same way as the map produces a
 * compass that confidently points the wrong way, which nobody notices in review because it
 * moves plausibly.
 */
export const CompassControl = ({
  className,
  disabled = false,
  onResetNorth,
  strings,
  style,
}: CompassControlProps) => {
  const map = useMountayaMap();
  const { controls, tooltips } = useMountayaScopedStrings(SECTIONS, strings);
  const bearing = useBearing();

  // Recomputed only when the bearing changes. A camera move fires continuously through a
  // pan, so a fresh object per render would rebuild this on frames where nothing rotated.
  const roseStyle = useMemo<CSSProperties>(
    () => ({ display: "flex", transform: `rotate(${-bearing}deg)` }),
    [bearing],
  );

  return (
    <ControlTooltip
      className={className}
      description={tooltips.compass.description}
      style={style}
      title={tooltips.compass.title}
    >
      <ControlButton
        disabled={disabled || (map === null && onResetNorth === undefined)}
        kind="compass"
        label={controls.compass}
        onClick={() => (onResetNorth === undefined ? map?.resetNorth() : onResetNorth())}
        style={discStyle}
      >
        <span className="mtya-compass-rose" style={roseStyle}>
          <CompassRose size={34} />
        </span>
      </ControlButton>
    </ControlTooltip>
  );
};
