import { useLayoutEffect, useMemo, useRef, useState } from "react";

import type { PlacedDivider } from "@mountaya/elements/profile";
import {
  type AxisLabelBox,
  cullCrowdedLabels,
  distanceTicks,
  formatDistance,
  type ProfileRange,
  profileX,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import { type ElementStyle, elementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";

/** No labels are hidden until one has been measured. */
const noneHidden: ReadonlySet<string> = new Set<string>();

/** How the distance scale is drawn. */
export interface ItineraryProfileXAxisOptions {
  /**
   * Roughly how many ticks the scale aims for.
   *
   * A target, not a count: the step is rounded onto a 1/2/5 sequence so the labels are numbers a
   * reader adds up without thinking, and that rounding moves how many of them fit.
   *
   * @default 6
   */
  readonly ticks?: number | undefined;
  /**
   * Draws a dashed line from each dividing waypoint down to the curve.
   *
   * It is what ties a name under the axis to the place on the curve it belongs to, on a chart wide
   * enough that the eye cannot do it alone. Drawn only where there are waypoints to draw it for.
   *
   * @default true
   */
  readonly dropLines?: boolean | undefined;
}

/** Which scales the chart draws. */
export interface ProfileAxes {
  readonly x?: boolean | ItineraryProfileXAxisOptions | undefined;
  readonly y?: boolean | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileXAxis} renders. */
export type ItineraryProfileXAxisStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.XAxis`, for a caller composing their own layout: the scale's
 * options, the window drawn, the dividing waypoints named under it and the units it writes in.
 */
export interface ItineraryProfileXAxisProps {
  readonly options: ItineraryProfileXAxisOptions;
  readonly range: ProfileRange;
  readonly totalDistance: number;
  readonly dividers: readonly PlacedDivider[];
  readonly units: UnitFormatOptions;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileXAxisStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileXAxis states where along the itinerary the chart is, and names the places on it.
 *
 * Two rows in one strip: the distances, and the names underneath. They share the plot's horizontal
 * space with the curve above them by being positioned from the same `profileX`, which is what makes
 * a label sit under the meter it describes without either measuring anything or agreeing through a
 * constant.
 *
 * The tick numbers are `aria-hidden`: the chart is a slider whose `aria-valuetext` already speaks
 * the cursor's distance, and a third reading of the same axis is noise in a screen reader rather
 * than information. The place names are NOT hidden: they are content, and a reader navigating a
 * roadbook wants them.
 *
 * Every label carries the proportional clamp: `inset-inline-start` in per cent and a matching
 * negative `translateX`, so a label is left-aligned at the start, centred in the middle and
 * right-aligned at the end, sliding continuously between. It cannot overflow either edge, and it
 * never jumps the way a flip threshold would.
 *
 * The names row IS measured, and it is the one place in this element that is. Which of them fit
 * cannot be answered from the data (it depends on the words, the font and the width the element was
 * given), and the alternative to reading the laid-out boxes is estimating them, which is wrong in
 * the direction that matters: an underestimate ships the overlap this is here to stop. Every label
 * stays in the DOM and in the layout whether it is drawn or not, so the measurement is over a
 * stable set and cannot feed back on itself.
 */
export const ItineraryProfileXAxis = ({
  options,
  range,
  totalDistance,
  dividers,
  units,
  className,
  strings,
  style,
}: ItineraryProfileXAxisProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);
  const namesRef = useRef<HTMLUListElement | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(noneHidden);

  const ticks = useMemo(
    () =>
      distanceTicks(range, units, options.ticks).map((tick) => ({
        label: formatDistance(tick.meters, units, {
          maximumFractionDigits: tick.fractionDigits,
        }),
        tick: tick.meters,
        x: profileX(tick.meters, totalDistance, range),
      })),
    [options.ticks, range, totalDistance, units],
  );

  // Each name as it prints: the place's distance in the reader's units, beside its name.
  const names = useMemo(
    () => dividers.map((divider) => ({ ...divider, at: formatDistance(divider.distance, units) })),
    [dividers, units],
  );

  // Keyed on the printed names so a pan, a zoom, a new itinerary or a change of units
  // re-measures: the labels move or change width without changing in number, and a stale answer
  // would hide the wrong ones.
  useLayoutEffect(() => {
    const list = namesRef.current;
    if (list === null) {
      return;
    }

    // `names` is READ here rather than named as a bare change signal: two labels cannot collide, so
    // the answer is "hide nothing" without touching layout, and the read makes the dependency below
    // a real one, where an unread `[names]` is a line a linter offers to remove and a stale cull to
    // keep.
    const measure = (): void => {
      if (names.length < 3) {
        setHidden((current) => (current.size === 0 ? current : noneHidden));

        return;
      }

      const boxes: AxisLabelBox[] = [];

      for (const item of list.children) {
        const key = item instanceof HTMLElement ? item.dataset.key : undefined;
        if (key === undefined) {
          continue;
        }

        const box = item.getBoundingClientRect();
        boxes.push({ key, left: box.left, right: box.right });
      }

      setHidden((current) => {
        const next = cullCrowdedLabels(boxes);

        const unchanged = current.size === next.size && [...current].every((key) => next.has(key));

        return unchanged ? current : next;
      });
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(measure);
    observer.observe(list);

    return () => {
      observer.disconnect();
    };
  }, [names]);

  if (ticks.length === 0 && dividers.length === 0) {
    return null;
  }

  return (
    // Left to right, as the curve above it is drawn: see `ItineraryProfile`'s plot.
    <div className={cx("mtya-profile-xaxis", className)} dir="ltr" style={rootStyle}>
      <div aria-hidden="true" className="mtya-profile-xaxis-ticks">
        {ticks.map((tick) => (
          <span
            className="mtya-profile-xaxis-tick"
            key={tick.tick}
            style={elementStyle({ "--mtya-x": String(tick.x) })}
          >
            {tick.label}
          </span>
        ))}
      </div>
      {dividers.length === 0 ? null : (
        <ul aria-label={profile.waypoints} className="mtya-profile-xaxis-names" ref={namesRef}>
          {names.map((name) => (
            <li
              className="mtya-profile-xaxis-name"
              data-crowded={hidden.has(name.key) ? "" : undefined}
              data-key={name.key}
              key={name.key}
              style={elementStyle({ "--mtya-x": String(name.x) })}
            >
              <span className="mtya-profile-xaxis-name-distance">{name.at}</span>
              <span className="mtya-profile-xaxis-name-label" dir="auto">
                {name.name}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
