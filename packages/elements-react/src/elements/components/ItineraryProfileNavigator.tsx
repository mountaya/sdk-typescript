import { type KeyboardEvent, type PointerEvent, useId, useMemo, useRef } from "react";

import {
  type CurveColor,
  clampRange,
  curveStops,
  distanceForSlice,
  type ElevationDomain,
  type ElevationSeries,
  formatDistance,
  HIT_SLICES,
  PROFILE_VIEWBOX,
  type ProfileRange,
  profileAreaPath,
  profilePolyline,
  profileX,
  SLICE_WIDTH,
  type UnitFormatOptions,
} from "@mountaya/elements/profile";

import {
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { cx } from "../../primitives/rules/cx.js";
import { type ElementStyle, elementStyle } from "../../rules/elementStyle.js";
import { useMountayaTokenStyle } from "../../theme/providers/tokenScope.js";
import { releaseImplicitCapture } from "../rules/pointerCapture.js";

/** What a caller configures on the range navigator, as the element's `navigator` prop. */
export interface ItineraryProfileNavigatorOptions {
  /**
   * The strip's height in CSS pixels.
   *
   * A number for the same reason the chart's is: the value is also a length the handles share, and
   * accepting `4vh` would mean measuring the element to place one.
   *
   * @default The `--mtya-profile-navigator-size` token, 36px.
   */
  readonly height?: number | undefined;
  /**
   * Colours for the navigator's own curve.
   *
   * @default The main chart's.
   */
  readonly curveColors?: readonly CurveColor[] | undefined;
}

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["profile"] as const;

/** An override of the words {@link ItineraryProfileNavigator} renders. */
export type ItineraryProfileNavigatorStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of `ItineraryProfile.Navigator`, for a caller composing their own layout: the series,
 * its frame, the window drawn, the colours and the units its handles speak in, with the handler a
 * moved window is reported to.
 */
export interface ItineraryProfileNavigatorProps {
  readonly series: ElevationSeries;
  readonly domain: ElevationDomain;
  readonly range: ProfileRange;
  readonly curveColors: readonly CurveColor[];
  /**
   * Renders the strip non-interactive: no grid, both handles disabled.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  readonly units: UnitFormatOptions;
  readonly onRangeChange: (next: ProfileRange) => void;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileNavigatorStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/** The columns a drag is read through, in the unit space. The same for every navigator. */
const NAVIGATOR_SLICES = Array.from({ length: HIT_SLICES }, (_, slice) => ({
  slice,
  x: slice * SLICE_WIDTH,
}));

interface NavigatorCurveProps {
  readonly curveColors: readonly CurveColor[];
  readonly disabled: boolean;
  readonly domain: ElevationDomain;
  /** Called with the column the pointer is over, at each move over the strip. */
  readonly onHover: (slice: number) => void;
  readonly series: ElevationSeries;
}

/**
 * The navigator's drawing: the whole itinerary in miniature, and the columns a drag is read
 * through.
 *
 * The whole itinerary against the itinerary's own domain, so no position of a handle moves a
 * coordinate of it. The two path strings are held across the renders a drag causes, one per
 * column the pointer crosses: each is a walk of every sample in the series.
 */
const NavigatorCurve = ({
  curveColors,
  disabled,
  domain,
  onHover,
  series,
}: NavigatorCurveProps) => {
  const id = `mtya-nav-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { points, totalDistance } = series;

  const onPointer = (event: PointerEvent<SVGGElement>): void => {
    const slice = event.target instanceof Element ? event.target.getAttribute("data-slice") : null;
    if (slice !== null) {
      onHover(Number(slice));
    }
  };

  const stops = useMemo(() => curveStops(curveColors, totalDistance), [curveColors, totalDistance]);
  const paint = stops.length === 0 ? undefined : `url(#${id}-curve)`;
  const area = useMemo(
    () => profileAreaPath(points, totalDistance, domain),
    [domain, points, totalDistance],
  );
  const line = useMemo(
    () => profilePolyline(points, totalDistance, domain),
    [domain, points, totalDistance],
  );

  return (
    <svg
      aria-hidden="true"
      className="mtya-profile-navigator-canvas"
      focusable="false"
      preserveAspectRatio="none"
      viewBox={`0 0 ${PROFILE_VIEWBOX} ${PROFILE_VIEWBOX}`}
    >
      <defs>
        {stops.length === 0 ? null : (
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
      </defs>
      <path
        className="mtya-profile-navigator-area"
        d={area}
        style={paint === undefined ? undefined : { fill: paint }}
      />
      <polyline
        className="mtya-profile-navigator-line"
        points={line}
        style={paint === undefined ? undefined : { stroke: paint }}
        vectorEffect="non-scaling-stroke"
      />
      {disabled ? null : (
        // One delegated handler for the whole grid, for the same reason the chart uses one: a
        // closure per column reallocated on every pointer move is the one place it would be
        // felt.
        <g onPointerMove={onPointer}>
          {NAVIGATOR_SLICES.map((slice) => (
            <rect
              className="mtya-profile-navigator-hit"
              data-slice={slice.slice}
              height={PROFILE_VIEWBOX}
              key={slice.slice}
              width={SLICE_WIDTH}
              x={slice.x}
              y={0}
            />
          ))}
        </g>
      )}
    </svg>
  );
};

/** Which end of the window a drag is moving. */
type Handle = "from" | "to";

/**
 * ItineraryProfileNavigator is the whole itinerary in miniature, with the drawn window marked on
 * it.
 *
 * The same curve, drawn against the same domain with no window of its own, so the shape a reader is
 * dragging over is the shape they zoomed out of.
 *
 * **The handles drag through the slice grid, not through a measured rectangle.** A pointer lands on
 * one of the invisible columns `profileSlices` declares in the unit space, and the column's index
 * resolves to a distance: the mechanism the chart scrubs with, so the element has one interaction
 * model rather than two. It costs no `getBoundingClientRect`, no `ResizeObserver`, and no layout
 * pass before the first correct frame.
 *
 * The trade is stated rather than hidden: a drag that leaves the strip ends there, because pointer
 * capture would freeze `event.target` and kill the `data-slice` read that makes this work. The
 * chart's own scrub behaves that way, so it is the model a reader has met. For the same reason a
 * handle gives up the capture a touch pointer takes on the press, so a finger drags a handle as a
 * mouse does.
 *
 * Each handle is a slider with the OTHER handle as its bound, so "the handles cannot cross" is
 * enforced by `clampRange` and spoken by ARIA rather than being true only in practice.
 */
export const ItineraryProfileNavigator = ({
  series,
  domain,
  range,
  curveColors,
  disabled = false,
  units,
  onRangeChange,
  className,
  strings,
  style,
}: ItineraryProfileNavigatorProps) => {
  const rootStyle = useMountayaTokenStyle(style);
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);
  const dragging = useRef<Handle | null>(null);

  const { totalDistance } = series;
  const from = profileX(range.from, totalDistance);
  const to = profileX(range.to, totalDistance);
  const whole = useMemo<ProfileRange>(() => ({ from: 0, to: totalDistance }), [totalDistance]);

  // Clamped here, so the strip composed alone reports a window a host draws as it is.
  const moveTo = (handle: Handle, distance: number): void => {
    onRangeChange(
      clampRange(
        handle === "from" ? { from: distance, to: range.to } : { from: range.from, to: distance },
        totalDistance,
      ),
    );
  };

  // A column moves a handle only while one is held, so a pointer crossing the strip with no
  // press reads nothing.
  const onColumn = (slice: number): void => {
    const handle = dragging.current;
    if (handle !== null) {
      moveTo(handle, distanceForSlice(slice, whole));
    }
  };

  const release = (): void => {
    dragging.current = null;
  };

  const onKey = (handle: Handle) => (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = totalDistance / HIT_SLICES;
    const at = handle === "from" ? range.from : range.to;
    const move = (delta: number): void => {
      event.preventDefault();
      moveTo(handle, at + delta);
    };

    // Up and Down step as Right and Left do, as the slider pattern has them.
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        return move(-step);
      case "ArrowRight":
      case "ArrowUp":
        return move(step);
      case "PageDown":
        return move(-step * 10);
      case "PageUp":
        return move(step * 10);
      case "Home":
        event.preventDefault();

        return moveTo(handle, handle === "from" ? 0 : range.from);
      case "End":
        event.preventDefault();

        return moveTo(handle, handle === "from" ? range.to : totalDistance);
      default:
    }
  };

  const handle = (which: Handle, x: number, label: string) => (
    <button
      aria-label={label}
      aria-valuemax={Math.round(which === "from" ? range.to : totalDistance)}
      aria-valuemin={Math.round(which === "from" ? 0 : range.from)}
      aria-valuenow={Math.round(which === "from" ? range.from : range.to)}
      aria-valuetext={formatDistance(which === "from" ? range.from : range.to, units)}
      className="mtya-profile-navigator-handle"
      disabled={disabled}
      key={which}
      onKeyDown={disabled ? undefined : onKey(which)}
      onPointerDown={
        disabled
          ? undefined
          : (event) => {
              // A touch pointer is captured by the handle it went down on, so its moves would
              // be dispatched to the handle and never to the strip's columns under the finger.
              releaseImplicitCapture(event);
              dragging.current = which;
            }
      }
      role="slider"
      style={elementStyle({ "--mtya-x": String(x) })}
      type="button"
    />
  );

  return (
    // `<fieldset>` is a form-control container: a border, a legend, and its own focus and
    // disabled semantics inherited by everything inside it. This groups two sliders over a chart
    // and carries the pointer release for a drag that started on a handle inside it, which is
    // where a pointer physically is. `role="group"` says that and nothing more. A drag ends on
    // each of the three ways a pointer stops being held: it lifts, it leaves the strip, or the
    // browser cancels it for a scroll or a system gesture, which dispatches no `pointerup`.
    // oxlint-disable-next-line mountaya/use-semantic-elements -- a fieldset is a form container, this is not one
    <div
      aria-label={profile.navigator}
      className={cx("mtya-profile-navigator", className)}
      // Left to right, as the curve it miniaturises is drawn: see `ItineraryProfile`'s plot.
      dir="ltr"
      onPointerCancel={release}
      onPointerLeave={release}
      onPointerUp={release}
      role="group"
      style={rootStyle}
    >
      <NavigatorCurve
        curveColors={curveColors}
        disabled={disabled}
        domain={domain}
        onHover={onColumn}
        series={series}
      />
      <span
        aria-hidden="true"
        className="mtya-profile-navigator-veil"
        style={elementStyle({ "--mtya-size": String(from), "--mtya-x": "0" })}
      />
      <span
        aria-hidden="true"
        className="mtya-profile-navigator-veil"
        style={elementStyle({
          "--mtya-size": String(PROFILE_VIEWBOX - to),
          "--mtya-x": String(to),
        })}
      />
      <span
        aria-hidden="true"
        className="mtya-profile-navigator-window"
        style={elementStyle({ "--mtya-size": String(to - from), "--mtya-x": String(from) })}
      />
      {handle("from", from, profile.rangeStart)}
      {handle("to", to, profile.rangeEnd)}
    </div>
  );
};
