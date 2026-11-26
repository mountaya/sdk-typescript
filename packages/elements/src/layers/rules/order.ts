/**
 * The deterministic stacking order for the layers this package owns above a base style.
 *
 * The ranking is arithmetic over source-layer names: a number per band, spaced so a band added
 * between two neighbours takes a value between them, and a table a consumer can patch. Nothing
 * here reads a live map, which is what lets a build step, a server deciding what a tile layer
 * should look like, or a second language reproduce the same z-order this package draws.
 *
 * Resolving a rank into a MapLibre `beforeId` is the half that needs a live map, and it lives
 * in `compose/rules/layerOrder.ts` beside the facade that calls it.
 */

import type { TileLayer } from "../../rules/types.js";
import {
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
} from "./itineraries.js";
import { ZONE_FILL_SOURCE_LAYER } from "./zones.js";

/**
 * POI_SOURCE_LAYER_NAMES are the vector source-layers that carry points of interest. `road`
 * carries the parking-aisle line.
 *
 * A tuple rather than a bare set, because the names do double duty: the set derived below
 * answers runtime membership, while the tuple's literal types key the rank table so a name
 * added here that nobody ranks refuses to compile.
 */
export const POI_SOURCE_LAYER_NAMES = [
  "parking",
  "poi_accommodation",
  "poi_food",
  "poi_healthcare",
  "poi_tourism",
  "road",
  "street_furniture",
] as const;

/**
 * poiSourceLayers is the same list as a set, for membership checks.
 *
 * These are also the OpenMapTiles layers the vector base styles carry, which is why this is
 * exported rather than kept private: querying features under the cursor means naming the
 * same set, and a consumer that does so from its own copy gets a query that silently stops
 * matching the ranking the moment either list moves.
 */
export const poiSourceLayers: ReadonlySet<string> = new Set<string>(POI_SOURCE_LAYER_NAMES);

/**
 * LayerRank is the deterministic stacking order, bottom to top, for the layers this package
 * owns above the base style. A layer's rank decides where it inserts relative to the
 * others, so **z-order never depends on add order**: an overlay added after an itinerary can
 * never cover it. A numeric comparison of two ranks gives the stacking order directly, and
 * the values are spaced rather than consecutive so a band added between two neighbours takes
 * a number between them instead of renumbering everything above it. A rank is any number, so a
 * consumer's own band is written as the number it sits at:
 * `layerRanks: { my_overlay: LayerRank.POI + 2 }` reads the same as `82`, between the points of
 * interest and the itinerary's waypoints.
 *
 * This is the single most valuable convention in the package, because it is the one an
 * integrator would otherwise rediscover as a bug report: layers added in the order the user
 * happened to click them, and a hillshade drawn over the itinerary it was meant to sit under.
 *
 * `ZONE` bands the zones overlay (each polygon and its outline) between the Street View
 * coverage and itinerary line ranks, so zones draw above terrain and generic overlays but
 * beneath routed segments and waypoint symbols. `ITINERARY_FOCUS` bands the geometry a map
 * draws over its itinerary lines from data, an itinerary being planned and the leg a reader points
 * at, just above the lines and beneath their restricted stretches, so the order the calls arrive
 * in never stacks it under the route it lights. `ITINERARY_RESTRICTION` bands the restricted
 * stretches of a route (the stripes drawn along a stretch that follows a way restricting who may
 * pass) directly over the itinerary lines they mark, and below the direction indicator, so a
 * restriction is never painted under the line it qualifies and the arrows still read across it.
 * A stretch's warning icon takes `ITINERARY_POINT` instead: symbols give way to the symbols
 * stacked above them, and a warning must not be the one that gives way to a chevron.
 * `ITINERARY_DIRECTION` bands the synthetic
 * direction indicator (the animated flow line plus the chevron symbols) directly above the
 * itinerary lines, so the arrows and flow draw on top of their own itineraries yet below POIs
 * and waypoint symbols. `STREETVIEW_CORRIDOR` bands the Street View droppable-zone band
 * directly above the itinerary line and direction so the corridor reads over the itinerary, yet
 * below POI and itinerary point symbols so those stay legible while the pegman drags. `POI`
 * sits between `STREETVIEW_CORRIDOR` and `ITINERARY_POINT`, so the POIs overlay draws above
 * routed segments (a route never hides a POI) yet below itinerary point symbols.
 *
 * `CHROME` is the ceiling, and it bands what the user is doing rather than what they are
 * looking at: a draft marker being dragged, the live direction indicators on a segment under
 * edit, a search result highlighted from a list. Those are transient, they are the subject of
 * the interaction, and they must not be buried by content that happens to arrive during it,
 * which is exactly what happens to an unranked layer, since anchoring returns "on top" when
 * it finds nothing ranked higher and the next ranked add therefore lands above.
 *
 * Base-style layers carry no rank and always sit beneath everything here. Markers are DOM
 * elements anchored to the map container, not style layers, so they sit above the canvas
 * and are not ranked.
 */
export enum LayerRank {
  HILLSHADE = 10,
  OVERLAY = 20,
  STREETVIEW_COVERAGE = 30,
  ZONE = 40,
  ITINERARY_LINE = 50,
  ITINERARY_FOCUS = 52,
  ITINERARY_RESTRICTION = 55,
  ITINERARY_DIRECTION = 60,
  STREETVIEW_CORRIDOR = 70,
  POI = 80,
  ITINERARY_POINT = 90,
  CHROME = 100,
}

/**
 * KnownRankedSourceLayer is every source-layer name this package itself draws from: the
 * itinerary and zone tile-contract names plus the POI set. The union is spelled from the
 * constants rather than as strings, so a constant whose value moves takes the rank table's
 * keys with it.
 */
type KnownRankedSourceLayer =
  | typeof ITINERARY_LINE_SOURCE_LAYER
  | typeof ITINERARY_POINT_SOURCE_LAYER
  | typeof ITINERARY_RESTRICTION_SOURCE_LAYER
  | typeof ZONE_FILL_SOURCE_LAYER
  | (typeof POI_SOURCE_LAYER_NAMES)[number];

/**
 * rankByKnownSourceLayer is the rank table, typed over the full union so it is
 * compile-time exhaustive: a source-layer added to the constants above without a deliberate
 * rank here refuses to compile, instead of silently falling to the OVERLAY band and
 * rendering under the itinerary.
 */
const rankByKnownSourceLayer: Record<KnownRankedSourceLayer, LayerRank> = {
  [ITINERARY_LINE_SOURCE_LAYER]: LayerRank.ITINERARY_LINE,
  [ITINERARY_POINT_SOURCE_LAYER]: LayerRank.ITINERARY_POINT,
  [ITINERARY_RESTRICTION_SOURCE_LAYER]: LayerRank.ITINERARY_RESTRICTION,
  [ZONE_FILL_SOURCE_LAYER]: LayerRank.ZONE,
  parking: LayerRank.POI,
  poi_accommodation: LayerRank.POI,
  poi_food: LayerRank.POI,
  poi_healthcare: LayerRank.POI,
  poi_tourism: LayerRank.POI,
  road: LayerRank.POI,
  street_furniture: LayerRank.POI,
};

/**
 * tileSourceLayerRanks maps each known source-layer to the band its layers draw in.
 *
 * Among the layers added above the base style, each family has source-layer names only it
 * uses (itineraries `itinerary_lines`/`itinerary_points`/`itinerary_restrictions`, zones
 * `fills`, POIs the set above), so the source-layer alone classifies a manifest layer
 * unambiguously. A zone's area and its outline band together, because the geometry kind that
 * paints a source-layer never changes its rank.
 *
 * A RECORD rather than a `ReadonlyMap`, because it is not only a constant.
 * `MapPaint.layerRanks` lets a consumer patch it (a product whose own overlay has to draw above
 * the itinerary line can answer this table rather than only read it), and a patch is folded
 * with `mergeSection`, which merges objects and replaces everything else. A Map would be
 * replaced wholesale by any patch touching it, so "add one band" would mean restating every
 * entry.
 *
 * Widened from {@link rankByKnownSourceLayer}'s exhaustive union to an open string key for the
 * same reason: a consumer's own tiles carry source-layers this package has never heard of, and
 * those are exactly the ones with no default to keep.
 */
export const tileSourceLayerRanks: Readonly<Record<string, number>> = rankByKnownSourceLayer;

/**
 * rankForTileLayer maps a manifest tile layer to its stacking rank. Hillshade shades the
 * terrain, so it sits at the bottom whatever source-layer its data rides in; every other
 * layer takes the rank its source-layer holds in the table it is handed, and one the table does
 * not know is a generic overlay: the documented fallback for a source-layer this package has
 * never heard of.
 *
 * `ranks` is the SEAM, and it is the second parameter rather than a module constant because "what
 * paints over what" is half of how a map looks: a consumer whose own overlay has to sit above the
 * itinerary line says so by answering the table. `MapPaint.layerRanks` is where a patch lands;
 * `MountayaMap` resolves it once and passes the result here.
 *
 * @param layer The manifest tile layer, read for its `type` and its `source_layer`.
 * @param ranks The rank table to read. Defaults to {@link tileSourceLayerRanks}, the shipped one.
 * @returns The layer's rank: a member of {@link LayerRank}, or the number a patched table states.
 */
export const rankForTileLayer = (
  layer: TileLayer,
  ranks: Readonly<Record<string, number>> = tileSourceLayerRanks,
): number => {
  if (layer.type === "hillshade") {
    return LayerRank.HILLSHADE;
  }

  // An own key alone: a consumer's source layer named `constructor` or `toString` is one the
  // table does not know, and a plain read would answer the member every object inherits.
  const rank = Object.hasOwn(ranks, layer.source_layer) ? ranks[layer.source_layer] : undefined;

  return rank ?? LayerRank.OVERLAY;
};
