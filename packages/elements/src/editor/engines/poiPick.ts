import type { Map as MapLibreMap } from "maplibre-gl";

import type { MapEventEngine } from "../../compose/engines/events.js";
import { attachCursorReassert, type CursorEngine } from "../../editing/engines/cursor.js";
import { DraftWaypointMarker } from "../../editing/engines/draftMarker.js";
import type { EmitWaypointDraftChange, WaypointEditEngine } from "../../editing/rules/engine.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { readEditPosition } from "../../editing/rules/positions.js";
import { omtCategoryToPoiEnum } from "../../layers/rules/pois.js";
import { notifyListeners, surfaceFault } from "../../rules/listeners.js";
import type {
  MapPointerMove,
  PoiInfo,
  WaypointDraftSnapshot,
  WaypointEditOptions,
  WaypointPoiCapture,
} from "../rules/contract.js";

/**
 * MapClickQuery is the minimal interface this engine reaches for on the
 * client: subscribing to unscoped map clicks, listening for pointer-moves
 * (so the engine can tell its host when the pointer is over a POI a click
 * would capture), and reading POIs at a given coordinate. All three are
 * platform-neutral helpers MapClient already exposes, so the engine works
 * against any implementation that satisfies this shape; in production it is passed the
 * live MapLibreClient.
 */
export interface MapClickQuery {
  onMapClick: (cb: (lngLat: [number, number]) => void) => () => void;
  onPointerMove: (cb: (move: MapPointerMove) => void) => () => void;
  queryPoisAt: (lngLat: [number, number]) => PoiInfo[];
}

/**
 * isCapturable reports whether a click captures the POI: its tile category is one of the
 * vocabulary a waypoint can carry.
 */
const isCapturable = (poi: PoiInfo): boolean => omtCategoryToPoiEnum(poi.category) !== null;

/**
 * PoiPickWaypointEngine implements the POI-pick waypoint engine the MapLibreClient builds for a
 * `poi-pick` waypoint edit. It renders nothing of its own (no TerraDraw instance, no rendered
 * overlay beyond the shared draft marker): it subscribes to unscoped map clicks, queries the POIs
 * under each click coordinate, and emits a draft change carrying the POI seed when one is hit. A
 * click outside any POI changes nothing.
 *
 * POI-pick is a "select an existing POI" action, so it shows the native OS `pointer` cursor (the
 * hook locks it for `poi-pick`): there is no custom drop-a-point glyph to drag, unlike the point
 * engine, whose cursor IS the draft marker. The engine paints no DOM cursor of its own; the draft
 * marker it maintains lives on the shared `DraftWaypointMarker`, so a side-panel attribute change
 * repaints the marker as it does for the point engine.
 *
 * The engine renders no library scene of its own, so nothing writes the canvas cursor under it.
 * It still attaches the shared map-level cursor re-assert when an event engine and a cursor
 * engine are wired, so every lock-holding engine keeps one lifecycle (re-pin the held cursor on a
 * map-level move, attach last, detach first); here the re-assert writes nothing while nothing
 * clobbers the `"pointer"` lock. The click and pointer-move subscriptions and the re-assert all
 * detach on dispose.
 */
export class PoiPickWaypointEngine implements WaypointEditEngine {
  private readonly marker: DraftWaypointMarker;
  private readonly detachClick: () => void;
  private readonly detachPointerMove: () => void;
  // Detaches the shared map-level mousemove cursor re-assert; null when no event engine and
  // cursor engine are wired (a suite that drives the click seam alone). The POI-pick edit holds the
  // native `"pointer"` lock (it selects an existing POI rather than dropping a point), and every
  // lock-holding engine re-asserts the held cursor on a map-level move, attached LAST and detached
  // FIRST. The engine paints no library scene of its own, so nothing clobbers the lock here: the
  // re-assert writes nothing (its value-changed guard skips the redundant write).
  private detachCursorReassert: (() => void) | null = null;
  private currentIcon: string;
  private currentColor: string;
  private pointerFrame: number | null = null;
  // The latest pointer-move's geographic coordinate, read by the rAF frame to
  // resolve the hover signal. Only the coordinate is kept: the native `"pointer"`
  // cursor tracks the pixel itself, so the pixel position the move also carries
  // is unused.
  private lastPointerMove: { lngLat: [number, number] } | null = null;
  // The seam the hover signal is reported through, and the answer it was last told. The
  // answer starts at false, the state a host assumes before it is told anything.
  private readonly onPoiHoverChange: ((isOverPoi: boolean) => void) | undefined;
  private isOverPoi = false;

  /**
   * @throws {MountayaElementsError} When `options.initialLngLat` is neither `null` nor a
   *   longitude and a latitude a map can place: two finite numbers, the latitude from -90 to 90.
   *   It is refused before the marker is built and before a seam is subscribed to.
   */
  constructor(
    map: MapLibreMap,
    // The shared stacking registry, forwarded to the draft marker so its symbol
    // layer bands at CHROME in the one registry every other layer records into.
    placement: LayerPlacement,
    options: WaypointEditOptions,
    private readonly emitChange: EmitWaypointDraftChange,
    query: MapClickQuery,
    // The map event engine and cursor engine the shared re-assert wires through. Optional so a
    // suite that drives the click seam alone still constructs; the re-assert attaches only when
    // both are wired (it registers through the event engine and re-pins onto the cursor engine).
    // The client passes its own pair, so dispose tears the listener down with the engine, as the
    // point engine's optional events/cursor do.
    events?: MapEventEngine,
    cursor?: CursorEngine,
  ) {
    // Read first: it throws for a first position no map can place, and nothing is built yet.
    const initialLngLat = readEditPosition(
      options.initialLngLat,
      "PoiPickWaypointEngine",
      "initialLngLat",
      "pass null for a waypoint not placed yet",
    );
    this.currentIcon = options.initialIcon;
    this.currentColor = options.initialColor;
    this.onPoiHoverChange = options.onPoiHoverChange;
    this.marker = new DraftWaypointMarker(map, placement);

    // An `update` session seeds the marker at the saved coordinate so the
    // user sees the existing waypoint to swap.
    if (initialLngLat) {
      this.marker.apply({
        color: this.currentColor,
        icon: this.currentIcon,
        lngLat: initialLngLat,
      });
    }

    this.detachClick = query.onMapClick((lngLat) => {
      this.handleClick(lngLat, query);
    });

    // Follow pointer moves to tell the host when the pointer is over a POI a click would
    // capture, which a waypoint tooltip turns into "click to capture this POI". The moves are
    // coalesced per animation frame: a burst becomes one query, at the latest position. The
    // native `"pointer"` cursor tracks the pointer itself, so the frame resolves the signal and
    // nothing else. An edit begun with no seam follows no move: a rendered-feature query per
    // frame would be work nobody is told the answer of.
    this.detachPointerMove =
      this.onPoiHoverChange === undefined
        ? () => {}
        : query.onPointerMove((move) => {
            this.lastPointerMove = { lngLat: move.lngLat };
            if (this.pointerFrame === null) {
              this.pointerFrame = requestAnimationFrame(() => {
                this.pointerFrame = null;
                const latest = this.lastPointerMove;
                if (!latest) {
                  return;
                }

                this.reportHover(query.queryPoisAt(latest.lngLat).some(isCapturable));
              });
            }
          });

    // Attach the shared map-level cursor re-assert LAST, the order every lock-holding engine keeps:
    // this edit has no library scene under it, and one added there could never win the
    // listener-order race against it. The engine holds the native `"pointer"` lock through the
    // hook, so re-pinning the held cursor on a move keeps every lock-holding engine on one
    // lifecycle; it writes nothing while nothing clobbers the lock. It wires only when both the
    // event engine and the cursor engine are present.
    if (events && cursor) {
      this.detachCursorReassert = attachCursorReassert(events, cursor);
    }
  }

  setDraftStyle(style: { color: string; icon: string }): void {
    this.currentColor = style.color;
    this.currentIcon = style.icon;
    // The dropped draft marker re-paints live the moment the side panel flips
    // icon or color; the cursor is the native `"pointer"`, so there is no DOM
    // cursor glyph to restyle.
    this.marker.setStyle(style);
  }

  readDraft(): WaypointDraftSnapshot | null {
    return this.marker.read();
  }

  clearDraft(): void {
    this.marker.clear();
  }

  applyDraft(snapshot: WaypointDraftSnapshot): void {
    this.currentColor = snapshot.color;
    this.currentIcon = snapshot.icon;
    this.marker.apply(snapshot);
  }

  dispose(): void {
    // Detach the cursor re-assert FIRST so a move landing during teardown cannot
    // re-pin a lock for an edit that has ended, the same listeners-before-instance
    // ordering every lock-holding engine uses.
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;

    this.detachClick();
    this.detachPointerMove();
    if (this.pointerFrame !== null) {
      cancelAnimationFrame(this.pointerFrame);
      this.pointerFrame = null;
    }
    this.lastPointerMove = null;
    this.marker.clear();
    // Last, so the teardown above has run whatever the host's handler does: an edit that ends
    // over a POI leaves its host told that the pointer is over none.
    this.reportHover(false);
  }

  /**
   * detachBeforeStyleReload is a no-op here, and it is the one engine for which that is
   * the right answer. Its siblings implement this because each delegates its rendering
   * to a library that will not re-attach without a stop first (see
   * {@link EditEngine.detachBeforeStyleReload}). This engine delegates to nothing: its
   * only scene is the shared draft marker, which lives in the façade's marker registry
   * and re-adds itself, and its map-level click and pointer-move listeners survive
   * `setStyle` untouched. There is no library to stop and nothing to take off the
   * outgoing style, so stopping anything here would only be a teardown with no
   * matching rebuild.
   */
  detachBeforeStyleReload(): void {}

  /**
   * replayAfterStyleReload re-renders the active edit's scene after a base-map
   * switch wiped the style. It re-attaches only what setStyle tore down: the
   * marker's source + symbol layer (the engine owns no rendered layer of its
   * own). The cursor is the native `"pointer"` lock the hook re-asserts, not a
   * DOM element parented to the canvas container, so nothing cursor-side needs
   * rebuilding here. It does NOT re-attach the engine's map-level subscriptions
   * (the map-click, pointer-move, and cursor re-assert the constructor bound with
   * no layerId): a map-level listener survives setStyle untouched (only
   * layer-scoped listeners and library layers come off) so re-attaching here
   * would double-bind them. Unlike the directions/point engines, whose re-assert
   * was bound to a torn-down library scene and so is rebuilt, this engine paints
   * no such scene, so its re-assert needs nothing rewired.
   */
  replayAfterStyleReload(): void {
    this.marker.replay();
  }

  /**
   * handleClick reads the POIs under the clicked coordinate and emits a draft change for the
   * one the click captures: the first, topmost first, whose category is in the supported
   * vocabulary. That is the POI the hover seam answers for, so a click captures exactly when
   * the seam says it would.
   *
   * A click over no such POI is dropped, so the seam never carries an unrecognized category
   * onward. The tile's category string is translated to a `PoiCategory` member before it rides
   * through the seed, and the POI's display name rides with it (null when the tile carries
   * none), so the tool layer can seed the draft name from the POI just clicked.
   */
  private handleClick(lngLat: [number, number], query: MapClickQuery): void {
    const first = query.queryPoisAt(lngLat).find(isCapturable);
    if (!first) {
      return;
    }

    const category = omtCategoryToPoiEnum(first.category);
    if (!category) {
      return;
    }

    const seed: WaypointPoiCapture = {
      category,
      // OpenMapTiles surfaces the feature's display label on its `name`
      // property; the seam carries it through so the tool layer can re-seed
      // the draft name on every fresh POI capture (last POI wins).
      name: first.name,
      // The tile feature the place came from, so a saved waypoint records its provenance. A
      // tile that numbers no feature leaves it null, and the category and name stand alone.
      sourceFeatureId: first.id,
    };

    // Repaint the rendered marker at the new POI's coordinate with the
    // current draft style; the tool layer re-seeds icon + color + name
    // from the POI's category contract immediately after this emission.
    this.marker.apply({
      color: this.currentColor,
      icon: this.currentIcon,
      lngLat,
    });

    notifyListeners([this.emitChange], { lngLat, poiSeed: seed });
  }

  /**
   * reportHover tells the hover seam whether the pointer is over a POI a click would capture,
   * when that answer differs from the one it was last told.
   *
   * The answer is recorded before the seam is called, so a handler that throws leaves the
   * engine's own state right. Its error is the host's defect: thrown through the engine it
   * would abort a frame or a teardown half way, so it is handed to the runtime on a microtask.
   */
  private reportHover(isOverPoi: boolean): void {
    if (isOverPoi === this.isOverPoi) {
      return;
    }

    this.isOverPoi = isOverPoi;
    try {
      this.onPoiHoverChange?.(isOverPoi);
    } catch (fault) {
      surfaceFault(fault);
    }
  }
}
