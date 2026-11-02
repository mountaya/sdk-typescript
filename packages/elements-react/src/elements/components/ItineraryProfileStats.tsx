import {
  formatDistance,
  formatDuration,
  formatElevation,
  formatSlope,
  type ResolvedCharacteristics,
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
 * One figure the strip can state.
 *
 * Each key names a `profile` entry, so a caller choosing which cells appear is choosing
 * from a list they can also translate.
 *
 * The scope is the WHOLE ROUTE. Two neighbouring types answer narrower questions with some of
 * the same words: `ProfileSectionStatKey` is one leg, and `ProfileTooltipStatKey` is cumulative
 * at the cursor. Three types rather than one shared union, because a caller choosing what a
 * chip says should not be offered a figure only the strip can state.
 */
export type ProfileStatKey =
  | "distance"
  | "duration"
  | "ascent"
  | "descent"
  | "elevation"
  | "grade"
  | "difficulty";

/**
 * DEFAULT_PROFILE_STATS is the cells the strip shows when a caller does not choose.
 *
 * `grade` is not among them. An itinerary's steepest hundred meters is a real figure, but it is the
 * one people misread most often (a maximum, stated beside three totals, reads as an average), so it
 * is available and not assumed. `duration` and `difficulty` are absent for a different reason: no
 * geometry implies them, so an itinerary that did not state them would render two empty cells by
 * default.
 */
export const DEFAULT_PROFILE_STATS: readonly ProfileStatKey[] = [
  "distance",
  "ascent",
  "descent",
  "elevation",
];

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileStats} renders. */
export type ItineraryProfileStatsStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Stats`, for a caller composing their own layout: the cells, the
 * itinerary's figures, the units they are written in and what the cursor stands on.
 */
export interface ItineraryProfileStatsProps {
  readonly stats: readonly ProfileStatKey[];
  readonly characteristics: ResolvedCharacteristics;
  readonly units: UnitFormatOptions;
  /**
   * What the cursor is over, if anything.
   *
   * `distance` and `elevation` state the hovered point while a scrub is in progress and the
   * itinerary's figures otherwise, so the strip reads as one row that follows the cursor rather
   * than as a second row that appears beside it and shifts the layout.
   *
   * Held `null` when the hover card is on: the card owns *what is under my finger*, the strip
   * owns *what the itinerary is*, and one number in two places is one place too many.
   */
  readonly cursor: { readonly distance: number; readonly elevation: number } | null;
  /** The grade under the cursor, in degrees. The itinerary's maximum when nothing is hovered. */
  readonly cursorGrade: number | null;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileStatsStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileStats states the itinerary's figures, and follows the cursor while one is scrubbing.
 *
 * A cell whose value is missing renders nothing at all rather than a dash or a zero: a 2D itinerary
 * has no ascent, and printing `0 m` would be a claim rather than an absence. The formatters
 * return an empty string for exactly this, so the check is one place.
 */
export const ItineraryProfileStats = ({
  stats,
  characteristics,
  units,
  cursor,
  cursorGrade,
  className,
  strings,
  style,
}: ItineraryProfileStatsProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);

  const value = (key: ProfileStatKey): string => {
    switch (key) {
      case "distance":
        return formatDistance(cursor?.distance ?? characteristics.distance, units);
      case "duration":
        return formatDuration(characteristics.duration, units);
      case "elevation":
        return cursor === null
          ? formatElevation(characteristics.altitudeMax, units)
          : formatElevation(cursor.elevation, units);
      case "ascent":
        return formatElevation(characteristics.ascent, units);
      case "descent":
        return formatElevation(characteristics.descent, units);
      case "grade":
        return formatSlope(cursorGrade ?? characteristics.slopeMax, units);
      case "difficulty":
        // Stated as the caller spelled it. The taxonomy is theirs (SAC, an MTB scale, a race's own
        // bands), and an element that translated it would be imposing a vocabulary it does not own
        // on data it did not compute.
        return characteristics.trailDifficultyMax ?? "";
      default:
        return "";
    }
  };

  const cells = stats.map((key) => ({ key, text: value(key) })).filter((cell) => cell.text !== "");

  if (cells.length === 0) {
    return null;
  }

  return (
    <div className={cx("mtya-profile-stats", className)} style={rootStyle}>
      {cells.map((cell) => (
        <div className="mtya-profile-stat" key={cell.key}>
          <span className="mtya-profile-stat-label">{profile[cell.key]}</span>
          <span className="mtya-profile-stat-value">{cell.text}</span>
        </div>
      ))}
    </div>
  );
};
