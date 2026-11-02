import type { Map as MapLibreMap } from "maplibre-gl";

import { slopeAspectFromNeighbours } from "../../geo/rules/terrain.js";

// The DEM sampler behind the map client's `sampleTerrainElevation`, which reads the renderer
// directly rather than through the map: it answers SYNCHRONOUSLY, where the map's own
// returns a Promise. Every caller is a cursor readout on a pointer move, so awaiting
// would put the reading a frame behind the pointer that asked for it.

/**
 * NEIGHBOUR_DELTA_DEG is the lng/lat offset (in degrees) used to sample the
 * four neighbour points around the cursor when computing slope and aspect.
 * 0.0001 deg ~ 11 m at the equator, scaled by cos(lat) for longitude, so the
 * gradient kernel measures terrain rise over a span dominated by neighbour
 * geometry rather than DEM-texel noise.
 */
const NEIGHBOUR_DELTA_DEG = 0.0001;

/**
 * DemSample is the terrain under a point: its elevation, how steep the ground is there and
 * which way it falls.
 */
interface DemSample {
  /**
   * The compass bearing the ground falls towards, in degrees within [0, 360): 0 is north and 90
   * is east. `null` on flat ground, where the slope is 0 and no direction is downhill. A
   * bearing of 0 is a north-facing slope, so test for `null` and never for a falsy value.
   */
  aspect: number | null;
  /** The elevation at the point, in meters. */
  elevation: number;
  /** The angle of the ground from the horizontal, in degrees: 0 on flat ground. */
  slope: number;
}

/**
 * queryTerrainElevation reads the bare DEM elevation in meters at a [lng, lat]
 * through MapLibre's `queryTerrainElevation` (which the studio's always-on 3D
 * terrain populates), normalizing MapLibre's `null | undefined` off-coverage
 * results to a single null. It is the single-point readout the camera clearance
 * pass samples (no neighbour kernel, no slope) so the height is read with one
 * SDK call per sample rather than the five sampleTerrainAt makes for its gradient.
 */
export const queryTerrainElevation = (
  map: MapLibreMap,
  lngLat: [number, number],
): number | null => {
  const elevation = map.queryTerrainElevation(lngLat);
  if (elevation === null || elevation === undefined) {
    return null;
  }

  return elevation;
};

/**
 * sampleTerrainAt reads the terrain under a point: the elevation there, and the slope and
 * aspect of the ground around it.
 *
 * The elevation is MapLibre's `queryTerrainElevation` at the point. The slope and the aspect
 * are {@link slopeAspectFromNeighbours} over four neighbours, one {@link NEIGHBOUR_DELTA_DEG}
 * to the north, south, east and west.
 *
 * @param map The map whose 3D terrain is read.
 * @param lngLat The point, as `[longitude, latitude]` in degrees.
 * @returns The sample, or `null` when terrain is not active or any of the five readings is
 * missing (a point at the edge of the loaded terrain). Its `aspect` is `null` when the four
 * neighbours leave no gradient: flat ground has a slope of 0 and faces nowhere.
 */
export const sampleTerrainAt = (map: MapLibreMap, lngLat: [number, number]): DemSample | null => {
  const elevation = map.queryTerrainElevation(lngLat);
  if (elevation === null || elevation === undefined) {
    return null;
  }

  const [lng, lat] = lngLat;
  const north = map.queryTerrainElevation([lng, lat + NEIGHBOUR_DELTA_DEG]);
  const south = map.queryTerrainElevation([lng, lat - NEIGHBOUR_DELTA_DEG]);
  const east = map.queryTerrainElevation([lng + NEIGHBOUR_DELTA_DEG, lat]);
  const west = map.queryTerrainElevation([lng - NEIGHBOUR_DELTA_DEG, lat]);
  if (
    north === null ||
    north === undefined ||
    south === null ||
    south === undefined ||
    east === null ||
    east === undefined ||
    west === null ||
    west === undefined
  ) {
    return null;
  }

  return {
    elevation,
    ...slopeAspectFromNeighbours({ east, north, south, west }, lat, NEIGHBOUR_DELTA_DEG),
  };
};
