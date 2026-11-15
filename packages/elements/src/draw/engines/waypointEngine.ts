import type { Position } from "geojson";
import type { Map as MapLibreMap, MapMouseEvent } from "maplibre-gl";
import { TerraDraw, type TerraDrawEventListeners, TerraDrawPointMode } from "terra-draw";

import type { MapEventEngine } from "../../compose/engines/events.js";
import { attachCursorReassert, type CursorEngine } from "../../editing/engines/cursor.js";
import { DraftWaypointMarker } from "../../editing/engines/draftMarker.js";
import type { EmitWaypointDraftChange, WaypointEditEngine } from "../../editing/rules/engine.js";
import type { LayerPlacement } from "../../editing/rules/placement.js";
import { readEditPosition } from "../../editing/rules/positions.js";
import type { WaypointDraftSnapshot, WaypointEditOptions } from "../../editing/rules/types.js";
import { notifyListeners } from "../../rules/listeners.js";
import { DEGREES_PER_TURN } from "../../units/rules/conversions.js";
import { pointerPosition } from "../rules/insertVertex.js";
import { SNAP_THRESHOLD_PX, type SnapResult } from "../rules/snap.js";
import { snapCameraKey } from "../rules/snapCameraKey.js";
import {
  type DrawFactory,
  drawIdStrategy,
  isProgrammaticChange,
} from "../rules/terraDrawShared.js";
import { FramedMapLibreAdapter } from "./framedAdapter.js";
import { PointerWaypointCursor, type PointerWaypointCursorOptions } from "./pointerCursor.js";
import { ScreenSpaceSnapIndex } from "./snapIndex.js";

/**
 * WaypointSnapProvider names the active-itinerary geometry seam the point
 * engine reads on every placement: the LineString coordinate arrays the
 * magnet should snap onto. Modeled as a thunk so the engine reads the latest
 * list on each click — the client mutates the list when the active itinerary
 * changes, and a freshly-arrived edit does not require an engine re-arm to
 * see the new geometry.
 */
type WaypointSnapProvider = () => readonly Position[][];

// The TerraDraw mode name the point waypoint engine drops a draft point in.
const POINT_MODE = "point";

// The id prefix every TerraDraw-rendered source + layer is namespaced with,
// so a teardown leaves no orphan TerraDraw layer behind and the prefix never
// collides with the manifest tile layers.
const WAYPOINT_TERRADRAW_PREFIX = "td-waypoint";

/**
 * buildWaypointPointMode builds the TerraDraw mode a waypoint edit listens through, styled to
 * paint nothing.
 *
 * TerraDraw paints every point it stores, and its default is a filled blue circle. The marker a
 * user sees is the `DraftWaypointMarker` sprite, so the TerraDraw point is an event source and
 * nothing more. Left at the default it shows wherever the sprite has not drawn: for the whole
 * wait while a sprite outside the prebaked vocabulary is rasterized after the click that asked
 * for it, and for good when the icon provider has no such glyph. A check that waits for the canvas
 * to change under the click reads that circle as the marker, before the marker's tile has even
 * asked for its sprite.
 *
 * Opacity zero takes the circle and its outline off the canvas and changes nothing else: the
 * point is still stored, and every click and change it raises is the one it raised before.
 */
export const buildWaypointPointMode = (): TerraDrawPointMode =>
  new TerraDrawPointMode({ styles: { pointOpacity: 0, pointOutlineOpacity: 0 } });

/**
 * defaultWaypointDrawFactory builds the production TerraDraw for a waypoint
 * edit: a single point mode that emits a `create` change for each click. The
 * waypoint engine wraps the emission with a one-feature invariant — every
 * subsequent click deletes the previously emitted point before accepting
 * the new one — so the TerraDraw store never holds more than one feature at
 * a time regardless of how many clicks the user makes. The catalog-id
 * marker is rendered by `DraftWaypointMarker`, not TerraDraw's own default
 * point style.
 */
const defaultWaypointDrawFactory: DrawFactory = ({ map, prefixId }) =>
  new TerraDraw({
    adapter: new FramedMapLibreAdapter({ map, prefixId }, { longitude: 0 }),
    idStrategy: drawIdStrategy,
    modes: [buildWaypointPointMode()],
  });

/**
 * TerraDrawPointWaypointEngine implements the click-to-drop waypoint engine
 * the MapLibreClient builds for a `point` waypoint edit. It owns one
 * TerraDraw instance in point mode for the duration of the edit, and emits
 * a draft-change through the injected sink on every click that lands a
 * point.
 *
 * Single-draft-point invariant: each subsequent click DELETES the previously
 * emitted point before accepting the new one, so the engine never holds
 * more than one feature regardless of how many clicks the user makes. The
 * rendered marker (with its catalog sprite + color) lives on the shared
 * `DraftWaypointMarker`; the TerraDraw point itself is purely an event
 * source and renders nothing the user sees.
 *
 * `applyDraft` is the programmatic seam — it accepts a snapshot
 * (e.g. an undo/redo restore) and pushes it onto the marker without firing
 * the change subscribers. `setDraftStyle` forwards icon + color to
 * the marker so a side-panel attribute change re-paints the existing
 * marker live.
 */
export class TerraDrawPointWaypointEngine implements WaypointEditEngine {
  private readonly draw: TerraDraw;
  private readonly marker: DraftWaypointMarker;
  // The DOM pointer cursor that visibly tracks the pointer (snap-aware). The
  // OS cursor is hidden during a waypoint edit (`cursor: none` on the canvas
  // through the hook's lockCursor), so this element is the only visible
  // cursor the user sees — when snap engages, it jumps onto the segment and
  // glides along it. Null when no event engine is wired (the factory-only
  // path a unit test takes), so the renderer-less engine still constructs.
  private readonly pointerCursor: PointerWaypointCursor | null;
  private currentIcon: string;
  private currentColor: string;
  // The map event engine the cursor re-assert + pointer listeners detach
  // through; null when none is wired (the factory-only unit-test path). Held so
  // the style-reload replay re-attaches the re-assert by reference rather than
  // leaking onto the rebuilt scene.
  private readonly events: MapEventEngine | null;
  // The cursor controller the engine re-asserts the locked cursor through;
  // null when no event engine is wired (the factory-only unit-test path), so
  // the renderer-less engine still constructs. The hook locks `"none"` for the
  // whole edit so the DOM PointerWaypointCursor is the only visible cursor —
  // but TerraDraw's point mode writes `canvas.style.cursor = "crosshair"` on
  // every move, which would clobber that lock; the controller re-pins it.
  private readonly cursor: CursorEngine | null;
  // The TerraDraw feature id of the currently-rendered draft point, held so
  // the next click can delete it before the new one is accepted (the
  // single-feature invariant).
  private draftFeatureId: string | number | null = null;
  // Detaches the map-level mousemove cursor re-assert (our listener through the
  // shared event engine), set when the engine attaches and cleared on dispose
  // / replay. It counters TerraDraw's point mode, which writes the canvas
  // cursor directly on every move (`setCursor("crosshair")` through the adapter)
  // — over empty map that would wipe the `"none"` lock the hook holds, so the
  // DOM pointer cursor would race a flickering OS crosshair. Re-pinning the lock
  // after TerraDraw's write keeps `"none"` intact. Unlike the directions engine
  // it does NOT touch drag-pan: a waypoint edit never locks the map (panning
  // stays enabled), and TerraDraw only toggles drag-pan during an actual drag
  // gesture, never on a plain move over empty map.
  private detachCursorReassert: (() => void) | null = null;
  // Detaches the canvas mousemove + pointer-out + pointer-in listeners that
  // drive the visible cursor: every frame the pointer moves, the cursor
  // re-positions at the snapped foot when within threshold or at the raw
  // cursor when outside; an out hides it, an in shows it. Held so dispose
  // tears the listeners down by reference and a teardown leaves nothing
  // pointing at the disposed engine. Null when no event engine is wired.
  private detachPointerMove: (() => void) | null = null;
  private detachPointerOut: (() => void) | null = null;
  private detachPointerIn: (() => void) | null = null;
  // The rAF id of the pending visual-snap frame, so a burst of mousemove
  // events coalesces into a single cursor reposition per frame. Cleared in
  // the frame handler and on dispose.
  private pointerFrame: number | null = null;
  // The latest mousemove event the engine saw, read by the rAF frame so the
  // latest pixel wins when several events fire between frames. Carries both
  // the lng/lat (for snap) and the raw canvas pixel (used directly when snap
  // is inactive, sparing a re-project).
  private lastPointerEvent: { lngLat: [number, number]; point: { x: number; y: number } } | null =
    null;
  // Caches the screen-space projection of the active itinerary's segments so the
  // magnet does not re-project every coordinate of every segment on every frame.
  // One per engine (so its cache lives exactly as long as the edit) and shared by
  // both snap call sites (the rAF cursor frame and the click-commit handler), so
  // a move and the click that follows reuse the same warm cache when the camera
  // and geometry have not changed.
  private readonly snapIndex = new ScreenSpaceSnapIndex();
  // The stable change-listener reference, held so the pre-swap detach can `off` exactly
  // what the constructor registered. A TerraDraw listener lives on the instance rather
  // than on the adapter, so `stop()` does NOT drop it — an inline closure per replay
  // would stack one more binding on every base-map switch.
  private readonly changeHandler: TerraDrawEventListeners["change"];

  /**
   * @throws {MountayaElementsError} When `options.initialLngLat` is neither `null` nor a
   *   longitude and a latitude a map can place: two finite numbers, the latitude from -90 to 90.
   *   It is refused before the drawing library is built, so a refused edit leaves nothing on the
   *   map.
   */
  constructor(
    private readonly map: MapLibreMap,
    // The shared stacking registry, forwarded to the draft marker so its symbol
    // layer bands at CHROME in the one registry every other layer records into.
    placement: LayerPlacement,
    options: WaypointEditOptions,
    private readonly emitChange: EmitWaypointDraftChange,
    createDraw: DrawFactory = defaultWaypointDrawFactory,
    // The active-itinerary segment geometries the magnet snaps onto, read
    // through a thunk so the engine picks up the latest list on each click
    // without an engine re-arm. Defaults to an empty list, so a test that
    // does not exercise the magnet (the factory-injection path) works
    // unchanged.
    private readonly getSnapSegments: WaypointSnapProvider = () => [],
    // The map event engine the engine subscribes to mousemove on for the
    // visible cursor. Optional so a unit test that drives the engine
    // through its factory injection alone still constructs without a real
    // MapEventEngine; in production the client passes its own manager so
    // dispose tears the listeners down with the engine.
    events?: MapEventEngine,
    // The cursor controller the engine re-asserts the `"none"` lock through
    // against TerraDraw's per-move cursor write. Optional for the same reason
    // as `events` — the factory-injection unit-test path omits both; the
    // re-assert listener only attaches when both are wired (it needs the event
    // manager to register through and the controller to re-pin onto).
    cursor?: CursorEngine,
    // The glyph set and canvas size the visible cursor is drawn with. Optional because the
    // markup is licensed by whoever licensed it: a host that supplies no provider gets the OS
    // cursor rather than a circle with nothing in it, which is the honest degradation. The
    // cursor is built only when this and `events` are both wired.
    pointerCursorOptions?: PointerWaypointCursorOptions,
  ) {
    // Read first: it throws for a first position no map can place, and nothing is built yet.
    const initialLngLat = readEditPosition(
      options.initialLngLat,
      "TerraDrawPointWaypointEngine",
      "initialLngLat",
      "pass null for a waypoint not placed yet",
    );
    this.currentIcon = options.initialIcon;
    this.currentColor = options.initialColor;
    this.events = events ?? null;
    this.cursor = cursor ?? null;
    // Built before anything starts: the cursor refuses a size that draws no ring, and a refusal
    // after `draw.start()` would leave a started TerraDraw and its listeners on the map with no
    // engine to dispose them. Building it mounts nothing.
    this.pointerCursor =
      events && pointerCursorOptions
        ? new PointerWaypointCursor(
            this.map,
            { color: this.currentColor, icon: this.currentIcon },
            pointerCursorOptions,
          )
        : null;
    this.marker = new DraftWaypointMarker(this.map, placement);

    // A trivial always-valid validation since the point engine has no
    // pinned-start guard; the helper's signature still takes one.
    const validation = (): { valid: true } => ({ valid: true });
    this.draw = createDraw({ map: this.map, prefixId: WAYPOINT_TERRADRAW_PREFIX, validation });

    this.changeHandler = (ids, type, context) => {
      this.handleChange(ids, type, isProgrammaticChange(context));
    };

    this.draw.start();
    this.draw.setMode(POINT_MODE);
    this.draw.on("change", this.changeHandler);

    // Re-pin the `"none"` lock after TerraDraw's point mode writes the canvas
    // cursor on every move. Registered through the shared manager so it detaches
    // by reference; a no-op when neither the event engine nor the cursor
    // controller is wired (the factory-injection unit-test path, which never
    // exercises the lock).
    this.detachCursorReassert = this.attachCursorReassert();

    // On an `update` session, seed the marker at the saved coordinate so the
    // user starts with the existing waypoint shown — a fresh click moves it.
    if (initialLngLat) {
      this.marker.apply({
        color: this.currentColor,
        icon: this.currentIcon,
        lngLat: initialLngLat,
      });
    }

    // Stand up the visible cursor and drive it from the event engine when
    // one is wired. The cursor renders the draft's icon-in-circle as a DOM
    // overlay; the OS cursor is hidden by the hook's `lockCursor("none")`,
    // so this element becomes the only visible cursor and the magnet snap
    // reads as a real cursor jump rather than a satellite marker under a
    // free-roaming arrow. A test that omits the event engine constructs
    // the engine without a cursor — the rendering surface stays inert and
    // the assertions still drive `handleChange` directly.
    if (events && this.pointerCursor) {
      this.pointerCursor.attach();

      // Subscribe to the canvas mousemove so the visible cursor snaps onto
      // an active itinerary segment as the pointer crosses the magnet's
      // screen-space radius. The work is coalesced into a single
      // `setPosition` per animation frame, so a browser firing pointer
      // events at 120Hz never recomputes more than 60 times per second.
      this.detachPointerMove = events.on("mousemove", (event: MapMouseEvent) => {
        this.lastPointerEvent = {
          lngLat: [event.lngLat.lng, event.lngLat.lat],
          point: { x: event.point.x, y: event.point.y },
        };
        if (this.pointerFrame !== null) {
          return;
        }

        this.pointerFrame = requestAnimationFrame(() => {
          this.pointerFrame = null;
          this.placePointerCursor();
        });
      });

      // Hide the cursor when the pointer leaves the canvas and show it when it returns, so the
      // visible cursor never lingers at the last in-canvas pixel after the OS cursor has crossed
      // onto a side panel. The return is `mouseover`, never `mouseenter`: MapLibre fires
      // `mouseover` and `mouseout` for its canvas container and `mouseenter` for a layer alone,
      // so a map-level `mouseenter` listener is never called. Both bubble from a DOM marker
      // inside the container, the out before the over, so crossing one leaves the cursor shown.
      this.detachPointerOut = events.on("mouseout", () => {
        this.pointerCursor?.setVisible(false);
      });
      this.detachPointerIn = events.on("mouseover", () => {
        this.pointerCursor?.setVisible(true);
      });
    }
  }

  setDraftStyle(style: { color: string; icon: string }): void {
    this.currentColor = style.color;
    this.currentIcon = style.icon;
    this.marker.setStyle(style);
    // Forward the side-panel attribute flip to the visible cursor so the
    // user sees the cursor re-paint live the moment they pick a new icon
    // or color — the cursor IS the live preview of the marker the next
    // click will produce.
    this.pointerCursor?.setStyle(style);
  }

  readDraft(): WaypointDraftSnapshot | null {
    return this.marker.read();
  }

  clearDraft(): void {
    this.marker.clear();
    // The point TerraDraw holds for the placement goes with the marker, so the next click is a
    // first placement again. A stopped instance holds none to remove.
    if (this.draftFeatureId !== null && this.draw.enabled) {
      this.draw.removeFeatures([this.draftFeatureId]);
    }
    this.draftFeatureId = null;
  }

  applyDraft(snapshot: WaypointDraftSnapshot): void {
    this.currentColor = snapshot.color;
    this.currentIcon = snapshot.icon;
    this.marker.apply(snapshot);
    // The next click takes the snapshot's icon and colour, so the cursor that previews it does.
    this.pointerCursor?.setStyle({ color: snapshot.color, icon: snapshot.icon });
  }

  dispose(): void {
    // Detach the cursor re-assert first so a move landing during teardown
    // cannot re-pin a lock for an edit that has ended — the same listeners-
    // before-instance ordering the directions engine uses.
    this.detachCursorReassert?.();
    this.detachCursorReassert = null;

    // Detach the pointer listeners and cancel any pending rAF first so a
    // post-dispose frame cannot fire a cursor write against the just-removed
    // node. The listener detaches unregister by reference through the event
    // manager; the rAF cancel covers the in-flight frame between the last
    // event and dispose.
    this.detachPointerMove?.();
    this.detachPointerMove = null;
    this.detachPointerOut?.();
    this.detachPointerOut = null;
    this.detachPointerIn?.();
    this.detachPointerIn = null;
    if (this.pointerFrame !== null) {
      cancelAnimationFrame(this.pointerFrame);
      this.pointerFrame = null;
    }
    this.lastPointerEvent = null;

    this.pointerCursor?.dispose();
    this.marker.clear();
    // Drop the change listener by reference, then clear the store and stop TerraDraw.
    // The clear is guarded on `enabled` because `TerraDraw.clear()` runs
    // `checkEnabled()` and throws on a stopped instance: a dispose landing inside the
    // detach window — an edit ended while a base-map switch is still waiting for its
    // style — reaches an instance `detachBeforeStyleReload` already stopped.
    this.draw.off("change", this.changeHandler);
    if (this.draw.enabled) {
      this.draw.clear();
    }
    this.draw.stop();
  }

  /**
   * detachBeforeStyleReload stops TerraDraw before the swap, so the replay's `start()`
   * actually re-registers the adapter. See {@link EditEngine.detachBeforeStyleReload}
   * for why the pair is needed and why the order is load-bearing: the adapter's
   * `unregister()` removes five layers and three sources unguarded, which succeeds
   * silently on the outgoing style and is noisy-then-fatal on the incoming one.
   *
   * This family's VISIBLE overlay is the shared draft marker, which the client re-adds
   * itself — so the surface looked like it survived a switch while the TerraDraw
   * instance under it did not, and nothing said so until the edit ended and the
   * teardown reached the removed sources. The detach is what closes that gap, and the
   * marker is untouched here: it owns its own replay.
   */
  detachBeforeStyleReload(): void {
    this.draw.off("change", this.changeHandler);
    this.draw.stop();
    // The stop emptied the store, so the id names a point TerraDraw does not hold, and
    // `removeFeatures` throws for one. The marker keeps the draft: it is not TerraDraw's.
    this.draftFeatureId = null;
  }

  /**
   * replayAfterStyleReload re-renders the active edit's scene after a base-map
   * switch wiped the style. It re-attaches only what setStyle tore down: the
   * library's layers + change listener, the marker's source + symbol layer, and
   * the visible pointer cursor (its parent canvas container is rebuilt). It does
   * NOT re-attach the magnet's map-level pointer subscriptions (the
   * mousemove/mouseout/mouseover the constructor bound with no layerId): a
   * map-level listener survives setStyle untouched — only layer-scoped listeners
   * and library layers come off — so re-attaching here would double-bind them.
   * The cursor re-assert is the one exception: its listener was scoped to the
   * torn-down cursor scene, so it is detached and rebuilt clean.
   *
   * It is the second half of a pair: {@link detachBeforeStyleReload} must have stopped
   * the instance before the swap, or the `start()` below returns early and re-registers
   * nothing — which for this family is invisible until the edit ends.
   */
  replayAfterStyleReload(): void {
    this.draw.start();
    this.draw.setMode(POINT_MODE);
    this.draw.on("change", this.changeHandler);

    this.marker.replay();
    // A style swap keeps the canvas container, so the cursor is still mounted and this
    // attaches nothing; it mounts the cursor where a replay finds it unmounted.
    this.pointerCursor?.attach();

    // Re-wire the cursor re-assert onto the fresh scene; the previous detach
    // already ran (the live path's listener was bound to the torn-down style),
    // so this rebuilds a clean listener the way the constructor did.
    this.detachCursorReassert?.();
    this.detachCursorReassert = this.attachCursorReassert();
  }

  /**
   * handleChange enforces the single-draft-point invariant and emits a
   * change for each interactive click. A programmatic addFeatures from
   * `applyWaypointDraft` (if any) is skipped — the marker is the rendering
   * target and TerraDraw's own point store is just an event source for the
   * waypoint engine.
   */
  private handleChange(ids: (string | number)[], type: string, programmatic: boolean): void {
    if (programmatic) {
      return;
    }

    if (type !== "create") {
      return;
    }

    const id = ids[0];
    if (id === undefined) {
      return;
    }

    const feature = this.draw.getSnapshotFeature(id);
    if (feature?.geometry.type !== "Point") {
      return;
    }

    // The library holds the click as the map read it, and a map panned across the antimeridian
    // keeps counting: over a copy of the world the meridian at -170 reads 190. The host is
    // handed the meridian as the range names it, and the magnet reads it there too, where the
    // segments are written.
    const [lng, lat] = feature.geometry.coordinates;
    const rawLngLat = pointerPosition({ lat: lat ?? 0, lng: lng ?? 0 });

    // Magnet snap: a click within the screen-space threshold of an active-
    // itinerary segment lands the marker on the segment's perpendicular foot
    // rather than the raw click position. The threshold is in pixels, so the
    // magnet reads identically at every zoom; an empty segments list (no
    // active itinerary) is a no-op and the raw position rides through.
    const snap = this.snapOnto(rawLngLat);
    const lngLat: [number, number] = [snap.lngLat[0] ?? 0, snap.lngLat[1] ?? 0];

    // Single-feature invariant: delete the previously-rendered draft point
    // before adopting the new one. The wrapper guarantee — not TerraDraw's
    // own `maxFeatures` — is what keeps the store at one feature.
    if (this.draftFeatureId !== null && this.draftFeatureId !== id) {
      this.draw.removeFeatures([this.draftFeatureId]);
    }

    this.draftFeatureId = id;

    // Update the rendered marker with the latest position + the current
    // style (so a click after a side-panel icon change inherits the
    // updated icon).
    this.marker.apply({ color: this.currentColor, icon: this.currentIcon, lngLat });

    // The point engine never captures a POI — that role belongs to the
    // POI-pick engine — so the seed is always null on this seam.
    notifyListeners([this.emitChange], { lngLat, poiSeed: null });
  }

  /**
   * placePointerCursor puts the visible cursor where the latest pointer move lands once the
   * magnet has had its say: on the foot of the snap, or under the pointer. It is the body of
   * the frame the move listener asks for, and it does nothing with no move to read.
   */
  private placePointerCursor(): void {
    const latest = this.lastPointerEvent;
    if (!latest || !this.pointerCursor) {
      return;
    }

    // The magnet reads the pointer as the click will commit it: inside the range, where
    // the segments are written, whichever copy of the world the pointer is over.
    const [pointerLng, pointerLat] = latest.lngLat;
    const snap = this.snapOnto(pointerPosition({ lat: pointerLat, lng: pointerLng }));
    if (snap.snapped) {
      // Project the snapped lng/lat back to canvas pixels so the
      // cursor lands on the segment's perpendicular foot. The raw
      // pointer pixel is also available, but the snap output is the
      // load-bearing position: that is what the click will commit.
      //
      // The foot is projected on the copy of the world the pointer is over, whole turns
      // from where it is written, so the cursor stays under the pointer.
      const footLng = snap.lngLat[0] ?? 0;
      const target = this.map.project({
        lat: snap.lngLat[1] ?? 0,
        lng: footLng + DEGREES_PER_TURN * Math.round((pointerLng - footLng) / DEGREES_PER_TURN),
      });
      this.pointerCursor.setPosition({ x: target.x, y: target.y });

      return;
    }

    // No snap: park the cursor on the raw pointer pixel the move
    // event carries directly. Sparing a re-project keeps the
    // free-roam path the cheapest frame.
    this.pointerCursor.setPosition(latest.point);
  }

  /**
   * snapOnto answers where a position lands once the magnet has had its say: on the nearest
   * active-itinerary segment within {@link SNAP_THRESHOLD_PX}, or where it was.
   *
   * With no segment there is nothing to project and the camera is not read at all, so a map
   * double with no projection still carries an edit that has no itinerary under it.
   */
  private snapOnto(lngLat: [number, number]): SnapResult {
    const segments = this.getSnapSegments();

    return this.snapIndex.snap({
      cameraKey: segments.length === 0 ? "" : snapCameraKey(this.map),
      lngLat,
      map: this.map,
      segments,
      thresholdPx: SNAP_THRESHOLD_PX,
    });
  }

  /**
   * attachCursorReassert subscribes the shared map-level mousemove re-assert that
   * re-pins the held lock after TerraDraw's point mode has written the canvas
   * cursor. The point mode writes `setCursor("crosshair")` through the adapter on
   * every move — over empty map that would wipe the `"none"` lock the hook holds,
   * leaving the DOM PointerWaypointCursor racing a flickering OS crosshair.
   * {@link attachCursorReassert} re-pins `"none"` through the controller after
   * TerraDraw's write.
   *
   * The shared utility leaves drag-pan untouched, which is exactly right here:
   * unlike the directions engine a waypoint edit never locks the map (panning
   * stays enabled), and TerraDraw only toggles drag-pan inside a drag gesture,
   * never on a plain move over empty map. A no-op (no listener) when the event
   * manager or the cursor controller is absent — the factory-injection unit-test
   * path, which never holds a lock.
   */
  private attachCursorReassert(): (() => void) | null {
    if (!this.events || !this.cursor) {
      return null;
    }

    return attachCursorReassert(this.events, this.cursor);
  }
}
