import { expect, expectTypeOf, test } from "vite-plus/test";

import type { TileLayer } from "../../rules/types.js";
import {
  ITINERARY_LINE_SOURCE_LAYER,
  ITINERARY_POINT_SOURCE_LAYER,
  ITINERARY_RESTRICTION_SOURCE_LAYER,
} from "./itineraries.js";
import {
  LayerRank,
  POI_SOURCE_LAYER_NAMES,
  rankForTileLayer,
  tileSourceLayerRanks,
} from "./order.js";
import { ZONE_FILL_SOURCE_LAYER } from "./zones.js";

/**
 * tileLayer builds a minimal manifest tile layer with the fields the rank lookup reads
 * (type + source_layer); the rest are filled with inert defaults.
 */
const tileLayer = (type: TileLayer["type"], sourceLayer: string): TileLayer => ({
  id: `${type}-${sourceLayer}`,
  key: sourceLayer,
  layout: null,
  paint: null,
  source: "src",
  source_layer: sourceLayer,
  type,
  zoom_max: 22,
  zoom_min: 0,
});

test("the ranks order bottom to top from hillshade up to itinerary points", () => {
  // The stacking order is the contract the whole module rests on, so it is asserted
  // explicitly: a numeric comparison of two ranks gives their z-order.
  expect(LayerRank.HILLSHADE).toBeLessThan(LayerRank.OVERLAY);
  expect(LayerRank.OVERLAY).toBeLessThan(LayerRank.STREETVIEW_COVERAGE);
  expect(LayerRank.STREETVIEW_COVERAGE).toBeLessThan(LayerRank.ZONE);
  expect(LayerRank.ZONE).toBeLessThan(LayerRank.ITINERARY_LINE);
  // A restricted stretch's stripes and icons draw over the line they mark, and below the
  // direction indicator, which bands above both so the arrows draw on top of their own
  // itineraries, yet below POIs and waypoint symbols.
  expect(LayerRank.ITINERARY_LINE).toBeLessThan(LayerRank.ITINERARY_RESTRICTION);
  expect(LayerRank.ITINERARY_RESTRICTION).toBeLessThan(LayerRank.ITINERARY_DIRECTION);
  // The Street View corridor band draws above the itinerary line + direction so it reads over
  // the itinerary, yet below POI and itinerary point symbols so those stay legible.
  expect(LayerRank.ITINERARY_DIRECTION).toBeLessThan(LayerRank.STREETVIEW_CORRIDOR);
  expect(LayerRank.STREETVIEW_CORRIDOR).toBeLessThan(LayerRank.POI);
  // POIs draw above routed segments + the direction indicator but below itinerary point
  // symbols.
  expect(LayerRank.POI).toBeLessThan(LayerRank.ITINERARY_POINT);
  // Interaction chrome is the ceiling: a draft marker being dragged or a highlighted search
  // result is the subject of what the user is doing, and content arriving mid-interaction
  // must not land on top of it.
  expect(LayerRank.ITINERARY_POINT).toBeLessThan(LayerRank.CHROME);
});

test("CHROME is the highest rank there is", () => {
  // Asserted against the whole enum rather than against its neighbour, so a band added above
  // it later fails here instead of quietly burying the thing the user is holding.
  const ranks = Object.values(LayerRank).filter(
    (value): value is number => typeof value === "number",
  );

  expect(Math.max(...ranks)).toBe(LayerRank.CHROME);
});

test("consecutive ranks leave room between them for a band added later", () => {
  // Spacing is what keeps a new band from renumbering the ones above it. Every consumer
  // naming a rank names the SYMBOL, so a renumber is invisible to a type-check and to a
  // reviewer: the layer simply lands in a different place on somebody's map.
  const ordered = [
    LayerRank.HILLSHADE,
    LayerRank.OVERLAY,
    LayerRank.STREETVIEW_COVERAGE,
    LayerRank.ZONE,
    LayerRank.ITINERARY_LINE,
    LayerRank.ITINERARY_FOCUS,
    LayerRank.ITINERARY_RESTRICTION,
    LayerRank.ITINERARY_DIRECTION,
    LayerRank.STREETVIEW_CORRIDOR,
    LayerRank.POI,
    LayerRank.ITINERARY_POINT,
    LayerRank.CHROME,
  ];

  for (const [index, rank] of ordered.slice(1).entries()) {
    const below = ordered[index] as LayerRank;

    expect(rank - below, `${LayerRank[below]} -> ${LayerRank[rank]}`).toBeGreaterThan(1);
  }
});

test("rankForTileLayer ranks a hillshade layer at the bottom", () => {
  expect(rankForTileLayer(tileLayer("hillshade", ""))).toBe(LayerRank.HILLSHADE);
});

test("rankForTileLayer ranks hillshade at the bottom whatever its source-layer says", () => {
  // The type check outranks the source-layer table: hillshade shades the terrain underneath
  // everything, and that stays true even when its data arrives in a source-layer the table
  // would band far higher.
  expect(rankForTileLayer(tileLayer("hillshade", ITINERARY_LINE_SOURCE_LAYER))).toBe(
    LayerRank.HILLSHADE,
  );
});

test("rankForTileLayer ranks the itinerary line source-layer as ITINERARY_LINE", () => {
  expect(rankForTileLayer(tileLayer("line", ITINERARY_LINE_SOURCE_LAYER))).toBe(
    LayerRank.ITINERARY_LINE,
  );
});

test("rankForTileLayer ranks the itinerary restriction source-layer as ITINERARY_RESTRICTION", () => {
  expect(rankForTileLayer(tileLayer("line", ITINERARY_RESTRICTION_SOURCE_LAYER))).toBe(
    LayerRank.ITINERARY_RESTRICTION,
  );
});

test("rankForTileLayer ranks the itinerary point source-layer as ITINERARY_POINT", () => {
  expect(rankForTileLayer(tileLayer("symbol", ITINERARY_POINT_SOURCE_LAYER))).toBe(
    LayerRank.ITINERARY_POINT,
  );
});

test("rankForTileLayer ranks the POIs overlay source-layers as POI", () => {
  // Every source-layer the POIs overlay draws from bands at the POI rank, so the whole
  // overlay (parking fill/aisle/symbol included) sits as one tier.
  for (const sourceLayer of [
    "parking",
    "poi_accommodation",
    "poi_food",
    "poi_healthcare",
    "poi_tourism",
    "road",
    "street_furniture",
  ]) {
    expect(rankForTileLayer(tileLayer("symbol", sourceLayer))).toBe(LayerRank.POI);
  }
});

test("rankForTileLayer ranks the zone source-layer (fills) as ZONE", () => {
  // A zone is one polygon, carried in `fills`, and a manifest styles it as an area and an
  // outline. Both band at the ZONE rank so the whole zones overlay sits as one tier between
  // Street View coverage and the itinerary line: above terrain/overlays, below routed
  // segments and waypoint symbols. The geometry kind that paints the source-layer (fill/line)
  // does not change its rank.
  expect(rankForTileLayer(tileLayer("fill", ZONE_FILL_SOURCE_LAYER))).toBe(LayerRank.ZONE);
  expect(rankForTileLayer(tileLayer("line", ZONE_FILL_SOURCE_LAYER))).toBe(LayerRank.ZONE);
});

test("rankForTileLayer ranks any other layer as a generic overlay", () => {
  // OVERLAY is the documented fallback for a source-layer the rank table has never heard
  // of, not an error: the manifest may grow layers this package predates, and those band
  // as generic overlays until a rank is declared for them.
  expect(rankForTileLayer(tileLayer("fill", "weather"))).toBe(LayerRank.OVERLAY);
  // A name that merely looks zone-ish (not the exact contract source-layer) is a generic
  // overlay: only `fills` classifies as a zone. The zone tiles carry no `points` layer, so a
  // `points` layer from some other source is a generic overlay too.
  expect(rankForTileLayer(tileLayer("line", "zone_lines"))).toBe(LayerRank.OVERLAY);
  expect(rankForTileLayer(tileLayer("circle", "points"))).toBe(LayerRank.OVERLAY);
});

test("the rank table bands exactly the itinerary, zone and POI source-layers", () => {
  // Both directions at once: a known source-layer missing from the table would fall to the
  // OVERLAY band and render under the itinerary, and a table key matching no known constant
  // would rank tiles that never arrive. The table is compile-time exhaustive too, but this
  // pins the runtime artifact the rank lookup actually reads.
  const known = [
    ITINERARY_LINE_SOURCE_LAYER,
    ITINERARY_POINT_SOURCE_LAYER,
    ITINERARY_RESTRICTION_SOURCE_LAYER,
    ZONE_FILL_SOURCE_LAYER,
    ...POI_SOURCE_LAYER_NAMES,
  ];

  expect(Object.keys(tileSourceLayerRanks).sort()).toEqual([...known].sort());
});

test("no rank table entry is the OVERLAY fallback", () => {
  // OVERLAY is what rankForTileLayer returns for a source-layer it does not know. A known
  // name mapped to it would be indistinguishable from that fallback, so a typo'd or
  // half-added entry could hide behind the very band unknowns are meant to land in.
  for (const [sourceLayer, rank] of Object.entries(tileSourceLayerRanks)) {
    expect(rank, sourceLayer).not.toBe(LayerRank.OVERLAY);
  }
});

test("a source layer named like a member every object inherits is a generic overlay", () => {
  // The table is open to a consumer's own tiles, whose source layers are their own names. Read
  // with a plain property read, `toString` answers a function where a rank is promised.
  for (const sourceLayer of ["constructor", "toString", "hasOwnProperty", "__proto__"]) {
    expect(rankForTileLayer(tileLayer("line", sourceLayer)), sourceLayer).toBe(LayerRank.OVERLAY);
  }
});

test("a layer takes the rank the table it is handed states, and no other table's", () => {
  // The second parameter is the seam `MapPaint.layerRanks` lands on: a consumer's own overlay
  // above the itinerary line, and a shipped band moved.
  const ranks = {
    ...tileSourceLayerRanks,
    [ITINERARY_LINE_SOURCE_LAYER]: LayerRank.OVERLAY,
    weather: LayerRank.CHROME,
  };

  expect(rankForTileLayer(tileLayer("fill", "weather"), ranks)).toBe(LayerRank.CHROME);
  expect(rankForTileLayer(tileLayer("line", ITINERARY_LINE_SOURCE_LAYER), ranks)).toBe(
    LayerRank.OVERLAY,
  );
  // A source layer the handed table leaves out is a generic overlay, shipped band or not.
  expect(
    rankForTileLayer(tileLayer("fill", ZONE_FILL_SOURCE_LAYER), { weather: LayerRank.POI }),
  ).toBe(LayerRank.OVERLAY);
  // Hillshade sits at the bottom whatever the table says of its source layer.
  expect(rankForTileLayer(tileLayer("hillshade", "weather"), ranks)).toBe(LayerRank.HILLSHADE);
});

test("a rank between two of LayerRank's is any number, and draws between them", () => {
  // A consumer's band above the itinerary line and below its restricted stretches, written as the
  // number it is. The literal is typed against the parameter, so a rank type narrower than a
  // number refuses it at compile time.
  expect(rankForTileLayer(tileLayer("line", "mine"), { mine: 52 })).toBe(52);
  expectTypeOf(rankForTileLayer).returns.toEqualTypeOf<number>();
});
