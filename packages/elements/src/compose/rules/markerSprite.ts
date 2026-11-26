import type { Map as MapLibreMap } from "maplibre-gl";

import { escapeAttribute } from "../../editing/rules/waypointCursor.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { glyphPaint } from "../../icons/rules/paint.js";
import { parseGlyph } from "../../icons/rules/parse.js";
import { fitGlyph, type IconProvider } from "../../icons/rules/provider.js";
import { spriteColorKey, WAYPOINT_ICON_PREFIX } from "../../icons/rules/sprites.js";
import { paintAttributes } from "./glyphNode.js";

/**
 * The marker sprite: a disc in a feature's colour with a glyph in white on it, the image a
 * waypoint's and a point of interest's symbol layers name and a map draws when its style asks for
 * one it does not hold.
 *
 * It is a module of its own, apart from the editor's other images, because a plain map answers
 * these ids too: the itinerary tiles name a waypoint's sprite whether or not a studio is mounted
 * over the map, and the map that draws them needs this sprite and none of the editor's stripes,
 * clocks or chevrons.
 *
 * The glyph is drawn from the set the map was built with, never from a table imported here: a
 * glyph set is the host's, and its markup may be licensed to the host alone. A glyph the set
 * cannot draw makes no sprite, so the image stays missing rather than drawing a blank disc.
 */

/**
 * MARKER_SPRITE_PX is the rendered marker-sprite size in pixels; a provider's glyph is fitted
 * and centred within this canvas. The live waypoint cursor reads the same canvas size as the
 * tile sprite: the cursor is a draft preview of the marker the click will produce, so the two
 * share dimensions or the cursor looks off-scale next to the sprite the moment the click lands.
 *
 * It is a raster dimension rather than an icon size, which the name says: `iconSizes`, which
 * `@mountaya/studio-react` publishes, is a glyph scale, and a number where a scale belongs would
 * be a wrong import that compiles.
 */
export const MARKER_SPRITE_PX = 48;

/** MARKER_BORDER_PX is the width of the white border around a marker sprite's disc, in pixels. */
const MARKER_BORDER_PX = 3;

/** MARKER_WHITE is the colour of a marker sprite's border and of its glyph. */
const MARKER_WHITE = "#ffffff";

/**
 * POI_ICON_PREFIX is the image-id prefix the POI overlay's tile symbol layers reference:
 * `poi-icon-{icon}-{colorHex}`, so the missing-image resolver can answer one with a
 * generated sprite.
 *
 * Its waypoint counterpart is imported rather than declared. Both are the backend tile
 * contract, but only one of them has a second reader: a licensee drawing our itinerary tiles
 * on their own map has to spell the waypoint id identically, so it is published from
 * `@mountaya/elements/icons`. This one is answered by the map alone, which is why it is local
 * to the package.
 */
const POI_ICON_PREFIX = "poi-icon-";

/**
 * poiIconImageId builds the image id a point of interest's symbol layer names for a glyph in a
 * colour, `poi-icon-{glyph}-{colorHex}`, the id {@link readMarkerImageId} reads back. A leading
 * `#` goes and the ASCII capitals fold, as the tiles write it, so a colour written either way names
 * one sprite and a per-category colour never collides with another category's.
 *
 * @param glyph The set's name for the glyph the sprite carries.
 * @param color The disc's colour, `#rrggbb` in either case.
 * @returns The image id.
 */
export const poiIconImageId = (glyph: string, color: string): string =>
  `${POI_ICON_PREFIX}${glyph}-${spriteColorKey(color)}`;

/**
 * MARKER_ICON_PREFIXES is the set of image-id prefixes a marker sprite is answered for; an id
 * matching none is left to MapLibre's default handling.
 */
const MARKER_ICON_PREFIXES = [WAYPOINT_ICON_PREFIX, POI_ICON_PREFIX] as const;

/**
 * MarkerSprite describes what a marker sprite draws: a square image, a disc at its centre under a
 * border, and the glyph fitted to the square half the image wide at its centre.
 */
interface MarkerSprite {
  /** The disc the glyph stands on. */
  readonly disc: {
    /** The border drawn around the disc, centred on its edge. */
    readonly border: { readonly color: string; readonly width: number };
    /** The disc's centre, in pixels from the image's top left corner. */
    readonly center: readonly [number, number];
    /** The feature's colour, as given, which the disc is filled with. */
    readonly fill: string;
    /** The disc's radius, in pixels, to the middle of its border. */
    readonly radius: number;
  };
  /** Where the glyph is drawn, and in what colour, painted as its set paints it. */
  readonly glyph: {
    /** The colour the glyph's current colour is. */
    readonly color: string;
    /** How far the glyph's square starts from the image's left and top edges, in pixels. */
    readonly offset: number;
    /** How many pixels one unit of the set's view box is drawn as. */
    readonly scale: number;
  };
  /** The side of the square image, in pixels. */
  readonly size: number;
}

/**
 * describeMarkerSprite answers what the marker sprite of a glyph in a colour draws, or `null` for a
 * glyph the set cannot draw, which makes no sprite.
 *
 * The image is {@link MARKER_SPRITE_PX} pixels square and never recoloured by the style: a disc in
 * the feature's colour, of radius 21, under a white border 3 pixels wide, and the glyph in white,
 * fitted to the 24-pixel square at the centre (`fitGlyph`), so a set drawn on any grid fills the
 * same square.
 *
 * @param glyph The set's name for the glyph the sprite carries.
 * @param color The feature's colour, as the id or the caller states it.
 * @param icons The set the glyph is drawn from.
 */
export const describeMarkerSprite = (
  glyph: string,
  color: string,
  icons: IconProvider,
): MarkerSprite | null => {
  if (!icons.has(glyph)) {
    return null;
  }

  const half = MARKER_SPRITE_PX / 2;
  const { offset, scale } = fitGlyph(MARKER_SPRITE_PX, icons.viewBox);

  return {
    disc: {
      border: { color: MARKER_WHITE, width: MARKER_BORDER_PX },
      center: [half, half],
      fill: color,
      radius: half - MARKER_BORDER_PX,
    },
    glyph: { color: MARKER_WHITE, offset, scale },
    size: MARKER_SPRITE_PX,
  };
};

/** attributesText writes attributes as an SVG tag carries them, each value escaped. */
const attributesText = (attributes: Readonly<Record<string, string>>): string =>
  Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
    .join("");

/**
 * markerSvg builds the SVG document of a marker sprite from its description, or answers `null`
 * for a glyph the set cannot draw.
 *
 * The glyph's markup is read through `parseGlyph`, never written as it was handed over, so a set
 * built from a source its host does not control can put no element and no attribute in the
 * document that the glyph allowlist does not keep. The group around the shapes states the set's
 * paint (`glyphPaint`) and the colour the current colour is, and each shape keeps its own fill,
 * stroke, cap, join and miter limit, which replace the set's for that shape alone.
 *
 * @param glyph The set's name for the glyph the sprite carries.
 * @param color The feature's colour. It is written as the text of the disc's `fill` and nothing
 * else ({@link escapeAttribute}), so a colour that is no colour paints no disc and the document
 * still decodes.
 * @param icons The set the glyph is drawn from.
 */
export const markerSvg = (glyph: string, color: string, icons: IconProvider): string | null => {
  const sprite = describeMarkerSprite(glyph, color, icons);
  if (sprite === null) {
    return null;
  }

  const { disc, size } = sprite;
  const shapes = parseGlyph(icons.markup(glyph) ?? "")
    .map((shape) => `<${shape.tag}${attributesText(shape.attributes)}/>`)
    .join("");
  const group = attributesText({
    transform: `translate(${sprite.glyph.offset} ${sprite.glyph.offset}) scale(${sprite.glyph.scale})`,
    color: sprite.glyph.color,
    ...paintAttributes(glyphPaint(icons), "currentColor"),
  });

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<circle cx="${disc.center[0]}" cy="${disc.center[1]}" r="${disc.radius}" fill="${escapeAttribute(disc.fill)}" stroke="${disc.border.color}" stroke-width="${disc.border.width}"/>` +
    `<g${group}>${shapes}</g>` +
    "</svg>"
  );
};

/**
 * markerIdTail reads what follows the prefix of a marker image id: a glyph name, the separator,
 * and six hex digits. The name is everything before the last separator that six hex digits
 * follow, so a name of several segments (`road-access-permit`) is read whole.
 */
const markerIdTail = /^(.+)-([0-9a-f]{6})$/i;

/** MarkerImage is what a marker image id names: a glyph and the colour of its disc. */
interface MarkerImage {
  /** The disc's colour: `#` and the id's six hex digits, in the case the id writes them. */
  readonly color: string;
  /** The set's name for the glyph the sprite carries. */
  readonly glyph: string;
}

/**
 * readMarkerImageId reads the marker sprite an image id names, or answers `null` for an id that
 * names none.
 *
 * An id names one where it is `section-icon-` or `poi-icon-` followed by a glyph name, a hyphen and
 * six hex digits in either case, and the set draws that glyph. Any other id, under one of those
 * prefixes or none, is no marker sprite's: its last six characters are no colour, or its glyph
 * would draw a blank disc, and either is better left missing.
 *
 * @param imageId The id a style names and the map does not hold.
 * @param icons The set the map draws its glyphs from.
 */
export const readMarkerImageId = (
  imageId: string,
  icons: Pick<IconProvider, "has">,
): MarkerImage | null => {
  const prefix = MARKER_ICON_PREFIXES.find((one) => imageId.startsWith(one));
  if (prefix === undefined) {
    return null;
  }

  const [, glyph, hex] = markerIdTail.exec(imageId.slice(prefix.length)) ?? [];
  if (glyph === undefined || hex === undefined || !icons.has(glyph)) {
    return null;
  }

  return { color: `#${hex}`, glyph };
};

/**
 * rasterizeMarkerBitmap renders a marker sprite's SVG document to ImageData through a canvas,
 * so the map receives a fixed-size bitmap rather than an SVG data url (which MapLibre cannot
 * size reliably). It decodes the image before drawing so the canvas reads a fully-loaded
 * source. Rejects when the document cannot be decoded or the 2D context is unavailable. Pure:
 * it never touches the map or the cache, which are the caller's concern.
 */
const rasterizeMarkerBitmap = async (svg: string): Promise<ImageData> => {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  const canvas = document.createElement("canvas");
  canvas.width = MARKER_SPRITE_PX;
  canvas.height = MARKER_SPRITE_PX;

  const context = canvas.getContext("2d");
  if (!context) {
    throw new MountayaElementsError("could not get canvas 2D context");
  }

  context.drawImage(image, 0, 0, MARKER_SPRITE_PX, MARKER_SPRITE_PX);

  return context.getImageData(0, 0, MARKER_SPRITE_PX, MARKER_SPRITE_PX);
};

/**
 * bitmapCache holds the rasterized ImageData of every marker sprite drawn on this page, keyed by
 * the sprite's SVG document.
 *
 * The document is the key because a bitmap is a function of nothing else: the glyph's shapes,
 * its paint, its stroke width, its view box and the disc's colour are all written in it. An
 * image id names none of the first four, so two maps built with different glyph sets ask for
 * one id and are each owed their own sprite, while two maps with one set (or a remount of one
 * map) write the same document and share the bitmap.
 *
 * Module-scope, so it survives a map's disposal: a StrictMode remount or a second map reuses
 * the bitmaps already paid for. It is what the editor's prebake counts on: once a document is in
 * here, every later {@link addMarkerIcon} for it is one synchronous `map.addImage`.
 */
const bitmapCache = new Map<string, ImageData>();

/**
 * inFlightRasterizations dedupes concurrent rasterizations of one document: two callers
 * landing on `ensureBitmap` for it share one `rasterizeMarkerBitmap` call rather than each
 * running a canvas decode. The entry is added before the await and deleted on settle (success
 * or failure), so a transient decode error does not poison the slot.
 */
const inFlightRasterizations = new Map<string, Promise<ImageData>>();

/**
 * cachedMarkerBitmap answers the bitmap a sprite's document was rasterized to on this page, or
 * `undefined` where none was.
 */
export const cachedMarkerBitmap = (svg: string): ImageData | undefined => bitmapCache.get(svg);

/**
 * ensureBitmap returns the rasterized ImageData of a sprite's document, from the module-level
 * cache when present and rasterizing only on a miss. Concurrent misses for one document share
 * one rasterization through the in-flight registry. After the editor's prebake completes, this
 * resolves without a canvas decode for every sprite of the bounded vocabulary.
 */
export const ensureBitmap = async (svg: string): Promise<ImageData> => {
  const cached = bitmapCache.get(svg);
  if (cached) {
    return cached;
  }

  const inFlight = inFlightRasterizations.get(svg);
  if (inFlight) {
    return inFlight;
  }

  const pending = rasterizeMarkerBitmap(svg)
    .then((data) => {
      bitmapCache.set(svg, data);

      return data;
    })
    .finally(() => {
      inFlightRasterizations.delete(svg);
    });
  inFlightRasterizations.set(svg, pending);

  return pending;
};

/**
 * addMarkerIcon registers a marker sprite on the map under the given id, from the bitmap of its
 * document: the cached one when the cache is warm (a synchronous `addImage`), a fresh
 * rasterization on a miss. The hasImage guard runs before and after the bitmap lookup, so a
 * concurrent generation of the same sprite never adds it twice and an id already registered is
 * left as it is.
 */
export const addMarkerIcon = async (
  map: MapLibreMap,
  imageId: string,
  svg: string,
): Promise<void> => {
  if (map.hasImage(imageId)) {
    return;
  }

  // A warm cache answers without an await, so the register is one synchronous `addImage` with
  // no canvas work: the prebake counts on it, since once it has warmed the cache every later
  // register is a single map write.
  const imageData = bitmapCache.get(svg) ?? (await ensureBitmap(svg));
  if (!map.hasImage(imageId)) {
    map.addImage(imageId, imageData, { pixelRatio: 1 });
  }
};

/**
 * answerMarkerImage answers a missing style image with its marker sprite, where the id names one
 * ({@link readMarkerImageId}), and resolves once the sprite is registered and a repaint asked for.
 * An id that names none resolves at once and registers nothing.
 *
 * The promise is the answer, not a courtesy. It is the shape MapLibre's missing-image resolver
 * takes (`Map#setMissingStyleImageResolver`), and MapLibre awaits it before it lays a symbol out:
 * a sprite registered after the answer settles misses that layout, so the marker draws without
 * its icon until a later tile reload.
 *
 * It never rejects. A sprite that cannot be drawn (a canvas with no 2D context, a map removed
 * while the decode is in flight) stays missing, and MapLibre reports a missing image itself,
 * through its `styleimagemissing` event and its own warning; a rejection here would add an
 * unhandled one for a caller that did not await.
 *
 * @param map The map the style is drawn on.
 * @param imageId The id the style names and the map does not hold.
 * @param icons The set the map draws its glyphs from.
 */
export const answerMarkerImage = async (
  map: MapLibreMap,
  imageId: string,
  icons: IconProvider,
): Promise<void> => {
  try {
    const marker = readMarkerImageId(imageId, icons);
    const svg = marker === null ? null : markerSvg(marker.glyph, marker.color, icons);
    if (svg === null) {
      return;
    }

    await addMarkerIcon(map, imageId, svg);
    map.triggerRepaint();
  } catch {
    // The sprite stays missing, and that is the whole of the failure: MapLibre fires
    // `styleimagemissing` for it and warns that it could not be loaded, which is where a host
    // already looks.
  }
};
