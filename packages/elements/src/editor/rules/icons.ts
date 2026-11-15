import type { Map as MapLibreMap } from "maplibre-gl";

import type { ZoneLevel } from "@mountaya/client";

import { ROAD_ACCESS_KINDS, type RoadAccessKind } from "../../data/rules/roadAccess.js";
import { ZONE_LEVELS } from "../../data/rules/zones.js";
import { escapeAttribute } from "../../editing/rules/waypointCursor.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import {
  fitGlyph,
  type IconProvider,
  isDrawableStrokeWidth,
  isDrawableViewBox,
  strokeWidthRange,
} from "../../icons/rules/provider.js";
import { WAYPOINT_ICON_PREFIX, waypointIconImageId } from "../../icons/rules/sprites.js";
import { DEFAULT_WAYPOINT_COLOR, WAYPOINT_GLYPHS } from "../../icons/rules/waypoints.js";
import { poiCategoryStyles } from "../../layers/rules/pois.js";
import { zoneLevelColors } from "../../layers/rules/zones.js";
import { roadAccessColors, roadAccessGlyph } from "../../style/rules/roadAccessColors.js";
import {
  ROAD_ACCESS_STRIPE_IMAGE_PREFIX,
  roadAccessIconImageId,
  roadAccessStripeImageId,
} from "../../style/rules/roadAccessLine.js";
import { LIVELY_PALETTE } from "../../style/rules/segmentColors.js";
import { ZONE_STRIPE_IMAGE_PREFIX } from "./zoneTimeStyling.js";

export { poiCategoryStyles };

/**
 * Every sprite this module bakes is drawn from an `IconProvider` the caller supplies,
 * never from a table imported here.
 *
 * The glyph markup is licensed and cannot be redistributed, so the compiled path table
 * stays in the application that holds the licence and arrives through this seam. That is
 * also what lets the sprite pipeline be published: the code that rasterizes, caches and
 * registers a marker is not specific to any glyph set, and a host with a different set
 * (or none) gets the same pipeline answering with its own glyphs, or skipping the sprite
 * and leaving the missing-image resolver as the net.
 *
 * A glyph the provider does not have is dropped rather than thrown on, everywhere. A
 * missing sprite is a marker that does not draw; a throw inside the missing-image
 * resolver or a warm pass is a broken map.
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

/**
 * POI_ICON_PREFIX is the image-id prefix the POI overlay's tile symbol layers reference:
 * `poi-icon-{icon}-{colorHex}`, so the missing-image resolver can answer one with a
 * generated sprite.
 *
 * Its waypoint counterpart is imported rather than declared. Both are the backend tile
 * contract, but only one of them has a second reader: a licensee drawing our itinerary tiles
 * on their own map has to spell the waypoint id identically, so it is published from
 * `@mountaya/elements/icons`. This one is answered here and nowhere else, which is why it is
 * local.
 */
const POI_ICON_PREFIX = "poi-icon-";

/**
 * MARKER_ICON_PREFIXES is the set of image-id prefixes the on-demand sprite
 * generator answers; an id matching none is left to MapLibre's default handling.
 */
const MARKER_ICON_PREFIXES = [WAYPOINT_ICON_PREFIX, POI_ICON_PREFIX] as const;

/**
 * refuseUndrawableProvider refuses a glyph set whose numbers no sprite can be drawn with.
 *
 * `IconProvider` is an interface, so a host can hand in a set `createIconProvider` never read.
 * A view box that is no finite number above 0 scales every glyph to nothing, and a stroke width
 * that is no finite number, or is 0 under `stroke`, strokes nothing: the sprite is then a disc
 * with no glyph and nothing says why. The bounds are the ones `createIconProvider` holds a set
 * to, read from the same rules ({@link isDrawableViewBox}, {@link isDrawableStrokeWidth}),
 * so a set it built always passes.
 *
 * @param subject The published name the refusal is reported under.
 * @param icons The glyph set a renderer was handed.
 * @throws {MountayaElementsError} When `icons.viewBox` is not a finite number above 0, or
 * `icons.strokeWidth` is not a finite number: above 0 under `stroke`, 0 or above under `fill`.
 * The message names the member and the value.
 */
export const refuseUndrawableProvider = (subject: string, icons: IconProvider): void => {
  const { paint, strokeWidth, viewBox } = icons;

  if (!isDrawableViewBox(viewBox)) {
    throw new MountayaElementsError(
      `${subject}: icons.viewBox is ${String(viewBox)}; pass a glyph set whose viewBox is the ` +
        "side of the square its markup is drawn in, a finite number above 0. " +
        "createIconProvider builds such a set.",
    );
  }

  if (!isDrawableStrokeWidth(strokeWidth, paint)) {
    throw new MountayaElementsError(
      `${subject}: icons.strokeWidth is ${String(strokeWidth)}; pass a glyph set whose ` +
        `strokeWidth is a finite number of viewBox units, ${strokeWidthRange(paint)}. ` +
        "createIconProvider builds such a set.",
    );
  }
};

/**
 * glyphPaintAttributes writes the attributes that paint a provider's glyphs white, the way the
 * provider says they are painted.
 *
 * A fill set takes a white fill. A stroke set takes no fill and a white stroke at the set's
 * width, with round caps and joins. The current colour is white under both, so a shape that
 * paints itself with `currentColor` (the dot of a stroke set) is drawn like the rest of its
 * glyph. A stroke set drawn as fills is a blob and a fill set drawn as strokes is an outline,
 * and neither failure throws, which is why the mode is read and never assumed.
 */
const glyphPaintAttributes = (icons: IconProvider): string =>
  icons.paint === "fill"
    ? 'color="white" fill="white"'
    : `color="white" fill="none" stroke="white" stroke-width="${icons.strokeWidth}" ` +
      'stroke-linecap="round" stroke-linejoin="round"';

/**
 * markerSvg builds the SVG document of a marker sprite: a disc in the feature colour with a
 * white border, and the glyph in white on top of it.
 *
 * The glyph is drawn in its provider's view box, fitted to the square at the sprite's centre
 * ({@link fitGlyph}), so a set authored on a 16 unit grid and one authored on a 48 unit grid
 * fill the same square, and a stroke width stated in view box units scales with its glyph. It
 * is painted by {@link glyphPaintAttributes}.
 *
 * @param markup The glyph's inner SVG markup, as its provider answers it.
 * @param color The feature colour the disc is filled with. It is written as the text of the
 * `fill` attribute and nothing else ({@link escapeAttribute}), so a colour that is no colour
 * paints no disc and the document still decodes.
 * @param icons The provider the markup came from, read for its paint, stroke width and view box.
 */
const markerSvg = (markup: string, color: string, icons: IconProvider): string => {
  const { offset, scale } = fitGlyph(MARKER_SPRITE_PX, icons.viewBox);

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${MARKER_SPRITE_PX}" height="${MARKER_SPRITE_PX}" viewBox="0 0 ${MARKER_SPRITE_PX} ${MARKER_SPRITE_PX}">` +
    `<circle cx="${MARKER_SPRITE_PX / 2}" cy="${MARKER_SPRITE_PX / 2}" r="${MARKER_SPRITE_PX / 2 - 3}" fill="${escapeAttribute(color)}" stroke="white" stroke-width="3"/>` +
    `<g transform="translate(${offset} ${offset}) scale(${scale})" ${glyphPaintAttributes(icons)}>${markup}</g>` +
    "</svg>"
  );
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
 * The document is the key because a bitmap is a function of nothing else: the glyph's markup,
 * its paint, its stroke width, its view box and the disc's colour are all written in it. An
 * image id names none of the first four, so two maps built with different glyph sets ask for
 * one id and are each owed their own sprite, while two maps with one set (or a remount of one
 * map) write the same document and share the bitmap.
 *
 * Module-scope, so it survives a map's disposal: a StrictMode remount or a second map reuses
 * the bitmaps already paid for. It is what the prebake counts on: once a document is in here,
 * every later `addMarkerIcon` for it is one synchronous `map.addImage`.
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
 * ensureBitmap returns the rasterized ImageData of a sprite's document, from the module-level
 * cache when present and rasterizing only on a miss. Concurrent misses for one document share
 * one rasterization through the in-flight registry. After the prebake completes, this resolves
 * without a canvas decode for every sprite of the bounded vocabulary.
 */
const ensureBitmap = async (svg: string): Promise<ImageData> => {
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
 * markerIdTail reads what follows the prefix of a marker image id: an icon name, the separator,
 * and six hex digits. The name is everything before the last separator that six hex digits
 * follow, so a name of several segments (`circle-parking`) is read whole.
 */
const markerIdTail = /^(.+)-([0-9a-f]{6})$/i;

/**
 * parseMarkerIconId splits a marker image id (`{prefix}{icon}-{6 hex}`) back into
 * its icon name and `#`-prefixed color, or null when the id does not carry the
 * given prefix. The color is always the trailing 6 hex characters; the icon name
 * is the remainder, so multi-segment names (e.g. `circle-parking`) survive.
 *
 * An id under the prefix whose tail is not a name, the separator and six hex digits is no
 * marker id either, and answers null: its last six characters are no colour, and a sprite
 * drawn in them would be a document no decoder takes.
 */
const parseMarkerIconId = (
  imageId: string,
  prefix: string,
): { color: string; icon: string } | null => {
  if (!imageId.startsWith(prefix)) {
    return null;
  }

  const [, icon, colorHex] = markerIdTail.exec(imageId.slice(prefix.length)) ?? [];
  if (icon === undefined || colorHex === undefined) {
    return null;
  }

  return { color: `#${colorHex}`, icon };
};

/**
 * addMarkerIcon registers a marker sprite on the map under the given id, from the bitmap of its
 * document: the cached one when the cache is warm (a synchronous `addImage`), a fresh
 * rasterization on a miss. The hasImage guard runs before and after the bitmap lookup, so a
 * concurrent generation of the same sprite never adds it twice and an id already registered is
 * left as it is.
 */
const addMarkerIcon = async (map: MapLibreMap, imageId: string, svg: string): Promise<void> => {
  if (map.hasImage(imageId)) {
    return;
  }

  const cached = bitmapCache.get(svg);
  if (cached) {
    // Hot-cache path: a synchronous addImage with no canvas work. The prebake
    // counts on this: once it has warmed the cache, every subsequent register
    // call is a single map write.
    map.addImage(imageId, cached, { pixelRatio: 1 });

    return;
  }

  const imageData = await ensureBitmap(svg);
  if (!map.hasImage(imageId)) {
    map.addImage(imageId, imageData, { pixelRatio: 1 });
  }
};

/**
 * loadMarkerIcon registers the sprite of one glyph in one colour under the given image id, and
 * resolves that id whether or not a sprite was registered.
 *
 * It is the one body the warm loaders share. A glyph the provider does not have registers
 * nothing. It never rejects: a sprite that cannot be drawn or registered (a glyph the decoder
 * refuses, a canvas with no 2D context, a map removed while the decode is in flight, whose
 * registry then throws) stays missing, which is the outcome the missing-image resolver exists
 * for. Every caller starts a load without awaiting it, so a rejection here would reach nobody
 * and surface as an unhandled one.
 *
 * @param glyph The provider's name for the glyph the sprite carries.
 * @param color The colour of the sprite's disc.
 */
const loadMarkerIcon = async (
  map: MapLibreMap,
  imageId: string,
  glyph: string,
  color: string,
  icons: IconProvider,
): Promise<string> => {
  try {
    if (map.hasImage(imageId)) {
      return imageId;
    }

    const markup = icons.markup(glyph);
    if (!markup) {
      return imageId;
    }

    await addMarkerIcon(map, imageId, markerSvg(markup, color, icons));
  } catch {
    // The sprite stays missing and nothing is reported: MapLibre asks the missing-image
    // resolver for it when a layer first needs it, and warns itself if that fails too.
  }

  return imageId;
};

/**
 * poiIconImageId returns the image id a POI symbol layer references for the
 * given icon + color, lowercasing the hex so it matches the tile-overlay
 * contract (`poi-icon-{icon}-{6 hex lowercase}`). The id encodes both the icon
 * name AND the color, so a per-category color override registers under its own
 * key and never collides with the default-color sprite.
 */
export const poiIconImageId = (icon: string, color: string): string => {
  const colorHex = color.replace("#", "").toLowerCase();

  return `${POI_ICON_PREFIX}${icon}${SEPARATOR}${colorHex}`;
};

/**
 * SEPARATOR sits between the icon name and the color hex in a POI image id
 * (`poi-icon-{icon}-{hex}`). Held as a const so parseMarkerIconId and
 * poiIconImageId agree on the same byte without one drifting from the other.
 */
const SEPARATOR = "-";

/**
 * loadPoiIcon registers the POI sprite for the given icon + color on the map
 * and resolves the image id the symbol layer should reference. The registry is
 * keyed by `${icon}+${color}`, so a per-category color override registers under
 * its own key and never collides with the default-color sprite. A repeated call
 * for an already-present sprite is a no-op (the guard runs before AND after the
 * async rasterization so two concurrent calls for the same sprite never
 * double-add). When the provider has no such glyph the function still
 * resolves to the id without registering an image, leaving the renderer to skip
 * the missing sprite rather than throwing: the caller (the search highlight)
 * decides what to do with that.
 *
 * It never rejects: a sprite that cannot be drawn or registered stays missing and the id is
 * resolved all the same, so a call that is not awaited leaves no unhandled rejection.
 */
export const loadPoiIcon = async (
  map: MapLibreMap,
  icon: string,
  color: string,
  icons: IconProvider,
): Promise<string> => loadMarkerIcon(map, poiIconImageId(icon, color), icon, color, icons);

/**
 * The image id the itinerary waypoint symbol layer references, re-exported from
 * `@mountaya/elements/icons`.
 *
 * A renderer that REFERENCES a sprite id in an icon-image expression must build it with the
 * same function `loadWaypointIcon` registers it under, or the layer names an image nothing
 * installed and MapLibre logs instead of failing. That is why the builder is shared, and why
 * it is shared from the SDK rather than from here: the id is the backend tile contract, so a
 * licensee drawing our tiles on their own map has to spell it the same way, and this module is
 * inside the maplibre quarantine where they cannot reach it.
 */
export { WAYPOINT_ICON_PREFIX, waypointIconImageId };

/**
 * hasMarkerIconPath reports whether a marker icon name has a glyph in the provider: the
 * renderer can answer a missing image for it, and a pre-warm through loadWaypointIcon /
 * loadPoiIcon installs the bitmap. The predicate is the read seam the architecture-invariant
 * test queries to assert every WaypointIcon enum value resolves to a sprite, so a backend enum
 * widen surfaces here at the contract boundary rather than silently rendering a blank marker.
 */
export const hasMarkerIconPath = (icon: string, icons: IconProvider): boolean => icons.has(icon);

/**
 * loadWaypointIcon pre-registers the waypoint sprite for the given icon + color
 * on the map and resolves the image id the symbol layer should reference. It is
 * the warm path the active itinerary calls so the first paint of the waypoint
 * and endpoint (flag-start / flag-end) symbol layers always finds the sprite
 * present: without the warm pass MapLibre logs a `Image … could not be loaded`
 * warning on a one-frame race before the missing-image resolver answers.
 * The registry is keyed by `${icon}+${color}` so a per-color variant registers
 * under its own id; a repeated call is a no-op (the guard runs before AND after
 * the async rasterization so two concurrent calls for the same sprite never
 * double-add). When the provider has no such glyph the function still
 * resolves to the id without registering an image, leaving the missing-image
 * resolver as the safety net.
 *
 * It never rejects: a sprite that cannot be drawn or registered stays missing and the id is
 * resolved all the same, so a call that is not awaited leaves no unhandled rejection.
 */
export const loadWaypointIcon = async (
  map: MapLibreMap,
  icon: string,
  color: string,
  icons: IconProvider,
): Promise<string> => loadMarkerIcon(map, waypointIconImageId(icon, color), icon, color, icons);

/**
 * loadMissingIcon answers a missing style image by generating the requested
 * marker sprite on the fly, and resolves once the sprite is registered. The id is
 * `{prefix}{icon}-{colorHex}` for the itinerary waypoint and POI symbol layers;
 * this matches it against those prefixes, rasterizes the provider's glyph in the
 * feature color (or pulls it from the module-level cache when warm, when the
 * addImage is synchronous), registers it, and repaints so the now-present sprite
 * draws. An id that matches no prefix, or names a glyph outside the known set, is
 * ignored: an unrelated missing image resolves at once and registers nothing.
 *
 * The promise is the answer, not a courtesy. It is the shape MapLibre's
 * missing-image resolver takes (`Map#setMissingStyleImageResolver`), and MapLibre
 * awaits it before it lays a symbol out: a sprite registered after the answer
 * settles misses that layout, so the marker draws without its icon until a later
 * tile reload. A caller that ignores the result loses nothing.
 *
 * It never rejects. A sprite that cannot be drawn (a canvas with no 2D context)
 * stays missing, and MapLibre reports a missing image itself, through its
 * `styleimagemissing` event and its own warning; a rejection here would add an
 * unhandled one for any caller that did not await.
 */
export const loadMissingIcon = async (
  map: MapLibreMap,
  imageId: string,
  icons: IconProvider,
): Promise<void> => {
  try {
    // The zone time-bound clock badge is a single fixed sprite (one glyph, one
    // neutral color), not a {icon × color} cross-product, so it is matched by its
    // exact id ahead of the prefix scan. An out-of-window zone's symbol layer
    // references it; this answers the missing image the same way the marker
    // prefixes are answered.
    if (imageId === ZONE_CLOCK_IMAGE_ID) {
      // A set with no clock glyph registers no badge: a disc with nothing on it says nothing,
      // and it would stand in the registry for the life of the map.
      const markup = icons.markup(ZONE_CLOCK_GLYPH);
      if (!markup) {
        return;
      }

      await addMarkerIcon(map, ZONE_CLOCK_IMAGE_ID, markerSvg(markup, ZONE_CLOCK_COLOR, icons));
      map.triggerRepaint();

      return;
    }

    // The itinerary direction chevron is a single fixed sprite (one neutral
    // white-on-dark glyph, not a {icon × color} cross-product), so it is matched by
    // its exact id ahead of the prefix scan. The chevron + flow direction layers
    // reference it; this answers the missing image synchronously (the raster
    // decodes no SVG) and repaints so the now-present sprite draws.
    if (imageId === DIRECTION_ARROW_IMAGE_ID) {
      addDirectionArrowImage(map);
      map.triggerRepaint();

      return;
    }

    // The zone out-of-window fill references a `zone-stripe-<level>` pattern image.
    // Match the prefix, narrow the trailing level against the generated enum (a
    // foreign suffix is ignored), register the diagonal-stripe tile, and repaint so
    // the now-present pattern draws: the same answer the marker prefixes get,
    // synchronous because the stripe raster decodes no SVG.
    if (imageId.startsWith(ZONE_STRIPE_IMAGE_PREFIX)) {
      const level = imageId.slice(ZONE_STRIPE_IMAGE_PREFIX.length);
      if (isZoneStripeLevel(level)) {
        addZoneStripeImage(map, level);
        map.triggerRepaint();
      }

      return;
    }

    // A restricted stretch's stripes reference a `road-access-stripe-<kind>` pattern image,
    // answered as the zone stripes are: the tail is narrowed against the kind vocabulary (a
    // foreign suffix is ignored) and the tile is drawn synchronously.
    if (imageId.startsWith(ROAD_ACCESS_STRIPE_IMAGE_PREFIX)) {
      const kind = imageId.slice(ROAD_ACCESS_STRIPE_IMAGE_PREFIX.length);
      if (isRoadAccessKind(kind)) {
        addRoadAccessStripeImage(map, kind);
        map.triggerRepaint();
      }

      return;
    }

    for (const prefix of MARKER_ICON_PREFIXES) {
      const parsed = parseMarkerIconId(imageId, prefix);
      if (!parsed) {
        continue;
      }

      const markup = icons.markup(parsed.icon);
      if (!markup) {
        return;
      }

      await addMarkerIcon(map, imageId, markerSvg(markup, parsed.color, icons));
      map.triggerRepaint();

      return;
    }
  } catch {
    // The sprite stays missing, and that is the whole of the failure: MapLibre fires
    // `styleimagemissing` for it and warns that it could not be loaded, which is where a
    // host already looks. See the docblock for why this never rejects.
  }
};

/**
 * ZONE_CLOCK_IMAGE_ID is the stable image id the zone time-bound symbol layer
 * references for the clock badge an out-of-window zone shows. Unlike the waypoint/
 * POI marker sprites it is NOT color-encoded (every out-of-window zone shows the
 * same neutral clock regardless of its level) so the id is a fixed literal the
 * renderer points the layer's `icon-image` at and `loadMissingIcon` answers by
 * exact match.
 */
export const ZONE_CLOCK_IMAGE_ID = "zone-clock";

/**
 * ZONE_CLOCK_COLOR is the badge color the zone time-bound clock sprite is stamped
 * in: a neutral dark slate (#495057) that reads as "inactive /
 * out of window" against a dimmed zone, deliberately level-independent so the
 * dimming + clock together cue "not active now" without competing with the level
 * color the (dimmed) fill still carries.
 */
const ZONE_CLOCK_COLOR = "#495057";

/** ZONE_CLOCK_GLYPH is the provider's name for the glyph the zone clock badge carries. */
const ZONE_CLOCK_GLYPH = "clock";

/**
 * loadZoneClockIcon pre-registers the zone time-bound clock sprite on the map and
 * resolves its image id, the warm path the zone layers call so the first paint of
 * an out-of-window zone's symbol layer finds the sprite present rather than racing
 * the missing-image resolver. Idempotent (the addMarkerIcon hasImage guard
 * runs before and after the async raster), so a re-call after a base-map switch
 * re-registers off the warm bitmap cache. Best-effort: an environment without a
 * canvas silently skips it, leaving the missing-image resolver as the net.
 *
 * It never rejects: a sprite that cannot be drawn or registered stays missing and the id is
 * resolved all the same, so a call that is not awaited leaves no unhandled rejection.
 */
export const loadZoneClockIcon = async (map: MapLibreMap, icons: IconProvider): Promise<string> =>
  loadMarkerIcon(map, ZONE_CLOCK_IMAGE_ID, ZONE_CLOCK_GLYPH, ZONE_CLOCK_COLOR, icons);

/**
 * STRIPE_TILE_SIZE is the pixel edge of the square diagonal-stripe pattern tile MapLibre
 * repeats across an out-of-window zone fill and along a restricted stretch of a route. A 16px
 * tile holds one full stripe-plus-gap cycle that reads as diagonal hatching at the zoom levels
 * either paints, while staying a power-of-two the GPU repeats cleanly.
 */
const STRIPE_TILE_SIZE = 16;

/**
 * ZONE_STRIPE_WIDTH is the painted stroke width (pixels) of each diagonal stripe in
 * the pattern tile. With the {@link STRIPE_TILE_SIZE} cycle this leaves a
 * transparent gap roughly equal to the stroke, so terrain shows BETWEEN the stripes:
 * the gap, not a near-zero fill-opacity, is what makes the out-of-window fill read
 * as "ghosted".
 */
const ZONE_STRIPE_WIDTH = 4;

/**
 * zoneStripeImageId returns the image id the zone fill layer's `fill-pattern`
 * references for a given level (`zone-stripe-<level>`). The id encodes the level so
 * each severity registers its own colored stripe tile under a stable key the
 * renderer's data-driven expression resolves to by concatenation.
 */
const zoneStripeImageId = (level: ZoneLevel): string => `${ZONE_STRIPE_IMAGE_PREFIX}${level}`;

/**
 * stripeBitmapCache holds the rasterized diagonal-stripe ImageData per stripe image id (a zone
 * level's, a restricted stretch's kind's), module-scope so it survives a map disposal / setStyle
 * wipe the same way {@link bitmapCache} does for markers: a re-add after a style swap reuses the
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
 * rasterizeStripe draws a diagonal-stripe pattern tile to ImageData through a canvas. Unlike the
 * marker rasterizer it decodes no SVG: the stripes are stroked directly onto the 2D context, so
 * the function is synchronous apart from the canvas itself. The tile is filled with the ground
 * first, or left transparent without one (terrain shows in the gaps); the stripes are stroked at
 * 45 degrees with round caps so the repeat tiles seamlessly. Returns null when the canvas cannot
 * draw: no 2D context, or a partial /exotic canvas (a test stub, a headless environment) whose
 * path API throws, leaving the caller to skip the warm-load and fall back to the missing-image
 * resolver. It NEVER throws, so a missing or incomplete canvas does not abort the surrounding
 * layer add: the whole drawing path is guarded.
 */
const rasterizeStripe = (tile: StripeTile): ImageData | null => {
  const size = STRIPE_TILE_SIZE;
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

    if (tile.ground !== undefined) {
      context.fillStyle = tile.ground;
      context.fillRect(0, 0, size, size);
    }

    context.strokeStyle = tile.color;
    context.lineWidth = tile.width;
    context.lineCap = "round";

    // Stroke two parallel 45° lines and their wrap-around halves so the tile
    // repeats without a visible seam: a line from bottom-left to top-right, plus the
    // two corner triangles that complete the diagonal where it crosses the tile edge.
    context.beginPath();
    context.moveTo(-size / 2, size / 2);
    context.lineTo(size / 2, -size / 2);
    context.moveTo(0, size);
    context.lineTo(size, 0);
    context.moveTo(size / 2, size + size / 2);
    context.lineTo(size + size / 2, size / 2);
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
const addStripeImage = (map: MapLibreMap, imageId: string, tile: StripeTile): void => {
  if (map.hasImage(imageId)) {
    return;
  }

  const cached = stripeBitmapCache.get(imageId);
  if (cached) {
    map.addImage(imageId, cached, { pixelRatio: 1 });

    return;
  }

  const raster = rasterizeStripe(tile);
  if (!raster) {
    return;
  }

  stripeBitmapCache.set(imageId, raster);
  if (!map.hasImage(imageId)) {
    map.addImage(imageId, raster, { pixelRatio: 1 });
  }
};

/**
 * addZoneStripeImage registers one level's stripe pattern under its `zone-stripe-<level>` id:
 * stripes in the level's colour over transparent gaps, so terrain shows between them.
 */
const addZoneStripeImage = (map: MapLibreMap, level: ZoneLevel): void => {
  addStripeImage(map, zoneStripeImageId(level), {
    color: zoneLevelColors[level],
    width: ZONE_STRIPE_WIDTH,
  });
};

/**
 * loadZoneStripeIcons pre-registers the diagonal-stripe pattern tile for EVERY zone
 * level on the map, the warm path the zone layers call so the fill layer's
 * data-driven `fill-pattern` finds each `zone-stripe-<level>` image present rather
 * than racing the missing-image resolver on the first out-of-window paint.
 * Idempotent (each addZoneStripeImage guards on hasImage), so a re-call after a
 * base-map switch re-registers off the warm stripe cache. Best-effort: a level
 * whose raster comes up null (no canvas) is silently skipped, leaving
 * the missing-image resolver as the net. Resolves to the list of registered image ids so a
 * caller (or a test) can assert the per-level ids without re-deriving the format.
 *
 * It never throws, as its asynchronous siblings never reject: on a map whose registry throws
 * (a map removed before the warm pass reaches it) each stripe stays missing and its id is
 * answered all the same.
 */
export const loadZoneStripeIcons = (map: MapLibreMap): string[] => {
  const ids: string[] = [];
  // The zone vocabulary itself, in its order: a level the contract gains is a stripe this
  // registers, with no second list to keep in step.
  for (const level of ZONE_LEVELS) {
    try {
      addZoneStripeImage(map, level);
    } catch {
      // The stripe stays missing: the missing-image resolver answers it when a layer needs it.
    }
    ids.push(zoneStripeImageId(level));
  }

  return ids;
};

/**
 * isZoneStripeLevel narrows the tail of a `zone-stripe-<level>` image id to a zone level, by
 * membership in the zone vocabulary, `ZONE_LEVELS`. It is the guard loadMissingIcon reads, so an
 * id with a foreign tail is ignored and never rasterized against a colour that does not exist.
 */
const isZoneStripeLevel = (value: string): value is ZoneLevel =>
  ZONE_LEVELS.some((level) => level === value);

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
 * addRoadAccessStripeImage registers one kind's stripe pattern under its
 * `road-access-stripe-<kind>` id: stripes in the kind's colour on a white ground.
 */
const addRoadAccessStripeImage = (map: MapLibreMap, kind: RoadAccessKind): void => {
  addStripeImage(map, roadAccessStripeImageId(kind), {
    color: roadAccessColors[kind],
    ground: ROAD_ACCESS_STRIPE_GROUND,
    width: ROAD_ACCESS_STRIPE_WIDTH,
  });
};

/**
 * isRoadAccessKind narrows the tail of a `road-access-stripe-<kind>` image id to a kind, by
 * membership in the kind vocabulary, `ROAD_ACCESS_KINDS`. It is the guard loadMissingIcon reads,
 * so an id with a foreign tail is ignored and never rasterized against a colour that does not
 * exist.
 */
const isRoadAccessKind = (value: string): value is RoadAccessKind =>
  ROAD_ACCESS_KINDS.some((kind) => kind === value);

/**
 * loadRoadAccessIcons pre-registers what a restricted stretch is drawn with, for every kind: the
 * stripe pattern its stripe layer paints and the warning sprite its icon layer stamps. It is the
 * warm path the restricted-stretch layers call as they are added, so their first paint finds
 * every image present rather than racing the missing-image resolver.
 *
 * The stripes are drawn synchronously, before the first await, and the sprites are drawn from
 * the provider's glyphs: a kind whose glyph the provider does not have registers no sprite, and
 * its stretches show their stripes alone. Idempotent, so a re-call after a base-map switch
 * re-registers off the warm caches.
 *
 * It never rejects: on a map whose registry throws (a map removed before the warm pass reaches
 * it) each image stays missing, and the ids are resolved all the same.
 *
 * @returns The ids of the images it registers, the stripes first, in the kind vocabulary's order.
 */
export const loadRoadAccessIcons = async (
  map: MapLibreMap,
  icons: IconProvider,
): Promise<string[]> => {
  const stripes = ROAD_ACCESS_KINDS.map((kind) => {
    try {
      addRoadAccessStripeImage(map, kind);
    } catch {
      // The stripe stays missing: the missing-image resolver answers it when a layer needs it.
    }

    return roadAccessStripeImageId(kind);
  });

  const sprites = await Promise.all(
    ROAD_ACCESS_KINDS.map((kind) =>
      loadMarkerIcon(
        map,
        roadAccessIconImageId(kind),
        roadAccessGlyph(kind),
        roadAccessColors[kind],
        icons,
      ),
    ),
  );

  return [...stripes, ...sprites];
};

/**
 * DIRECTION_ARROW_IMAGE_ID is the stable image id the itinerary direction-chevron
 * symbol layers reference for the moving "follow the route" arrow. Unlike the
 * waypoint/POI marker sprites it is NOT color-encoded (every itinerary shows the
 * same neutral white-on-dark chevron regardless of the segment hue, so it reads
 * with high contrast over any line color) so the id is a fixed literal the
 * renderer points the layer's `icon-image` at and `loadMissingIcon` answers by
 * exact match.
 */
export const DIRECTION_ARROW_IMAGE_ID = "itinerary-direction";

/**
 * DIRECTION_ARROW_TILE_SIZE is the pixel edge of the square canvas the direction
 * chevron is drawn on. A 28px tile holds the chevron plus enough margin for the
 * dark halo stroke to sit fully inside the bitmap without clipping.
 */
const DIRECTION_ARROW_TILE_SIZE = 28;

/**
 * rasterizeDirectionArrow draws a right-pointing (+x) chevron to ImageData through
 * a canvas: a wide dark halo stroke first, then a white chevron on top, so the
 * arrow reads against any line color it is stamped over. Like rasterizeStripe
 * it decodes no SVG (the chevron is stroked directly onto the 2D context) and it
 * NEVER throws: a missing 2D context, or a partial/exotic canvas (a test stub, a
 * headless environment) whose path API throws, returns null so the caller skips
 * the warm-load and falls back to the missing-image resolver.
 *
 * The chevron points toward increasing x. With the symbol layer's
 * `icon-rotation-alignment:"map"` + `icon-keep-upright:false`, MapLibre rotates a
 * +x glyph to the line tangent in vertex order, so the arrow points start→end. The
 * stroke direction is expressed once here, so flipping the visual orientation (if a
 * live pass shows it pointing backward) is a single sign change on the x offsets.
 */
const rasterizeDirectionArrow = (): ImageData | null => {
  const size = DIRECTION_ARROW_TILE_SIZE;
  // The chevron spans from `back` (the two open ends) to `tip` (the point),
  // centered vertically. `spread` is the half-height of the open ends, so the
  // glyph reads as a clear ">" rather than a thin tick.
  const tip = size * 0.72;
  const back = size * 0.28;
  const midY = size / 2;
  const spread = size * 0.26;

  try {
    // Build the canvas inside the guard: prebakeMarkerIcons warms this at map
    // construction, and a test (or a headless environment) may expose a partial
    // `document` with no createElement, so a throw here must fall through to null
    // (the missing-image resolver stays the net) rather than escape as an
    // unhandled rejection out of the fire-and-forget prebake.
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;

    const context = canvas.getContext("2d");
    if (!context) {
      return null;
    }

    context.lineJoin = "round";
    context.lineCap = "round";

    // Halo pass: a wide semi-transparent dark stroke under the white chevron so
    // the arrow stays legible over a same-colored line.
    context.strokeStyle = "rgba(0, 0, 0, 0.55)";
    context.lineWidth = 7;
    context.beginPath();
    context.moveTo(back, midY - spread);
    context.lineTo(tip, midY);
    context.lineTo(back, midY + spread);
    context.stroke();

    // White chevron on top of the halo.
    context.strokeStyle = "#ffffff";
    context.lineWidth = 3.5;
    context.beginPath();
    context.moveTo(back, midY - spread);
    context.lineTo(tip, midY);
    context.lineTo(back, midY + spread);
    context.stroke();

    return context.getImageData(0, 0, size, size);
  } catch {
    // A partial canvas stub (no beginPath/stroke, or a getImageData that throws)
    // means no warm bitmap: the missing-image resolver stays the net.
    return null;
  }
};

/**
 * directionArrowBitmapCache holds the rasterized chevron ImageData, module-scope
 * so it survives a map disposal / setStyle wipe the same way {@link stripeBitmapCache}
 * does: a re-add after a style swap reuses the bitmap it already painted rather
 * than re-rasterizing. Keyed by image id (always the single fixed id) so the
 * structure matches the other fixed-sprite caches.
 */
const directionArrowBitmapCache = new Map<string, ImageData>();

/**
 * addDirectionArrowImage registers the direction chevron on the map under its fixed
 * id, drawing from the module-level cache when warm and rasterizing on a miss. The
 * hasImage guard runs before AND after the rasterization so a concurrent warm-load
 * never double-adds, and an already-registered id is a no-op. A null raster (no
 * canvas) is skipped, leaving the missing-image resolver as the net.
 */
const addDirectionArrowImage = (map: MapLibreMap): void => {
  if (map.hasImage(DIRECTION_ARROW_IMAGE_ID)) {
    return;
  }

  const cached = directionArrowBitmapCache.get(DIRECTION_ARROW_IMAGE_ID);
  if (cached) {
    map.addImage(DIRECTION_ARROW_IMAGE_ID, cached, { pixelRatio: 1 });

    return;
  }

  const raster = rasterizeDirectionArrow();
  if (!raster) {
    return;
  }

  directionArrowBitmapCache.set(DIRECTION_ARROW_IMAGE_ID, raster);
  if (!map.hasImage(DIRECTION_ARROW_IMAGE_ID)) {
    map.addImage(DIRECTION_ARROW_IMAGE_ID, raster, { pixelRatio: 1 });
  }
};

/**
 * loadDirectionArrowIcon pre-registers the direction chevron sprite on the map and
 * resolves its image id, the warm path the itinerary direction layers call so the
 * first paint of a chevron symbol layer finds the sprite present rather than racing
 * the missing-image resolver. Idempotent (the hasImage guard runs before and
 * after the raster), so a re-call after a base-map switch re-registers off the warm
 * bitmap cache. Best-effort: an environment without a canvas silently skips it,
 * leaving the missing-image resolver as the net.
 *
 * It never throws, as its asynchronous siblings never reject: on a map whose registry throws
 * (a map removed before the warm pass reaches it) the chevron stays missing and its id is
 * answered all the same.
 */
export const loadDirectionArrowIcon = (map: MapLibreMap): string => {
  try {
    addDirectionArrowImage(map);
  } catch {
    // The chevron stays missing: the missing-image resolver answers it when a layer needs it.
  }

  return DIRECTION_ARROW_IMAGE_ID;
};

/**
 * WAYPOINT_ICONS lists every WaypointIcon enum value the backend tile-overlay contract emits,
 * read off `WAYPOINT_GLYPHS`: the keys of a record the contract's own type keys, so an icon the
 * contract adds or drops fails to compile there, with no second list here to fall behind. A
 * sprite the contract references that no glyph path covers still fails at the runtime arm of
 * the `icons.test.ts` registry check.
 *
 * It reads that vocabulary rather than a zod schema's `.options`, so this module imports
 * nothing of the studio: an editor is a rendering concern.
 */
const WAYPOINT_ICONS = WAYPOINT_GLYPHS;

/**
 * DEFAULT_WAYPOINT_PALETTE is the closed set of segment / waypoint colors a
 * new feature draws from in the studio: the published `LIVELY_PALETTE` (a
 * rainbow: red, pink, grape, violet, indigo, blue, cyan, teal, green,
 * lime, yellow, orange) plus `DEFAULT_WAYPOINT_COLOR`, which is the seed a fresh
 * waypoint draft carries AND the fallback the backend's waypoint tile expression
 * coalesces to when a persisted row has a null color. Including it is what makes
 * the first paint of a null-color row find its sprite already registered.
 *
 * Both halves are read from where this package publishes them (`@mountaya/elements/style` and
 * `@mountaya/elements/icons`) rather than restated, so a colour added to the palette is
 * prebaked rather than painting through the missing-image resolver.
 */
const DEFAULT_WAYPOINT_PALETTE = [...LIVELY_PALETTE, DEFAULT_WAYPOINT_COLOR] as const;

/** One sprite of the prebake's vocabulary: the id it is registered under and its document. */
interface PrebakeSprite {
  readonly imageId: string;
  readonly svg: string;
}

/**
 * collectPrebakeSprites builds the bounded sprite vocabulary the prebake registers: every
 * {WaypointIcon × default-palette color} pair and every `poiCategoryStyles` entry, each with
 * the document {@link markerSvg} draws for it under the given provider, so the prebake iterates
 * once, rasterizes in parallel and registers each sprite without deriving an id or a document
 * a second time.
 */
const collectPrebakeSprites = (icons: IconProvider): PrebakeSprite[] => {
  const sprites: PrebakeSprite[] = [];

  // Waypoint vocabulary: every enum value across every default-palette color.
  // A glyph the provider does not carry is dropped silently: the runtime arm of
  // the icons.test.ts contract check catches it.
  for (const icon of WAYPOINT_ICONS) {
    const markup = icons.markup(icon);
    if (!markup) {
      continue;
    }

    for (const color of DEFAULT_WAYPOINT_PALETTE) {
      sprites.push({
        imageId: waypointIconImageId(icon, color),
        svg: markerSvg(markup, color, icons),
      });
    }
  }

  // POI vocabulary: every category style ships its exact {icon, color} pair,
  // so the prebake registers the same sprite the POI overlay tiles reference.
  // Each style is included once: there is no per-color cross product because
  // the POI tile contract pins the color to the category.
  for (const style of Object.values(poiCategoryStyles)) {
    const markup = icons.markup(style.icon);
    if (!markup) {
      continue;
    }

    sprites.push({
      imageId: poiIconImageId(style.icon, style.color),
      svg: markerSvg(markup, style.color, icons),
    });
  }

  return sprites;
};

/**
 * registerRasterizedSprite registers one sprite of the warm pass from the bitmap its
 * rasterization left in the cache, in one synchronous step.
 *
 * A sprite whose rasterization was refused has no bitmap and is left missing: the pass does not
 * ask the decoder for it a second time, and the missing-image resolver answers for it when a
 * layer first needs it. An id the map already holds is left as it is. A write the registry
 * refuses is this sprite's alone, so the sprites after it are still registered.
 */
const registerRasterizedSprite = (map: MapLibreMap, sprite: PrebakeSprite): void => {
  const bitmap = bitmapCache.get(sprite.svg);
  if (!bitmap) {
    return;
  }

  try {
    if (!map.hasImage(sprite.imageId)) {
      map.addImage(sprite.imageId, bitmap, { pixelRatio: 1 });
    }
  } catch {
    // The sprite stays missing, as one that could not be drawn does.
  }
};

/**
 * prebakeMarkerIcons warms the module-level bitmap cache for every sprite in the bounded
 * vocabulary (every WaypointIcon × the default color palette plus every poiCategoryStyles
 * entry) and registers each one on the map. It runs the rasterizations in parallel through
 * `ensureBitmap`, then walks the vocabulary a second time and registers each sprite from the
 * bitmap its rasterization left in `bitmapCache`: a single synchronous map write per sprite. A
 * sprite whose rasterization was refused is not asked of the decoder a second time, and stays
 * missing.
 *
 * The function is the load-bearing seam that eliminates the
 * `Image "section-icon-…" could not be loaded` console warnings: by the time
 * the itinerary tile layers paint, every sprite their `icon-image` expressions
 * reference is already on `map.hasImage`. The missing-image resolver stays
 * as the safety net for sprites outside the bounded vocabulary (a custom
 * color, an agent-added recolor).
 *
 * Best-effort and idempotent: a re-call after `setStyle` re-registers every
 * sprite (the style swap wipes the map's image registry) but reuses the cached
 * bitmaps, so the second prebake is microseconds, not the rasterization cost
 * the first one paid. A glyph the provider does not carry is silently skipped.
 *
 * It never rejects: a sprite that cannot be drawn stays missing, and on a map that was removed
 * while the pass ran nothing is registered.
 */
export const prebakeMarkerIcons = (map: MapLibreMap, icons: IconProvider): Promise<void> =>
  warmMarkerIcons(map, icons, () => false);

/**
 * warmMarkerIcons is the warm pass {@link prebakeMarkerIcons} and
 * {@link schedulePrebakeMarkerIcons} share: it rasterizes the bounded vocabulary, registers it
 * on the map, then registers the direction chevron.
 *
 * `isCancelled` is asked before the pass starts and before each sprite is registered, so a pass
 * cancelled while its sprites rasterize registers none of them, and one cancelled from inside a
 * registry write (a listener of the map's own events lets the map go) registers none after
 * it. The wait for the rasterizations is the only one the pass has: every read and write of the
 * map's image registry follows it in one synchronous run, so no write is left in flight to land
 * after a cancel. The bitmaps it rasterized stay in the cache: they belong to no map.
 *
 * It never rejects. A sprite that cannot be drawn stays missing, and so does every sprite of a
 * map removed under the pass, whose registry throws.
 */
const warmMarkerIcons = async (
  map: MapLibreMap,
  icons: IconProvider,
  isCancelled: () => boolean,
): Promise<void> => {
  try {
    if (isCancelled()) {
      return;
    }

    const sprites = collectPrebakeSprites(icons);

    // Run every rasterization in parallel: independent canvas work, with no shared state
    // beyond the cache writes ensureBitmap funnels through. allSettled, so one glyph the
    // decoder refuses does not abort the rest of the pass.
    await Promise.allSettled(sprites.map((sprite) => ensureBitmap(sprite.svg)));

    for (const sprite of sprites) {
      if (isCancelled()) {
        return;
      }

      registerRasterizedSprite(map, sprite);
    }

    if (isCancelled()) {
      return;
    }

    // The fixed direction chevron rides with the marker vocabulary, so it is warm at
    // construction and registered again after every style replay. It is one sprite drawn
    // synchronously, outside the icon and colour cross product.
    addDirectionArrowImage(map);
  } catch {
    // A removed map's registry throws, and a provider's own lookup may. Either way the
    // sprites stay missing, the missing-image resolver answers for them, and the pass settles:
    // its callers do not await it.
  }
};

/**
 * PREBAKE_IDLE_TIMEOUT_MS caps how long the warm pass may wait for an idle frame.
 * A map that never goes idle (a continuous drag from the first paint) still gets
 * its sprites within this budget rather than never.
 */
const PREBAKE_IDLE_TIMEOUT_MS = 2_000;

/**
 * schedulePrebakeMarkerIcons runs the warm pass off the critical path.
 *
 * The vocabulary is a cross product (every WaypointIcon across the default
 * palette, plus the POI categories) so it grows multiplicatively with the enum
 * and is well into the hundreds of sprites. Each one is an SVG decode plus a
 * canvas draw on the main thread, which is precisely the thread the map needs
 * while it is loading its style and painting its first tiles.
 *
 * Deferring costs nothing in correctness: the missing-image resolver already answers
 * any id the warm pass has not reached, one sprite at a time and only for the icons a
 * given itinerary actually uses, strictly less work than the full cross product.
 * The warm pass exists to keep that resolver off the hot path for the common
 * vocabulary, not to be the only thing that can register a sprite.
 *
 * The setStyle replay does NOT go through here: it re-registers from a cache that
 * is already hot, which is a fan-out of synchronous map writes that must land
 * before the replayed tiles reference the ids.
 *
 * @returns A function that cancels the pass, for the owner of the map to call when the map
 * goes away. Called before the pass starts, the pass never runs. Called while its sprites
 * rasterize, none of them is registered. Once it is called the pass reads and writes nothing
 * more on the map, whatever it had in flight. Calling it again, or after the pass ended, does
 * nothing.
 */
export const schedulePrebakeMarkerIcons = (map: MapLibreMap, icons: IconProvider): (() => void) => {
  let cancelled = false;
  const warm = (): void => {
    // Not awaited: the pass runs on its own turn and never rejects.
    void warmMarkerIcons(map, icons, () => cancelled);
  };

  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(warm, { timeout: PREBAKE_IDLE_TIMEOUT_MS });

    return () => {
      cancelled = true;
      cancelIdleCallback(handle);
    };
  }

  // No idle scheduler (older Safari, and the happy-dom test environment): a macro
  // task still yields to the current frame's paint, which is the point.
  const timer = setTimeout(warm, 0);

  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
};
