import type { PlacedDivider } from "@mountaya/elements/profile";

import { cx } from "../../primitives/rules/cx.js";
import { type ElementStyle, elementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/**
 * The props of `ItineraryProfile.DropLines`, for a caller composing their own layout: the placed
 * dividing waypoints a line drops from.
 */
export interface ItineraryProfileDropLinesProps {
  readonly dividers: readonly PlacedDivider[];
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileDropLines draws a dashed line from each dividing waypoint down to the curve.
 *
 * DOM rather than SVG, for the reason the gridlines already are: the drawing space is stretched
 * into the caller's box with `preserveAspectRatio="none"`, so a dashed line declared in there
 * comes out with dashes as long as the element is wide. A `border-inline-start` on a positioned
 * `<span>` dashes in CSS pixels, whatever the box.
 *
 * Positioned from the same `profileX` the curve is drawn with, and ending at the same `profileY`
 * the pin above it sits at, so a line and the mark it points to cannot drift apart.
 *
 * `aria-hidden`, because the line says nothing the axis label beneath it does not already say.
 */
export const ItineraryProfileDropLines = ({
  dividers,
  className,
  style,
}: ItineraryProfileDropLinesProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const drawn = dividers.filter((divider) => divider.y !== null);
  if (drawn.length === 0) {
    return null;
  }

  return (
    <div aria-hidden="true" className={cx("mtya-profile-droplines", className)} style={rootStyle}>
      {drawn.map((divider) => (
        <span
          className="mtya-profile-dropline"
          key={divider.key}
          style={elementStyle({
            "--mtya-x": String(divider.x),
            "--mtya-y": String(divider.y ?? 0),
            ...(divider.color === undefined ? {} : { color: divider.color }),
          })}
        />
      ))}
    </div>
  );
};
