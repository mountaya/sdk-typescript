import { useMemo } from "react";

import { type ProfileRange, profileX } from "@mountaya/elements/profile";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/**
 * One coloured span of the strip under the chart, on the chart's own distance axis.
 *
 * Untyped as to meaning, on purpose. Surface, way type, slope class, avalanche exposure, a
 * sponsor's sectors: the element paints `from` to `to` in `color` and names the span to assistive
 * technology, and never learns the taxonomy. A band vocabulary baked in here would be Mountaya's
 * vocabulary imposed on every consumer, and would need a release to extend.
 */
export interface ProfileBand {
  /** Meters from the start of the itinerary. */
  readonly from: number;
  /** Meters from the start of the itinerary. */
  readonly to: number;
  /** Any CSS colour, painted as given. This is data, not a theme token. */
  readonly color: string;
  readonly label?: string | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileBands} renders. */
export type ItineraryProfileBandsStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Bands`: the spans to paint and the length of the itinerary they
 * are placed along, in meters.
 */
export interface ItineraryProfileBandsProps {
  readonly bands: readonly ProfileBand[];
  readonly totalDistance: number;
  /**
   * The stretch of itinerary the strip is drawn over, in meters from its start: the window of
   * the chart it sits under, so a band stays under the stretch of curve it describes at any
   * zoom. A band the window does not reach is not drawn, and one that crosses an end of it is
   * cut there.
   *
   * @default The whole itinerary, `{ from: 0, to: totalDistance }`.
   */
  readonly range?: ProfileRange | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileBandsStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileBands paints a caller's spans beneath the curve.
 *
 * Positioned as percentages from the same `profileX` the curve is drawn with, over the same
 * `range`, so a band and the stretch of itinerary it describes line up by construction rather
 * than through a constant kept in step by hand. Under a zoomed chart, pass the chart's window.
 *
 * Spans paint in the order given, so the last one wins an overlap. That is a decision rather
 * than an accident: a caller layering an advisory over a base classification wants the
 * advisory on top, and reordering is something they can do and the element cannot guess.
 */
export const ItineraryProfileBands = ({
  bands,
  totalDistance,
  range,
  className,
  strings,
  style,
}: ItineraryProfileBandsProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);

  // Laid out before the markup rather than inside it, so the JSX reads as the shape it
  // produces. The key folds the position in, because that IS a band's identity: a span is
  // where it sits and what colour it is, it holds no state to preserve across a reorder, and
  // two spans with the same bounds and colour are genuinely the same band drawn twice.
  const placed = useMemo(
    () =>
      bands.flatMap((band, position) => {
        const from = Math.min(band.from, band.to);
        const to = Math.max(band.from, band.to);

        // A band the window does not reach would be clamped onto its edge as a sliver of no
        // width, still named to assistive technology. It is left out, as a section chip is.
        if (range !== undefined && (to <= range.from || from >= range.to)) {
          return [];
        }

        const start = profileX(from, totalDistance, range);
        const end = profileX(to, totalDistance, range);

        return [
          {
            color: band.color,
            inlineSize: `${end - start}%`,
            insetInlineStart: `${start}%`,
            key: `${position}:${band.from}-${band.to}`,
            label: band.label ?? profile.unlabelledBand,
          },
        ];
      }),
    [bands, profile, range, totalDistance],
  );

  if (placed.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label={profile.bands}
      className={cx("mtya-profile-bands", className)}
      style={rootStyle}
    >
      {placed.map((band) => (
        <li
          aria-label={band.label}
          className="mtya-profile-band"
          key={band.key}
          style={{
            background: band.color,
            inlineSize: band.inlineSize,
            insetInlineStart: band.insetInlineStart,
          }}
        />
      ))}
    </ul>
  );
};
