import { amenityGlyph } from "@mountaya/elements/icons";
import { amenityName, type PlacedWaypointMark } from "@mountaya/elements/profile";

import { useMountayaMarkerIcons } from "../../headless/providers/MountayaElementsProvider.js";
import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { Glyph } from "../../primitives/components/Glyph.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** What a caller configures on the badge layer, as the element's `amenities` prop. */
export interface ItineraryProfileAmenitiesOptions {
  /**
   * How many badges one stack shows before it counts the rest.
   *
   * A fraction is rounded down. A value below zero, or one that is no number, shows no badge
   * and counts every service.
   *
   * @default 4
   */
  readonly max?: number | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["amenities", "profile"] as const;

/** An override of the words {@link ItineraryProfileAmenities} renders. */
export type ItineraryProfileAmenitiesStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Amenities`, the badge layer a caller composing their own layout
 * places over the plot.
 */
export interface ItineraryProfileAmenitiesProps extends ItineraryProfileAmenitiesOptions {
  /** The same placed marks the pin layer draws; the ones with no services are skipped. */
  readonly waypoints: readonly PlacedWaypointMark[];
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileAmenitiesStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * DEFAULT_PROFILE_AMENITY_MAX is the default row width, in badges, of {@link
 * ItineraryProfileAmenitiesOptions.max}.
 *
 * Four plus a count, which is about 90px: narrow enough that two checkpoints a kilometer apart on a
 * 40 km course do not touch. A place offering nine services would otherwise draw a row wide enough
 * to reach its neighbours, and two overlapping rows say less than one row and a number.
 */
export const DEFAULT_PROFILE_AMENITY_MAX = 4;

/**
 * PROFILE_AMENITY_CLAMP is how far down the plot the services row is allowed to start.
 *
 * The row is drawn UP from its anchor, so an anchor closer to the top than the row is tall puts the
 * badges outside the element, over whatever the host laid out above it, with nothing to clip them.
 * `max()` resolves the percentage against the plot, so this holds at any chart height the caller
 * picks: 22px is the 16px row plus the 6px it stands off the pin by.
 *
 * A CSS clamp rather than a measured one on purpose. The alternative is a `ResizeObserver` on the
 * plot, which would make a purely decorative layer the reason the element re-renders on every
 * resize frame.
 */
export const PROFILE_AMENITY_CLAMP = "22px";

/** Where one place's row sits: clamped into the frame, standing 6px off its pin. */
const stackPosition = (x: number, y: number) => ({
  insetBlockStart: `max(${PROFILE_AMENITY_CLAMP}, calc(${y}% - 6px))`,
  insetInlineStart: `${x}%`,
});

/**
 * ItineraryProfileAmenities stacks a place's services above its pin.
 *
 * **The signature move of a race roadbook**, and the one thing a profile can say that a table
 * cannot: what is available at each checkpoint reads at a glance, in itinerary order, without
 * hovering anything. A reader planning where to eat scans one row of icons rather than opening
 * seventeen tooltips.
 *
 * Absolutely-positioned DOM rather than SVG, for the reason {@link ItineraryProfileWaypoints} gives
 * for the pins themselves: the chart is stretched with `preserveAspectRatio="none"`, so a circle
 * drawn inside it becomes an ellipse by whatever aspect ratio the caller happened to choose. A
 * badge is a circle. It reads the same percentages the curve was drawn from, so the row and the pin
 * under it cannot drift apart.
 *
 * **A row of a fixed height, clamped into the frame, both halves for the same reason.** The element
 * is drawn at whatever height its caller asked for, and neither the caller nor this layer can see
 * the other's numbers: a column of badges could stand 76px tall over a chart 80 tall, and a pin
 * near the route's high point would anchor it above the element entirely. A row is 16px however
 * many services a place offers, and {@link PROFILE_AMENITY_CLAMP} stops it rising past the top of
 * the plot. Growing upward from the pin keeps the badges off the curve.
 *
 * Every badge is `aria-hidden` and the stack carries one label naming all of them. A screen reader
 * announcing "water, hot meal, toilets, accommodation" once beats four separate images, and the pin
 * beside it already carries the place's name.
 */
export const ItineraryProfileAmenities = ({
  waypoints,
  max = DEFAULT_PROFILE_AMENITY_MAX,
  className,
  strings,
  style,
}: ItineraryProfileAmenitiesProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { amenities: amenityNames, profile } = useMountayaScopedStrings(SECTIONS, strings);

  // The MARKER family, for the same reason the pins read it: a control set answers `zoom-in`
  // and knows nothing about a water point.
  const icons = useMountayaMarkerIcons();

  // A count of badges, whatever was passed: `slice` reads a negative end from the list's tail,
  // which would drop badges and leave the count beside them short.
  const shownCount = max >= 0 ? Math.floor(max) : 0;

  const stacks = waypoints.flatMap((waypoint) => {
    const amenities = waypoint.details?.amenities ?? [];

    return amenities.length === 0 ? [] : [{ amenities, waypoint }];
  });

  if (stacks.length === 0) {
    return null;
  }

  return (
    <ul
      aria-label={profile.amenities}
      className={cx("mtya-profile-amenity-layer", className)}
      style={rootStyle}
    >
      {stacks.map(({ amenities, waypoint }) => {
        const shown = amenities.slice(0, shownCount);
        const hidden = amenities.length - shown.length;

        return (
          <li
            aria-label={amenities.map((amenity) => amenityName(amenityNames, amenity)).join(", ")}
            className="mtya-profile-amenity-stack"
            key={waypoint.key}
            style={stackPosition(waypoint.x, waypoint.y)}
          >
            {shown.map((amenity) => (
              <span aria-hidden="true" className="mtya-profile-amenity" key={amenity}>
                {/* The name's first letter when the host has registered no `amenity-*` family.
                    A lettered badge is a poor label and an empty circle is none at all, and the
                    stack's own `aria-label` already names every service in full. */}
                <Glyph
                  fallback={amenityName(amenityNames, amenity).slice(0, 1).toUpperCase()}
                  icons={icons}
                  name={amenityGlyph(amenity)}
                  size={10}
                />
              </span>
            ))}
            {hidden > 0 ? (
              <span aria-hidden="true" className="mtya-profile-amenity-more">
                {`+${hidden}`}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
};
