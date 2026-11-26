/**
 * The stripes and the warning icon a restricted stretch of a route is drawn with.
 *
 * A restricted stretch is drawn in two places that must be indistinguishable: the layers an
 * itinerary's tiles grow over their `itinerary_restrictions` source-layer, and the live line a
 * segment edit draws over the route it has just routed. Both build their layers here, so a
 * stretch the user saw while routing is the stretch the saved itinerary shows.
 *
 * A kind is told from another by its colour and its glyph alone. The stripe pattern of a kind is
 * drawn in its colour on a white ground, which reads over a route of any colour, the kind's own
 * included; the icon is the marker sprite of the kind's glyph on a disc of that colour, so the
 * missing-image resolver that answers a waypoint's sprite answers it too.
 *
 * Every expression falls back to `restricted`, the kind `roadAccessKindOf` gives a value it does
 * not name: a kind the tiles gain later is drawn as a restriction rather than as nothing.
 */

import type {
  ExpressionSpecification,
  LineLayerSpecification,
  SymbolLayerSpecification,
} from "maplibre-gl";

import { ROAD_ACCESS_KINDS, type RoadAccessKind } from "../../data/rules/roadAccess.js";
import { waypointIconImageId } from "../../icons/rules/sprites.js";
import {
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
  itineraryLineLayout,
  roadAccessIconLayerId,
  roadAccessLineLayerOf,
  roadAccessStripeLayerId,
} from "../../layers/rules/itineraries.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { TileSource } from "../../rules/types.js";
import { zoomInterpolatedWidth } from "./itineraryLine.js";
import { defaultMapPaint } from "./paint.js";
import { roadAccessColors, roadAccessGlyph } from "./roadAccessColors.js";

/** The kind a feature whose `kind` the vocabulary does not name is drawn as. */
const FALLBACK_KIND: RoadAccessKind = "restricted";

/**
 * ROAD_ACCESS_STRIPE_IMAGE_PREFIX is the head of the image id a kind's stripe pattern is
 * registered under: `road-access-stripe-` followed by the kind. The stripe layer names it and
 * the sprite module registers it, and answers a missing image, under the same id.
 */
export const ROAD_ACCESS_STRIPE_IMAGE_PREFIX = "road-access-stripe-";

/** roadAccessStripeImageId names the stripe pattern of one kind. */
export const roadAccessStripeImageId = (kind: RoadAccessKind): string =>
  `${ROAD_ACCESS_STRIPE_IMAGE_PREFIX}${kind}`;

/**
 * roadAccessIconImageId names the sprite a kind's warning icon is drawn with: the marker sprite
 * of the kind's glyph in the kind's colour.
 */
export const roadAccessIconImageId = (kind: RoadAccessKind): string =>
  waypointIconImageId(roadAccessGlyph(kind), roadAccessColors[kind]);

/**
 * ROAD_ACCESS_STRIPE_OPACITY is the opacity the stripes paint at: below full, so the route
 * under them still shows through a little and the stretch reads as a mark on the route rather
 * than as a second line.
 */
export const ROAD_ACCESS_STRIPE_OPACITY = 0.9;

/**
 * ROAD_ACCESS_ICON_SIZE scales the 48 pixel marker sprite to the size a waypoint's marker is
 * drawn at, so a warning on the route reads as clearly as the stops along it.
 */
const ROAD_ACCESS_ICON_SIZE = 0.7;

/**
 * kindMatch builds a `match` on a feature's `kind` that answers each kind's value, and the
 * fallback kind's for a kind the vocabulary does not name.
 */
const kindMatch = (answer: (kind: RoadAccessKind) => string): ExpressionSpecification => {
  const [first, ...rest] = ROAD_ACCESS_KINDS;

  return [
    "match",
    ["get", "kind"],
    first,
    answer(first),
    ...rest.flatMap((kind) => [kind, answer(kind)]),
    answer(FALLBACK_KIND),
  ];
};

/**
 * roadAccessStripePattern is the `line-pattern` a stripe layer paints: the stripe image of each
 * feature's kind.
 */
const roadAccessStripePattern = (): ExpressionSpecification => kindMatch(roadAccessStripeImageId);

/**
 * roadAccessIconImage is the `icon-image` an icon layer stamps: the warning sprite of each
 * feature's kind.
 */
const roadAccessIconImage = (): ExpressionSpecification => kindMatch(roadAccessIconImageId);

/** What a restricted-stretch layer needs to know, whichever of the two it is. */
interface RoadAccessLayerOptions {
  readonly id: string;
  readonly source: string;
  /** The highest zoom the layer draws at. */
  readonly maxzoom?: number | undefined;
  /** The lowest zoom the layer draws at. */
  readonly minzoom?: number | undefined;
  /** The vector source-layer, for stretches drawn from tiles rather than from GeoJSON. */
  readonly sourceLayer?: string | undefined;
  /**
   * Whether the layer is drawn. A hidden layer keeps its place in the style, so showing it again
   * costs no tile fetch, and a hidden icon answers no click.
   *
   * @default true
   */
  readonly visible?: boolean | undefined;
  /**
   * The width the stripes are drawn at, the width of the line they mark.
   *
   * @default The itinerary line's own zoom-interpolated width.
   */
  readonly width?: number | ExpressionSpecification | undefined;
}

/** Names `source-layer` and each zoom bound only when held, as the itinerary stroke does. */
const optionalFields = (
  options: RoadAccessLayerOptions,
): Partial<Pick<LineLayerSpecification, "maxzoom" | "minzoom" | "source-layer">> => ({
  ...(options.maxzoom === undefined ? {} : { maxzoom: options.maxzoom }),
  ...(options.minzoom === undefined ? {} : { minzoom: options.minzoom }),
  ...(options.sourceLayer === undefined ? {} : { "source-layer": options.sourceLayer }),
});

/** The layout `visibility` a layer is created with: none when it is asked hidden. */
const visibilityOf = (options: RoadAccessLayerOptions): { visibility?: "none" | undefined } =>
  options.visible === false ? { visibility: "none" } : {};

/**
 * roadAccessStripeSpec is the stripe layer: each stretch drawn over the route it marks in the
 * stripe pattern of its kind, at the route's width and caps.
 */
export const roadAccessStripeSpec = (options: RoadAccessLayerOptions): LineLayerSpecification => ({
  ...optionalFields(options),
  id: options.id,
  layout: { ...itineraryLineLayout, ...visibilityOf(options) },
  paint: {
    "line-opacity": ROAD_ACCESS_STRIPE_OPACITY,
    "line-pattern": roadAccessStripePattern(),
    "line-width": options.width ?? zoomInterpolatedWidth(defaultMapPaint.itinerary.lineWidthStops),
  },
  source: options.source,
  type: "line",
});

/**
 * roadAccessIconSpec is the icon layer: the warning icon of each stretch's kind, one at the
 * middle of the stretch and kept upright whatever way the route runs.
 *
 * The icon sits at the stretch's middle however short the stretch is on screen, so a stretch of
 * a few hundred meters keeps its warning at the zoom a waypoint shows at. The icons give way to
 * one another where stretches crowd, so a dense route shows the icons that fit rather than a
 * pile of them.
 */
export const roadAccessIconSpec = (options: RoadAccessLayerOptions): SymbolLayerSpecification => ({
  ...optionalFields(options),
  id: options.id,
  layout: {
    "icon-allow-overlap": false,
    "icon-ignore-placement": false,
    "icon-image": roadAccessIconImage(),
    "icon-rotation-alignment": "viewport",
    "icon-size": ROAD_ACCESS_ICON_SIZE,
    // Placed along the line, MapLibre stamps an icon only where the stretch is at least as long
    // as the icon on screen, which drops every short stretch once the map zooms out. Placed at
    // the line's center, an icon with no text is anchored whatever the stretch's length.
    "symbol-placement": "line-center",
    ...visibilityOf(options),
  },
  paint: { "icon-opacity": 1 },
  source: options.source,
  type: "symbol",
});

/**
 * UNSTATED_LINE_WIDTH is the width MapLibre draws a line that states none at, in pixels: the
 * width of the stripes over such a line, which cover the route they mark.
 */
const UNSTATED_LINE_WIDTH = 1;

/** RoadAccessLayer is one layer a source's restricted stretches are drawn on, and its rank. */
interface RoadAccessLayer {
  /** The layer, as MapLibre's style specification writes it. */
  readonly layer: LineLayerSpecification | SymbolLayerSpecification;
  /** The band it is placed at. */
  readonly rank: LayerRank;
}

/**
 * roadAccessLayersOf answers the layers an itinerary source's restricted stretches are drawn on,
 * with the rank each is placed at, or none for a source that draws no itinerary line.
 *
 * One pair per source, beside its first itinerary line that is no casing, over the
 * `itinerary_restrictions` source-layer no specification declares a layer for, binding the line's
 * own source. The stripes take the line's width, so they cover the route they mark, and its zoom
 * window, at the restriction rank: over the lines and under the direction chevrons. The warning
 * icons take the zoom window of the source's waypoints, the line's where it lists none, at the
 * rank of the itinerary points, so a warning is read over the route.
 *
 * Shown by default. `visible: false` is a host's choice to hide every source's stretches, and
 * `hidden` the layers a caller hid by id; either has a layer born hidden.
 *
 * @param source The tile source, as the Tile API's specification lists it.
 * @param options Whether the stretches are shown, and the ids of the layers hidden.
 * @returns The stripes then the icons, each with its rank, or an empty list.
 */
export const roadAccessLayersOf = (
  source: TileSource,
  options: {
    readonly hidden?: ReadonlySet<string> | undefined;
    readonly visible?: boolean | undefined;
  } = {},
): RoadAccessLayer[] => {
  const line = roadAccessLineLayerOf(source);
  if (line === undefined) {
    return [];
  }

  const sourceId = line.source ?? source.id;
  const points = source.layers.find((layer) => layer.source_layer === ITINERARY_POINT_SOURCE_LAYER);
  const stripeLayerId = roadAccessStripeLayerId(line.id);
  const iconLayerId = roadAccessIconLayerId(line.id);
  const shown = (id: string): boolean =>
    options.visible !== false && options.hidden?.has(id) !== true;

  return [
    {
      layer: roadAccessStripeSpec({
        id: stripeLayerId,
        maxzoom: line.zoom_max,
        minzoom: line.zoom_min,
        source: sourceId,
        sourceLayer: ITINERARY_RESTRICTION_SOURCE_LAYER,
        visible: shown(stripeLayerId),
        // The specification types a paint value as the contract's own JSON; a line's width is a
        // number or an expression in it.
        width:
          (line.paint?.["line-width"] as number | ExpressionSpecification | undefined) ??
          UNSTATED_LINE_WIDTH,
      }),
      rank: LayerRank.ITINERARY_RESTRICTION,
    },
    {
      layer: roadAccessIconSpec({
        id: iconLayerId,
        maxzoom: points?.zoom_max ?? line.zoom_max,
        minzoom: points?.zoom_min ?? line.zoom_min,
        source: sourceId,
        sourceLayer: ITINERARY_RESTRICTION_SOURCE_LAYER,
        visible: shown(iconLayerId),
      }),
      rank: LayerRank.ITINERARY_POINT,
    },
  ];
};
