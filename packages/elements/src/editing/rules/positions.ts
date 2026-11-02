import type { Position } from "geojson";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { LATITUDE_LIMIT } from "../../geo/rules/longitude.js";

/** isFiniteNumber tells a number a map can place a point by from every other value. */
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * readEditPosition holds a position an edit is opened on to what a map can place: a longitude
 * and a latitude, both finite numbers, the latitude between the poles.
 *
 * It is the rule a camera's centre is read by (`readCameraPose`), for the options of an edit: a
 * pinned end of a segment, the first position of a waypoint. An engine reads each through it
 * ahead of everything it builds, so a refusal leaves no layer, no source and no listener on the
 * map. Longitude is not held to a range: a panned map reports a position past the antimeridian,
 * and the renderer wraps it. An ordinate past the second, a stored elevation, is read past.
 *
 * @param position The option as the caller wrote it, or `undefined` or `null` for one left out.
 * @param owner The engine the option was handed to, which the refusal names first.
 * @param member The option's name, as a caller writes it.
 * @param absence How a caller states no position for this option, which the refusal ends on.
 * @returns The position as it was given, and an option left out as it was given.
 * @throws {MountayaElementsError} When the position is not a list whose first two members are
 *   finite numbers, and when its latitude is past a pole. The message names the engine, the
 *   option and the value.
 */
export const readEditPosition = <Given extends Position | null | undefined>(
  position: Given,
  owner: string,
  member: string,
  absence = "leave it out",
): Given => {
  if (position === undefined || position === null) {
    return position;
  }

  // The value is whatever a caller with no type-check wrote where a position belongs.
  const written: unknown = position;
  const ordinates: readonly unknown[] = Array.isArray(written) ? written : [];
  const [longitude, latitude] = ordinates;
  const isPlaced =
    isFiniteNumber(longitude) && isFiniteNumber(latitude) && Math.abs(latitude) <= LATITUDE_LIMIT;

  if (!isPlaced) {
    throw new MountayaElementsError(
      `${owner}: ${member} is ${printValue(written)}; pass [longitude, latitude] as two finite ` +
        `numbers, the latitude from -90 to 90, or ${absence}.`,
    );
  }

  return position;
};

/** hexColor is a colour as an edit takes it: `#` and six or three hexadecimal digits. */
const hexColor = /^#(?:[0-9a-f]{6}|[0-9a-f]{3})$/i;

/**
 * readEditColor holds the colour an edit is drawn in to the one form every engine draws: `#`
 * followed by six hexadecimal digits, either case.
 *
 * It takes the two forms the API stores a colour in, `#rrggbb` and `#rgb`, and writes the second
 * as the first, each digit twice: the drawing libraries take the six-digit form only, and the
 * directions casing is a darker shade computed from its digits. An engine reads the colour
 * through it as it opens and as its style is set.
 *
 * @param color The colour as the caller wrote it.
 * @param owner The engine the colour was handed to, which the refusal names first.
 * @returns The colour as `#rrggbb`: a six-digit colour as it was given, a three-digit one with
 *   each digit written twice.
 * @throws {MountayaElementsError} When the colour is neither `#rrggbb` nor `#rgb`. The message
 *   names the engine, the option and the value.
 */
export const readEditColor = (color: string, owner: string): `#${string}` => {
  // The value is whatever a caller with no type-check wrote where a colour belongs.
  const written: unknown = color;
  if (typeof written !== "string" || !hexColor.test(written)) {
    throw new MountayaElementsError(
      `${owner}: color is ${printValue(written)}; pass a colour as #rrggbb or #rgb, ` +
        "hexadecimal digits.",
    );
  }

  const digits = written.slice(1);

  return digits.length === 3 ? `#${digits.replace(/./g, (digit) => digit + digit)}` : `#${digits}`;
};
