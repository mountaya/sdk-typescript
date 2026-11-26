/**
 * The diagonal-stripe pattern tiles a map paints a fill or a line with: an out-of-window zone's,
 * and a restricted stretch's of a route.
 *
 * A tile is described first ({@link describeStripePattern}) and drawn from its description, so a
 * stripe's look is a model a test reads rather than pixels. The tiles of a restricted stretch are
 * the map's own images, named by the stripe layers it draws beside an itinerary
 * (`road-access-stripe-<kind>`), so a plain map answers them as its style asks for them
 * ({@link answerRoadAccessStripe}) and an editor mounted over it registers them ahead of time.
 */

import type { Map as MapLibreMap } from "maplibre-gl";

import { ROAD_ACCESS_KINDS, type RoadAccessKind } from "../../data/rules/roadAccess.js";
import { roadAccessColors } from "../../style/rules/roadAccessColors.js";
import {
  ROAD_ACCESS_STRIPE_IMAGE_PREFIX,
  roadAccessStripeImageId,
} from "../../style/rules/roadAccessLine.js";

/**
 * STRIPE_TILE_SIZE is the pixel edge of the square diagonal-stripe pattern tile MapLibre
 * repeats across an out-of-window zone fill and along a restricted stretch of a route. A 16px
 * tile holds one full stripe-plus-gap cycle that reads as diagonal hatching at the zoom levels
 * either paints, while staying a power-of-two the GPU repeats cleanly.
 */
const STRIPE_TILE_SIZE = 16;

/**
 * stripeBitmapCache holds the rasterized diagonal-stripe ImageData per stripe image id (a zone
 * level's, a restricted stretch's kind's), module-scope so it survives a map disposal / setStyle
 * wipe the same way the marker sprites' cache does: a re-add after a style swap reuses the
 * tile it already painted rather than re-rasterizing. Kept separate from the marker cache because
 * the value is a flat pattern tile, not a {glyph, color} sprite, and the two never share an id.
 */
const stripeBitmapCache = new Map<string, ImageData>();

/** How one stripe pattern tile is drawn: its stripes, and what shows between them. */
interface StripeTile {
  /** The colour the stripes are stroked in. */
  readonly color: string;
  /** The colour between the stripes. Left out, the gaps are transparent. */
  readonly ground?: string | undefined;
  /** The stroke width of each stripe, in pixels of the tile. */
  readonly width: number;
}

/**
 * StripePattern describes a diagonal-stripe pattern tile as it is drawn: a square tile, the
 * ground it is filled with, and the stripes stroked over it, each a segment from one point to
 * another in pixels of the tile, with its round ends.
 */
interface StripePattern {
  /** The colour the stripes are stroked in. */
  readonly color: string;
  /** The colour the tile is filled with under the stripes, or `null` for transparent gaps. */
  readonly ground: string | null;
  /** How each end of a stripe is drawn. */
  readonly lineCap: "round";
  /** Each stripe, from its lower left end to its upper right one, in pixels of the tile. */
  readonly segments: readonly (readonly [readonly [number, number], readonly [number, number]])[];
  /** The side of the square tile, in pixels. */
  readonly size: number;
  /** The stroke width of each stripe, in pixels. */
  readonly width: number;
}

/**
 * describeStripePattern answers how a stripe tile is drawn: stripes rising at 45 degrees across a
 * {@link STRIPE_TILE_SIZE}-pixel square with round ends, the one through the tile and the two
 * halves that complete it where it crosses the tile's edge, so the tile repeats with no seam.
 */
export const describeStripePattern = (tile: StripeTile): StripePattern => {
  const size = STRIPE_TILE_SIZE;
  const half = size / 2;

  return {
    color: tile.color,
    ground: tile.ground ?? null,
    lineCap: "round",
    segments: [
      [
        [-half, half],
        [half, -half],
      ],
      [
        [0, size],
        [size, 0],
      ],
      [
        [half, size + half],
        [size + half, half],
      ],
    ],
    size,
    width: tile.width,
  };
};

/**
 * rasterizeStripe draws a diagonal-stripe pattern tile to ImageData through a canvas, from its
 * description ({@link describeStripePattern}). Unlike the marker rasterizer it decodes no SVG: the
 * stripes are stroked directly onto the 2D context, so the function is synchronous apart from the
 * canvas itself. The tile is filled with the ground first, or left transparent without one
 * (terrain shows in the gaps), and each stripe is stroked along its segment. Returns null when the canvas cannot
 * draw: no 2D context, or a partial /exotic canvas (a test stub, a headless environment) whose
 * path API throws, leaving the caller to skip the warm-load and fall back to the missing-image
 * resolver. It NEVER throws, so a missing or incomplete canvas does not abort the surrounding
 * layer add: the whole drawing path is guarded.
 */
const rasterizeStripe = (pattern: StripePattern): ImageData | null => {
  const { size } = pattern;
  try {
    // The canvas is built inside the guard, as the direction chevron's is: a document with no
    // `createElement`, or a canvas whose `getContext` throws, answers null like one that draws
    // nothing, and never stops the layers this is called beside.
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;

    const context = canvas.getContext("2d");
    if (!context) {
      return null;
    }

    if (pattern.ground !== null) {
      context.fillStyle = pattern.ground;
      context.fillRect(0, 0, size, size);
    }

    context.strokeStyle = pattern.color;
    context.lineWidth = pattern.width;
    context.lineCap = pattern.lineCap;

    context.beginPath();
    for (const [[fromX, fromY], [toX, toY]] of pattern.segments) {
      context.moveTo(fromX, fromY);
      context.lineTo(toX, toY);
    }
    context.stroke();

    return context.getImageData(0, 0, size, size);
  } catch {
    // A partial canvas stub (no beginPath/stroke, or a getImageData that throws)
    // means no warm bitmap: the missing-image resolver stays the net.
    return null;
  }
};

/**
 * addStripeImage registers one diagonal-stripe pattern tile on the map under the given id,
 * drawing from the module-level stripe cache when warm and rasterizing on a miss. The hasImage
 * guard runs before AND after the rasterization so a concurrent warm-load of the same stripe
 * never double-adds, and an already-registered id is a no-op. A null raster (no canvas) is
 * skipped, leaving the missing-image resolver as the net.
 */
export const addStripeImage = (map: MapLibreMap, imageId: string, pattern: StripePattern): void => {
  if (map.hasImage(imageId)) {
    return;
  }

  const cached = stripeBitmapCache.get(imageId);
  if (cached) {
    map.addImage(imageId, cached, { pixelRatio: 1 });

    return;
  }

  const raster = rasterizeStripe(pattern);
  if (!raster) {
    return;
  }

  stripeBitmapCache.set(imageId, raster);
  if (!map.hasImage(imageId)) {
    map.addImage(imageId, raster, { pixelRatio: 1 });
  }
};

/**
 * ROAD_ACCESS_STRIPE_GROUND is what shows between the stripes of a restricted stretch: white,
 * so the stripes of a kind read over a route drawn in any colour, that kind's own included.
 */
const ROAD_ACCESS_STRIPE_GROUND = "#ffffff";

/**
 * ROAD_ACCESS_STRIPE_WIDTH is the stroke width (pixels) of each stripe of a restricted stretch's
 * pattern tile: wider than a zone's, so the stripes and the ground between them are close to
 * equal and the stretch reads as hazard tape at the narrow width of a route.
 */
const ROAD_ACCESS_STRIPE_WIDTH = 6;

/**
 * roadAccessStripePattern answers how a restricted stretch's stripe pattern is drawn: a 16-pixel
 * tile of stripes 6 pixels wide rising at 45 degrees with round ends, in its kind's colour on
 * white.
 */
export const roadAccessStripePattern = (kind: RoadAccessKind): StripePattern =>
  describeStripePattern({
    color: roadAccessColors[kind],
    ground: ROAD_ACCESS_STRIPE_GROUND,
    width: ROAD_ACCESS_STRIPE_WIDTH,
  });

/**
 * addRoadAccessStripeImage registers one kind's stripe pattern under its
 * `road-access-stripe-<kind>` id: stripes in the kind's colour on a white ground.
 */
export const addRoadAccessStripeImage = (map: MapLibreMap, kind: RoadAccessKind): void => {
  addStripeImage(map, roadAccessStripeImageId(kind), roadAccessStripePattern(kind));
};

/**
 * isRoadAccessKind narrows the tail of a `road-access-stripe-<kind>` image id to a kind, by
 * membership in the kind vocabulary, `ROAD_ACCESS_KINDS`. It is the guard
 * {@link answerRoadAccessStripe} reads, so an id with a foreign tail is ignored and never
 * rasterized against a colour that does not exist.
 */
const isRoadAccessKind = (value: string): value is RoadAccessKind =>
  ROAD_ACCESS_KINDS.some((kind) => kind === value);

/**
 * answerRoadAccessStripe draws the stripe pattern a `road-access-stripe-<kind>` image id names,
 * as a map answers an image its style names and does not hold, and answers whether the id is of
 * that head. One whose tail is no kind of the vocabulary draws nothing, and an id of another head
 * is left to the map's other answers.
 *
 * The tile is drawn synchronously, since a stripe decodes no markup. It never throws: a canvas
 * that cannot draw leaves the image missing.
 *
 * @param map The map the image is registered on.
 * @param imageId The image id the style names.
 * @returns Whether the id is a restricted stretch's stripe pattern's, whatever its tail.
 */
export const answerRoadAccessStripe = (map: MapLibreMap, imageId: string): boolean => {
  if (!imageId.startsWith(ROAD_ACCESS_STRIPE_IMAGE_PREFIX)) {
    return false;
  }

  const kind = imageId.slice(ROAD_ACCESS_STRIPE_IMAGE_PREFIX.length);
  if (!isRoadAccessKind(kind)) {
    return true;
  }

  try {
    addRoadAccessStripeImage(map, kind);
    map.triggerRepaint();
  } catch {
    // The pattern stays missing, and MapLibre reports it as it reports any missing image.
  }

  return true;
};
