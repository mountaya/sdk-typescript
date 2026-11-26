import type { Position } from "geojson";

/** PlacedPosition is a position {@link namesPlace} accepts: a longitude and a latitude first. */
export type PlacedPosition = [number, number, ...number[]];

/**
 * namesPlace reports whether a position names a place: it states a longitude and a latitude,
 * and both are finite numbers.
 *
 * The one statement of the rule every walk of a line reads. A vertex that names no place is a
 * hole in the array, a position written short, or one whose longitude or latitude is `NaN` or
 * infinite. It is measured from nothing and to nothing: a distance summed through it is `NaN`
 * from there to the end of the itinerary. The elevation is no part of the place, so a vertex
 * with none still names one.
 *
 * @param position The vertex as it is written, or `undefined` for a hole in the array.
 */
export const namesPlace = (position: Readonly<Position> | undefined): position is PlacedPosition =>
  position !== undefined && Number.isFinite(position[0]) && Number.isFinite(position[1]);

/**
 * LineVisitor is what {@link walkLine} calls at each entry of a line, in order.
 *
 * `distance` is where the entry stands, in the unit the walk measures in. `vertex` is the
 * position, or `null` for an entry that names no place, which stands at the distance of the
 * last one that did. `index` is the entry's own place in the line, so a caller that addresses
 * vertices by index reads the same index whether or not an entry before it names a place.
 */
type LineVisitor = (distance: number, vertex: Position | null, index: number) => void;

/**
 * walkLine walks one line from `start` and answers the distance at its last vertex.
 *
 * The one statement of how a line's length is summed along a profile: the elevation series,
 * `profileLength` with the spans that read it, and a route's points and bands all read it, and
 * so does `cumulativeMeters`, which measures a flight's route and a followed one. A flight's
 * route holds no vertex to bridge: `itineraryToRouteGeometry` leaves out the vertices
 * {@link namesPlace} refuses before it is measured.
 *
 * Distance accumulates from each vertex that names a place to the next one that does, so a
 * vertex that names none charges nothing and the line is measured across it. Nothing is
 * charged to reach the first vertex: the jump from the line before it is ground nobody covers,
 * which is why `start` is handed in and not measured.
 *
 * @param coordinates The line's vertices, as they are written.
 * @param start The distance the line's first vertex stands at.
 * @param legLength Measures one leg, from a vertex to the next. Its unit is the walk's.
 * @param visit Called at every entry of the line, placed or not.
 * @returns The distance at the last vertex, which is `start` for a line with no leg.
 */
export const walkLine = (
  coordinates: readonly Position[],
  start: number,
  legLength: (from: Position, to: Position) => number,
  visit?: LineVisitor,
): number => {
  let distance = start;
  let previous: Position | null = null;

  for (let index = 0; index < coordinates.length; index += 1) {
    const vertex = coordinates[index];
    if (!namesPlace(vertex)) {
      visit?.(distance, null, index);

      continue;
    }

    if (previous !== null) {
      distance += legLength(previous, vertex);
    }

    previous = vertex;
    visit?.(distance, vertex, index);
  }

  return distance;
};
