import { memo, useId } from "react";

import { PROFILE_VIEWBOX, type ProfileRange, profileX } from "@mountaya/elements/profile";

import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/**
 * The props of `ItinerarySegmentTable.Sparkline`: the whole itinerary's curves, which the table
 * builds once for every row, its length and the stretch this row lights.
 */
export interface ItinerarySparklineProps {
  /** The whole itinerary's curve, as an SVG `points` string. Built once by the table. */
  readonly polyline: string;
  /** The whole itinerary's filled region, as an SVG path. Built once by the table. */
  readonly area: string;
  readonly totalDistance: number;
  /** The stretch this row lights, in meters. */
  readonly range: ProfileRange;
  readonly color?: string | undefined;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * Draws the whole itinerary with one row's stretch lit, as `ItinerarySegmentTable.Sparkline`.
 *
 * The whole itinerary in every row rather than each row's own stretch, and that is the column's
 * entire value: twenty little curves each scaled to themselves say nothing a reader can compare,
 * where one shape with a moving highlight reads as a position along an itinerary at a glance.
 *
 * The decisions worth stating, because each has an obvious wrong version:
 *
 * 1. **One domain for the whole table**, resolved by the table and baked into the two strings
 *    below. A per-row domain would make every row a different mountain.
 * 2. **The strings are built once**, by the table, and passed down. They are O(points) string
 *    builds over up to five hundred samples; twenty of them per render, on every hover, is ten
 *    thousand coordinate formats a frame.
 * 3. **The lit stretch is the SAME geometry, clipped**, not a second path built from a sliced point
 *    array. A slice ends at a sample; a clip ends at the exact distance. And two `d` strings built
 *    from one curve are two things that can disagree by a rounding.
 * 4. **The clip rect is `profileX`**, the same function the profile places its pins with, so a
 *    row's highlight and a pin at that waypoint land on the same x by construction rather than
 *    through a constant kept in step by hand.
 * 5. **`vectorEffect="non-scaling-stroke"` on both lines.** The box is stretched with
 *    `preserveAspectRatio="none"`, and a scaled stroke at a 140×28 aspect ratio is a smear.
 * 6. **`<defs>` per row, with an id from `useId`.** A cross-`<svg>` `url(#id)` resolves only within
 *    one document and breaks under a `<base href>`, which an embedded element cannot rule out; and
 *    an id React mints per instance rather than one keyed on the caller's id stops two ids that
 *    differ only in a character the sanitiser strips from colliding.
 *
 * `aria-hidden`: the row already states its distances in words, and a curve with no axis says
 * nothing a screen reader can use.
 */
const ItinerarySparklineRoot = ({
  polyline,
  area,
  totalDistance,
  range,
  color,
  className,
  style,
}: ItinerarySparklineProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const id = `mtya-spark-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const from = profileX(range.from, totalDistance);
  const to = profileX(range.to, totalDistance);

  return (
    <svg
      aria-hidden="true"
      className={cx("mtya-table-spark", className)}
      focusable="false"
      preserveAspectRatio="none"
      style={rootStyle}
      viewBox={`0 0 ${PROFILE_VIEWBOX} ${PROFILE_VIEWBOX}`}
    >
      <defs>
        <clipPath id={`${id}-clip`}>
          <rect height={PROFILE_VIEWBOX} width={Math.max(0, to - from)} x={from} y={0} />
        </clipPath>
      </defs>
      <polyline
        className="mtya-table-spark-base"
        points={polyline}
        vectorEffect="non-scaling-stroke"
      />
      <g clipPath={`url(#${id}-clip)`}>
        <path
          className="mtya-table-spark-area"
          d={area}
          style={color === undefined ? undefined : { fill: color }}
        />
        <polyline
          className="mtya-table-spark-line"
          points={polyline}
          style={color === undefined ? undefined : { stroke: color }}
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
};

export const ItinerarySparkline = memo(ItinerarySparklineRoot);
ItinerarySparkline.displayName = "ItinerarySparkline";
