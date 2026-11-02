/**
 * Placing an itinerary's waypoints, dividers and cut-offs onto the elevation curve.
 *
 * One projection, done once, so the pin layer, the axis labels, the drop lines and the section
 * chips all read the same numbers rather than three of their own. Every input is a value (a
 * series, a domain, a range, a waypoint list), and every output is a position in the chart's
 * 0..100 unit space, which is also a CSS percentage.
 *
 * It is built entirely out of this directory's primitives: `profileX`, `profileY`,
 * `resolveWaypoints`, `elevationAt`, `dividesRoute`. A Vue or Flutter binding drawing its own
 * profile calls exactly this and writes its own markup, which is the test this repository
 * states for where a rule belongs.
 *
 * `PlacedWaypointMark` is declared here, beside the rule that produces it, and not in the
 * component that draws the pins: a `rules/` module that imported its own output type from a
 * `components/` one would depend on the markup. A type checker does not see that dependency;
 * it shows only as a binding that cannot reimplement the markup without also reimplementing the
 * placement.
 */

import {
  type ElevationSeries,
  elevationAt,
  type ProfileInput,
  type ProfileRange,
} from "./elevation.js";
import { type ElevationDomain, profileX, profileY } from "./scale.js";
import {
  dividesRoute,
  type PlacedWaypoint,
  resolveWaypoints,
  type Waypoint,
  type WaypointDetails,
} from "./sections.js";

/**
 * A waypoint resolved to a position in the chart's unit space.
 *
 * The placement is done once, below, so the pin layer, the axis labels and the section chips
 * all read the same projection rather than three of their own. It is declared beside the rule
 * that places it, so the rule does not depend on the component that draws the pins.
 */
export interface PlacedWaypointMark {
  readonly key: string;
  readonly id: string;
  readonly label?: string | undefined;
  readonly glyph?: string | undefined;
  readonly color?: string | undefined;
  readonly x: number;
  readonly y: number;
  /**
   * What the waypoint says about the place it marks, carried through from the itinerary.
   *
   * On the mark rather than looked up by id, because a lookup would need the caller's waypoint
   * array threaded into every renderer that draws one, and because an itinerary that doubles
   * back past a place has two marks for one id, so the id is not a key here.
   */
  readonly details?: WaypointDetails | undefined;
  /**
   * Meters above sea level where the curve sits under this mark, read on the line between the
   * two samples either side of it.
   */
  readonly altitude: number;
  /** Meters from the itinerary's start. */
  readonly distance: number;
}

/** A dividing waypoint resolved to its label position on the distance axis. */
export interface PlacedDivider {
  readonly key: string;
  readonly id: string;
  readonly name: string;
  readonly color?: string | undefined;
  /** Meters from the itinerary's start. */
  readonly distance: number;
  /** Unit-space x, which is also a CSS percentage. */
  readonly x: number;
  /**
   * Where the curve sits at that distance, for the drop line's far end. `null` on a 2D
   * itinerary.
   */
  readonly y: number | null;
}

/**
 * What placing waypoints on the curve reads: the itinerary, its series, the window and the
 * places.
 */
export interface PlaceOnCurveInput {
  /** The same value the element takes, `undefined` included, so a caller passes theirs through. */
  readonly geojson: ProfileInput | null | undefined;
  readonly series: ElevationSeries;
  readonly domain: ElevationDomain;
  readonly range: ProfileRange;
  readonly waypoints: readonly Waypoint[];
}

/**
 * A waypoint that publishes a cut-off, resolved to its mark on the distance axis.
 *
 * The cut-off is carried as the instant the place publishes, unformatted: printing it needs a
 * time zone, which the renderer holds and this module does not.
 */
export interface PlacedCutoff {
  readonly key: string;
  readonly id: string;
  /** The place's name, for the label's accessible description. */
  readonly name?: string | undefined;
  /** Meters from the itinerary's start. */
  readonly distance: number;
  /** Unit-space x, which is also a CSS percentage. */
  readonly x: number;
  /** RFC 3339 instant by which the place must be left, where one is published. */
  readonly cutoffAt?: string | undefined;
}

/** The waypoints placed on the curve, sorted by what each is drawn as. */
export interface PlaceOnCurveValue {
  /** Every waypoint, in itinerary order, whatever it is drawn as. */
  readonly placed: readonly PlacedWaypoint[];
  /** The ones drawn as pins on the curve, already filtered to the window. */
  readonly pins: PlacedWaypointMark[];
  /** The ones that divide the itinerary, already filtered to the window. */
  readonly dividers: PlacedDivider[];
  /**
   * The ones publishing a cut-off, already filtered to the window.
   *
   * Falls out of the same walk rather than being a second pass: a cut-off belongs to a waypoint,
   * and the waypoint has already been projected onto the axis by the time it is read.
   */
  readonly cutoffs: PlacedCutoff[];
}

/**
 * placeOnCurve resolves every waypoint once, and hands each renderer the slice it draws.
 *
 * One projection, three readers: the pin layer, the axis labels and the drop lines. Not
 * tidiness: `resolveWaypoints` walks the geometry, and calling it once per renderer would
 * walk a recorded track three times on every geometry change.
 *
 * **Anything outside the window is filtered out rather than clipped.** Pins and axis labels are
 * focusable or semantic: `overflow: hidden` would leave an off-screen `<button>` in the tab
 * order, and it would clip the two pins at the very ends of the itinerary, which sit half outside
 * the frame by design (`translate(-50%, -100%)`). Clipping is for the curve, which the `<svg>`
 * does for itself.
 */
export const placeOnCurve = ({
  geojson,
  series,
  domain,
  range,
  waypoints,
}: PlaceOnCurveInput): PlaceOnCurveValue => {
  const placed = resolveWaypoints(geojson, waypoints);
  const pins: PlacedWaypointMark[] = [];
  const dividers: PlacedDivider[] = [];
  const cutoffs: PlacedCutoff[] = [];

  for (const entry of placed) {
    const { distance, key, waypoint } = entry;
    if (distance < range.from || distance > range.to) {
      continue;
    }

    const x = profileX(distance, series.totalDistance, range);
    // Where the curve is under the mark: on the line the chart draws between two samples, so
    // the pin stands on the stroke and not at the height of whichever sample is nearer.
    const altitude = elevationAt(series.points, distance);

    if (waypoint.pin !== false && altitude !== null) {
      // A waypoint with no sample under it has no height to sit at, so it is left off rather
      // than pinned to the floor of a chart it is not actually on.
      pins.push({
        altitude,
        color: waypoint.color,
        details: waypoint.details,
        distance,
        glyph: waypoint.glyph,
        id: waypoint.id,
        key,
        label: waypoint.name,
        x,
        y: profileY(altitude, domain),
      });
    }

    if (dividesRoute(waypoint)) {
      dividers.push({
        color: waypoint.color,
        distance,
        id: waypoint.id,
        key,
        name: waypoint.name ?? "",
        x,
        y: altitude === null ? null : profileY(altitude, domain),
      });
    }

    // A cut-off does NOT require a sample under it, unlike a pin. The mark is a vertical on the
    // distance axis and a label above the frame (neither needs a height), so a cut-off on a 2D
    // itinerary still draws, where its pin would not.
    const timing = waypoint.details?.timing;
    if (timing?.cutoffAt !== undefined) {
      cutoffs.push({
        cutoffAt: timing.cutoffAt,
        distance,
        id: waypoint.id,
        key,
        ...(waypoint.name === undefined ? {} : { name: waypoint.name }),
        x,
      });
    }
  }

  return { cutoffs, dividers, pins, placed };
};
