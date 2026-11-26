import { namesPlace } from "./lineWalk.js";
import { wrapLongitudePastRange } from "./longitude.js";

/**
 * DEGREE_DECIMALS is how precisely a point is spelled out for a reader: four decimals
 * is about 11 m, fine enough to recognise a place and coarse enough to stay readable in
 * a narrow panel or a table cell.
 */
const DEGREE_DECIMALS = 4;

/**
 * formatCoordinate renders one signed degree value with its hemisphere suffix, so a
 * reader never has to decode a minus sign into "south" or "west".
 *
 * The hemisphere is chosen after rounding: a value that prints as zero takes the positive
 * suffix, because zero is on neither side and `0.0000°S` names a side.
 */
const formatCoordinate = (value: number, positive: string, negative: string): string => {
  const degrees = Math.abs(value).toFixed(DEGREE_DECIMALS);

  return `${degrees}°${value < 0 && Number(degrees) !== 0 ? negative : positive}`;
};

/**
 * formatLngLat spells one point out as hemisphere-suffixed degrees, latitude first
 * ("45.9000°N 6.1200°E"), so a surface can state exactly which place it holds without a
 * map. It takes the [lng, lat] order every point in this tree is stored in (the GeoJSON
 * order the routing upstreams take) and reads it back latitude-first, which is the order
 * a coordinate is spoken in.
 *
 * This is the one coordinate formatter for coordinates a PERSON reads: an itinerary endpoint
 * stated back in a form, a region's corners in a settings row, the point under a right-click, a
 * captured camera centre. A MACHINE value keeps its own bare decimal spelling on purpose (a
 * copyable "lat, lng" pair), because a suffixed string cannot be pasted back where it came from.
 *
 * A hemisphere is chosen after rounding, so a point a meter south of the equator reads
 * `0.0000°N` and one a meter west of Greenwich `0.0000°E`.
 *
 * It carries no locale. The decimal point and the four hemisphere letters are the same in
 * every language this ships in, and a localized separator would break the one thing a reader
 * does with the result, which is compare it to another one.
 *
 * A longitude is read as an angle. A map panned across the antimeridian keeps counting, so its
 * centre reads 197.5 where the place is 162.5 degrees west, and the point is stated as the
 * meridian it names: `162.5000°W`. A longitude from -180 to 180 is printed as it is written, so
 * the antimeridian reads `180.0000°E` or `180.0000°W` by the side it was written on.
 *
 * @param position The point as `[lng, lat]`, in degrees.
 * @returns The point as a reader reads it, or null for a position that names no place: short of a
 *   coordinate, or with one that is not finite, which has nothing to state.
 */
export const formatLngLat = (position: readonly [number, number]): string | null => {
  if (!namesPlace(position)) {
    return null;
  }

  const [lng, lat] = position;
  // Wrapped only where it is past the range: the wrap's arithmetic costs a value already in it
  // its last digits, and a figure on a rounding boundary would print differently.
  const longitude = wrapLongitudePastRange(lng);

  return `${formatCoordinate(lat, "N", "S")} ${formatCoordinate(longitude, "E", "W")}`;
};
