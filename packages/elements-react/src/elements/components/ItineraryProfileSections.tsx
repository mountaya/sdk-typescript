import {
  formatDistance,
  formatElevation,
  formatSlope,
  type ItinerarySegmentRow,
  type ProfileRange,
  placeSpans,
  type SectionChipCell,
  sectionChipCells,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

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
 * figures each chip states, the window drawn, the units the figures are written in, and the
 * handler a pressed chip reports its leg's id to.
 */
export interface ItineraryProfileSectionsProps {
  readonly rows: readonly ItinerarySegmentRow[];
  readonly stats: readonly ProfileSectionStatKey[];
  readonly range: ProfileRange;
  readonly totalDistance: number;
  readonly units: UnitFormatOptions;
  /**
   * Renders the chips inert: drawn, and pressed by nobody.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  /**
   * Called with a leg's id when its chip is pressed. Unset leaves the chips as text.
   *
   * The row's own id, which for a collapsed group is the group's synthetic id rather than any one
   * member's: the chip stands for the run, so pressing it means the run.
   */
  readonly onSegmentClick?: ((id: string) => void) | undefined;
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
 *
 * **A chip is pressed where its host listens.** Handed `onSegmentClick`, each chip is a button
 * that reports its leg's id, the id a segment table's row reports for the same leg, and does
 * nothing else: what a press means is the host's, and nothing is written to a map. With no
 * handler, or `disabled`, a chip is text, as a table's leg name is.
 */
export const ItineraryProfileSections = ({
  rows,
  stats,
  range,
  totalDistance,
  units,
  disabled = false,
  onSegmentClick,
  className,
  strings,
  style,
}: ItineraryProfileSectionsProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);
  // A disabled part presses nothing, a handler handed to it included.
  const press = disabled ? undefined : onSegmentClick;

  // The legs the window holds, each cut at its ends: a leg the window does not reach, and one of
  // no length, are left out, as a band is.
  const chips = placeSpans(rows, totalDistance, range);

  if (chips.length === 0) {
    return null;
  }

  // Each figure written in the reader's units. A figure the formatters cannot write takes no
  // cell either, as one with no value does.
  const written = (cell: SectionChipCell): string => {
    switch (cell.key) {
      case "distance":
        return formatDistance(cell.value, units);
      case "ascent":
      case "descent":
        return formatElevation(cell.value, units);
      case "grade":
        return formatSlope(cell.value, units);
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
      {chips.map(({ end, span: row, start }) => {
        const cells = sectionChipCells(row.metrics, stats)
          .map((cell) => ({ key: cell.key, text: written(cell) }))
          .filter((cell) => cell.text !== "");
        const said = (
          <>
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
          </>
        );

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
            {press === undefined ? (
              said
            ) : (
              // The row's own id, as a table's row reports it: a collapsed group's is the group's.
              <button
                className="mtya-profile-section-button"
                onClick={() => press(row.id)}
                type="button"
              >
                {said}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
};
