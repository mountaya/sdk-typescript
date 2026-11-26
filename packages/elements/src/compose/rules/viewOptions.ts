/**
 * The numbers a map's view is stated in, read before they reach the renderer.
 *
 * MapLibre takes a camera pose, the options of a fit and a zoom window as they are handed to it.
 * A member stated as `undefined` replaces the default it stands over, a bearing that is no
 * number gives a projection of `NaN` and a blank canvas with nothing thrown, and a centre or a
 * zoom limit it cannot hold is refused with an `Error` of its own that names no option. So each
 * is read here first: a member left out, or stated as `undefined`, is left out of what the
 * renderer receives, and one the renderer cannot hold is refused in words that name the call and
 * the member.
 */

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { LATITUDE_LIMIT } from "../../geo/rules/longitude.js";
import type { CameraConstraints } from "./mapOptions.js";
import type { CameraPose, DrawOptions, FitBoundsOptions } from "./types.js";

/**
 * MAP_ZOOM_FLOOR is the lowest zoom a map's floor may be set to: MapLibre's own, under which its
 * `setMinZoom` throws.
 */
export const MAP_ZOOM_FLOOR = -2;

/**
 * MAP_ZOOM_DEFAULT_CEILING is the zoom ceiling a map is built with when it is given none:
 * MapLibre's own default.
 */
export const MAP_ZOOM_DEFAULT_CEILING = 22;

/** The members of a pose that are one number each, in the order a refusal checks them. */
const POSE_SCALARS = ["zoom", "bearing", "pitch"] as const;

/** isFiniteNumber tells a number MapLibre can place a camera with from every other value. */
const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/**
 * readLngLat reads a position the renderer places something at: two finite numbers, the latitude
 * from -90 to 90. The longitude is not held, since MapLibre wraps one past the antimeridian.
 *
 * MapLibre refuses any other value from inside its `LngLat`, with an `Error` that names no
 * option, often after the call has changed something: a marker's position is read once the
 * marker it replaces is off the map. So it is read here first.
 *
 * @param lngLat The position as the caller wrote it.
 * @param operation The call it was handed to, which a refusal names first.
 * @param member The option it was handed as, which a refusal names next.
 * @param absence What the refusal adds for a member the caller may leave out.
 * @returns The position.
 * @throws {MountayaElementsError} When the position is not two finite numbers with a latitude
 *   from -90 to 90.
 */
export const readLngLat = (
  lngLat: unknown,
  operation: string,
  member: string,
  absence = "",
): [number, number] => {
  if (
    Array.isArray(lngLat) &&
    lngLat.length === 2 &&
    isFiniteNumber(lngLat[0]) &&
    isFiniteNumber(lngLat[1]) &&
    Math.abs(lngLat[1]) <= LATITUDE_LIMIT
  ) {
    return [lngLat[0], lngLat[1]];
  }

  throw new MountayaElementsError(
    `${operation}: ${member} is ${printValue(lngLat)}; pass [longitude, latitude] as two finite ` +
      `numbers, the latitude from -90 to 90${absence}.`,
  );
};

/**
 * readMarkerLngLat reads the position a marker is pinned at: a GeoJSON position, its longitude and
 * latitude two finite numbers with the latitude from -90 to 90, and an altitude after them where
 * the caller holds one, which a marker, drawn flat on the map, ignores.
 *
 * A camera's centre is read by {@link readLngLat} and takes no third number: a camera has no
 * altitude to give it.
 *
 * @param lngLat The position as the caller wrote it.
 * @param operation The call it was handed to, which a refusal names first.
 * @param member The option it was handed as, which a refusal names next.
 * @returns The longitude and the latitude.
 * @throws {MountayaElementsError} When the position is not two finite numbers with a latitude
 *   from -90 to 90, alone or followed by a number.
 */
export const readMarkerLngLat = (
  lngLat: unknown,
  operation: string,
  member: string,
): [number, number] => {
  if (Array.isArray(lngLat) && lngLat.length === 3 && typeof lngLat[2] === "number") {
    const [longitude, latitude] = lngLat;
    if (
      isFiniteNumber(longitude) &&
      isFiniteNumber(latitude) &&
      Math.abs(latitude) <= LATITUDE_LIMIT
    ) {
      return [longitude, latitude];
    }
  }

  return readLngLat(lngLat, operation, member, ", with its altitude after them if you hold one");
};

/**
 * readCameraPose reads a camera pose into the members it states.
 *
 * A member left out, or stated as `undefined`, is absent from the answer, so the renderer keeps
 * what it has for it. Latitude is held to the poles and longitude is not held at all: a centre
 * past the antimeridian is one a panned map reports, and the renderer wraps it.
 *
 * @param pose The pose as the caller states it.
 * @param operation The call the pose was handed to, which a refusal names first.
 * @returns A pose holding the stated members alone.
 * @throws {MountayaElementsError} When `center` is not two finite numbers with a latitude from
 *   -90 to 90, and when `zoom`, `bearing` or `pitch` is not a finite number.
 */
export const readCameraPose = (pose: CameraPose, operation: string): CameraPose => {
  const { center } = pose;
  if (center !== undefined) {
    readLngLat(center, operation, "center", ", or leave it out");
  }

  for (const member of POSE_SCALARS) {
    const value = pose[member];
    if (value !== undefined && !isFiniteNumber(value)) {
      throw new MountayaElementsError(
        `${operation}: ${member} is ${printValue(value)}; pass a finite number, or leave it out.`,
      );
    }
  }

  return {
    ...(pose.bearing === undefined ? {} : { bearing: pose.bearing }),
    ...(center === undefined ? {} : { center }),
    ...(pose.pitch === undefined ? {} : { pitch: pose.pitch }),
    ...(pose.zoom === undefined ? {} : { zoom: pose.zoom }),
  };
};

/** isPlainObject tells an object written as a literal from an instance of a class. */
const isPlainObject = (value: object): value is Record<string, unknown> => {
  const prototype: unknown = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
};

/**
 * pathOfNonFinite finds the first number that is not finite among a value's members, `NaN` or an
 * infinity, in the order they are written, and answers the path it was written at with the value,
 * or `undefined` where there is none.
 *
 * A list and an object written as a literal are read member by member. Every other value is
 * read past: an instance of a class reads its own numbers, and a value met again on the way
 * down holds itself.
 */
const pathOfNonFinite = (
  value: unknown,
  path: string,
  within: Set<object>,
): { readonly path: string; readonly value: number } | undefined => {
  if (typeof value === "number") {
    return Number.isFinite(value) ? undefined : { path, value };
  }
  if (typeof value !== "object" || value === null || within.has(value)) {
    return undefined;
  }
  if (!(Array.isArray(value) || isPlainObject(value))) {
    return undefined;
  }

  within.add(value);
  try {
    const members: readonly (readonly [string, unknown])[] = Array.isArray(value)
      ? value.map((member: unknown, index): [string, unknown] => [`${path}[${index}]`, member])
      : Object.entries(value).map(([key, member]): [string, unknown] => [`${path}.${key}`, member]);
    for (const [memberPath, member] of members) {
      const found = pathOfNonFinite(member, memberPath, within);
      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  } finally {
    within.delete(value);
  }
};

/**
 * refuseNonFiniteAmong refuses a number that is not finite anywhere among the options a caller
 * hands on to the renderer as written.
 *
 * MapLibre answers `NaN` and an infinity with an error of its own that names no option, thrown
 * from inside its constructor (`Invalid LngLat object: (NaN, NaN)` for a `maxPitch`, a failed
 * read of `null` for a `bearing` of `Infinity`), or builds a map over it with nothing thrown. So
 * a number no option holds is refused here, ahead of the renderer, by the path it was written at.
 * Every other value is the renderer's to read.
 *
 * @param options The options as the caller states them, or `undefined` for none.
 * @param operation The call the options were handed to, which a refusal names first.
 * @param member The name the options are stated under, which every path starts with.
 * @throws {MountayaElementsError} When a member, at any depth of the lists and the object
 *   literals among the options, is `NaN`, `Infinity` or `-Infinity`. The message names the path
 *   and the value.
 */
export const refuseNonFiniteAmong = (options: unknown, operation: string, member: string): void => {
  const found = pathOfNonFinite(options, member, new Set());
  if (found !== undefined) {
    throw new MountayaElementsError(
      `${operation}: ${found.path} is ${printValue(found.value)}; pass a finite number, or leave ` +
        `it out. Every other rule of an option under ${member} is MapLibre's own.`,
    );
  }
};

/** isInset tells a number of pixels a fit can keep clear from every other value. */
const isInset = (value: unknown): value is number => isFiniteNumber(value) && value >= 0;

/**
 * readFitBoundsOptions reads the options of a fit into the members they state.
 *
 * A member left out, or stated as `undefined`, is absent from the answer, so the renderer takes
 * its own default for it.
 *
 * @param options The options as the caller states them.
 * @param operation The call the options were handed to, which a refusal names first.
 * @returns Options holding the stated members alone.
 * @throws {MountayaElementsError} When `maxZoom` is not a finite number, when `duration` is not a
 *   finite number of milliseconds from 0 up, and when `padding`, or one of its four sides, is not
 *   a finite number of pixels from 0 up.
 */
export const readFitBoundsOptions = (
  options: FitBoundsOptions,
  operation: string,
): FitBoundsOptions => {
  const { duration, maxZoom, padding } = options;

  if (maxZoom !== undefined && !isFiniteNumber(maxZoom)) {
    throw new MountayaElementsError(
      `${operation}: maxZoom is ${printValue(maxZoom)}; pass a finite number, or leave it out.`,
    );
  }

  if (duration !== undefined && !isInset(duration)) {
    throw new MountayaElementsError(
      `${operation}: duration is ${printValue(duration)}; pass a finite number of milliseconds from ` +
        "0 up, or leave it out.",
    );
  }

  if (padding !== undefined) {
    const sides =
      typeof padding === "object" && padding !== null
        ? [padding.bottom, padding.left, padding.right, padding.top]
        : [padding];

    if (!sides.every(isInset)) {
      throw new MountayaElementsError(
        `${operation}: padding is ${printValue(padding)}; pass a finite number of pixels from 0 up, ` +
          "for every side or as { bottom, left, right, top }, or leave it out.",
      );
    }
  }

  return {
    ...(duration === undefined ? {} : { duration }),
    ...(maxZoom === undefined ? {} : { maxZoom }),
    ...(padding === undefined ? {} : { padding }),
  };
};

/**
 * readFit reads a drawing call's `fit` into the options of the fit it asks for.
 *
 * Read as the call is made, so options the renderer cannot frame with are refused before the
 * call reads or draws anything.
 *
 * @param fit The option as the caller states it.
 * @param operation The call the option was handed to, which a refusal names first.
 * @returns The options to frame with, none of them stated for `true`, or undefined when the call
 *   asks for no fit: `fit` left out, or stated as `undefined` or `false`.
 * @throws {MountayaElementsError} When `fit` is neither a boolean nor an object of options, and
 *   when it states options {@link readFitBoundsOptions} refuses.
 */
export const readFit = (
  fit: DrawOptions["fit"],
  operation: string,
): FitBoundsOptions | undefined => {
  if (fit === undefined || fit === false) {
    return undefined;
  }

  if (fit === true) {
    return {};
  }

  // The type leaves the options alone here. A JavaScript caller is free to state anything, and
  // `null`, read as options, would throw the runtime's own error where a member is read off it.
  if (typeof fit !== "object" || fit === null || Array.isArray(fit)) {
    throw new MountayaElementsError(
      `${operation}: fit is ${printValue(fit)}; pass true, false or the options to frame with, or ` +
        "leave it out.",
    );
  }

  return readFitBoundsOptions(fit, operation);
};

/** ZoomLimits is the zoom window a map holds: its floor and its ceiling. */
interface ZoomLimits {
  /** The lowest zoom the camera reaches. */
  readonly min: number;
  /** The highest zoom the camera reaches. */
  readonly max: number;
}

/**
 * RendererZoomLimits is what a renderer holds every zoom window to: the lowest floor it takes, and
 * the ceiling it builds a map with when it is given none.
 */
interface RendererZoomLimits {
  /** The lowest floor a window may state, and the one a released floor goes back to. */
  readonly floor: number;
  /** The ceiling a released ceiling goes back to. */
  readonly ceiling: number;
}

/** The limits MapLibre GL JS holds a zoom window to. */
const maplibreZoomLimits: RendererZoomLimits = {
  ceiling: MAP_ZOOM_DEFAULT_CEILING,
  floor: MAP_ZOOM_FLOOR,
};

/**
 * ZoomLimitsWrite is the zoom limits a call names, as they are to be handed to the renderer.
 *
 * MapLibre refuses a floor above the ceiling it holds and a ceiling under the floor it holds, so
 * a window that moves past the one in place is written far limit first: `ceilingFirst` says
 * which.
 */
export interface ZoomLimitsWrite {
  /** The floor to set, or undefined to keep the one the map holds. */
  readonly min: number | undefined;
  /** The ceiling to set, or undefined to keep the one the map holds. */
  readonly max: number | undefined;
  /** Whether the ceiling is set before the floor: true when the floor lies above the held ceiling. */
  readonly ceilingFirst: boolean;
}

/**
 * readZoomLimits reads the zoom window a call names against the one the map holds, and answers
 * the limits to write and the order to write them in.
 *
 * A member left out, or stated as `undefined`, keeps the limit the map holds. A member stated as
 * `null` releases its limit: the floor goes back to the renderer's floor and the ceiling to its
 * default ceiling, each the limit a map is built with when it is given none, which are
 * {@link MAP_ZOOM_FLOOR} and {@link MAP_ZOOM_DEFAULT_CEILING} on MapLibre GL JS. A window whose
 * floor is at or under its ceiling is always writable, whatever window is in place.
 *
 * @param zoom The window as the caller states it, or undefined for none.
 * @param held The window the map holds as the call is made.
 * @param operation The call the window was handed to, which a refusal names first.
 * @param renderer The renderer's floor and default ceiling, MapLibre GL JS's unless stated.
 * @returns The limits to write, undefined for each one kept, and their order.
 * @throws {MountayaElementsError} When a limit is not a finite number, when the floor is under
 *   the renderer's floor, and when the floor lies above the ceiling: the one stated beside it,
 *   or the one the map holds when the call states one limit alone.
 */
export const readZoomLimits = (
  zoom: CameraConstraints["zoom"],
  held: ZoomLimits,
  operation: string,
  renderer: RendererZoomLimits = maplibreZoomLimits,
): ZoomLimitsWrite => {
  // A limit stated as `null` is released: it goes back to the one a map is built with when it
  // is given none, and is read, checked and written as that number from here on.
  const min = zoom?.min === null ? renderer.floor : zoom?.min;
  const max = zoom?.max === null ? renderer.ceiling : zoom?.max;
  const statedMin = zoom?.min === null ? `null, which lifts the floor to ${min}` : `${min}`;
  const statedMax = zoom?.max === null ? `null, which lifts the ceiling to ${max}` : `${max}`;

  if (min !== undefined && !isFiniteNumber(min)) {
    throw new MountayaElementsError(
      `${operation}: zoom.min is ${printValue(min)}; pass a finite number, or leave it out to keep ` +
        "the floor the map has.",
    );
  }

  if (min !== undefined && min < renderer.floor) {
    throw new MountayaElementsError(
      `${operation}: zoom.min is ${statedMin}, under the renderer's floor of ${renderer.floor}; ` +
        `pass a floor from ${renderer.floor} up, or leave it out to keep the floor the map has.`,
    );
  }

  if (max !== undefined && !isFiniteNumber(max)) {
    throw new MountayaElementsError(
      `${operation}: zoom.max is ${printValue(max)}; pass a finite number, or leave it out to keep ` +
        "the ceiling the map has.",
    );
  }

  if (min !== undefined && max !== undefined && min > max) {
    throw new MountayaElementsError(
      `${operation}: zoom.min is ${statedMin}, above zoom.max, which is ${statedMax}; pass a ` +
        "floor at or under the ceiling.",
    );
  }

  if (min !== undefined && max === undefined && min > held.max) {
    throw new MountayaElementsError(
      `${operation}: zoom.min is ${statedMin}, above the ceiling of ${held.max} the map holds; ` +
        `pass zoom.max beside it, or a floor at or under ${held.max}.`,
    );
  }

  if (max !== undefined && min === undefined && max < held.min) {
    throw new MountayaElementsError(
      `${operation}: zoom.max is ${statedMax}, under the floor of ${held.min} the map holds; ` +
        `pass zoom.min beside it, or a ceiling at or above ${held.min}.`,
    );
  }

  return { ceilingFirst: min !== undefined && min > held.max, max, min };
};

/**
 * zoomWindowAfter answers the zoom window a write leaves, each limit it states over the one held,
 * and whether that window moved, which is what decides whether the change is told.
 *
 * A write that restates the window held, as a base-map switch does, leaves it where it was, and
 * so does one that states no limit at all.
 *
 * @param held The window the map holds before the write.
 * @param write The limits a call names, as {@link readZoomLimits} reads them.
 * @returns The window after the write, and whether either of its limits moved.
 */
export const zoomWindowAfter = (
  held: ZoomLimits,
  write: ZoomLimitsWrite,
): { readonly moved: boolean; readonly window: ZoomLimits } => {
  const window = { max: write.max ?? held.max, min: write.min ?? held.min };

  return { moved: window.max !== held.max || window.min !== held.min, window };
};
