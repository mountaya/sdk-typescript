import type { Polygon, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";

import type { DataSchema } from "@mountaya/client";

import type { MapEventEngine } from "../../compose/engines/events.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import type { IconProvider } from "../../icons/index.js";
import { LayerRank } from "../../layers/rules/order.js";
import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { accentHexAt } from "../rules/accentColor.js";
import type { BoundingBox, SearchHighlight } from "../rules/contract.js";
import {
  hasMarkerIconPath,
  loadPoiIcon,
  poiCategoryStyles,
  poiIconImageId,
  refuseUndrawableProvider,
} from "../rules/icons.js";

// The transient sources and layer ids the search highlight uses. Held as module-level constants
// so the renders and the teardown reference the same byte and a change drifts in one place.
const SEARCH_HIGHLIGHT_SOURCE = "search-highlight";
const SEARCH_HIGHLIGHT_ENDPOINTS_SOURCE = "search-highlight-endpoints";
const SEARCH_HIGHLIGHT_HALO_LAYER = "search-highlight-halo";
const SEARCH_HIGHLIGHT_CASING_LAYER = "search-highlight-casing";
const SEARCH_HIGHLIGHT_LINE_LAYER = "search-highlight-line";
const SEARCH_HIGHLIGHT_ENDPOINTS_LAYER = "search-highlight-endpoints";
const SEARCH_HIGHLIGHT_BOUNDS_FILL_LAYER = "search-highlight-bounds-fill";
const SEARCH_HIGHLIGHT_BOUNDS_LAYER = "search-highlight-bounds";
const SEARCH_HIGHLIGHT_POI_LAYER = "search-highlight-poi";
const SEARCH_HIGHLIGHT_PLACE_LAYER = "search-highlight-place";

// The way is drawn as a stack read from the bottom up: a soft halo in the accent that lifts it
// off whatever it runs over, a white casing that separates it from the tiles' own lines, and the
// line in the accent on top. The widths are pixels.
const SEARCH_HIGHLIGHT_HALO_WIDTH = 16;
const SEARCH_HIGHLIGHT_HALO_OPACITY = 0.25;
const SEARCH_HIGHLIGHT_HALO_BLUR = 6;
const SEARCH_HIGHLIGHT_CASING_WIDTH = 8;
const SEARCH_HIGHLIGHT_CASING_COLOR = "#ffffff";
const SEARCH_HIGHLIGHT_LINE_WIDTH = 5;
// The way's two ends, as accent dots ringed in white, so a reader sees where the answer starts
// and stops along roads that carry on past it.
const SEARCH_HIGHLIGHT_ENDPOINT_RADIUS = 5;
const SEARCH_HIGHLIGHT_ENDPOINT_STROKE_WIDTH = 2;
// The bbox-rectangle fallback: a faint wash of the accent over the extent, outlined dashed and
// thinner than the polyline, so it reads as an "approximate extent" rather than the way itself.
const SEARCH_HIGHLIGHT_BOUNDS_FILL_OPACITY = 0.08;
const SEARCH_HIGHLIGHT_BOUNDS_WIDTH = 2;
// The dash pattern for the bbox-rectangle fallback. The 2:2 ratio reads as "approximate" across
// zoom levels without looking too sparse.
const SEARCH_HIGHLIGHT_BOUNDS_DASHARRAY = [2, 2] as const;
// The POI symbol layer's icon-size. Mirrors the size the tile overlay renders a POI at, so the
// search-result marker pixel-overlaps the tile-rendered POI at the zoom levels where both are
// visible. A place's pin is the same sprite, so it takes the same size.
const SEARCH_HIGHLIGHT_POI_ICON_SIZE = 0.7;
// The glyph a place's pin carries: a point, the generic answer to "where", since a place has no
// category of its own. A glyph set without it draws the plain map pin instead.
const PLACE_PIN_GLYPH = "point";
const PLACE_PIN_FALLBACK_GLYPH = "map-pin";

/**
 * isUsableLineString returns true when the position list carries enough vertices
 * to render a line layer. A single point (or empty list) would render nothing,
 * so the way variant uses this to decide between the polyline path and the
 * bounds-or-pin fallback chain.
 */
const isUsableLineString = (coordinates: Position[] | undefined): coordinates is Position[] =>
  coordinates !== undefined && coordinates.length >= 2;

/**
 * tracedBounds reads a way's bounds as the rectangle the highlight traces, or null when they
 * trace none and the way falls through to the pin at its anchor.
 *
 * A box whose west edge is east of its east edge crosses the antimeridian, which is how GeoJSON
 * writes one and how a way's bounds arrive from the wire. It is answered with its east edge a
 * turn further east, past 180, the form every box of this package takes across the line, so the
 * ring runs the short way over it and the renderer draws it on both sides.
 *
 * @returns The box as traced, or null when an edge is no finite number, the south edge is not
 * south of the north edge, or the east edge as traced is not east of the west edge. The last
 * case holds two meridians that are one however they are written (6 and 6, 180 and -180): a
 * rectangle of no area is an outline nobody sees. It also holds an east edge that a turn does
 * not carry past the west edge, which describes no box.
 */
const tracedBounds = (bounds: BoundingBox | undefined): BoundingBox | null => {
  if (!bounds) {
    return null;
  }

  const [west, south, east, north] = bounds;
  if (
    !Number.isFinite(west) ||
    !Number.isFinite(south) ||
    !Number.isFinite(east) ||
    !Number.isFinite(north)
  ) {
    return null;
  }

  // The width is read off the edge as traced: a west edge of 180 and an east edge of -180 are
  // written as a box across the line and are one meridian all the same.
  const tracedEast = west > east ? east + DEGREES_PER_TURN : east;
  if (south >= north || tracedEast <= west) {
    return null;
  }

  return [west, south, tracedEast, north];
};

/**
 * bboxToPolygon builds a closed-ring Polygon from a [west, south, east, north]
 * tuple. The ring runs SW → SE → NE → NW → SW and closes by repeating the
 * first coordinate, the standard GeoJSON convention so a line layer traces
 * all four edges without gaps.
 */
const bboxToPolygon = (bounds: BoundingBox): Polygon => {
  const [minLng, minLat, maxLng, maxLat] = bounds;

  return {
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
    type: "Polygon",
  };
};

/**
 * SearchHighlightLayer owns the transient render the search seam paints when a
 * user picks a result: a place pin, a POI category icon, or a way polyline /
 * dashed bounds rectangle / pin fallback chain. At most one highlight is on
 * screen at any moment: every set() tears down the previous render first, so a
 * rapid succession of selections never stacks layers, and a null payload reduces
 * to the teardown alone. It owns its own sources and layers, so the highlight never
 * interacts with the itinerary tiles or any other overlay.
 *
 * Everything it draws is in the accent the map is drawn under (`--mtya-accent`, read at the
 * map's container when a result is drawn), so the answer to a search takes the host's own
 * colour. A point of interest keeps its category's colour, the one the tiles draw it in.
 *
 * It holds no back-reference to the MapLibreClient: it takes the map, the shared
 * stacking registry, and the shared MapEventEngine (so the render gates on
 * afterStyleLoad like every other write). The dependency direction stays one-way,
 * mirroring CursorEngine and MapLockGuard.
 *
 * Its layers take the CHROME rank. A highlight is the answer to what the user just
 * picked, so it belongs at the ceiling, and going through the shared registry is
 * what keeps it there: an unranked layer is invisible to anchoring, which returns
 * "add on top" when it finds nothing ranked above, so the next ranked add lands
 * over the very thing the user asked to see.
 */
export class SearchHighlightLayer {
  // The payload the last set() rendered, held so {@link replay} can render it again onto
  // a fresh style. Null when nothing is highlighted, including after an explicit clear,
  // which is a `set(null)` like any other and so records the absence rather than leaving
  // the previous selection behind to come back on the next base-map switch.
  private lastPayload: SearchHighlight | null = null;

  /**
   * @param map The map the highlight's source and layers are added to.
   * @param placement The stacking registry its layers are ranked through.
   * @param events The event engine every write waits on for a loaded style.
   * @param icons The glyph set a POI or a place result's sprite is drawn from.
   * @throws {MountayaElementsError} When `icons.viewBox` is not a finite number above 0, or
   * `icons.strokeWidth` is not a finite number (above 0 under `stroke`, 0 or above under
   * `fill`): the sprite of every POI result would be a disc with no glyph.
   */
  constructor(
    private readonly map: MapLibreMap,
    private readonly placement: LayerPlacement,
    private readonly events: MapEventEngine,
    // The glyph set the POI result sprite is baked from. Threaded in rather than read
    // off a map handle because this layer holds the raw MapLibre map, not the facade
    // that carries the host's choice.
    private readonly icons: IconProvider,
  ) {
    refuseUndrawableProvider("SearchHighlightLayer", icons);
  }

  /**
   * set renders the transient search-result overlay for the most recent
   * selection (a place pin, a POI category icon, or a way polyline / dashed
   * bounds rectangle / pin fallback chain) tearing down any previous render
   * first so only the latest selection is visible. Passing `null` clears the
   * current highlight (idempotent: a clear with nothing on screen is a no-op).
   * The render is render-only and lives on its own transient source/layers, so
   * it never interacts with the itinerary tiles or any other overlay; the POI
   * variant reuses the tile-overlay icon + color contract so a search-result POI
   * marker pixel-overlaps the tile-rendered POI at the zoom levels where both are
   * visible.
   */
  set(payload: SearchHighlight | null): void {
    // Recorded BEFORE the gate, not inside it: `replay()` is what a base-map switch
    // calls, and a selection made while a swap is already in flight would otherwise be
    // held behind `afterStyleLoad` with nothing remembering it: the switch would
    // replay the selection before last.
    this.lastPayload = payload;

    // All renders are gated on afterStyleLoad: a setStyle in flight (a terrain
    // switch) has the previous style mid-teardown, so any addSource/addLayer
    // landing now would attach to a style that is about to be replaced. The
    // gate batches every write into the moment the next style.load fires.
    this.events.afterStyleLoad(() => {
      // Tear down any previous render first so a rapid succession of selections
      // never stacks layers, and so a null payload reduces to the teardown
      // alone, idempotent.
      this.teardown();

      if (!payload) {
        return;
      }

      switch (payload.kind) {
        case "place": {
          this.addPlacePin(payload.point);

          return;
        }

        case "poi": {
          this.addPoi(payload.category, payload.point);

          return;
        }

        case "way": {
          if (isUsableLineString(payload.coordinates)) {
            this.addWayLine(payload.coordinates);

            return;
          }

          const bounds = tracedBounds(payload.bounds);
          if (bounds) {
            this.addWayBounds(bounds);

            return;
          }

          // Neither a polyline nor a usable bbox came back; the anchor is the
          // last resort: the user still sees the where, just not the what.
          this.addPlacePin(payload.anchor);

          return;
        }
      }
    });
  }

  /**
   * replay re-renders the last highlight onto a fresh style after a base-map switch.
   * A host calls it from `setBaseTerrain` beside the other client-owned replays. A no-op
   * when nothing is highlighted.
   *
   * It exists because `afterStyleLoad` answers the wrong question for this. Every write
   * here is gated on it, which is what keeps a render off a style being torn down, but
   * the question it answers is "can the style take a layer", not "was my layer removed",
   * and `setStyle` removes every source and layer the client added. Without a replay, a
   * highlight the user picked would stay on the map's books and off the map, with nothing
   * to say so.
   *
   * `replay` rather than `replayAfterStyleReload`: this is a client-owned surface like
   * the itinerary preview, the edit direction arrows and the draft marker, not an
   * {@link EditEngine}. It needs no detach half either: it owns its own sources and
   * layers rather than delegating to a library that has to be stopped first, and `set()`
   * tears the previous render down through a teardown that is guarded on every id it
   * touches.
   */
  replay(): void {
    this.set(this.lastPayload);
  }

  /**
   * dispose tears down the current highlight (its layers, source, and place
   * pin), so a client dispose sweeps a lingering search-highlight render. It is
   * the teardown half of set(), reused so the lifecycle lives in one place.
   */
  dispose(): void {
    this.teardown();
  }

  private teardown(): void {
    // Each id goes through the registry, which removes the layer if it is there and
    // drops its rank either way, so the highlight the user moved on from stops
    // anchoring later inserts. Only one render's layers are ever standing, and a teardown
    // with nothing on screen is a no-op.
    for (const layerId of [
      SEARCH_HIGHLIGHT_HALO_LAYER,
      SEARCH_HIGHLIGHT_CASING_LAYER,
      SEARCH_HIGHLIGHT_LINE_LAYER,
      SEARCH_HIGHLIGHT_ENDPOINTS_LAYER,
      SEARCH_HIGHLIGHT_BOUNDS_FILL_LAYER,
      SEARCH_HIGHLIGHT_BOUNDS_LAYER,
      SEARCH_HIGHLIGHT_POI_LAYER,
      SEARCH_HIGHLIGHT_PLACE_LAYER,
    ]) {
      this.placement.forgetLayerRank(layerId);
    }

    for (const sourceId of [SEARCH_HIGHLIGHT_SOURCE, SEARCH_HIGHLIGHT_ENDPOINTS_SOURCE]) {
      if (this.map.getSource(sourceId)) {
        this.map.removeSource(sourceId);
      }
    }
  }

  /** accent reads the colour the highlight is drawn in, at the map's container, as `#rrggbb`. */
  private accent(): string {
    return accentHexAt(this.map.getContainer());
  }

  /**
   * addWayLine draws the selected way's polyline: a soft halo, a white casing and the line, in
   * the accent, with a dot at each end. Used when the way came back with a usable polyline; the
   * fallback chain (dashed bbox, then pin) covers the no-polyline cases.
   */
  private addWayLine(coordinates: Position[]): void {
    const color = this.accent();
    const ends = [coordinates[0], coordinates[coordinates.length - 1]].filter(
      (position): position is Position => position !== undefined,
    );

    this.map.addSource(SEARCH_HIGHLIGHT_SOURCE, {
      data: {
        geometry: { coordinates, type: "LineString" },
        properties: {},
        type: "Feature",
      },
      type: "geojson",
    });
    this.map.addSource(SEARCH_HIGHLIGHT_ENDPOINTS_SOURCE, {
      data: {
        geometry: { coordinates: ends, type: "MultiPoint" },
        properties: {},
        type: "Feature",
      },
      type: "geojson",
    });

    const rounded = { "line-cap": "round", "line-join": "round" } as const;
    this.placement.addLayerOrdered(
      {
        id: SEARCH_HIGHLIGHT_HALO_LAYER,
        layout: rounded,
        paint: {
          "line-blur": SEARCH_HIGHLIGHT_HALO_BLUR,
          "line-color": color,
          "line-opacity": SEARCH_HIGHLIGHT_HALO_OPACITY,
          "line-width": SEARCH_HIGHLIGHT_HALO_WIDTH,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "line",
      },
      LayerRank.CHROME,
    );
    this.placement.addLayerOrdered(
      {
        id: SEARCH_HIGHLIGHT_CASING_LAYER,
        layout: rounded,
        paint: {
          "line-color": SEARCH_HIGHLIGHT_CASING_COLOR,
          "line-width": SEARCH_HIGHLIGHT_CASING_WIDTH,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "line",
      },
      LayerRank.CHROME,
    );
    this.placement.addLayerOrdered(
      {
        id: SEARCH_HIGHLIGHT_LINE_LAYER,
        layout: rounded,
        paint: {
          "line-color": color,
          "line-width": SEARCH_HIGHLIGHT_LINE_WIDTH,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "line",
      },
      LayerRank.CHROME,
    );
    this.placement.addLayerOrdered(
      {
        id: SEARCH_HIGHLIGHT_ENDPOINTS_LAYER,
        paint: {
          "circle-color": color,
          "circle-radius": SEARCH_HIGHLIGHT_ENDPOINT_RADIUS,
          "circle-stroke-color": SEARCH_HIGHLIGHT_CASING_COLOR,
          "circle-stroke-width": SEARCH_HIGHLIGHT_ENDPOINT_STROKE_WIDTH,
        },
        source: SEARCH_HIGHLIGHT_ENDPOINTS_SOURCE,
        type: "circle",
      },
      LayerRank.CHROME,
    );
  }

  /**
   * addWayBounds washes the selected way's bbox rectangle in the accent and traces it dashed.
   * Used when the polyline is missing so the user still sees the way's approximate extent
   * rather than a single pin. The dashed pattern reads as "approximate" so the rectangle is not
   * mistaken for the actual geometry.
   */
  private addWayBounds(bounds: BoundingBox): void {
    const color = this.accent();

    this.map.addSource(SEARCH_HIGHLIGHT_SOURCE, {
      data: { geometry: bboxToPolygon(bounds), properties: {}, type: "Feature" },
      type: "geojson",
    });

    this.placement.addLayerOrdered(
      {
        id: SEARCH_HIGHLIGHT_BOUNDS_FILL_LAYER,
        paint: {
          "fill-color": color,
          "fill-opacity": SEARCH_HIGHLIGHT_BOUNDS_FILL_OPACITY,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "fill",
      },
      LayerRank.CHROME,
    );
    this.placement.addLayerOrdered(
      {
        id: SEARCH_HIGHLIGHT_BOUNDS_LAYER,
        paint: {
          "line-color": color,
          "line-dasharray": [...SEARCH_HIGHLIGHT_BOUNDS_DASHARRAY],
          "line-width": SEARCH_HIGHLIGHT_BOUNDS_WIDTH,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "line",
      },
      LayerRank.CHROME,
    );
  }

  /**
   * addPoi drops the transient source + symbol layer rendering the POI
   * category's icon at the result anchor, using the icon + color contract from
   * poiCategoryStyles, the same contract the tile-overlay POI layer paints,
   * so the search-result marker pixel-overlaps the tile-rendered POI at the
   * zoom levels where both are visible.
   */
  private addPoi(category: DataSchema.PoiCategory, point: [number, number]): void {
    const style = poiCategoryStyles[category];
    this.addPin(SEARCH_HIGHLIGHT_POI_LAYER, style.icon, style.color, point, { category });
  }

  /**
   * addPlacePin drops the pin a place result is drawn with: the POI's own sprite, a disc with a
   * glyph, in the accent and carrying a point. Used by the `place` variant (a place has no
   * category, so it has no category icon) and as the last resort for a `way` whose polyline and
   * bbox are both unusable.
   */
  private addPlacePin(point: [number, number]): void {
    const glyph = hasMarkerIconPath(PLACE_PIN_GLYPH, this.icons)
      ? PLACE_PIN_GLYPH
      : PLACE_PIN_FALLBACK_GLYPH;
    this.addPin(SEARCH_HIGHLIGHT_PLACE_LAYER, glyph, this.accent(), point, {});
  }

  /**
   * addPin drops one sprite pin at `point`: the transient source and a symbol layer whose image
   * is the marker sprite of `glyph` in `color`. The sprite is loaded lazily via loadPoiIcon
   * (fire-and-forget): the missing-image resolver covers the race where the symbol layer paints
   * before the load resolves, so the icon still lands the moment it is registered.
   */
  private addPin(
    layerId: string,
    glyph: string,
    color: string,
    point: [number, number],
    properties: Record<string, string>,
  ): void {
    void loadPoiIcon(this.map, glyph, color, this.icons);

    this.map.addSource(SEARCH_HIGHLIGHT_SOURCE, {
      data: {
        geometry: { coordinates: point, type: "Point" },
        properties,
        type: "Feature",
      },
      type: "geojson",
    });

    this.placement.addLayerOrdered(
      {
        id: layerId,
        layout: {
          "icon-allow-overlap": true,
          "icon-ignore-placement": true,
          "icon-image": poiIconImageId(glyph, color),
          "icon-size": SEARCH_HIGHLIGHT_POI_ICON_SIZE,
        },
        source: SEARCH_HIGHLIGHT_SOURCE,
        type: "symbol",
      },
      LayerRank.CHROME,
    );
  }
}
