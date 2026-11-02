import { LATITUDE_LIMIT, wrapLongitudePastRange } from "../../geo/rules/longitude.js";

/**
 * searchFocus is the point a search round is ranked around, as the wire writes one: a camera's
 * centre with its longitude within [-180, 180] and its latitude within [-90, 90].
 *
 * A map that pans across the antimeridian keeps counting, so its centre reads 197.5 for the place
 * the wire writes as -162.5, and the Data API refuses a focus outside the range whatever box is
 * sent beside it. A longitude already in range is answered as it is, so a camera that never
 * crossed the line sends the centre it holds, digit for digit.
 *
 * @param center The camera's centre, `[longitude, latitude]` in degrees.
 * @returns The focus to send, or `undefined` for a centre that names no point (a `NaN` or an
 * infinite coordinate), which a round treats as a camera with nothing to read.
 */
export const searchFocus = (center: readonly [number, number]): [number, number] | undefined => {
  const [longitude, latitude] = center;

  if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    return undefined;
  }

  return [
    wrapLongitudePastRange(longitude),
    Math.min(Math.max(latitude, -LATITUDE_LIMIT), LATITUDE_LIMIT),
  ];
};
