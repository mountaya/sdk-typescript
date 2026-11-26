import {
  convertSlope,
  DEGREES_PER_TURN,
  DEGREES_TO_RADIANS,
  RADIANS_TO_DEGREES,
} from "../../units/rules/conversions.js";
import { METERS_PER_DEGREE_MEAN_SPHERE } from "./geodesy.js";

/** TerrainNeighbours is the elevation, in meters, one spacing to each side of a point. */
export interface TerrainNeighbours {
  readonly east: number;
  readonly north: number;
  readonly south: number;
  readonly west: number;
}

/** SlopeAspect is how steep the ground is at a point and which way it falls. */
export interface SlopeAspect {
  /**
   * The compass bearing the ground falls towards, in degrees within [0, 360): 0 is north and 90
   * is east. `null` on flat ground, where no direction is downhill.
   */
  readonly aspect: number | null;
  /** The angle of the ground from the horizontal, in degrees: 0 on flat ground. */
  readonly slope: number;
}

/**
 * AspectCardinal names one of the eight compass headings the slope-aspect bearing
 * resolves to. The cardinal is paired with the numeric bearing in the rendered
 * tooltip so a viewer reads both ("120° (SE)"): the number is precise, the
 * cardinal is glanceable.
 */
export type AspectCardinal = "N" | "NE" | "E" | "SE" | "S" | "SW" | "W" | "NW";

/**
 * ASPECT_CARDINALS lists the eight compass headings in clockwise order starting
 * at north, so a bearing wraps cleanly: every 45° window picks the next entry,
 * and the lookup folds the bearing modulo 360° before sampling the table.
 */
const ASPECT_CARDINALS: readonly AspectCardinal[] = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

/**
 * aspectCardinal maps a 0..360° compass bearing to the 8-point cardinal it falls
 * in: every 45° window is one cardinal, with the window centered on the
 * cardinal's heading (north spans 337.5°..22.5°, NE 22.5°..67.5°, …). A null,
 * undefined, or non-finite bearing yields null so the caller can drop the
 * cardinal row.
 */
export const aspectCardinal = (degrees: number | null | undefined): AspectCardinal | null => {
  if (typeof degrees !== "number" || !Number.isFinite(degrees)) {
    return null;
  }

  // Fold to [0, 360) then offset by half a cardinal window so a value sitting
  // on a window edge rounds toward the cardinal it is closer to.
  const sector = DEGREES_PER_TURN / ASPECT_CARDINALS.length;
  const folded = ((degrees % DEGREES_PER_TURN) + DEGREES_PER_TURN) % DEGREES_PER_TURN;
  const index = Math.floor(((folded + sector / 2) % DEGREES_PER_TURN) / sector);

  return ASPECT_CARDINALS[index] ?? null;
};

/**
 * slopeAspectFromNeighbours answers the slope and the aspect of the ground at a point from the
 * elevations one spacing to its north, south, east and west: a central-difference gradient,
 * measured on the ground in the degree of the mean sphere, the east-west span shrunk by the
 * cosine of the latitude.
 *
 * The slope is the gradient's magnitude as an angle. The aspect is the compass bearing of the
 * descent, `(-dz/dx, -dz/dy)`, within [0, 360), and `null` where the four neighbours leave no
 * gradient: flat ground has a slope of 0 and faces nowhere.
 *
 * @param neighbours The four elevations, in meters.
 * @param latitude The point's latitude, in degrees.
 * @param spacingDegrees How far each neighbour stands from the point, in degrees of latitude to
 *   the north and south and of longitude to the east and west.
 * @returns The slope in degrees and the aspect in degrees, or `null` for no aspect.
 */
export const slopeAspectFromNeighbours = (
  neighbours: TerrainNeighbours,
  latitude: number,
  spacingDegrees: number,
): SlopeAspect => {
  // North-south distance is uniform; east-west shrinks toward the poles by cos(latitude).
  const metersNorth = spacingDegrees * METERS_PER_DEGREE_MEAN_SPHERE;
  const metersEast =
    spacingDegrees * METERS_PER_DEGREE_MEAN_SPHERE * Math.cos(latitude * DEGREES_TO_RADIANS);

  // Positive dzdx: the ground rises going east. Positive dzdy: it rises going north.
  const dzdx = (neighbours.east - neighbours.west) / (2 * metersEast);
  const dzdy = (neighbours.north - neighbours.south) / (2 * metersNorth);

  const slope = convertSlope(Math.sqrt(dzdx * dzdx + dzdy * dzdy), "ratio", "degrees");

  // No gradient is flat ground, which falls in no direction. Read through atan2 it would
  // answer 180: both arguments are negative zeros, for which the function answers minus pi.
  if (dzdx === 0 && dzdy === 0) {
    return { aspect: null, slope };
  }

  // atan2(east, north) of the descent is a compass bearing: 0 north, 90 east, clockwise.
  const aspect =
    (Math.atan2(-dzdx, -dzdy) * RADIANS_TO_DEGREES + DEGREES_PER_TURN) % DEGREES_PER_TURN;

  return { aspect, slope };
};
