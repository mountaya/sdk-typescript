import { type KeyboardEvent, memo, type PointerEvent, useId, useMemo } from "react";

import {
  buildSlices,
  type CurveColor,
  curveStops,
  type ElevationDomain,
  type ElevationPoint,
  PROFILE_VIEWBOX,
  type ProfileRange,
  profileAreaPath,
  profilePolyline,
  profileX,
  SLICE_WIDTH,
} from "@mountaya/elements/profile";

import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { releaseImplicitCapture } from "../rules/pointerCapture.js";

/** How solid the fill is at the top of the plot. */
const AREA_FILL_OPACITY = 0.2;

/**
 * How solid the fill is at the bottom of the plot. Not zero: a faint floor still reads as ground,
 * where nothing reads as a crop.
 */
const AREA_FADE_OPACITY = 0.01;

interface ProfileCurveProps {
  /** The prefix the gradient, the fade and its mask are named under. Unique per chart. */
  readonly id: string;
  readonly points: readonly ElevationPoint[];
  readonly totalDistance: number;
  readonly domain: ElevationDomain;
  readonly range: ProfileRange;
  readonly curveColors: readonly CurveColor[];
}

/**
 * ProfileCurve is the drawn half of the chart: the fill, the line, and the paint both take.
 *
 * Behind a memo boundary because nothing in it reads the cursor. The chart renders once per
 * sample a scrub resolves, and each of the two strings below is a walk of every sample in the
 * series, so a curve drawn inline is rebuilt at pointer rate to produce the string it already
 * had. Every prop here is an input of the drawing, so a render that gets past the boundary is
 * one the curve has to follow, and nothing inside needs a memo of its own.
 */
const ProfileCurve = memo(function ProfileCurve({
  id,
  points,
  totalDistance,
  domain,
  range,
  curveColors,
}: ProfileCurveProps) {
  const stops = curveStops(curveColors, totalDistance, range);
  // As INLINE STYLE, not as a `fill` / `stroke` attribute. An SVG presentation attribute is
  // the lowest-priority author style there is, so `.mtya-profile-area { fill: … }` in the
  // stylesheet beats it and the gradient is mounted, referenced, and never painted: the
  // curve renders in the accent as though `curveColors` had never been passed. Left
  // undefined when there is nothing to paint, so an uncoloured curve keeps taking its colour
  // from the stylesheet, where a consumer can restyle it.
  const areaPaint = stops.length === 0 ? undefined : { fill: `url(#${id}-curve)` };
  const linePaint = stops.length === 0 ? undefined : { stroke: `url(#${id}-curve)` };

  return (
    <>
      <defs>
        {stops.length === 0 ? null : (
          // userSpaceOnUse, not the objectBoundingBox default: a bounding box is the drawn
          // curve's extent, so an itinerary whose first kilometer carries no elevation would
          // slide every colour boundary left by exactly that kilometer. The unit space is
          // the one thing here guaranteed to span the whole itinerary.
          <linearGradient
            gradientUnits="userSpaceOnUse"
            id={`${id}-curve`}
            x1={0}
            x2={PROFILE_VIEWBOX}
            y1={0}
            y2={0}
          >
            {stops.map((stop) => (
              // A stretch the caller did not colour carries null and is painted with the
              // element's accent. Keyed on the stop's own colour, so a null stop and a
              // caller's explicit accent at one offset stay two keys.
              <stop
                key={`${stop.offset}:${JSON.stringify(stop.color)}`}
                offset={stop.offset}
                stopColor={stop.color ?? "var(--mtya-accent)"}
              />
            ))}
          </linearGradient>
        )}
        {/*
         * The fill's vertical fade, as a mask rather than as part of the fill.
         *
         * The fill already carries a HORIZONTAL gradient when the curve is coloured by
         * stretch, and one gradient cannot run in two directions, so the alpha ramp is
         * applied on top of whatever the fill is. A mask reads luminance, so white at
         * `stop-opacity` is exactly that alpha.
         *
         * It fades over the whole plot rather than down from the curve, which is what makes
         * a low stretch of itinerary read as lighter than a high one: the ground under a valley
         * is further from the top of the frame, so less of it is painted.
         */}
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={`${id}-fade`}
          x1={0}
          x2={0}
          y1={0}
          y2={PROFILE_VIEWBOX}
        >
          <stop offset="5%" stopColor="#fff" stopOpacity={AREA_FILL_OPACITY} />
          <stop offset="95%" stopColor="#fff" stopOpacity={AREA_FADE_OPACITY} />
        </linearGradient>
        <mask
          height={PROFILE_VIEWBOX}
          id={`${id}-fademask`}
          maskUnits="userSpaceOnUse"
          width={PROFILE_VIEWBOX}
          x={0}
          y={0}
        >
          <rect
            fill={`url(#${id}-fade)`}
            height={PROFILE_VIEWBOX}
            width={PROFILE_VIEWBOX}
            x={0}
            y={0}
          />
        </mask>
      </defs>
      <path
        className="mtya-profile-area"
        d={profileAreaPath(points, totalDistance, domain, range)}
        mask={`url(#${id}-fademask)`}
        style={areaPaint}
      />
      <polyline
        className="mtya-profile-line"
        points={profilePolyline(points, totalDistance, domain, range)}
        style={linePaint}
        vectorEffect="non-scaling-stroke"
      />
    </>
  );
});

interface ProfileHitGridProps {
  readonly points: readonly ElevationPoint[];
  readonly range: ProfileRange;
  readonly onScrub: (index: number | null) => void;
}

/**
 * ProfileHitGrid is the read half of the chart: the transparent columns a pointer is resolved
 * through.
 *
 * Behind a memo boundary for the reason the curve is. A column per bucket is the largest list of
 * nodes in the element, none of them reads the cursor, and the chart above them renders on
 * every sample a scrub resolves. The boundary holds for as long as `onScrub` keeps its
 * identity, which is why the element's root hands down a stable one.
 */
const ProfileHitGrid = memo(function ProfileHitGrid({
  points,
  range,
  onScrub,
}: ProfileHitGridProps) {
  // One bucket-to-sample resolution for the whole series, rather than a binary search per
  // pointer move. The geometry depends only on the series and the window, so these rectangles
  // are stable across an entire scrub, and across a handler that moved.
  const slices = useMemo(() => buildSlices(points, range), [points, range]);

  const onPointer = (event: PointerEvent<SVGGElement>) => {
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }

    // instanceof Element, not HTMLElement: every node in here is an SVG element, and the
    // narrower check would reject all of them without failing.
    const slice = target.getAttribute("data-slice");
    if (slice !== null) {
      onScrub(slices[Number(slice)]?.index ?? null);
    }
  };

  // A touch pointer is captured by the column it went down on, and would read that column for
  // the whole drag. The press gives the capture up, then scrubs to the column pressed, which a
  // finger reaches with no move before it.
  const scrubFromPress = (event: PointerEvent<SVGGElement>) => {
    releaseImplicitCapture(event);
    onPointer(event);
  };

  return (
    // One delegated handler for the whole grid rather than one closure per rectangle: a handler
    // per column would be a closure per column, reallocated whenever the grid renders.
    <g onPointerDown={scrubFromPress} onPointerEnter={onPointer} onPointerMove={onPointer}>
      {slices.map((slice) => (
        <rect
          className="mtya-profile-hit"
          data-slice={slice.slice}
          height={PROFILE_VIEWBOX}
          key={slice.slice}
          width={SLICE_WIDTH}
          x={slice.x}
          y={0}
        />
      ))}
    </g>
  );
});

/**
 * The props of `ItineraryProfile.Chart`, the curve and its scrub, for a caller composing their own
 * layout: the series, the frame it is drawn in, the window, the cursor's sample and the handler a
 * scrub reports a sample to.
 */
export interface ItineraryProfileChartProps {
  readonly points: readonly ElevationPoint[];
  readonly totalDistance: number;
  readonly domain: ElevationDomain;
  readonly activeIndex: number | null;
  /**
   * Renders the chart non-interactive: no scrub, no key, still drawn and still read.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  /** The chart's accessible name. */
  readonly label: string;
  /** What the cursor currently reads, spoken rather than shown. `""` while no cursor stands. */
  readonly valueText: string;
  /** Stretches drawn in a colour of their own. Empty leaves the curve on its CSS fill. */
  readonly curveColors: readonly CurveColor[];
  /** The stretch of itinerary drawn. The whole itinerary when nothing has zoomed. */
  readonly range: ProfileRange;
  readonly onScrub: (index: number | null) => void;
  readonly className?: string | undefined;
  readonly style?: ElementStyle | undefined;
}

/**
 * ItineraryProfileChart draws the curve, and answers "where along the itinerary is the pointer".
 *
 * **Nothing here is measured.** The curve is drawn in a fixed 0..100 unit space and stretched into
 * whatever box the caller gave it, and the pointer is read from a grid of transparent rectangles
 * whose geometry is declared in that same space. Converting a pointer position into a distance
 * would need the element's rendered width: a layout dependency that costs a `ResizeObserver`, a
 * frame of disagreement between the curve and its marks after every resize, and, under a headless
 * DOM that reports every element as zero-sized, a chart that renders nothing while its tests pass.
 *
 * The quantization pays for itself once more. Consecutive pointer moves inside one bucket resolve
 * the same sample, so the map cursor updates on a change rather than on a move and needs no
 * throttle of its own.
 *
 * The keys read the ends of the grid the pointer does, so a key never lands outside the window a
 * pointer reaches. An arrow steps one sample (Up as Right, Down as Left) and Page Up and Page Down
 * ten, never past the sample of the grid's first column or of its last; Home and End land on those
 * two; the first step with no cursor standing lands on the first; and Escape clears the cursor. A
 * cursor left outside a window that moved steps back in from the window's nearer end.
 */
export const ItineraryProfileChart = ({
  points,
  totalDistance,
  domain,
  activeIndex,
  disabled = false,
  label,
  valueText,
  curveColors,
  range,
  onScrub,
  className,
  style,
}: ItineraryProfileChartProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const active = activeIndex === null ? null : (points[activeIndex] ?? null);

  // Sanitised because this lands in a `url(#…)` reference: React's generated ids carry
  // delimiters of their own, and while an SVG fragment resolves by element id rather than by
  // selector, a stray one is the kind of thing that works in three browsers and not the
  // fourth. Two profiles on one page must not share a gradient, which is what rules out a
  // constant.
  const id = `mtya-curve-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (points.length === 0) {
      return;
    }

    // The ends of the grid the pointer is read through: the first column's sample and the last
    // column's bound the window, and a key steps through every sample between them.
    const slices = buildSlices(points, range);
    const first = slices[0]?.index ?? 0;
    const last = slices.at(-1)?.index ?? first;
    const inWindow = (index: number): number => Math.min(last, Math.max(first, index));
    const land = (index: number) => {
      event.preventDefault();
      onScrub(index);
    };
    // With no cursor standing a step enters at the window's start. A cursor outside the window
    // is read as standing on its nearer end, so the step lands inside.
    const step = (delta: number) =>
      land(activeIndex === null ? first : inWindow(inWindow(activeIndex) + delta));

    // Up and Down step as Right and Left do, as the slider pattern has them.
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        return step(-1);
      case "ArrowRight":
      case "ArrowUp":
        return step(1);
      case "PageDown":
        return step(-10);
      case "PageUp":
        return step(10);
      case "Home":
        return land(first);
      case "End":
        return land(last);
      case "Escape":
        return onScrub(null);
      default:
    }
  };

  return (
    // The slider is the wrapper, not the <svg>. A graphic is not an interactive element, and
    // dressing one up as a control is the kind of thing that works in a screen reader someone
    // tested and not in the next. The <div> carries the role, the value and the keyboard path; the
    // drawing is marked decorative beneath it.
    //
    // It contains no focusable children (a slider must not), which is a second reason the marker
    // pins live in a sibling DOM layer rather than inside the chart.
    //
    // Disabled is `aria-disabled` rather than a swap to role="img": a profile that cannot be
    // scrubbed right now is a control that is unavailable, which is a thing the role vocabulary can
    // say exactly. Dropping to an image would also drop the readout, and the numbers are still
    // true.
    <div
      aria-disabled={disabled}
      aria-label={label}
      aria-valuemax={Math.round(totalDistance)}
      aria-valuemin={0}
      aria-valuenow={Math.round(active?.distance ?? 0)}
      // No value text where the cursor reads nothing: an empty one is announced as an empty value.
      aria-valuetext={valueText === "" ? undefined : valueText}
      className={cx("mtya-profile-chart", className)}
      onKeyDown={disabled ? undefined : onKey}
      role="slider"
      style={rootStyle}
      tabIndex={disabled ? -1 : 0}
    >
      <svg
        aria-hidden="true"
        className="mtya-profile-canvas"
        focusable="false"
        preserveAspectRatio="none"
        viewBox={`0 0 ${PROFILE_VIEWBOX} ${PROFILE_VIEWBOX}`}
      >
        <ProfileCurve
          curveColors={curveColors}
          domain={domain}
          id={id}
          points={points}
          range={range}
          totalDistance={totalDistance}
        />
        {active === null ? null : (
          <line
            className="mtya-profile-cursor"
            vectorEffect="non-scaling-stroke"
            x1={profileX(active.distance, totalDistance, range)}
            x2={profileX(active.distance, totalDistance, range)}
            y1={0}
            y2={PROFILE_VIEWBOX}
          />
        )}
        {disabled ? null : <ProfileHitGrid onScrub={onScrub} points={points} range={range} />}
      </svg>
    </div>
  );
};
