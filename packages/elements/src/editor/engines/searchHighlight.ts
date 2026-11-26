import type { Map as MapLibreMap } from "maplibre-gl";

import type { MapEventEngine } from "../../compose/engines/events.js";
import {
  SEARCH_HIGHLIGHT_ROLES,
  searchHighlightLayers,
  searchHighlightStyle,
} from "../../compose/rules/searchHighlight.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import type { IconProvider } from "../../icons/index.js";
import { accentHexAt } from "../rules/accentColor.js";
import type { SearchHighlight } from "../rules/contract.js";
import { hasMarkerIconPath, loadPoiIcon, refuseUndrawableProvider } from "../rules/icons.js";

// The transient source the editor's search highlight draws from, and the stem of its layers' ids.
// Held as a module-level constant so the renders and the teardown reference the same byte.
const EDITOR_HIGHLIGHT_SOURCE = "search-highlight";

/**
 * SearchHighlightLayer owns the transient render the search seam paints when a
 * user picks a result: a place pin, a POI category icon, or a way polyline /
 * dashed bounds rectangle / pin fallback chain. At most one highlight is on
 * screen at any moment: every set() tears down the previous render first, so a
 * rapid succession of selections never stacks layers, and a null payload reduces
 * to the teardown alone. It owns its own source and layers, so the highlight never
 * interacts with the itinerary tiles or any other overlay.
 *
 * What it draws is what `searchHighlightLayers` answers, the rule a `MountayaMap` draws a picked
 * result by too, so the editor's client and a plain map draw one answer alike. Everything it
 * draws is in the accent the map is drawn under (`--mtya-accent`, read at the map's container
 * when a result is drawn), so the answer to a search takes the host's own colour. A point of
 * interest keeps its category's colour, the one the tiles draw it in.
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

      this.draw(payload);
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
    for (const role of SEARCH_HIGHLIGHT_ROLES) {
      this.placement.forgetLayerRank(`${EDITOR_HIGHLIGHT_SOURCE}-${role}`);
    }

    if (this.map.getSource(EDITOR_HIGHLIGHT_SOURCE)) {
      this.map.removeSource(EDITOR_HIGHLIGHT_SOURCE);
    }
  }

  /** accent reads the colour the highlight is drawn in, at the map's container, as `#rrggbb`. */
  private accent(): string {
    return accentHexAt(this.map.getContainer());
  }

  /**
   * draw adds what `searchHighlightLayers` answers for a picked result: its source, and its layers
   * at their band through the shared registry. A pin's sprite is loaded lazily (fire-and-forget):
   * the missing-image resolver covers the race where the symbol layer paints before the load
   * resolves, so the icon still lands the moment it is registered.
   */
  private draw(payload: SearchHighlight): void {
    const { data, layers, rank, sourceId, sprite } = searchHighlightLayers(payload, {
      accent: this.accent(),
      hasPointGlyph: hasMarkerIconPath(searchHighlightStyle.placeGlyph, this.icons),
      sourceId: EDITOR_HIGHLIGHT_SOURCE,
    });

    if (sprite !== null) {
      void loadPoiIcon(this.map, sprite.glyph, sprite.color, this.icons);
    }

    this.map.addSource(sourceId, { data, type: "geojson" });
    for (const layer of layers) {
      this.placement.addLayerOrdered(layer, rank);
    }
  }
}
