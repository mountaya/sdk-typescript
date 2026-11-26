import { formattedInstant, type PlacedCutoff } from "@mountaya/elements/profile";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileCutoffs} renders. */
export type ItineraryProfileCutoffsStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Cutoffs`, for a caller composing their own layout: the placed
 * cut-offs and the function that writes each one's time.
 */
export interface ItineraryProfileCutoffsProps {
  /** The placed cut-offs, already filtered to the visible window. */
  readonly cutoffs: readonly PlacedCutoff[];
  /**
   * Writes a cut-off's instant as the label above its line, handed the instant the cut-off names; a
   * cut-off that names no instant is labelled as it stands.
   *
   * Formatting an instant needs a locale and a time zone, and both are the application's: an
   * element that picked `toLocaleTimeString()` would print a Paris race in the reader's own zone
   * and be quietly wrong for every reader not standing on the course.
   */
  readonly formatCutoffAt: (instant: Date) => string;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileCutoffsStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileCutoffs draws a dashed vertical at each published cut-off, with its time above
 * the chart.
 *
 * A part a caller renders or does not, and `<ItineraryProfile>` draws it only when given
 * `formatCutoffAt`: a race publishes cut-offs and wants them, a hut-to-hut itinerary has none, and
 * an element that drew an empty row for the second would be spending a band of vertical space on
 * nothing.
 *
 * **The line is a vertical, not a pin, so it needs no sample under it.** `placeOnCurve` collects
 * these without requiring an elevation reading, which is why a cut-off still draws on a 2D
 * itinerary where the waypoint's own pin does not.
 *
 * **A cut-off is a wall-clock instant, so `formatCutoffAt` is what makes it printable.** A place
 * whose cut-off has no instant draws no line.
 */
export const ItineraryProfileCutoffs = ({
  cutoffs,
  formatCutoffAt,
  className,
  strings,
  style,
}: ItineraryProfileCutoffsProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);

  const marks = cutoffs.flatMap((cutoff) => {
    // A cut-off with no instant has nothing to print. Drawing the line anyway would be a mark a
    // reader cannot read.
    const label =
      cutoff.cutoffAt === undefined ? null : formattedInstant(cutoff.cutoffAt, formatCutoffAt);

    return label === null ? [] : [{ cutoff, label }];
  });

  if (marks.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label={profile.cutoffs}
      className={cx("mtya-profile-cutoff-layer", className)}
      style={rootStyle}
    >
      {marks.map(({ cutoff, label }) => (
        <li
          className="mtya-profile-cutoff"
          key={cutoff.key}
          style={{ insetInlineStart: `${cutoff.x}%` }}
        >
          <span className="mtya-profile-cutoff-label" dir="auto">
            {/*
              The place's name is on the label rather than announced separately: "Cut-off 21:30"
              alone does not say WHERE, and the pin carrying that name may be several rows away
              in the reading order.
            */}
            <span className="mtya-visually-hidden">
              {`${profile.cutoff} `}
              {cutoff.name === undefined ? "" : `${cutoff.name}: `}
            </span>
            {label}
          </span>
          <span aria-hidden="true" className="mtya-profile-cutoff-line" />
        </li>
      ))}
    </ul>
  );
};
