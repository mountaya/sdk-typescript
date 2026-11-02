import type { Position } from "geojson";

import { readEditPosition } from "../../editing/rules/positions.js";
import type { SegmentEditOptions, ZoneEditOptions } from "../../editing/rules/types.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { SEGMENT_MIN_VIAS } from "../../geo/rules/segmentGeometry.js";
import { clampCoordinatePrecision } from "./insertVertex.js";

/**
 * The options an edit engine refuses without a drawing library, read ahead of everything the
 * engine builds.
 *
 * A map client reads them before it ends the edit a begin replaces, so a begin its engine would
 * refuse leaves the edit that stood open, and the engine reads them again as it is built, so an
 * engine built by hand refuses the same options in the same words. What only the drawing library
 * can refuse (a ring that crosses itself, a ring wider than half a turn) is refused as the engine
 * writes it, once the edit it replaces has ended.
 */

/**
 * sameOrdinate reads whether two ordinates are one: equal, or both no number. Two `NaN`
 * written for one position disagree about nothing.
 */
const sameOrdinate = (a: number | undefined, b: number | undefined): boolean =>
  a === b || (Number.isNaN(a) && Number.isNaN(b));

/** samePoint reads whether two positions are one point on the map: one longitude, one latitude. */
export const samePoint = (a: Position, b: Position): boolean =>
  sameOrdinate(a[0], b[0]) && sameOrdinate(a[1], b[1]);

/** pointText writes a position as its longitude and latitude, for a message. */
const pointText = (position: Position): string => `[${position.slice(0, 2).join(", ")}]`;

/**
 * refusePinMismatch throws for a seed and pins that describe two different lines. Each position
 * is compared as it is drawn, clamped by {@link clampCoordinatePrecision}.
 *
 * @param seed The seed's vias, clamped.
 * @param startPin The pinned start, clamped, or `undefined` for a free start.
 * @param endPin The pinned end, clamped, or `undefined` for a free end.
 * @param owner The engine the edit was handed to, which the refusal names first.
 * @throws {MountayaElementsError} When a seed of two vias or more does not start at the pinned
 *   start or does not end at the pinned end, and when two pins that differ come with a shorter
 *   seed.
 */
const refusePinMismatch = (
  seed: readonly Position[],
  startPin: Position | undefined,
  endPin: Position | undefined,
  owner: string,
): void => {
  if (seed.length < SEGMENT_MIN_VIAS) {
    // The edit opens on one pin, drawn twice. A second pin somewhere else has no line to end.
    if (startPin && endPin && !samePoint(startPin, endPin)) {
      throw new MountayaElementsError(
        `${owner}: pinnedStart is ${pointText(startPin)} and pinnedEnd is ${pointText(endPin)}, ` +
          "with fewer than two seedVias. An edit pinned at both ends opens on the line between " +
          "them: pass seedVias that start at pinnedStart and end at pinnedEnd.",
      );
    }

    return;
  }

  const head = seed[0];
  if (startPin && head && !samePoint(head, startPin)) {
    throw new MountayaElementsError(
      `${owner}: seedVias starts at ${pointText(head)} and pinnedStart is ${pointText(startPin)}. ` +
        "A pinned start is the line's first via: pass one position for both, or leave " +
        "pinnedStart out to leave the start free.",
    );
  }

  const tail = seed.at(-1);
  if (endPin && tail && !samePoint(tail, endPin)) {
    throw new MountayaElementsError(
      `${owner}: seedVias ends at ${pointText(tail)} and pinnedEnd is ${pointText(endPin)}. ` +
        "A pinned end is the line's last via: pass one position for both, or leave " +
        "pinnedEnd out to leave the end free.",
    );
  }
};

/**
 * refuseSegmentPositions refuses the positions a segment edit opens on that no map can place,
 * and builds nothing.
 *
 * Each pin and each seed via is read by {@link readEditPosition}, a via under its index
 * (`seedVias[2]`). A seed that is no list is refused by name.
 *
 * @param options The options the edit begins with.
 * @param owner The engine the edit is handed to, which the refusal names first.
 * @returns The pins as they were given, each `undefined` for a free end.
 * @throws {MountayaElementsError} When a pin or a seed via is no position a map can place, and
 *   when `seedVias` is no list. The message names the engine, the option and the value.
 */
export const refuseSegmentPositions = (
  options: SegmentEditOptions,
  owner: string,
): { readonly endPin: Position | undefined; readonly startPin: Position | undefined } => {
  const startPin = readEditPosition(options.pinnedStart, owner, "pinnedStart");
  const endPin = readEditPosition(options.pinnedEnd, owner, "pinnedEnd");
  // The value is whatever a caller with no type-check wrote where a list of vias belongs.
  const written: unknown = options.seedVias;
  if (written !== undefined && written !== null && !Array.isArray(written)) {
    throw new MountayaElementsError(
      `${owner}: seedVias is ${printValue(written)}; pass a list of [longitude, latitude] ` +
        "positions, or leave it out to draw a new segment.",
    );
  }

  for (const [index, via] of (options.seedVias ?? []).entries()) {
    readEditPosition(via, owner, `seedVias[${index}]`, "leave the via out");
  }

  return { endPin, startPin };
};

/**
 * refuseSegmentSeed refuses the positions a freehand segment edit opens on that no map can place
 * or that describe two different lines, and builds nothing.
 *
 * Each position is read by {@link refuseSegmentPositions}. A seed of two vias or more starts at
 * the pinned start and ends at the pinned end, compared as each is drawn, at nine decimals.
 *
 * @param options The options the edit begins with.
 * @param owner The engine the edit is handed to, which the refusal names first.
 * @throws {MountayaElementsError} When a pin or a seed via is no position a map can place, and
 *   when the seed and the pins describe two different lines. The message names the engine, the
 *   option and the value.
 */
export const refuseSegmentSeed = (options: SegmentEditOptions, owner: string): void => {
  const { endPin, startPin } = refuseSegmentPositions(options, owner);

  refusePinMismatch(
    (options.seedVias ?? []).map(clampCoordinatePrecision),
    startPin ? clampCoordinatePrecision(startPin) : undefined,
    endPin ? clampCoordinatePrecision(endPin) : undefined,
    owner,
  );
};

/**
 * refuseZoneSeed refuses a zone seed that is no shape a zone is drawn as: a geometry other than
 * a `Polygon`, or a polygon of more than one ring (a hole), and builds nothing.
 *
 * @param options The options the edit begins with. A zone with no seed is a create.
 * @param owner The engine the edit is handed to, which the refusal names first.
 * @throws {MountayaElementsError} When `seedGeometry` is not a Polygon of exactly one ring: a
 *   Polygon whose coordinates are no list or an empty one included. The message names the
 *   engine, the option and what it holds.
 */
export const refuseZoneSeed = (options: ZoneEditOptions, owner: string): void => {
  // The value is whatever a caller with no type-check wrote where a polygon belongs.
  const written: unknown = options.seedGeometry;
  if (written === undefined || written === null) {
    return;
  }

  const kind =
    typeof written === "object" && written !== null && "type" in written ? written.type : null;
  if (kind !== "Polygon") {
    throw new MountayaElementsError(
      `${owner}: seedGeometry is ${typeof kind === "string" ? `a ${kind}` : printValue(written)}; ` +
        "pass a Polygon of one closed ring, or leave it out to draw a new zone.",
    );
  }

  const rings: unknown =
    typeof written === "object" && "coordinates" in written ? written.coordinates : undefined;
  if (!Array.isArray(rings) || rings.length === 0) {
    throw new MountayaElementsError(
      `${owner}: seedGeometry is a Polygon whose coordinates are ${printValue(rings)}; pass ` +
        "one closed ring, or leave seedGeometry out to draw a new zone.",
    );
  }

  if (rings.length > 1) {
    throw new MountayaElementsError(
      `${owner}: seedGeometry holds ${rings.length} rings; a zone is one closed ring ` +
        "with no hole. Pass the outer ring alone.",
    );
  }
};
