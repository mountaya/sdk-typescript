import {
  type ComponentProps,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  anchoredDomain,
  type CurveColor,
  chainGeometry,
  cumulativeElevation,
  domainTicks,
  type ElevationDomain,
  type ElevationPoint,
  type ElevationSeries,
  elevationAt,
  formatElevation,
  type ItinerarySegmentInput,
  type ItinerarySegmentRow,
  itinerarySegmentRows,
  nearestPointIndexAt,
  type ProfileClass,
  type ProfileRange,
  placeOnCurve,
  profileTotals,
  profileX,
  profileY,
  resolveCharacteristics,
  rowStandsFor,
  type SlopeColorStop,
  slopeColors,
  type UnitFormatOptions,
  type Waypoint,
} from "@mountaya/elements/profile";

import { useLatestRef } from "../../headless/hooks/useLatestRef.js";
import { useMountayaTokens } from "../../headless/providers/MountayaElementsProvider.js";
import { useElevationSeries } from "../../hooks/useElevationSeries.js";
import { useItineraryResource } from "../../hooks/useItineraryResource.js";
import { useMapFeatureHover } from "../../hooks/useMapFeatureHover.js";
import {
  ElementStringsScope,
  type ScopedElementStrings,
  useMountayaScopedStrings,
} from "../../hooks/useMountayaScopedStrings.js";
import { PROFILE_CURSOR_MARKER_ID } from "../../hooks/useProfileMarker.js";
import { useProfileRange } from "../../hooks/useProfileRange.js";
import { cx } from "../../primitives/rules/cx.js";
import type { ElementStyle } from "../../rules/elementStyle.js";
import { ElementTokenScope } from "../../theme/providers/tokenScope.js";
import { useElementUnits } from "../hooks/elementUnits.js";
import { useHeldList, useHeldOptions } from "../hooks/heldOptions.js";
import { type ProfilePlot, ProfilePlotProvider } from "../providers/profilePlot.js";
import { createProfileCursorStore, type ProfileCursorStore } from "../stores/profileCursor.js";
import {
  ItineraryProfileAmenities,
  type ItineraryProfileAmenitiesOptions,
} from "./ItineraryProfileAmenities.js";
import { ItineraryProfileBands } from "./ItineraryProfileBands.js";
import { ItineraryProfileChart } from "./ItineraryProfileChart.js";
import {
  ItineraryProfileCursorChart,
  ItineraryProfileCursorMarks,
  ItineraryProfileCursorOnMap,
  ItineraryProfileCursorStats,
} from "./ItineraryProfileCursor.js";
import { ItineraryProfileCutoffs } from "./ItineraryProfileCutoffs.js";
import { ItineraryProfileDropLines } from "./ItineraryProfileDropLines.js";
import {
  ItineraryProfileNavigator,
  type ItineraryProfileNavigatorOptions,
} from "./ItineraryProfileNavigator.js";
import {
  DEFAULT_PROFILE_SECTION_STATS,
  ItineraryProfileSections,
  type ItineraryProfileSectionsOptions,
  type ProfileSectionStatKey,
} from "./ItineraryProfileSections.js";
import {
  DEFAULT_PROFILE_STATS,
  ItineraryProfileStats,
  type ProfileStatKey,
} from "./ItineraryProfileStats.js";
import {
  ItineraryProfileTooltip,
  type ItineraryProfileTooltipOptions,
} from "./ItineraryProfileTooltip.js";
import { ItineraryProfileWaypoints } from "./ItineraryProfileWaypoints.js";
import {
  ItineraryProfileXAxis,
  type ItineraryProfileXAxisOptions,
  type ProfileAxes,
} from "./ItineraryProfileXAxis.js";

const DEFAULT_HEIGHT = 120;

/** Hoisted so an omitted list keeps one identity across renders, not a fresh `[]`. */
const NO_WAYPOINTS: readonly Waypoint[] = [];
const NO_SEGMENTS: readonly ItinerarySegmentInput[] = [];
const NO_CURVE_COLORS: readonly CurveColor[] = [];
const NO_CLASSES: readonly ProfileClass[] = [];

/** Hoisted as `NO_WAYPOINTS` is, for a profile drawn with no axis, which is the default. */
const EMPTY_TICKS: readonly number[] = [];

/**
 * The options a part is drawn with when it is switched on and handed none: its defaults, as one
 * object every render hands down.
 *
 * Hoisted for the reason the empty lists above are. A part memoized on its options compares
 * them by identity, and a fresh `{}` per render is a different options object at every sample
 * of a scrub.
 */
const defaultPartOptions = {};

/**
 * The parts the element mounts that no cursor moves, each behind a memo boundary.
 *
 * The element renders for a window that moved, a leg the map lit, and whenever its host does,
 * which for a host keeping the hovered point in state of its own is once per sample of a
 * scrub. A part placed from the geometry, the chain or the window has the same answer at each
 * of those renders: behind the boundary its props compare equal and it is skipped, where
 * mounted bare every pin, badge, chip and tick the element holds is drawn again.
 *
 * The cursor itself is no reason for the element to render. It is held in a store, and the
 * parts that draw it subscribe for themselves (`ItineraryProfileCursor.tsx`).
 *
 * The boundary is the element's and not the part's. `ItineraryProfile.Waypoints` and its
 * siblings stay the plain function components a caller composing a layout of its own is handed.
 *
 * Each boundary mounts its part by name, where `memo(Part)` would alias it: the scope a module's
 * `strings` prop reaches is read off the parts it mounts (`apiShape.test.tsx`), and an alias is
 * a mount that reading cannot follow.
 *
 * A boundary holds only for props that keep their identity, which is what every hoisted
 * constant above and every `useMemo` and `useCallback` below is for. The options, the colouring
 * and the chain a caller hands are held by their members (`../hooks/heldOptions.ts`), so a host
 * that writes them inline at every render costs a scrub nothing.
 */
const MemoizedAmenities = memo(function MemoizedAmenities(
  props: ComponentProps<typeof ItineraryProfileAmenities>,
) {
  return <ItineraryProfileAmenities {...props} />;
});

const MemoizedCutoffs = memo(function MemoizedCutoffs(
  props: ComponentProps<typeof ItineraryProfileCutoffs>,
) {
  return <ItineraryProfileCutoffs {...props} />;
});

const MemoizedDropLines = memo(function MemoizedDropLines(
  props: ComponentProps<typeof ItineraryProfileDropLines>,
) {
  return <ItineraryProfileDropLines {...props} />;
});

const MemoizedNavigator = memo(function MemoizedNavigator(
  props: ComponentProps<typeof ItineraryProfileNavigator>,
) {
  return <ItineraryProfileNavigator {...props} />;
});

const MemoizedSections = memo(function MemoizedSections(
  props: ComponentProps<typeof ItineraryProfileSections>,
) {
  return <ItineraryProfileSections {...props} />;
});

const MemoizedWaypoints = memo(function MemoizedWaypoints(
  props: ComponentProps<typeof ItineraryProfileWaypoints>,
) {
  return <ItineraryProfileWaypoints {...props} />;
});

const MemoizedXAxis = memo(function MemoizedXAxis(
  props: ComponentProps<typeof ItineraryProfileXAxis>,
) {
  return <ItineraryProfileXAxis {...props} />;
});

/**
 * Colour computed from the itinerary's own steepness.
 *
 * The one classification an element can derive, because slope is a property of the geometry
 * rather than of a taxonomy. Everything else a stretch might be called is the caller's.
 */
export interface ProfileSlopeColoring {
  readonly mode: "slope";
  /**
   * The ramp, low to high.
   *
   * @default `SLOPE_COLOR_STOPS` of `@mountaya/elements/profile`.
   */
  readonly stops?: readonly SlopeColorStop[] | undefined;
}

/**
 * Colour and label handed back per stretch by the caller.
 *
 * How "Technicality", surface, way type or avalanche exposure is expressed without the maths
 * entry point learning a taxonomy: the caller states from, to, a colour and a word, and the
 * element paints it and reads it out. The word is what the hover card's dot says.
 */
export interface ProfileClassifierColoring {
  readonly mode: "classify";
  readonly classes: readonly ProfileClass[];
}

/**
 * How the curve is coloured.
 *
 * One prop for the three shapes rather than a prop for each: a second beside it would make
 * "which of the two wins" a question the element has to answer and a reader has to remember.
 */
export type ProfileColoring =
  | readonly CurveColor[]
  | ProfileSlopeColoring
  | ProfileClassifierColoring;

/**
 * Whether a colouring is the list form, stretches the caller coloured themselves.
 *
 * A guard of its own because `Array.isArray` narrows a readonly list to `any[]` and leaves the
 * list in the other branch, so neither side of a bare test reads as one of the three shapes.
 */
const isCurveColorList = (coloring: ProfileColoring): coloring is readonly CurveColor[] =>
  Array.isArray(coloring);

/** The sections these words come from: this module's own, and the parts it mounts. */
const SECTIONS = ["amenities", "profile"] as const;

/** An override of the words {@link ItineraryProfile} renders. */
export type ItineraryProfileStrings = ScopedElementStrings<(typeof SECTIONS)[number]>;

/**
 * The props of {@link ItineraryProfile}.
 *
 * The data arrives through `itineraryId`, or through `segments` for a caller already holding the
 * chain. The curve and the stat strip always draw; every other part takes `boolean | Options` and
 * is off until asked for, except `amenities`, which the data switches on.
 */
export interface ItineraryProfileProps {
  /**
   * An itinerary to draw, resolved through the client on the provider.
   *
   * One prop instead of a fetch, a state variable and three mappings: the response carries the
   * geometry, the server's own figures and the itinerary's waypoints in a single round trip, so all
   * three arrive together. Two elements given the same id share one request.
   *
   * **Nothing here fetches.** The element hands the provider's client to `fetchItinerary`, which
   * calls a method on it: one credential, one retry policy, one error taxonomy.
   *
   * An id with no client on the provider renders the empty state and reports through `onError`,
   * rather than throwing during render.
   */
  readonly itineraryId?: string | undefined;
  /** Reads the itinerary's published snapshot rather than its draft. */
  readonly surface?: "published" | undefined;
  /**
   * Units, slope notation and the locale to format in.
   *
   * @default `defaultUnits`, written in the provider's `locale`.
   */
  readonly units?: UnitFormatOptions | undefined;
  /**
   * The plot's height in CSS pixels.
   *
   * A number rather than a CSS length, because the value also has to be a length the marks layer
   * can share: accepting `40vh` would mean measuring the element to place a pin, which is the one
   * thing this element never does.
   *
   * @default 120
   */
  readonly height?: number | undefined;
  /**
   * Which figures the strip carries, in the order given. `[]` drops the strip.
   *
   * @default {@link DEFAULT_PROFILE_STATS}
   */
  readonly stats?: readonly ProfileStatKey[] | undefined;
  /**
   * Draws the curve itself in more than one colour.
   *
   * Three shapes, one pipeline. A list of coloured stretches paints them as given: an itinerary
   * assembled from parts reads as those parts when the line carries their colours. `{ mode: "slope"
   * }` computes the stretches from the itinerary's own steepness. `{ mode: "classify" }` takes
   * stretches a caller has named, and the name is what the hover card reads.
   *
   * Distinct from `ItineraryProfile.Bands`, which paints a strip *beneath* the chart. This is the
   * curve, and the area fill under it, which carries the same gradient.
   *
   * @default One colour along the whole curve.
   */
  readonly curveColors?: ProfileColoring | undefined;
  /**
   * The itinerary's authored legs, which the section chips state.
   *
   * **Places mark the itinerary; segments divide it.** The itinerary's waypoints put pins on the
   * curve and names under the axis; its segments decide where one leg ends and the next begins, and
   * what each chip says about it. They are different lists doing different jobs, and one resolved
   * itinerary supplies both.
   *
   * The chips read the SAME array `<ItinerarySegmentTable>` renders its rows from, which is why the
   * derivation lives in `@mountaya/elements/profile` rather than in either element.
   *
   * Resolved from the itinerary, and stated here only by a caller already holding the chain (an
   * editor whose geometry changes as it is drawn, or a chain assembled from directions). **A stated
   * chain is also the curve**: the line is walked from these legs, in this order, so the chips can
   * never describe a line they did not come from. Beside `itineraryId`, it is the one way data
   * reaches the element, and `<ItinerarySegmentTable>` takes it too.
   *
   * A new array of the same legs, in the same order, is the same chain: the element walks it again
   * only when a leg object changes.
   *
   * @default The resolved itinerary's chain.
   */
  readonly segments?: readonly ItinerarySegmentInput[] | undefined;
  /**
   * Marks of your own, drawn on the curve.
   *
   * The itinerary's own waypoints cover the common case (a pin at a place) and stay thin on
   * purpose. An application whose marks carry more than that (a drop line to the baseline, a hover
   * state, a hit target wider than the glyph, a tooltip) renders them here instead, and positions
   * each one with `useProfilePlot`, which answers with the same scale the curve is drawn against.
   *
   * Children are placed in the same layer as the built-in pins and the cursor dot. That layer is
   * pointer-transparent; opt individual children back in.
   */
  readonly children?: ReactNode;
  /**
   * Takes over what a hover does.
   *
   * Left unset, and with a map in context, the profile drives the map itself: it pins a marker at
   * the hovered coordinate and moves it as the cursor sweeps. Set, that is suppressed entirely and
   * the element becomes presentational: the handler receives the hovered point, or `null` on leave,
   * and decides. The assembled studio routes the cursor through its tool bus this way while
   * rendering this exact component.
   *
   * A cursor that goes with no pointer leaving reports `null` as well, once: the profile is
   * disabled under it, draws another itinerary (a new `itineraryId`, a new `surface`, or another
   * chain stated under the same one), or is unmounted.
   */
  readonly onHover?: ((point: ElevationPoint | null) => void) | undefined;
  /** Called with a waypoint's id when its pin is pressed. Unset leaves the pins inert. */
  readonly onWaypointClick?: ((id: string) => void) | undefined;
  /**
   * Called with a leg's id when its chip under the chart is pressed (`sections`). Unset leaves
   * the chips as text, and a disabled profile presses none.
   *
   * The id the leg was given, which for a collapsed group is the group's synthetic id rather than
   * any one member's: the chip stands for the run, so pressing it means the run, as pressing the
   * same leg's row of `<ItinerarySegmentTable>` does. A press writes nothing to the map: what it
   * does is the handler's.
   */
  readonly onSegmentClick?: ((id: string) => void) | undefined;
  /**
   * The services each place offers, stacked above its pin.
   *
   * On by default, unlike every other opt-in part of this element, and the data is the switch: the
   * layer renders nothing at all for an itinerary whose waypoints declare no amenities. Pass
   * `false` to suppress it on an itinerary that does, or an object to cap the stack.
   *
   * @default true
   */
  readonly amenities?: boolean | ItineraryProfileAmenitiesOptions | undefined;
  /**
   * Writes a published cut-off's instant, an ISO 8601 string, as the time above a dashed
   * vertical at its place.
   *
   * The cut-offs are drawn exactly when it is given: an instant needs a locale and a time zone,
   * which are the application's. A hut-to-hut itinerary publishes none and draws nothing either
   * way. `<ItineraryWaypointTable>` and `<WaypointCard>` take the same function.
   *
   * A new function is a new way of printing, and redraws the cut-offs: hold it stable.
   *
   * @example
   * ```tsx
   * const cutoffTime = new Intl.DateTimeFormat("fr", {
   *   timeStyle: "short",
   *   timeZone: "Europe/Paris",
   * });
   * const formatCutoffAt = (instant: Date): string => cutoffTime.format(instant);
   *
   * <ItineraryProfile formatCutoffAt={formatCutoffAt} itineraryId="itin_abc" />;
   * ```
   */
  readonly formatCutoffAt?: ((instant: Date) => string) | undefined;
  /**
   * Which scales the chart draws.
   *
   * `true` is the elevation scale alone. The distance scale takes a row of its own under the chart,
   * so it is asked for by name: `axis={{ x: true, y: true }}`.
   *
   * The elevation scale is off by default, because the stat strip already states the itinerary's
   * lowest and highest point and two places for one number is one too many. An application that
   * drops the strip turns it on, and gives up the width the labels need.
   *
   * @default false
   */
  readonly axis?: boolean | ProfileAxes | undefined;
  /**
   * A chip per section, stating what each leg between two dividing waypoints measures.
   *
   * Reads the same array an `<ItinerarySegmentTable>` renders its rows from, so a leg stated under
   * the chart and the same leg stated in a table beside it cannot disagree. Renders nothing when no
   * waypoint divides the itinerary.
   *
   * @default false
   */
  readonly sections?: boolean | ItineraryProfileSectionsOptions | undefined;
  /**
   * A card at the cursor, stating what it is standing on.
   *
   * Turning it on makes the stat strip stop following the cursor and state the itinerary's own
   * figures instead: the card owns *what is under my finger*, the strip owns *what the itinerary
   * is*, and one number in two places is one place too many.
   *
   * @default false
   */
  readonly tooltip?: boolean | ItineraryProfileTooltipOptions | undefined;
  /**
   * A strip below the chart showing the whole itinerary, with the drawn window marked on it.
   *
   * Dragging either handle zooms the curve. The window is `range`; this is the control for it, and
   * a caller who wants their own control leaves this off and drives `range` directly.
   *
   * @default false
   */
  readonly navigator?: boolean | ItineraryProfileNavigatorOptions | undefined;
  /**
   * The stretch of itinerary the chart is drawn over, in meters.
   *
   * Omit for an uncontrolled window the element moves itself. `null` is a controlled whole
   * itinerary: the value a controlled caller writes to zoom out without knowing the itinerary's
   * length.
   */
  readonly range?: ProfileRange | null | undefined;
  /**
   * Where an uncontrolled window starts.
   *
   * Read once for each itinerary: a new `itineraryId` or `surface` is a new profile, and its
   * window starts over from here. A chain stated through `segments` is one profile for as long
   * as it is stated, whatever id comes with it, so its window stands until the element is
   * given another `key`.
   *
   * @default The whole itinerary.
   */
  readonly defaultRange?: ProfileRange | undefined;
  /**
   * The window, reported whole after every change a reader makes to it. Additive: it does not
   * suppress the drag.
   *
   * A new itinerary starts over from `defaultRange` and reports nothing, as an uncontrolled
   * value under a new key does. A caller that mirrors the window controls `range`.
   */
  readonly onRangeChange?: ((next: ProfileRange) => void) | undefined;
  /** Reports a failure resolving `itineraryId`. Additive; the element renders its empty state. */
  readonly onError?: ((error: Error) => void) | undefined;
  /**
   * What the elevation scale is measured from.
   *
   * `"route"` anchors on the route's own lowest point, because the shape of the climb is what a
   * profile is read for: a ridge traverse between 2,400 m and 2,600 m is a ridge, not a flat line
   * four fifths of the way up an empty frame.
   *
   * `"sea-level"` anchors at zero instead. The curve then sits at its true height in the frame, so
   * two itineraries drawn side by side are comparable, at the cost of flattening every itinerary
   * that does not start near the sea.
   *
   * `"window"` anchors on whatever the drawn window contains, so zooming into a section rescales to
   * that section's own climb rather than keeping it a fifth of the frame tall.
   *
   * @default "route"
   */
  readonly anchor?: "route" | "sea-level" | "window" | undefined;
  /**
   * The leg to light on the curve, by id.
   *
   * Takes over the map-to-chart half. With a map in context the chart already listens for the leg
   * under the map's own cursor and tints its stretch; state an id here and the element stops
   * listening and tints yours instead, the same controlled/uncontrolled pair `range` draws. Matches
   * a leg's own id or, on a collapsed group, any of its members'.
   *
   * `null` states "nothing", which is not the same as leaving it out: one is a caller saying the
   * cursor is off the route, the other is a caller not answering the question at all.
   */
  readonly highlighted?: string | null | undefined;
  /**
   * Colour of the lit stretch on the MAP.
   *
   * @default The map's own emphasis colour.
   */
  readonly emphasisColor?: string | undefined;
  /**
   * Renders the profile non-interactive.
   *
   * No cursor, no scrub, no map marker, no lit leg, no drag, and no pin or chip pressed. The curve,
   * the strip and the bands still draw and still read: a disabled profile is a picture, not a
   * blank. A scrub a child asks for through `useProfilePlot().scrubTo` is not taken either, and
   * `onHover` hears `null` for the cursor a disable clears.
   *
   * @default false
   */
  readonly disabled?: boolean | undefined;
  /**
   * The id the MAP's cursor marker is pinned under.
   *
   * A map marker, not a waypoint: this is the pin MapLibre draws where the cursor is, and it is the
   * one place in this element where "marker" means the renderer's own object.
   *
   * @default {@link PROFILE_CURSOR_MARKER_ID}
   */
  readonly markerId?: string | undefined;
  /**
   * Colour of the map's cursor marker.
   *
   * @default The map's own.
   */
  readonly markerColor?: string | undefined;
  readonly className?: string | undefined;
  /**
   * Overrides the words this element renders, for this element only.
   *
   * Folded onto whatever the provider resolved, so an override naming one key leaves the rest
   * of the section alone. Scoped to the sections this element reads: a key it never renders is a
   * type error rather than a silent no-op.
   */
  readonly strings?: ItineraryProfileStrings | undefined;
  readonly style?: ElementStyle | undefined;
}

/** Normalizes the `boolean | Options` shape every opt-in part of this element takes. */
const optionsOf = <T,>(value: boolean | T | undefined, whenTrue: T): T | null => {
  if (value === undefined || value === false) {
    return null;
  }

  return value === true ? whenTrue : value;
};

/**
 * The same shape for the part whose DATA is the switch rather than the prop: the amenities.
 *
 * `undefined` means on, not off. The amenities render nothing for an itinerary that carries
 * none, so defaulting them off would hide a feature behind a prop nobody knows to pass while
 * defaulting them on changes what nobody sees until the data carries them.
 */
const optionsOnByDefault = <T,>(value: boolean | T | undefined, whenTrue: T): T | null => {
  if (value === false) {
    return null;
  }

  return value === undefined || value === true ? whenTrue : value;
};

/**
 * useProfileParts reads the `boolean | Options` props into the options each opt-in part is
 * drawn with, `null` for a part that is off.
 */
const useProfileParts = (props: ItineraryProfileProps) => {
  // Each held by its members, so an object a host writes inline at every render is the object
  // of the render before, and the part drawn from it is skipped.
  const amenities = useHeldOptions(props.amenities);
  const axis = useHeldOptions(props.axis ?? false);
  const navigator = useHeldOptions(props.navigator);
  const sections = useHeldOptions(props.sections);
  const tooltip = useHeldOptions(props.tooltip);

  const axes: ProfileAxes = useMemo(
    // `true` is the elevation scale alone: the distance scale takes a row of its own, so it is
    // asked for by name.
    () => (typeof axis === "boolean" ? { x: false, y: axis } : axis),
    [axis],
  );

  return {
    amenities: optionsOnByDefault<ItineraryProfileAmenitiesOptions>(amenities, defaultPartOptions),
    axes,
    navigator: optionsOf<ItineraryProfileNavigatorOptions>(navigator, defaultPartOptions),
    sections: optionsOf<ItineraryProfileSectionsOptions>(sections, defaultPartOptions),
    tooltip: optionsOf<ItineraryProfileTooltipOptions>(tooltip, defaultPartOptions),
    xAxis: optionsOf<ItineraryProfileXAxisOptions>(axes.x, defaultPartOptions),
  };
};

/**
 * useProfileCurve resolves what the element draws that no cursor moves: the itinerary, its
 * series, the window drawn, the scale, and everything placed on the curve.
 */
const useProfileCurve = (
  {
    anchor = "route",
    defaultRange,
    itineraryId,
    onError,
    onRangeChange,
    surface,
    ...props
  }: ItineraryProfileProps,
  axes: ProfileAxes,
) => {
  const resource = useItineraryResource({ itineraryId, onError, surface });
  // A new array of the same legs is the same chain, and a window written inline is the same
  // window: neither walks the chain again.
  const segments = useHeldList(props.segments);
  const range = useHeldOptions(props.range);

  // The itinerary's own chain, unless the caller stated theirs. The chips are the SAME rows
  // `<ItinerarySegmentTable>` draws, off the same function, so a leg stated under the chart and the
  // same leg stated in a table beside it cannot disagree.
  const chain = segments ?? resource.segments ?? NO_SEGMENTS;

  // The chain IS the curve, so both come from whichever array won above. A caller holding its own
  // legs (an editor whose geometry changes as it is drawn) draws its own line, never its own chips
  // over a line it did not state, where two inputs would let the two disagree. A chain carrying no
  // geometry falls back to the resolved itinerary's.
  const stated = useMemo(() => chainGeometry(chain), [chain]);
  const input = stated ?? resource.geojson;
  const { domain: routeDomain, series } = useElevationSeries(input);

  const { range: window, setRange } = useProfileRange({
    defaultRange,
    onRangeChange,
    range,
    totalDistance: series.totalDistance,
  });
  const zoomed = window.from > 0 || window.to < series.totalDistance;

  // The route's own domain stands for the whole itinerary, read once with the series, so a scale
  // anchored on the route, or on a window that is no zoom, keeps the object every part memoized on.
  const domain = useMemo(
    () =>
      anchor === "route" || (anchor === "window" && !zoomed)
        ? routeDomain
        : anchoredDomain(series, anchor, window),
    [anchor, routeDomain, series, window, zoomed],
  );

  // The gridline values, low to high: the frame's floor, its middle and its ceiling. Each states
  // one of the frame's own bounds, so two readers on different units read one curve.
  const ticks = useMemo(
    () => (axes.y === true ? domainTicks(domain) : EMPTY_TICKS),
    [axes.y, domain],
  );

  const cumulative = useMemo(() => cumulativeElevation(series.points), [series]);

  const characteristics = useMemo(
    () => resolveCharacteristics(profileTotals(series), resource.characteristics ?? undefined),
    [resource.characteristics, series],
  );

  // The itinerary's own waypoints. There is no caller-supplied alternative: an id resolves the
  // geometry, the figures, the chain and the places in one round trip, so a second way in would
  // only be a second thing to disagree with.
  const places = resource.waypoints ?? NO_WAYPOINTS;

  const placed = useMemo(
    () => placeOnCurve({ domain, geojson: input, range: window, series, waypoints: places }),
    [domain, input, places, series, window],
  );

  const rows = useMemo(
    () => itinerarySegmentRows(series, cumulative, chain),
    [chain, cumulative, series],
  );

  return {
    characteristics,
    cumulative,
    domain,
    placed,
    resolving: resource.resolving,
    routeDomain,
    rows,
    series,
    setRange,
    ticks,
    window,
  };
};

/** What {@link useProfileCurve} answers, for the parts of the element it is handed to. */
type ProfileCurveModel = ReturnType<typeof useProfileCurve>;

/**
 * useProfilePaint resolves what the curve is painted in, whichever of the three shapes
 * `curveColors` was given in, and the stretches the hover card reads its word from.
 */
const useProfilePaint = (
  curveColors: ProfileColoring,
  points: readonly ElevationPoint[],
  slopeWords: Readonly<Record<string, string>>,
) => {
  // The stretches a mode names. The list form names none: its stretches carry a colour and no
  // word.
  const classes = useMemo<readonly ProfileClass[]>(() => {
    if (isCurveColorList(curveColors)) {
      return NO_CLASSES;
    }

    if (curveColors.mode === "classify") {
      return curveColors.classes;
    }

    // The computed stretches carry a KEY, because the maths entry point ships no strings
    // runtime and must not grow one. The word is resolved here, where the contract is, as the
    // table's own entry: a caller's stop may carry any key, an inherited name included.
    return slopeColors(points, curveColors.stops).map((span) => ({
      ...span,
      label: Object.hasOwn(slopeWords, span.label)
        ? (slopeWords[span.label] ?? span.label)
        : span.label,
    }));
  }, [curveColors, points, slopeWords]);

  // What the curve is painted in. A mode paints its own stretches, however few: one that names
  // none draws the uncoloured curve, as an empty list does.
  const painted: readonly CurveColor[] = isCurveColorList(curveColors) ? curveColors : classes;

  return { classes, painted };
};

/** What {@link useProfileScrub} reads to move the cursor and to place a caller's marks. */
interface ProfileScrubInput {
  readonly disabled: boolean;
  readonly domain: ElevationDomain;
  readonly onHover: ItineraryProfileProps["onHover"];
  readonly series: ElevationSeries;
  readonly window: ProfileRange;
}

/**
 * useProfileScrub holds the element's cursor and the two ways it is moved: `onScrub`, which the
 * chart reports a sample through, and the plot a caller's own marks are placed and scrubbed by.
 */
const useProfileScrub = ({ disabled, domain, onHover, series, window }: ProfileScrubInput) => {
  const [cursor] = useState(createProfileCursorStore);

  // The handler is read when a scrub reports, not captured when `onScrub` is built. A host that
  // keeps the hovered point in state of its own renders at every sample, and one written inline
  // is a new function at each of those renders.
  const latestOnHover = useLatestRef(onHover);
  // Read when a scrub arrives, for the same reason: a disable that rebuilt `onScrub` would
  // redraw the grid's columns and a caller's marks.
  const latestDisabled = useLatestRef(disabled);

  // Held across a scrub and rebuilt when the series moves. The chart's hit grid is memoized on
  // it, and so is the plot below: redeclared each render it would hand both a new identity at
  // every render of the element, and the grid's columns and a caller's marks would all be drawn
  // again.
  const onScrub = useCallback(
    (index: number | null) => {
      // A disabled element takes no scrub. The chart reports none, and a caller's own mark,
      // which the element cannot make inert, still calls `scrubTo`.
      if (latestDisabled.current) {
        return;
      }

      const standing = cursor.set(series.points, index);
      latestOnHover.current?.(standing?.point ?? null);
    },
    [cursor, latestDisabled, latestOnHover, series.points],
  );

  // Two ways a cursor goes with no pointer leaving the chart. A disabled element draws none,
  // and its readers are handed no store for as long as it is disabled. A cursor set on another
  // itinerary's series reads as none to every part that draws it. Either is cleared here, so
  // it does not come back with the scrub, and reported: no leave tells a host, and one that
  // took the hover over would keep the point it was last told.
  useEffect(() => {
    const standing = cursor.get();

    if (standing !== null && (disabled || standing.points !== series.points)) {
      cursor.set(series.points, null);
      latestOnHover.current?.(null);
    }
  }, [cursor, disabled, latestOnHover, series.points]);

  // A third way: the surface itself goes. A new `itineraryId` or `surface` mounts another
  // surface with a cursor of its own, and an unmount ends this one, so the effect above never
  // runs for the cursor that stood. The surface that goes reports it.
  useEffect(
    () => () => {
      if (cursor.get() !== null) {
        latestOnHover.current?.(null);
      }
    },
    [cursor, latestOnHover],
  );

  // Rebuilt when the geometry or the window moves, not on every hover: a child's marks are
  // placed from this, and a fresh identity each scrub would re-render all of them on every
  // pointermove.
  const plot = useMemo<ProfilePlot>(
    () => ({
      curveAt: (distance) => {
        const elevation = elevationAt(series.points, distance);

        return elevation === null
          ? null
          : {
              // The requested distance horizontally, the curve's own height there vertically:
              // the pairing `placeOnCurve` sets the built-in pins by, so a child's mark and a
              // waypoint's pin at one distance stand at one height.
              x: profileX(distance, series.totalDistance, window),
              y: profileY(elevation, domain),
            };
      },
      range: window,
      scrubTo: (distance) => {
        // Resolved to an index rather than carried as a distance, because the cursor is a point ON
        // the curve: a mark between two samples reads as the nearer of them, exactly as a scrub
        // there would.
        const found = distance === null ? -1 : nearestPointIndexAt(series.points, distance);

        onScrub(found === -1 ? null : found);
      },
      totalDistance: series.totalDistance,
      x: (distance) => profileX(distance, series.totalDistance, window),
      y: (elevation) => profileY(elevation, domain),
    }),
    [domain, onScrub, series, window],
  );

  return { cursor: disabled ? null : cursor, onScrub, plot };
};

interface ProfilePlotBoxProps {
  /** The chart's accessible name. */
  readonly chartLabel: string;
  readonly children: ReactNode;
  readonly classes: readonly ProfileClass[];
  readonly cursor: ProfileCursorStore | null;
  readonly curve: ProfileCurveModel;
  readonly disabled: boolean;
  /** The leg the map says its cursor is on, or `null`. */
  readonly litRow: ItinerarySegmentRow | null;
  readonly onScrub: (index: number | null) => void;
  readonly formatCutoffAt: ItineraryProfileProps["formatCutoffAt"];
  readonly onWaypointClick: ItineraryProfileProps["onWaypointClick"];
  readonly painted: readonly CurveColor[];
  readonly parts: ReturnType<typeof useProfileParts>;
  readonly plot: ProfilePlot;
  readonly units: UnitFormatOptions;
}

/** The plot: the elevation scale beside the curve, the chart, and every mark drawn over it. */
const ProfilePlotBox = ({
  chartLabel,
  children,
  classes,
  cursor,
  curve,
  disabled,
  formatCutoffAt,
  litRow,
  onScrub,
  onWaypointClick,
  painted,
  parts,
  plot,
  units,
}: ProfilePlotBoxProps) => {
  const { cumulative, domain, placed, series, ticks, window } = curve;

  return (
    // Left to right whatever the page's direction: the curve and its hit grid are drawn left to
    // right, so every mark placed from the inline start reads the same start. Each name inside
    // keeps its own direction (`dir="auto"`).
    <div
      className="mtya-profile-plot"
      dir="ltr"
      onPointerLeave={disabled ? undefined : () => onScrub(null)}
    >
      {ticks.length === 0 ? null : (
        // The scale's labels sit OUTSIDE the drawing box and take width from it, so the curve
        // starts where the labels end, which lets a caller lay something else out against the same
        // gutter and have it line up with the curve.
        //
        // aria-hidden because the numbers are already spoken twice: the stat strip states the
        // range, and the chart's own `aria-valuetext` states what the cursor is over. A third
        // reading of the same axis is noise in a screen reader, not information.
        <div aria-hidden="true" className="mtya-profile-axis">
          {ticks.map((tick) => (
            <span
              className="mtya-profile-axis-tick"
              key={tick}
              style={{ insetBlockStart: `${profileY(tick, domain)}%` }}
            >
              {formatElevation(tick, units)}
            </span>
          ))}
        </div>
      )}
      <div className="mtya-profile-canvas-box">
        {ticks.length === 0 ? null : (
          // DOM rather than SVG, because the drawing space is stretched into the caller's
          // box: a dashed line declared in there comes out with dashes as long as the
          // element is wide. Positioned from the same `profileY` the curve is, so a
          // gridline and the label beside it cannot drift apart.
          <div aria-hidden="true" className="mtya-profile-grid">
            {ticks.map((tick) => (
              <span key={tick} style={{ insetBlockStart: `${profileY(tick, domain)}%` }} />
            ))}
          </div>
        )}
        <ItineraryProfileCursorChart
          classes={classes}
          cumulative={cumulative}
          cursor={cursor}
          curveColors={painted}
          detailed={parts.tooltip !== null}
          disabled={disabled}
          domain={domain}
          label={chartLabel}
          onScrub={onScrub}
          points={series.points}
          range={window}
          series={series}
          totalDistance={series.totalDistance}
          units={units}
        />
        <div className="mtya-profile-marks">
          {litRow === null ? null : (
            // The stretch the map says its cursor is on. A tint over the plot rather than
            // a chip, because the chips are opt-in and an inbound highlight that only
            // showed up when `sections` happened to be on would look broken by default.
            <span
              aria-hidden="true"
              className="mtya-profile-lit"
              style={{
                insetInlineEnd: `${100 - profileX(litRow.to, series.totalDistance, window)}%`,
                insetInlineStart: `${profileX(litRow.from, series.totalDistance, window)}%`,
              }}
            />
          )}
          {parts.xAxis === null || parts.xAxis.dropLines === false ? null : (
            <MemoizedDropLines dividers={placed.dividers} />
          )}
          <ItineraryProfileCursorMarks
            classes={classes}
            cumulative={cumulative}
            cursor={cursor}
            domain={domain}
            range={window}
            series={series}
            tooltip={parts.tooltip}
            units={units}
          />
          <MemoizedWaypoints
            disabled={disabled}
            onWaypointClick={onWaypointClick}
            waypoints={placed.pins}
          />
          {parts.amenities === null ? null : (
            <MemoizedAmenities max={parts.amenities.max} waypoints={placed.pins} />
          )}
          {formatCutoffAt === undefined ? null : (
            <MemoizedCutoffs cutoffs={placed.cutoffs} formatCutoffAt={formatCutoffAt} />
          )}
          <ProfilePlotProvider value={plot}>{children}</ProfilePlotProvider>
        </div>
      </div>
    </div>
  );
};

interface ProfileRowsBelowProps {
  readonly curve: ProfileCurveModel;
  readonly disabled: boolean;
  /** The press the chips report, one function for as long as a host listens for one. */
  readonly onSegmentClick: ItineraryProfileProps["onSegmentClick"];
  readonly painted: readonly CurveColor[];
  readonly parts: ReturnType<typeof useProfileParts>;
  readonly units: UnitFormatOptions;
}

/** The rows under the plot, each drawn when asked for: the distance axis, the chips, the navigator. */
const ProfileRowsBelow = ({
  curve,
  disabled,
  onSegmentClick,
  painted,
  parts,
  units,
}: ProfileRowsBelowProps) => {
  const { placed, routeDomain, rows, series, setRange, window } = curve;

  return (
    <>
      {parts.xAxis === null ? null : (
        <MemoizedXAxis
          dividers={placed.dividers}
          options={parts.xAxis}
          range={window}
          totalDistance={series.totalDistance}
          units={units}
        />
      )}
      {parts.sections === null ? null : (
        <MemoizedSections
          disabled={disabled}
          onSegmentClick={onSegmentClick}
          range={window}
          rows={rows}
          stats={parts.sections.stats ?? DEFAULT_PROFILE_SECTION_STATS}
          totalDistance={series.totalDistance}
          units={units}
        />
      )}
      {parts.navigator === null ? null : (
        <MemoizedNavigator
          curveColors={parts.navigator.curveColors ?? painted}
          disabled={disabled}
          domain={routeDomain}
          onRangeChange={setRange}
          range={window}
          series={series}
          units={units}
        />
      )}
    </>
  );
};

/** One itinerary's profile. Its state is the window, the cursor and nothing a new id keeps. */
const ItineraryProfileSurface = (props: ItineraryProfileProps) => {
  const {
    height = DEFAULT_HEIGHT,
    onHover,
    onWaypointClick,
    onSegmentClick,
    children,
    highlighted,
    emphasisColor,
    disabled = false,
    markerId = PROFILE_CURSOR_MARKER_ID,
    markerColor,
    className,
    strings,
    style,
  } = props;
  const { profile } = useMountayaScopedStrings(SECTIONS, strings);
  const tokens = useMountayaTokens();
  const units = useElementUnits(props.units);
  const stats = useHeldOptions(props.stats ?? DEFAULT_PROFILE_STATS);
  const curveColors = useHeldOptions(props.curveColors ?? NO_CURVE_COLORS);
  const parts = useProfileParts(props);
  const curve = useProfileCurve(props, parts.axes);
  const { rows, series, window } = curve;
  const { classes, painted } = useProfilePaint(curveColors, series.points, profile.slope);
  const { cursor, onScrub, plot } = useProfileScrub({
    disabled,
    domain: curve.domain,
    onHover,
    series,
    window,
  });

  // The one line that implements the on*-suppresses-the-default rule for this element. Note the
  // asymmetry with the controls, which check their override inside a click handler: there the
  // default is a one-shot call, here it is a subscription, so it is suppressed at its input
  // rather than at its edge.
  const driving = !disabled && onHover === undefined;

  // The inbound half. Suppressed by the same flag, and by a caller stating `highlighted`: that
  // prop is controlled, not merely additive. A disabled element lights no leg, a stated one
  // included.
  const controlled = highlighted !== undefined;
  const { segmentId } = useMapFeatureHover(driving && !controlled);
  const lit = disabled ? null : controlled ? highlighted : segmentId;
  const litRow = useMemo(
    () => (lit === null ? null : (rows.find((row) => rowStandsFor(row, lit)) ?? null)),
    [lit, rows],
  );

  // One press for the element's life, reading the caller's handler at each press: the chips sit
  // behind a memo boundary, and a handler a host writes inline is a new function at every render.
  // Whether there is one decides whether a chip is a button, so the chips are handed a new
  // function only when that answer changes.
  const latestOnSegmentClick = useLatestRef(onSegmentClick);
  const pressable = onSegmentClick !== undefined;
  const onChipClick = useMemo(
    () => (pressable ? (id: string) => latestOnSegmentClick.current?.(id) : undefined),
    [latestOnSegmentClick, pressable],
  );

  // The provider's tokens first, then the caller's style, then the two lengths this element
  // derives from its props. That order is the cascade a consumer expects at each step: a
  // per-element `style` beats a tree-wide token, and an explicit `height` prop beats both.
  const navigatorSize = parts.navigator?.height;
  const rootStyle = useMemo<ElementStyle>(
    () => ({
      ...tokens,
      ...style,
      "--mtya-profile-chart-size": `${height}px`,
      ...(navigatorSize === undefined
        ? {}
        : { "--mtya-profile-navigator-size": `${navigatorSize}px` }),
    }),
    [height, navigatorSize, style, tokens],
  );

  // The parts this element MOUNTS (the amenity badges, the axis, the stats) read their own words
  // and know nothing about the prop written here. The scope is how the override reaches them, and
  // it reaches `children` too, so a caller's own composed parts speak the same way. A named
  // <section> rather than a labelled div: the element is a self-contained surface a reader
  // navigating by landmark should be able to reach, and it carries no visible heading of its own. A
  // heading would fight whatever card the host already put it in, so the accessible name is the
  // only place the title appears.
  return (
    <ElementStringsScope sections={SECTIONS} strings={strings}>
      <ElementTokenScope>
        <section
          aria-busy={curve.resolving || undefined}
          aria-label={profile.title}
          className={cx("mtya-profile", className)}
          // Whether the elevation scale reserves a gutter beside the curve, which the three rows
          // BELOW the plot are inset by. The condition is the scale's own render condition, spelled
          // once: `axis.y` is what a caller ASKED for, and a 2D itinerary with it on draws no plot at
          // all. Without this the navigator and the distance scale indent themselves by 68px over a
          // curve that starts at the element's edge.
          data-gutter={series.hasElevation && curve.ticks.length > 0 ? "" : undefined}
          style={rootStyle}
        >
          <ItineraryProfileCursorStats
            characteristics={curve.characteristics}
            // The card owns the cursor when it is on, so the strip goes back to stating the itinerary.
            cursor={parts.tooltip === null ? cursor : null}
            series={series}
            stats={stats}
            units={units}
          />
          <ItineraryProfileCursorOnMap
            cursor={driving ? cursor : null}
            emphasisColor={emphasisColor}
            markerColor={markerColor}
            markerId={markerId}
            rows={rows}
            series={series}
          />
          {series.hasElevation ? (
            <>
              <ProfilePlotBox
                chartLabel={profile.chart}
                classes={classes}
                cursor={cursor}
                curve={curve}
                disabled={disabled}
                formatCutoffAt={props.formatCutoffAt}
                litRow={litRow}
                onScrub={onScrub}
                onWaypointClick={onWaypointClick}
                painted={painted}
                parts={parts}
                plot={plot}
                units={units}
              >
                {children}
              </ProfilePlotBox>
              <ProfileRowsBelow
                curve={curve}
                disabled={disabled}
                onSegmentClick={onChipClick}
                painted={painted}
                parts={parts}
                units={units}
              />
            </>
          ) : (
            <p className="mtya-profile-empty">{profile.empty}</p>
          )}
        </section>
      </ElementTokenScope>
    </ElementStringsScope>
  );
};

/** The key of the surface that draws a chain its caller states, whatever id comes with it. */
const STATED_CHAIN_KEY = "stated";

/**
 * surfaceKey names the profile a set of props asks for: the itinerary the element resolves the
 * chain of, by its id and its surface, or the one chain a caller states.
 *
 * The id is read only where the chain is fetched by it. A caller that states `segments` owns
 * the chain's identity: the id beside it resolves what the chain does not carry, and an id that
 * arrives on a draft saved for the first time names the profile already drawn.
 */
const surfaceKey = ({ itineraryId, segments, surface }: ItineraryProfileProps): string =>
  segments === undefined ? `${surface ?? ""}:${itineraryId ?? ""}` : STATED_CHAIN_KEY;

/**
 * The element's root: one surface per itinerary.
 *
 * Keyed by the itinerary asked for, so a new `itineraryId` or `surface` is a new profile and
 * starts as one: its uncontrolled window is `defaultRange` again, or the whole itinerary, where
 * a window kept in meters of the previous itinerary would draw the next one through a stretch
 * it may not even reach. A chain a caller states through `segments` is one profile for as long
 * as it is stated, so it keeps its window while it is edited in place and when an id arrives on
 * it. See {@link surfaceKey}.
 */
const ItineraryProfileRoot = (props: ItineraryProfileProps) => (
  <ItineraryProfileSurface key={surfaceKey(props)} {...props} />
);

/**
 * ItineraryProfile draws an itinerary's elevation, with or without a map.
 *
 * The element the package is named for. It needs no map, so it renders in a dashboard card, a
 * sidebar, a report or a print view where no canvas exists, and when there *is* a map in context
 * and no `onHover`, it drives it, so the common case is one prop.
 *
 * That one prop is `itineraryId`: one request carries the geometry, the server's own figures, the
 * chain and the waypoints together. Elevation is the third coordinate of a position, so the curve
 * is a projection of what that request already returned: a second source has nothing left to add,
 * and could only disagree with the first.
 *
 * The one channel beside it is `segments`, for a caller who already holds the chain (an editor
 * whose geometry changes as it is drawn, or a chain assembled from directions). A stated chain is
 * also the curve, and it wins over a resolved one, so an element never shows a line from one source
 * and chips from another. `<ItinerarySegmentTable>` takes the same pair for the same reason.
 *
 * **Every part beyond the curve is opt-in.** The distance axis, the section chips, the hover card
 * and the range navigator each render only when asked for, and each takes options rather than a
 * fixed shape, so the surface a licensee ships is the one they chose. The cut-offs draw when
 * `formatCutoffAt` is given.
 *
 * Its parts are published on the element itself (`ItineraryProfile.XAxis`, `.Tooltip`, `.Navigator`
 * and the rest) for a caller composing their own layout out of them.
 *
 * @example
 * ```tsx
 * <ItineraryProfile
 *   axis={{ x: true, y: true }}
 *   curveColors={{ mode: "slope" }}
 *   itineraryId="itin_abc"
 *   navigator
 *   sections
 *   tooltip
 * />;
 * ```
 */
export const ItineraryProfile = Object.assign(ItineraryProfileRoot, {
  Amenities: ItineraryProfileAmenities,
  Cutoffs: ItineraryProfileCutoffs,
  Bands: ItineraryProfileBands,
  Chart: ItineraryProfileChart,
  DropLines: ItineraryProfileDropLines,
  Navigator: ItineraryProfileNavigator,
  Sections: ItineraryProfileSections,
  Stats: ItineraryProfileStats,
  Tooltip: ItineraryProfileTooltip,
  Waypoints: ItineraryProfileWaypoints,
  XAxis: ItineraryProfileXAxis,
});

export type {
  ItineraryProfileNavigatorOptions,
  ItineraryProfileSectionsOptions,
  ItineraryProfileTooltipOptions,
  ItineraryProfileXAxisOptions,
  ProfileAxes,
  ProfileSectionStatKey,
};
