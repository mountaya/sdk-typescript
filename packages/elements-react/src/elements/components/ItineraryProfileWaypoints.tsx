import { useState } from "react";

import { WAYPOINT_FALLBACK_GLYPH } from "@mountaya/elements/icons";
import type { PlacedWaypointMark } from "@mountaya/elements/profile";

import { useMountayaMarkerIcons } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileWaypoints} renders. */
export type ItineraryProfileWaypointsStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Waypoints`, for a caller composing their own layout: the placed
 * pins, and the handler a pressed pin reports its waypoint's id to.
 */
export interface ItineraryProfileWaypointsProps {
  readonly waypoints: readonly PlacedWaypointMark[];
  /**
   * Renders the pins inert: drawn, and pressed by nobody.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  readonly onWaypointClick?: ((id: string) => void) | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileWaypointsStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileWaypoints draws the places sitting on the curve.
 *
 * They live in a DOM layer rather than inside the `<svg>`, because the chart is stretched with
 * `preserveAspectRatio="none"` and a mark drawn in there would be squashed into an ellipse by
 * exactly the aspect ratio the caller happened to give the element. The marks layer reads the same
 * percentages the curve was drawn from, so nothing needs to agree by hand.
 *
 * **A mark is a disc that opens.** At rest it is a coloured dot on the curve, small enough that
 * seventeen of them are a row of places rather than a wall of icons; under a pointer or a focus
 * ring it grows, shows its glyph and names itself. That ordering is the point: the resting state
 * answers "where are the places", the open state answers "what is this one", and a chart that drew
 * every icon at full size would answer neither. It is also what the assembled studio draws, so the
 * element a reader meets in the documentation is the element in the product.
 *
 * A mark is always a button, and it is disabled only when the ELEMENT is, never merely for want of
 * an `onWaypointClick`. Opening is not pressing: a mark with no click handler still has a name to
 * give, and a browser routes no pointer or focus event to a disabled control, so tying the two
 * together would leave every mark on a read-only chart a silent dot. Its click does nothing without
 * a handler, which is what "nothing to press" means.
 *
 * The name is also what makes the crowded half of the axis row expendable: every place is reachable
 * here whether or not the row below had space to print it.
 *
 * Only waypoints a caller left pinned are drawn: an itinerary can carry twenty service points that
 * belong on the curve and seven places that divide it, and `Waypoint` on
 * `@mountaya/elements/profile` says which is which.
 */
export const ItineraryProfileWaypoints = ({
  waypoints,
  disabled = false,
  onWaypointClick,
  className,
  strings,
  style,
}: ItineraryProfileWaypointsProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);

  // The MARKER family, not the control one every other glyph in this package draws from. A control
  // set answers `zoom-in` and knows nothing about a refuge, so read here it would resolve every
  // place to the fallback pin: every name, one shape.
  const icons = useMountayaMarkerIcons();

  // Which mark is open, by key rather than by id: an itinerary that doubles back past one place
  // marks it once per pass, and opening one pass should not open the other.
  const [open, setOpen] = useState<string | null>(null);

  if (waypoints.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label={profile.waypoints}
      className={cx("mtya-profile-waypoint-layer", className)}
      style={rootStyle}
    >
      {waypoints.map((waypoint) => (
        <li key={waypoint.key}>
          <button
            aria-label={waypoint.label ?? profile.unlabelledWaypoint}
            className="mtya-profile-waypoint"
            data-open={open === waypoint.key ? "" : undefined}
            data-pressable={onWaypointClick === undefined ? undefined : ""}
            disabled={disabled}
            onBlur={() => setOpen((current) => (current === waypoint.key ? null : current))}
            onClick={() => onWaypointClick?.(waypoint.id)}
            onFocus={() => setOpen(waypoint.key)}
            onPointerEnter={() => setOpen(waypoint.key)}
            onPointerLeave={() => setOpen((current) => (current === waypoint.key ? null : current))}
            style={{
              color: waypoint.color,
              insetBlockStart: `${waypoint.y}%`,
              insetInlineStart: `${waypoint.x}%`,
            }}
            type="button"
          >
            <span aria-hidden="true" className="mtya-profile-waypoint-dot">
              <Glyph
                icons={icons}
                name={
                  waypoint.glyph !== undefined && icons.has(waypoint.glyph)
                    ? waypoint.glyph
                    : WAYPOINT_FALLBACK_GLYPH
                }
                size={14}
              />
            </span>
            {waypoint.label === undefined ? null : (
              <span aria-hidden="true" className="mtya-profile-waypoint-name" dir="auto">
                {waypoint.label}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
};
