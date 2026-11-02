import {
  type CumulativeElevation,
  type ElevationDomain,
  type ElevationPoint,
  type ElevationSeries,
  formatDistance,
  formatElevation,
  formatSlope,
  type ProfileClass,
  type ProfileRange,
  profileX,
  profileY,
  rangeTotals,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/**
 * One figure the hover card can state.
 *
 * The scope here is the CURSOR: `distance` and `elevation` are where it stands, and `ascent` and
 * `descent` are what has been climbed and dropped to get there, cumulative from the itinerary's
 * start, not the itinerary's totals. That is the figure a reader wants mid-itinerary and the one
 * the stat strip cannot give them, since the strip states the whole itinerary.
 */
export type ProfileTooltipStatKey = "distance" | "elevation" | "ascent" | "descent";

/**
 * DEFAULT_PROFILE_TOOLTIP_STATS is what the hover card states when a caller does not choose: where
 * the cursor is, then what it took to get there.
 */
export const DEFAULT_PROFILE_TOOLTIP_STATS: readonly ProfileTooltipStatKey[] = [
  "distance",
  "elevation",
  "ascent",
  "descent",
];

/**
 * What a caller configures on the hover card, as the element's `tooltip` prop: the figures it
 * states, {@link DEFAULT_PROFILE_TOOLTIP_STATS} unless given, and where it sits.
 */
export interface ItineraryProfileTooltipOptions {
  readonly stats?: readonly ProfileTooltipStatKey[] | undefined;
  /**
   * Where the card sits.
   *
   * `"top"` pins it to the top of the plot where it never covers the curve it describes. `"cursor"`
   * rides the curve, which reads better on a tall chart and worse on a short one, so it is a choice
   * rather than a default.
   *
   * @default "top"
   */
  readonly placement?: "top" | "cursor" | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileTooltip} renders. */
export type ItineraryProfileTooltipStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Tooltip`, for a caller composing their own layout: the point the
 * cursor stands on, what was climbed to reach it, the window drawn, the figures the card states,
 * where it sits and the units it writes in.
 */
export interface ItineraryProfileTooltipProps {
  readonly point: ElevationPoint;
  readonly series: ElevationSeries;
  readonly cumulative: CumulativeElevation;
  readonly domain: ElevationDomain;
  readonly range: ProfileRange;
  readonly grade: number | null;
  readonly classification: ProfileClass | null;
  readonly stats: readonly ProfileTooltipStatKey[];
  readonly placement: "top" | "cursor";
  readonly units: UnitFormatOptions;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileTooltipStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileTooltip states what the cursor is standing on.
 *
 * **Positioned with no measurement.** `inset-inline-start` is the cursor's own percentage and the
 * transform is the matching negative `translateX`, and a `translateX` percentage resolves against
 * the transformed element's OWN border box, so the card is left-aligned at 0, centred at 50 and
 * right-aligned at 100, sliding continuously between. It cannot overflow either edge and it never
 * jumps, which a flip threshold would. Reading the card's width to decide would cost a layout pass,
 * a frame of disagreement after every resize, and, under a DOM that reports every element as
 * zero-sized, a card that positions correctly only in production.
 *
 * `aria-hidden`, on purpose. The chart is a slider whose `aria-valuetext` already speaks what the
 * cursor is over; the card is a second rendering of that one readout, and exposing both makes a
 * screen reader announce the same position twice on every arrow key.
 */
export const ItineraryProfileTooltip = ({
  point,
  series,
  cumulative,
  domain,
  range,
  grade,
  classification,
  stats,
  placement,
  units,
  className,
  strings,
  style,
}: ItineraryProfileTooltipProps) => {
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);
  const rootStyle = useMountayaTokenStyle(style);

  // Cumulative to the cursor, read off the one continuous scan, so this figure and the last row of
  // a table beside it are the same number rather than two estimates.
  const reached = rangeTotals(series, cumulative, { from: 0, to: point.distance });

  const value = (key: ProfileTooltipStatKey): string => {
    switch (key) {
      case "distance":
        return formatDistance(point.distance, units);
      case "elevation":
        return formatElevation(point.elevation, units);
      case "ascent":
        return formatElevation(reached.ascent, units);
      case "descent":
        return formatElevation(reached.descent, units);
      default:
        return "";
    }
  };

  const cells = stats.map((key) => ({ key, text: value(key) })).filter((cell) => cell.text !== "");

  // The caller's declarations land LAST, so an override wins where the two collide. The two custom
  // properties are the card's position, so a caller replacing them is a caller taking positioning
  // over, which is theirs to do and not something to silently undo. `ElementStyle` admits the
  // `--mtya-*` half, so the two are written as the properties they are, with no cast.
  const placed: ElementStyle = {
    "--mtya-x": String(profileX(point.distance, series.totalDistance, range)),
    "--mtya-y": String(profileY(point.elevation, domain)),
    ...rootStyle,
  };

  // The card sits in the plot box, laid out left to right whatever the page's direction, so each
  // name in it keeps its own direction (`dir="auto"`) and a right-to-left host's copy reads as it
  // is written.
  return (
    <div
      aria-hidden="true"
      className={cx("mtya-profile-tooltip", className)}
      data-placement={placement}
      style={placed}
    >
      {classification === null && grade === null ? null : (
        <div className="mtya-profile-tooltip-head">
          {classification === null ? null : (
            <>
              <span
                className="mtya-profile-tooltip-dot"
                style={{ background: classification.color }}
              />
              <span className="mtya-profile-tooltip-label" dir="auto">
                {classification.label}
              </span>
            </>
          )}
          {grade === null ? null : (
            <span className="mtya-profile-tooltip-grade" data-sign={grade < 0 ? "down" : "up"}>
              {formatSlope(grade, units)}
            </span>
          )}
        </div>
      )}
      {cells.length === 0 ? null : (
        <div className="mtya-profile-tooltip-stats">
          {cells.map((cell) => (
            <div className="mtya-profile-tooltip-stat" key={cell.key}>
              <span className="mtya-profile-tooltip-stat-label" dir="auto">
                {profile[cell.key]}
              </span>
              <span className="mtya-profile-tooltip-stat-value">{cell.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
