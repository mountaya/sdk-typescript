import {
  formatDistance,
  formatElevation,
  formatSlope,
  type ItinerarySegmentRow,
  type ProfileRange,
  profileX,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";
import { convertSlope } from "@mountaya/elements/units";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import { type ElementStyle, elementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/**
 * One figure a section chip can state.
 *
 * Each key names a `profile` entry, so a caller choosing which figures appear is choosing from a
 * list they can also translate. The scope is the SECTION, which is what separates these from
 * `ProfileStatKey` (the whole itinerary) and `ProfileTooltipStatKey` (cumulative at the cursor):
 * three types, three questions, one word each.
 */
export type ProfileSectionStatKey = "distance" | "ascent" | "descent" | "grade";

/**
 * DEFAULT_PROFILE_SECTION_STATS is what a section chip states when a caller does not choose:
 * distance and climb, the two a reader compares two legs on.
 *
 * Descent is available and not assumed, because a chip is a few characters wide and a leg's loss is
 * the figure people check second.
 */
export const DEFAULT_PROFILE_SECTION_STATS: readonly ProfileSectionStatKey[] = [
  "distance",
  "ascent",
];

/** What a caller configures on the section chips, as the element's `sections` prop. */
export interface ItineraryProfileSectionsOptions {
  /**
   * Which figures each chip states, in the order given. `[]` draws the chips bare.
   *
   * @default {@link DEFAULT_PROFILE_SECTION_STATS}
   */
  readonly stats?: readonly ProfileSectionStatKey[] | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileSections} renders. */
export type ItineraryProfileSectionsStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Sections`, for a caller composing their own layout: the legs, the
 * figures each chip states, the window drawn and the units the figures are written in.
 */
export interface ItineraryProfileSectionsProps {
  readonly rows: readonly ItinerarySegmentRow[];
  readonly stats: readonly ProfileSectionStatKey[];
  readonly range: ProfileRange;
  readonly totalDistance: number;
  readonly units: UnitFormatOptions;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileSectionsStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileSections states each leg between the itinerary's dividing waypoints.
 *
 * The chips read the SAME array `<ItinerarySegmentTable>` renders its rows from, which is the whole
 * reason the derivation lives in `@mountaya/elements/profile` rather than in either element: a leg
 * stated under the chart and the same leg stated in a table beside it cannot disagree.
 *
 * Each chip spans its section, positioned and sized from the same `profileX` the curve is drawn
 * with, so a chip sits under exactly the stretch it describes.
 *
 * Ascent and descent take a glyph rather than a `+` or `-` suffix. No new formatter, no new unit
 * string, and it reads the same in every language, including the ones that put the sign on the
 * other end of the number.
 *
 * **A chip is as wide as its leg, so what it can say varies down the row.** The name sits over the
 * figures rather than beside them: side by side the name is the longest child and gives up the most
 * when they shrink together, so a leg called "Chamonix to Les Contamines" would read `C.` beside
 * two numbers. Each chip is its own CSS container, and below the widths where a line stops being
 * readable its contents drop out (figures first, then the name), so a chip either reads or is a
 * blank stretch under the curve. Every chip carries its full text as a `title`, so the ones that
 * gave up their words still answer a pointer.
 */
export const ItineraryProfileSections = ({
  rows,
  stats,
  range,
  totalDistance,
  units,
  className,
  strings,
  style,
}: ItineraryProfileSectionsProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);

  const chips = rows
    .filter((row) => row.to > range.from && row.from < range.to)
    .map((row) => {
      const start = profileX(row.from, totalDistance, range);
      const end = profileX(row.to, totalDistance, range);

      return { end, row, start };
    })
    .filter((chip) => chip.end > chip.start);

  if (chips.length === 0) {
    return null;
  }

  const value = (row: ItinerarySegmentRow, key: ProfileSectionStatKey): string => {
    switch (key) {
      case "distance":
        return formatDistance(row.metrics.sectionDistance, units);
      case "ascent":
        return formatElevation(row.metrics.sectionAscent, units);
      case "descent":
        return formatElevation(row.metrics.sectionDescent, units);
      case "grade":
        return formatSlope(gradeOf(row), units);
      default:
        return "";
    }
  };

  return (
    <ul
      aria-label={profile.sections}
      className={cx("mtya-profile-sections", className)}
      // Left to right, as the curve above it is drawn: see `ItineraryProfile`'s plot.
      dir="ltr"
      style={rootStyle}
    >
      {chips.map(({ row, start, end }) => {
        const cells = stats
          .map((key) => ({ key, text: value(row, key) }))
          .filter((cell) => cell.text !== "");

        return (
          <li
            className="mtya-profile-section"
            key={row.key}
            style={elementStyle({
              "--mtya-size": String(end - start),
              "--mtya-x": String(start),
            })}
            title={[row.name, ...cells.map((cell) => cell.text)].filter(Boolean).join(" · ")}
          >
            <span className="mtya-profile-section-name" dir="auto">
              {row.name}
            </span>
            {cells.length === 0 ? null : (
              <span className="mtya-profile-section-stats">
                {cells.map((cell) => (
                  <span className="mtya-profile-section-stat" key={cell.key}>
                    {/* Named, as the tables name theirs: a bare figure says nothing of which way it went. */}
                    {cell.key === "ascent" ? (
                      <Glyph label={profile.ascent} name="ascent" size={11} />
                    ) : null}
                    {cell.key === "descent" ? (
                      <Glyph label={profile.descent} name="descent" size={11} />
                    ) : null}
                    {cell.text}
                  </span>
                ))}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
};

/**
 * gradeOf states a section's average slope, in degrees.
 *
 * The average over the leg rather than its steepest meter: a chip a few characters wide is read
 * as "how hard is this leg", and a maximum stated in that space reads as an average anyway. The
 * itinerary's true maximum is a stat-strip figure, where there is room to name it.
 */
const gradeOf = (row: ItinerarySegmentRow): number | null => {
  const run = row.metrics.sectionDistance;
  const rise = row.metrics.sectionAscent;
  const fall = row.metrics.sectionDescent;
  if (run === null || run <= 0 || rise === null || fall === null) {
    return null;
  }

  return convertSlope((rise - fall) / run, "ratio", "degrees");
};
