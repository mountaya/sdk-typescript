/**
 * The terrain under a point, read off the Tile API's elevation tiles, as a map's readout reads it:
 * a pixel's height by its source's encoding, the tiles a point needs, and the point's elevation,
 * slope and aspect from them.
 *
 * Reading a tile's bytes, a WebP or a PNG image, into its pixels is the platform's: a browser
 * decodes one through its own image codec into the channels of an `ImageData`, and the rules here
 * start from those channels.
 */
import { DEGREES_PER_TURN, DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import { slopeAspectFromNeighbours } from "./terrain.js";

/**
 * How an elevation source writes a height into a pixel, as the style specification names it for a
 * `raster-dem` source and a source's TileJSON states it.
 */
export type ElevationEncoding = "mapbox" | "terrarium";

/** An elevation source as the terrain is read off it. */
export interface ElevationSource {
  /**
   * The `encoding` the source's TileJSON names. `null` where it names none, which reads as
   * `mapbox`; an encoding outside {@link ElevationEncoding} reads no height.
   */
  readonly encoding: ElevationEncoding | (string & {}) | null;
  /** The edge of a tile, in pixels: the layers catalogue's `elevation.tile_size`. */
  readonly tileSize: number;
  /** The deepest zoom the source serves, its TileJSON's `maxzoom`, which the terrain is read at. */
  readonly zoom: number;
}

/** A tile of an elevation source, decoded into its pixels. */
export interface ElevationTile {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /**
   * The tile's pixels, rows from the north down and each row from the west, four channels to a
   * pixel, red, green, blue and alpha: the `data` of the `ImageData` a canvas decodes the tile
   * into. Its edge is the source's `tileSize`.
   */
  readonly rgba: ArrayLike<number>;
}

/** The terrain at a point. */
export interface TerrainReading {
  /** The height of the ground, in meters. */
  readonly elevation: number;
  /** The angle of the ground from the horizontal, in degrees: 0 on flat ground. */
  readonly slope: number;
  /** The compass bearing the ground falls towards, in degrees, or `null` on flat ground. */
  readonly aspect: number | null;
}

/** How far each neighbour the slope and the aspect are read from stands from the point, in degrees. */
const NEIGHBOUR_DEGREES = 0.0001;

/**
 * decodeElevation answers the height a pixel of an elevation tile stands for.
 *
 * Under `mapbox`, which an encoding of `null` reads as, the height is
 * -10000 + (R × 65536 + G × 256 + B) × 0.1 meters; under `terrarium` it is
 * R × 256 + G + B / 256 - 32768 meters. The alpha channel is read by neither.
 *
 * @param pixel The pixel's red, green and blue channels, each from 0 to 255.
 * @param encoding The source's encoding, compared whole.
 * @returns The height in meters, or `null` for an encoding neither rule names.
 */
export const decodeElevation = (
  pixel: readonly [number, number, number, ...number[]],
  encoding: ElevationSource["encoding"],
): number | null => {
  const [red, green, blue] = pixel;

  switch (encoding ?? "mapbox") {
    case "mapbox":
      return -10_000 + (red * 65_536 + green * 256 + blue) * 0.1;
    case "terrarium":
      return red * 256 + green + blue / 256 - 32_768;
    default:
      return null;
  }
};

/** A place on the source's pixel grid: the world pixel its point falls on. */
interface WorldPixel {
  readonly x: number;
  readonly y: number;
}

/** The five places the terrain is read at: the point, then its north, south, east and west. */
const placesAround = (
  position: readonly [number, number],
): readonly (readonly [number, number])[] => {
  const [longitude, latitude] = position;

  return [
    [longitude, latitude],
    [longitude, latitude + NEIGHBOUR_DEGREES],
    [longitude, latitude - NEIGHBOUR_DEGREES],
    [longitude + NEIGHBOUR_DEGREES, latitude],
    [longitude - NEIGHBOUR_DEGREES, latitude],
  ];
};

/** Where a point falls on the source's world pixel grid at its zoom, by Web Mercator. */
const worldPixelOf = (
  [longitude, latitude]: readonly [number, number],
  source: ElevationSource,
): WorldPixel => {
  const size = 2 ** source.zoom * source.tileSize;
  // ln(tan(π/4 + φ/2)), Mercator's northing, written through the sine as ln((1 + sin φ) / (1 - sin φ)) / 2.
  const sine = Math.sin(latitude * DEGREES_TO_RADIANS);

  return {
    x: ((longitude + 180) / DEGREES_PER_TURN) * size,
    y: ((1 - Math.log((1 + sine) / (1 - sine)) / (2 * Math.PI)) / 2) * size,
  };
};

/** A pixel of the world grid by its tile and its place in it, or null past the world's edge. */
interface TilePixel {
  readonly column: number;
  readonly row: number;
  readonly tileX: number;
  readonly tileY: number;
}

/**
 * The four pixel centres around a place, northern row first and each row from the west, with the
 * fractions it stands at between them; or null where a pixel lies past the world's top or bottom.
 * A pixel's centre stands half a pixel past its corner, and its column is taken by whole turns of
 * the world, so the antimeridian is crossed.
 */
const pixelsAround = (
  place: WorldPixel,
  source: ElevationSource,
): { readonly pixels: readonly TilePixel[]; readonly u: number; readonly v: number } | null => {
  const size = 2 ** source.zoom * source.tileSize;
  const u = place.x - 0.5;
  const v = place.y - 0.5;
  const west = Math.floor(u);
  const north = Math.floor(v);
  const pixels: TilePixel[] = [];

  for (const row of [north, north + 1]) {
    if (row < 0 || row >= size) {
      return null;
    }
    for (const column of [west, west + 1]) {
      const wrapped = ((column % size) + size) % size;
      pixels.push({
        column: wrapped % source.tileSize,
        row: row % source.tileSize,
        tileX: Math.floor(wrapped / source.tileSize),
        tileY: Math.floor(row / source.tileSize),
      });
    }
  }

  return { pixels, u: u - west, v: v - north };
};

/**
 * elevationTilesAt answers the tiles of an elevation source the terrain at a point is read off:
 * every tile holding one of the four pixels around the point and around each of its four
 * neighbours, one ten-thousandth of a degree to its north, south, east and west, at the source's
 * deepest zoom. A place past Web Mercator's latitude needs none.
 *
 * @param position The point, `[longitude, latitude]`.
 * @param source The elevation source.
 * @returns Each tile once, by its `z`, `x` and `y`, ordered by `x` then `y`.
 */
export const elevationTilesAt = (
  position: readonly [number, number],
  source: ElevationSource,
): readonly Pick<ElevationTile, "x" | "y" | "z">[] => {
  const seen = new Map<string, Pick<ElevationTile, "x" | "y" | "z">>();

  for (const place of placesAround(position)) {
    for (const pixel of pixelsAround(worldPixelOf(place, source), source)?.pixels ?? []) {
      seen.set(`${pixel.tileX}/${pixel.tileY}`, { x: pixel.tileX, y: pixel.tileY, z: source.zoom });
    }
  }

  return [...seen.values()].sort((a, b) => a.x - b.x || a.y - b.y);
};

/** The height of one pixel, or null where its tile is not at hand or its encoding reads none. */
const heightOf = (
  pixel: TilePixel,
  tiles: ReadonlyMap<string, ElevationTile>,
  source: ElevationSource,
): number | null => {
  const tile = tiles.get(`${pixel.tileX}/${pixel.tileY}`);
  if (tile === undefined) {
    return null;
  }

  const at = (pixel.row * source.tileSize + pixel.column) * 4;
  const red = tile.rgba[at];
  const green = tile.rgba[at + 1];
  const blue = tile.rgba[at + 2];

  return red === undefined || green === undefined || blue === undefined
    ? null
    : decodeElevation([red, green, blue], source.encoding);
};

/** The bilinear height at a place, or null where a pixel around it reads none. */
const heightAt = (
  place: readonly [number, number],
  tiles: ReadonlyMap<string, ElevationTile>,
  source: ElevationSource,
): number | null => {
  const around = pixelsAround(worldPixelOf(place, source), source);
  if (around === null) {
    return null;
  }

  const heights = around.pixels.map((pixel) => heightOf(pixel, tiles, source));
  const [northWest, northEast, southWest, southEast] = heights;
  if (northWest == null || northEast == null || southWest == null || southEast == null) {
    return null;
  }

  // Each row from its western pixel to its eastern, then the northern row to the southern: pixels
  // that agree give their own height exactly.
  const northern = northWest + (northEast - northWest) * around.u;
  const southern = southWest + (southEast - southWest) * around.u;

  return northern + (southern - northern) * around.v;
};

/**
 * terrainFromElevationTiles answers the terrain at a point from the elevation tiles at hand: its
 * elevation, the bilinear height of the four pixel centres around it, and its slope and aspect
 * over its four neighbours one ten-thousandth of a degree away, as {@link slopeAspectFromNeighbours}
 * reads them at the point's latitude.
 *
 * @param position The point, `[longitude, latitude]`.
 * @param source The elevation source.
 * @param tiles The decoded tiles at hand; {@link elevationTilesAt} names the ones the point needs.
 * @returns The terrain, or `null` where a tile the point needs is not at hand, a place lies past
 *   Web Mercator's latitude, or the source's encoding reads no height.
 */
export const terrainFromElevationTiles = (
  position: readonly [number, number],
  source: ElevationSource,
  tiles: readonly ElevationTile[],
): TerrainReading | null => {
  const byAddress = new Map(
    tiles.filter((tile) => tile.z === source.zoom).map((tile) => [`${tile.x}/${tile.y}`, tile]),
  );
  const [point, north, south, east, west] = placesAround(position).map((place) =>
    heightAt(place, byAddress, source),
  );
  if (point == null || north == null || south == null || east == null || west == null) {
    return null;
  }

  const { aspect, slope } = slopeAspectFromNeighbours(
    { east, north, south, west },
    position[1],
    NEIGHBOUR_DEGREES,
  );

  return { aspect, elevation: point, slope };
};
