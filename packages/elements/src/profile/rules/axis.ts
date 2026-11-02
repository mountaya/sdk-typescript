/**
 * The profile's distance axis, and placing things on it.
 *
 * `<ItineraryProfile>` walks every line it is handed head-to-tail onto one axis, so a route
 * stored as several segments profiles as one curve. Anything that wants to say something
 * about a place on that route (colour one segment's stretch of the curve, pin a waypoint to
 * it, read out where the cursor is) has to be measured against the axis the element actually
 * built, not against a second walk that agrees with it today.
 *
 * That is the whole reason this module exists rather than each caller measuring its own. A
 * second walk is easy to write (sum `haversineMeters` down a coordinate list), and it agrees
 * with the element until the two disagree about what a route's lines ARE: which segments are
 * included, in which order, and whether a shared vertex is counted once or twice. Every such
 * difference puts each mark a fraction of a percent off the curve it is drawn over, which
 * reads as a rendering bug and is not one. Everything here walks `profileLines`, which is the
 * same function the element walks.
 *
 * It renders nothing and holds no map: it is arithmetic over coordinates, published from
 * `@mountaya/elements/profile`. The rest of the profile maths maps a distance onto the unit space
 * the chart is drawn in; this answers the prior question of which stretch of the axis each part
 * of a route occupies.
 */

import type { Geometry } from "geojson";

import { namesPlace } from "../../geo/rules/lineWalk.js";
import { type ProfileRange, profileLength, profileLines } from "./elevation.js";

/**
 * One part of a route's stretch of the distance axis, in meters from the route's start.
 *
 * A {@link ProfileRange}, the one shape a stretch of the axis has, under the name a caller that
 * places parts on the axis reads it by.
 */
export type ProfileSpan = ProfileRange;

/**
 * carriesElevation answers whether a route has a curve to draw at all.
 *
 * Elevation is the third coordinate of a position, so this is the cheapest honest form of the
 * question: it stops at the first vertex the series would read a sample off, and builds no
 * series to find out. That is a vertex that names a place and states a finite elevation, the
 * rule `buildElevationSeries` reads by, so the answer is the series' own `hasElevation`. A
 * partially 3D route counts: the profile bridges the gap with a straight line, which is a
 * curve, where a fully 2D one has nothing to plot at any distance.
 */
export const carriesElevation = (parts: readonly (readonly Geometry[])[]): boolean =>
  parts.some((part) =>
    part.some((geometry) =>
      profileLines(geometry).some((line) =>
        line.some((position) => namesPlace(position) && Number.isFinite(position[2])),
      ),
    ),
  );

/**
 * profileSpans lays one geometry list per part of a route onto the axis.
 *
 * A part is given as its own list of geometries, the shape `flattenGeometries` produces for a
 * segment, so a part carrying several lines is measured as the sum of them. The jump from one
 * line to the next costs no distance, which is what the profile does with them too: the gap
 * between two lines is not ground anybody covered.
 *
 * Each geometry is measured by {@link profileLength}, the series' own walk, and not by a
 * segment's server-computed `distance`, for two reasons. The boundaries have to agree with the
 * curve exactly, or every colour change lands beside the stretch it describes. And the studio
 * plots an edit in progress through `substituteLiveSegment`, whose geometry is live while its
 * stored distance is not, so the geometry is the only thing that describes what is drawn.
 *
 * A part with no line still gets a span. It is a zero-length one at the running total, so the
 * parts stay index-aligned with what was passed in: a caller zipping colours or labels onto the
 * result must not have them slide by one because a segment happened to hold only a point.
 */
export const profileSpans = (parts: readonly (readonly Geometry[])[]): ProfileSpan[] => {
  const spans: ProfileSpan[] = [];
  let from = 0;

  for (const part of parts) {
    let walked = 0;
    for (const geometry of part) {
      walked += profileLength(geometry);
    }

    spans.push({ from, to: from + walked });
    from += walked;
  }

  return spans;
};
