// @vitest-environment happy-dom

import type { Polygon } from "geojson";
import type { Map as MapLibreMap, StyleSpecification } from "maplibre-gl";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";

import type { RoadAccessInfo, TileSchema } from "@mountaya/client";

import { cameraForBounds } from "../../camera/rules/fit.js";
import { MapEventEngine, tellNobodyOf } from "../../compose/engines/events.js";
import { ZOOM_EASE_MS } from "../../compose/engines/mountayaMap.js";
import type { Overlay } from "../../compose/rules/types.js";
import { MAP_ZOOM_FLOOR } from "../../compose/rules/viewOptions.js";
import { TerraDrawZoneEngine } from "../../draw/engines/zoneEngine.js";
import {
  MountayaElementsError,
  MountayaElementsRejectionError,
} from "../../errors/rules/errors.js";
import {
  accuracyBounds,
  LOCATE_MAX_ZOOM,
  maxBoundsLongitudes,
  paddedMaxBounds,
  WEB_MERCATOR_MAX_LAT,
} from "../../geo/rules/camera.js";
import { createIconProvider, type IconProvider } from "../../icons/rules/provider.js";
import { ZONE_FILL_SOURCE_LAYER } from "../../layers/rules/zones.js";
import type { SegmentRoute } from "../../seams/rules/segmentRoute.js";
import { createMountayaMapDouble } from "../../testing/mountayaMap.js";
import { DEGREES_TO_RADIANS } from "../../units/rules/conversions.js";
import type { BaseTerrainConfig, MapClient, SegmentRouteFn, VideoSeam } from "../rules/contract.js";
import { ZONE_FILL_OPACITY } from "../rules/zoneTimeStyling.js";
import { DIRECTION_CHEVRON_OPACITY, DirectionFlowAnimator } from "./directionArrows.js";
import { editEngines, MapLibreClient } from "./editorClient.js";
import { MapLockGuard, type MapLockHolder } from "./mapLockGuard.js";
import { OverlayRenderer } from "./overlayRenderer.js";
import { bindEditEngines, type EditEngineFactories, MapLibreViewClient } from "./viewClient.js";

// Marker is a DOM overlay anchored to a real map canvas; stub it so the
// location-/profile-marker paths run without WebGL and the real maplibre-gl module
// is never loaded under happy-dom. Each instance records its last coordinate, its
// add/remove state, and how many times it moved, so a test can assert a marker was
// placed, moved in place, or removed without a canvas. The registry + class are
// built with vi.hoisted so the hoisted vi.mock factory below can reference them.
const { FakeMarker, markerInstances } = vi.hoisted(() => {
  const instances: Array<{
    added: boolean;
    element: HTMLElement | null;
    lngLat: [number, number] | null;
    moves: number;
    removed: boolean;
  }> = [];

  class HoistedFakeMarker {
    added = false;
    removed = false;
    moves = 0;
    lngLat: [number, number] | null = null;
    element: HTMLElement | null;
    constructor(options?: { element?: HTMLElement }) {
      this.element = options?.element ?? null;
      instances.push(this);
    }
    setLngLat(lngLat: { lat: number; lng: number }): this {
      this.lngLat = [lngLat.lng, lngLat.lat];
      this.moves += 1;

      return this;
    }
    addTo(): this {
      this.added = true;

      return this;
    }
    remove(): void {
      this.removed = true;
    }
    // Re-use callers (mini bearing marker heading sweeps, etc.) read the
    // element to write transforms onto a child rotator: return whatever the
    // production code handed to the constructor so its querySelector path
    // finds the rotator the real DOM does.
    getElement(): HTMLElement | null {
      return this.element;
    }
  }

  return { FakeMarker: HoistedFakeMarker, markerInstances: instances };
});

vi.mock("maplibre-gl", () => ({
  LngLat: class {
    constructor(
      readonly lng: number,
      readonly lat: number,
    ) {}
    // cameraForBounds normalizes its LngLatLike center through LngLat.convert; the fake
    // already hands back a { lat, lng } object, so convert is an identity that satisfies
    // the .lng/.lat reads the client makes.
    static convert(value: { lat: number; lng: number }): { lat: number; lng: number } {
      return value;
    }
  },
  LngLatBounds: {
    fromLngLat: (center: { lat: number; lng: number }, radius: number) => ({
      center,
      radius,
    }),
  },
  Marker: FakeMarker,
}));

// The segment-edit engine the client builds lazily wraps a TerraDraw runtime; mock
// terra-draw + its MapLibre adapter so the client's edit wiring is exercised over a
// fake TerraDraw with no GL context. FakeTerraDraw records the lifecycle calls and
// holds one feature so getSegmentDraft reads back the seeded/updated coordinates.
// The most-recently-built instance is captured so an edit test can fire an
// interactive change. The real terra-draw runtime is exercised by the studio-edit
// Playwright spec.
let mockDraw: {
  started: boolean;
  stopped: boolean;
  registered: boolean;
  emitInteractiveChange: (coordinates: number[][], id?: string) => void;
} | null = null;

vi.mock("terra-draw", () => {
  class FakeTerraDraw {
    started = false;
    stopped = false;
    // Whether the adapter is REGISTERED: the flag that decides whether TerraDraw's
    // sources and layers are on the style at all. Tracked separately from `started`
    // because the library ties the two together in one direction only: `start()` returns
    // before `_adapter.register()` when `_enabled` is already raised, and only `stop()`
    // lowers it. A fake whose `start()` always "worked" would let a replay test assert an
    // intent the library cannot honour.
    registered = false;
    private feature: { geometry: { coordinates: number[][]; type: string }; id: string } | null =
      null;
    private changeListener: ((ids: string[], type: string, context?: unknown) => void) | null =
      null;

    /** The library's read-only `enabled` accessor, what `checkEnabled()` consults. */
    get enabled(): boolean {
      return this.started;
    }
    start(): void {
      // The library's own early return: a start on an already-enabled instance
      // re-registers nothing, so a replay that only re-starts re-adds no source and no
      // layer.
      if (this.started) {
        return;
      }

      this.started = true;
      this.registered = true;
      // oxlint-disable-next-line unicorn/no-this-assignment -- the suite drives the instance the client built.
      mockDraw = this;
    }
    stop(): void {
      if (!this.started) {
        return;
      }

      this.stopped = true;
      this.started = false;
      this.registered = false;
      // `stop()` EMPTIES THE STORE: it unregisters the adapter, whose base `unregister()`
      // ends in its own `clear()`, which calls back through `onClear` into `_store.clear()`.
      // A fake that kept the feature would let a replay read back a draft the library has
      // already thrown away, which is why each engine snapshots its draft before stopping.
      this.feature = null;
    }
    clear(): void {
      // `TerraDraw.clear()` runs `checkEnabled()` first and THROWS on a stopped instance.
      // Modelled because the detach-before-swap window makes that reachable: a dispose
      // landing between `detachBeforeStyleReload` and the replay would hit it.
      if (!this.started) {
        throw new Error("Terra Draw is not enabled");
      }

      this.feature = null;
    }
    setMode(): void {}
    selectFeature(): void {}
    on(event: string, listener: (ids: string[], type: string, context?: unknown) => void): void {
      // Keyed by the event, as the runtime keys it: an engine that also listens for `finish`
      // registers that listener beside its change listener, never in its place.
      if (event === "change") {
        this.changeListener = listener;
      }
    }
    off(event: string, listener: (ids: string[], type: string, context?: unknown) => void): void {
      // Detaching by reference, as the runtime does: a replay onto a fresh style re-attaches
      // the SAME handler, and a fake that silently kept the old one would report a single
      // listener where the engine had stacked two.
      if (event === "change" && this.changeListener === listener) {
        this.changeListener = null;
      }
    }
    addFeatures(
      features: Array<{ geometry: { coordinates: number[][]; type: string }; id: string }>,
    ): Array<{ valid: boolean }> {
      this.feature = features[0] ?? null;

      return features.map(() => ({ valid: true }));
    }
    updateFeatureGeometry(id: string, geometry: { coordinates: number[][]; type: string }): void {
      this.feature = { geometry, id };
      this.changeListener?.([id], "update", { origin: "api" });
    }
    updateModeOptions(): void {}
    getSnapshotFeature(): {
      geometry: { coordinates: number[][]; type: string };
      id: string;
    } | null {
      return this.feature;
    }
    emitInteractiveChange(coordinates: number[][], id = "seg-1"): void {
      this.feature = { geometry: { coordinates, type: "LineString" }, id };
      this.changeListener?.([id], "update", undefined);
    }
  }

  return {
    TerraDraw: FakeTerraDraw,
    // The zone engine's default factory instantiates one of these per zone mode;
    // they are inert stand-ins (the FakeTerraDraw above ignores the mode object),
    // so a beginZoneEdit can build a real engine without the WebGL draw runtime.
    TerraDrawCircleMode: class {},
    TerraDrawFreehandMode: class {},
    TerraDrawLineStringMode: class {},
    TerraDrawPointMode: class {},
    TerraDrawPolygonMode: class {},
    TerraDrawRectangleMode: class {},
    TerraDrawSectorMode: class {},
    TerraDrawSelectMode: class {},
    TerraDrawSensorMode: class {},
  };
});

vi.mock("terra-draw-maplibre-gl-adapter", () => ({
  TerraDrawMapLibreGLAdapter: class {},
}));

// The directions engine wraps @maplibre/maplibre-gl-directions; stub the SDK so
// a directions edit can be built and disposed without rendering into a WebGL
// context. Each instance records its destroy/clear calls so an idempotency or
// teardown test can prove the engine was (or was not) torn down across a re-call.
// The registry + class are lifted with vi.hoisted so the hoisted vi.mock factory
// below can reference them, the same pattern the FakeMarker mock above uses.
const { FakeDirections, directionsInstances } = vi.hoisted(() => {
  const instances: Array<{ destroyed: boolean }> = [];

  class HoistedFakeDirections {
    static instances = instances;
    destroyed = false;
    interactive = false;
    waypoints: [number, number][] = [];
    constructor() {
      instances.push(this);
    }
    on(): this {
      return this;
    }
    off(): this {
      return this;
    }
    setWaypoints(waypoints: [number, number][]): Promise<void> {
      this.waypoints = waypoints;

      return Promise.resolve();
    }
    clear(): void {
      this.waypoints = [];
    }
    destroy(): void {
      this.destroyed = true;
    }
  }

  return { directionsInstances: instances, FakeDirections: HoistedFakeDirections };
});

vi.mock("@maplibre/maplibre-gl-directions", () => ({
  default: FakeDirections,
  layersFactory: () => [],
}));

/**
 * FakeMap is a minimal stand-in for a MapLibre map exercising only the
 * source/layer CRUD + style-load hooks the tile methods touch, plus the camera
 * and constraint setters the command surface drives. No WebGL canvas is
 * constructed. styleLoaded gates afterStyleLoad: when false, work is queued on a
 * "style.load" listener the test can fire by flipping the flag and invoking the
 * captured callback. setStyle models the real renderer wiping every source and
 * layer, fetching the style url into a (here empty) vector document, running the
 * caller's transformStyle to bake in the relief, ingesting the result (so the
 * injected terrain block becomes the active terrain), and leaving the style
 * unloaded until "style.load" fires. The "move" listener is held so
 * onViewportChange tests can fire it on demand.
 */
class FakeMap {
  styleLoaded = true;
  readonly sources = new Map<string, unknown>();
  readonly layers = new Map<string, unknown>();
  // Every one-shot callback queued through once(), by event type, in registration order.
  // The real map registers a SEPARATE map.once(type, fn) per wait and fires them ALL on the
  // next emit of that type, so each queue models that fan-out rather than collapsing to a
  // single slot: a base-map switch queues the tile replay, the language re-assert, the
  // constraints, the edit-engine replays, and the preview replay, and all of them must run
  // when the style loads.
  readonly pendingOnce = new Map<string, Array<() => void>>();
  bearing = 0;
  pitch = 0;
  zoom = 11;
  center: [number, number] = [6.88, 45.85];
  minZoom: number | null = null;
  maxZoom: number | null = null;
  maxBounds: unknown = undefined;
  terrain: { source: string; exaggeration: number } | null = null;
  readonly paintProps = new Map<string, Record<string, unknown>>();
  readonly layoutProps = new Map<string, Record<string, unknown>>();
  // The filter the last setFilter set on each layer, so an exclusion test can
  // assert the combined filter the client wrote (null when reset to the base).
  readonly filters = new Map<string, unknown>();
  readonly moveHandlers = new Set<() => void>();
  readonly contextMenuHandlers = new Set<(event: FakeMouseEvent) => void>();
  // The map-level "click" listeners: one per unscoped click subscriber, and the one the
  // feature-click seam hit-tests from. Tracked so emitClick can fire them and a detach removes
  // it from the set.
  readonly clickHandlers = new Set<(event: FakeMouseEvent) => void>();
  // The idle listeners the wait-for-tiles primitive registers and the mouseout
  // listeners the cursor lock registers, each tracked so the emit helpers can
  // fire them and a detach (the primitive's own unsubscribe or dispose) removes
  // it from the matching set.
  readonly idleHandlers = new Set<() => void>();
  readonly mouseOutHandlers = new Set<() => void>();
  // The map-level "mousemove" listeners: the one the feature-hover seam hit-tests from, and
  // one per pointer-move subscriber. Tracked so emitMouseMove can fire them and a detach (an
  // unsubscribe or dispose) removes it from the set.
  readonly mouseMoveHandlers = new Set<(event: FakeMouseEvent) => void>();
  // The persistent "moveend" listeners, tracked so emitMoveEnd can end a camera ease the way
  // the real map does and a detach (the listener's own, or dispose) removes it.
  readonly moveEndHandlers = new Set<() => void>();
  // The "resize" listeners, tracked so emitResize can fire them and a detach removes one.
  readonly resizeHandlers = new Set<() => void>();
  // The map-level "error" listeners the tiles-access seam registers. Tracked so
  // the emit helper can fire one with a chosen error payload (a 402 AJAXError, a
  // plain Error) and a detach (the seam's own unsubscribe or dispose) removes it.
  readonly errorHandlers = new Set<(event: FakeErrorEvent) => void>();
  // The map-level "sourcedata" listeners the tiles-access seam registers to hear a tile load.
  // Tracked so emitTileLoad and emitSourceMetadata can fire them and a detach removes them.
  readonly sourceDataHandlers = new Set<(event: FakeSourceDataEvent) => void>();
  // The layer-scoped click/hover listeners the layer-event seam registers, keyed
  // by "<event>#<layerId>" so a test can fire one layer's stream without touching
  // another's and prove a detach removes that exact entry. The handler takes a
  // layer event carrying the features under the pointer.
  readonly layerHandlers = new Map<string, Set<(event: FakeLayerMouseEvent) => void>>();
  // The PERSISTENT style.load listeners. A reload's own release listener is one of these
  // rather than a once(): the listener a reload most needs is the one a swap that WORKS
  // never fires, and MapLibre keeps a one-shot listener until it fires, so a per-swap
  // once() would accumulate one dead listener per base map the user tries. The real map
  // fires persistent and one-shot listeners alike on the same event, which is what
  // pendingStyleLoad below models.
  readonly styleLoadHandlers = new Set<() => void>();
  // The "styledata" listeners. A wait for a style that is transiently unloaded with no
  // reload in flight releases on the FIRST of idle or a styledata after which the style
  // reports loaded, because a map holding a source whose tiles cannot load never reaches
  // idle at all. Untracked, the fake would drop the styledata half and report a wait that only
  // idle can end, which is the exact stall the release exists to avoid.
  readonly styleDataHandlers = new Set<() => void>();
  // The tests waiting for a "styledata" listener to be armed, released by `on` as it arms one.
  private readonly styleDataWaits: Array<() => void> = [];
  // The listeners of the events a lost WebGL context is reported and given back through,
  // by event, which `returnContext` fires in MapLibre's order.
  private readonly contextHandlers: Record<string, Set<(payload?: unknown) => void>> = {
    styledataloading: new Set(),
    webglcontextlost: new Set(),
    webglcontextrestored: new Set(),
  };
  // Events the client raised on the map's own stream, in order. The real map is where a
  // tile 404 and a style parse failure already surface, so a failure the client cannot
  // otherwise report goes there too and a test reads it back from here.
  readonly firedEvents: Array<{ error: Error; type: string }> = [];
  // True when the map has finished rendering: every requested tile painted and
  // no transition in flight. waitForRender reads it to decide resolve-now vs
  // resolve-on-idle; a test flips it to model a mid-render map.
  loadedState = true;
  // The canvas cursor + container dataset the cursor lock writes, modeled as the
  // plain style/dataset objects the renderer exposes so the lock + data attribute
  // are observable without a real canvas.
  readonly canvas = { style: { cursor: "" } };
  readonly container: HTMLDivElement = document.createElement("div");
  // The features queryRenderedFeatures returns for any pixel, seeded per test so
  // the POI query path is observable without a real renderer.
  queryFeatures: FakeFeature[] = [];
  // Every addSource call in order, so a test can assert a source reached the style
  // exactly once across a base-map switch: the shape a double replay takes, which
  // the id-keyed registry above cannot tell apart from a single one.
  readonly addedSourceIds: string[] = [];

  isStyleLoaded(): boolean {
    return this.styleLoaded;
  }

  fire(type: string, payload: { error: Error }): this {
    this.firedEvents.push({ error: payload.error, type });
    for (const handler of this.errorHandlers) {
      handler(payload as unknown as FakeErrorEvent);
    }

    return this;
  }

  once(event: string, fn: () => void): this {
    // map.once registers a self-clearing listener; the real map keeps every one
    // registered for the same event and fires them all on the next emit, so push
    // rather than overwrite. A single slot would drop all but the last
    // afterStyleLoad of a base-map switch.
    //
    // Keyed by event type, because a one-shot on "idle" or "moveend" is a one-shot on that
    // event and no other. Routing every one-shot into the style.load queue would make
    // `emitStyleLoad()` run work that only an idle or a moveend could ever have run, so a
    // test could prove a behavior against an event the map never fired.
    const queue = this.pendingOnce.get(event) ?? [];
    queue.push(fn);
    this.pendingOnce.set(event, queue);

    return this;
  }

  /**
   * The style.load one-shots as the live array, so the drain and reset call sites below
   * mutate the queue itself. An absent key reads as empty.
   */
  get pendingStyleLoadQueue(): Array<() => void> {
    return this.pendingOnce.get("style.load") ?? [];
  }

  /**
   * pendingStyleLoad is the queued style.load work as a single flush, or null
   * when nothing is queued. Reading it null-checks the queue (so the existing
   * `expect(fake.pendingStyleLoad).not.toBeNull()` / `toBeNull()` assertions hold)
   * and invoking it drains the queue and runs every queued callback in order,
   * mirroring MapLibre firing all of its once("style.load") listeners and
   * clearing each as it fires, so a re-flush after a fresh switch never
   * double-runs the previous switch's callbacks.
   */
  get pendingStyleLoad(): (() => void) | null {
    if (this.pendingStyleLoadQueue.length === 0) {
      return null;
    }

    return () => this.emitStyleLoad();
  }

  /**
   * emitStyleLoad fires the event itself, which is not the same question as whether
   * anything is queued for it.
   *
   * A reload's own release listener is PERSISTENT, so during a swap there can be nothing in
   * the one-shot queue and still everything to do on the next style.load: the deferred work
   * is held by the event engine, and firing this is what releases it. `pendingStyleLoad`
   * answers "is one-shot work waiting"; this answers "the new style arrived".
   */
  emitStyleLoad(): void {
    // Persistent listeners first: they are registered when a reload is announced, ahead of
    // any work deferred into it, and one of them is what ends the reload and releases that
    // work. Running them second would leave the release chasing callbacks that had already
    // given up.
    for (const fn of [...this.styleLoadHandlers]) {
      fn();
    }

    // Drain before running so a callback that itself queues new style.load work (a nested
    // afterStyleLoad) waits for the next flush, exactly as a fresh map.once would.
    const queued = this.pendingStyleLoadQueue.splice(0, this.pendingStyleLoadQueue.length);
    for (const fn of queued) {
      fn();
    }
  }

  on(
    event: string,
    layerOrFn: string | ((event: never) => void),
    fn?: (event: never) => void,
  ): this {
    // A layer-scoped registration carries the layer id as the middle argument
    // (map.on(type, layerId, handler), the form the layer-event seam uses); track
    // it under "<event>#<layerId>" so a test can fire and detach that exact stream.
    if (typeof layerOrFn === "string" && fn) {
      const key = `${event}#${layerOrFn}`;
      const handlers = this.layerHandlers.get(key) ?? new Set();
      handlers.add(fn as (event: FakeLayerMouseEvent) => void);
      this.layerHandlers.set(key, handlers);

      return this;
    }

    // The viewport "move" stream, the right-click "contextmenu" stream, the wait-for-tiles "idle"
    // listener, and the cursor-lock "mouseout" re-assert are the map-level listeners the client
    // registers; each is tracked so the emit helpers can fire it and a detach (on unsubscribe or
    // dispose) removes it from the matching set.
    const handler = layerOrFn as (event: FakeMouseEvent) => void;
    if (event === "move") {
      this.moveHandlers.add(handler as () => void);
    } else if (event === "contextmenu") {
      this.contextMenuHandlers.add(handler);
    } else if (event === "click") {
      this.clickHandlers.add(handler);
    } else if (event === "idle") {
      this.idleHandlers.add(handler as () => void);
    } else if (event === "moveend") {
      this.moveEndHandlers.add(handler as () => void);
    } else if (event === "resize") {
      this.resizeHandlers.add(handler as () => void);
    } else if (event === "mouseout") {
      this.mouseOutHandlers.add(handler as () => void);
    } else if (event === "mousemove") {
      this.mouseMoveHandlers.add(handler);
    } else if (event === "error") {
      this.errorHandlers.add(handler as unknown as (event: FakeErrorEvent) => void);
    } else if (event === "sourcedata") {
      this.sourceDataHandlers.add(handler as unknown as (event: FakeSourceDataEvent) => void);
    } else if (event === "style.load") {
      this.styleLoadHandlers.add(handler as () => void);
    } else if (event === "styledata") {
      this.styleDataHandlers.add(handler as () => void);
      for (const release of this.styleDataWaits.splice(0)) {
        release();
      }
    } else if (event in this.contextHandlers) {
      this.contextHandlers[event]?.add(handler as () => void);
    }

    return this;
  }

  /**
   * returnContext reports a lost WebGL context given back, as MapLibre 6.10 does: the loss,
   * then the style it kept aside being set again, then the return. That style loads on a later
   * frame, which {@link emitStyleLoad} stands for.
   */
  returnContext(): void {
    for (const event of ["webglcontextlost", "styledataloading", "webglcontextrestored"]) {
      if (event === "styledataloading") {
        this.styleLoaded = false;
      }

      for (const fn of [...(this.contextHandlers[event] ?? [])]) {
        fn({ originalEvent: new Event(event), type: event });
      }
    }
  }

  /**
   * whenStyleDataArmed resolves once a "styledata" listener is armed, at once when one already
   * is. A write held for a style that cannot take it yet arms one as it starts to wait, so this
   * is the signal that the write has reached its wait: a test asserts nothing was drawn after
   * it, rather than after a timer it hopes the write outlasted.
   */
  whenStyleDataArmed(): Promise<void> {
    if (this.styleDataHandlers.size > 0) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.styleDataWaits.push(resolve);
    });
  }

  off(
    event: string,
    layerOrFn: string | ((event: never) => void),
    fn?: (event: never) => void,
  ): this {
    if (typeof layerOrFn === "string" && fn) {
      this.layerHandlers
        .get(`${event}#${layerOrFn}`)
        ?.delete(fn as (event: FakeLayerMouseEvent) => void);

      return this;
    }

    const handler = layerOrFn as (event: FakeMouseEvent) => void;
    if (event === "move") {
      this.moveHandlers.delete(handler as () => void);
    } else if (event === "contextmenu") {
      this.contextMenuHandlers.delete(handler);
    } else if (event === "click") {
      this.clickHandlers.delete(handler);
    } else if (event === "idle") {
      this.idleHandlers.delete(handler as () => void);
    } else if (event === "moveend") {
      this.moveEndHandlers.delete(handler as () => void);
    } else if (event === "resize") {
      this.resizeHandlers.delete(handler as () => void);
    } else if (event === "mouseout") {
      this.mouseOutHandlers.delete(handler as () => void);
    } else if (event === "mousemove") {
      this.mouseMoveHandlers.delete(handler);
    } else if (event === "error") {
      this.errorHandlers.delete(handler as unknown as (event: FakeErrorEvent) => void);
    } else if (event === "sourcedata") {
      this.sourceDataHandlers.delete(handler as unknown as (event: FakeSourceDataEvent) => void);
    } else if (event === "style.load") {
      this.styleLoadHandlers.delete(handler as () => void);
    } else if (event === "styledata") {
      this.styleDataHandlers.delete(handler as () => void);
    } else if (event in this.contextHandlers) {
      this.contextHandlers[event]?.delete(handler as () => void);
    }

    return this;
  }

  emitLayerEvent(event: string, layerId: string, payload: FakeLayerMouseEvent): void {
    for (const fn of this.layerHandlers.get(`${event}#${layerId}`) ?? []) {
      fn(payload);
    }
  }

  emitMove(): void {
    for (const fn of this.moveHandlers) {
      fn();
    }
  }

  emitContextMenu(event: FakeMouseEvent): void {
    for (const fn of this.contextMenuHandlers) {
      fn(event);
    }
  }

  /** emitClick fires every map-level "click" listener with one click. */
  emitClick(event: FakeMouseEvent): void {
    for (const fn of [...this.clickHandlers]) {
      fn(event);
    }
  }

  emitIdle(): void {
    // Snapshot the set first: the wait-for-tiles handler unsubscribes itself when
    // it fires, mutating idleHandlers mid-iteration.
    for (const fn of [...this.idleHandlers]) {
      fn();
    }

    // The one-shots go too, drained before they run so a callback registering a fresh
    // once("idle") waits for the next emit rather than running inside this one.
    const queued = this.pendingOnce.get("idle") ?? [];
    for (const fn of queued.splice(0, queued.length)) {
      fn();
    }
  }

  /** emitResize fires the renderer's `resize`, as it does once the canvas holds its new size. */
  emitResize(): void {
    for (const fn of [...this.resizeHandlers]) {
      fn();
    }
  }

  /**
   * emitMoveEnd ends a camera ease the way the real map does: every "moveend" listener
   * fires, persistent and one-shot alike, the one-shots drained before they run.
   */
  emitMoveEnd(): void {
    for (const fn of [...this.moveEndHandlers]) {
      fn();
    }

    const queued = this.pendingOnce.get("moveend") ?? [];
    for (const fn of queued.splice(0, queued.length)) {
      fn();
    }
  }

  /**
   * emitStyleData fires the style's own data-changed stream, which MapLibre raises whenever
   * a source finishes loading OR gives up on its tiles.
   *
   * It is the signal that releases deferred work on a map that will never be idle, so it is
   * fired with `styleLoaded` already set to what the style would then report: a listener
   * re-reads that on every styledata and holds if the style still cannot take the write.
   */
  emitStyleData(): void {
    // Snapshotted for the same reason as idle: the release detaches both halves of its wait
    // as it fires.
    for (const fn of [...this.styleDataHandlers]) {
      fn();
    }
  }

  emitMouseOut(): void {
    for (const fn of this.mouseOutHandlers) {
      fn();
    }
  }

  /** emitMouseMove fires every map-level "mousemove" listener with the pointer at a pixel. */
  emitMouseMove(point: { x: number; y: number } = { x: 0, y: 0 }): void {
    const event: FakeMouseEvent = {
      lngLat: { lat: point.y, lng: point.x },
      point,
      preventDefault: () => {},
    };
    for (const fn of [...this.mouseMoveHandlers]) {
      fn(event);
    }
  }

  /**
   * emitError fires every "error" listener with a failure, stamped with the id of the source it
   * came from when one is given, as MapLibre stamps the failures a source's tiles raise.
   */
  emitError(error: unknown, sourceId?: string): void {
    for (const fn of this.errorHandlers) {
      fn(sourceId === undefined ? { error } : { error, sourceId });
    }
  }

  /** emitTileLoad fires the "sourcedata" event MapLibre raises when a tile of a source loads. */
  emitTileLoad(sourceId: string): void {
    for (const fn of [...this.sourceDataHandlers]) {
      fn({ dataType: "source", sourceId, tile: {} });
    }
  }

  /**
   * emitSourceMetadata fires the "sourcedata" event MapLibre raises when a source's own
   * description loads, which carries no tile.
   */
  emitSourceMetadata(sourceId: string): void {
    for (const fn of [...this.sourceDataHandlers]) {
      fn({ dataType: "source", sourceDataType: "metadata", sourceId });
    }
  }

  loaded(): boolean {
    return this.loadedState;
  }

  getCanvas(): { style: { cursor: string } } {
    return this.canvas;
  }

  getContainer(): HTMLDivElement {
    return this.container;
  }

  getSource(id: string): unknown {
    return this.sources.get(id);
  }

  addSource(id: string, source: unknown): void {
    // Every add, in order, including the ones that land on the same id across a
    // base-map switch. The registry above answers "is it there", which a source
    // mounted twice answers exactly as one mounted once does, so proving a
    // replay draws a source ONCE needs the history rather than the state.
    this.addedSourceIds.push(id);

    // A geojson source on a real map exposes setData to replace its features in
    // place; model that so the video-focus dot's per-frame move (getSource(...).
    // setData(...)) updates the stored data without a remove/re-add, exactly as it
    // does live.
    if (
      source !== null &&
      typeof source === "object" &&
      (source as { type?: string }).type === "geojson"
    ) {
      const stored = source as { data: unknown; setData?: (data: unknown) => void };
      stored.setData = (data: unknown) => {
        stored.data = data;
      };
      this.sources.set(id, stored);

      return;
    }

    // A vector/raster tile source exposes setTiles, which is how a timestamped
    // overlay refetches without a remove/add. Modeled here rather than stubbed per
    // test so a source that reached the style through any path carries it, and the
    // written URLs are readable back off the stored source.
    if (source !== null && typeof source === "object" && "tiles" in source) {
      const stored = source as { setTiles?: (tiles: string[]) => void; tiles: string[] };
      stored.setTiles = (tiles: string[]) => {
        stored.tiles = tiles;
      };
      this.sources.set(id, stored);

      return;
    }

    this.sources.set(id, source);
  }

  getLayer(id: string): unknown {
    return this.layers.get(id);
  }

  addLayer(layer: { id: string }, beforeId?: string): void {
    this.lastBeforeId = beforeId;

    // Model the renderer's beforeId semantics so getStyle().layers reflects the
    // real draw order: a beforeId splices the layer in directly before that
    // layer; an absent beforeId appends it on top. A beforeId naming a layer that
    // is not present throws, exactly as the renderer does, so a stale anchor
    // surfaces as a test failure instead of a silent append. The layers Map is
    // rebuilt in the resulting order because a Map cannot reposition an existing key.
    if (beforeId !== undefined && !this.layers.has(beforeId)) {
      throw new Error(`Layer "${beforeId}" does not exist on this map.`);
    }

    if (beforeId === undefined) {
      this.layers.set(layer.id, layer);

      return;
    }

    const entries = [...this.layers.entries()];
    this.layers.clear();
    for (const [id, existing] of entries) {
      if (id === beforeId) {
        this.layers.set(layer.id, layer);
      }

      this.layers.set(id, existing);
    }
  }

  lastBeforeId: string | undefined = undefined;

  getStyle(): {
    layers: Array<{ id: string; layout?: Record<string, unknown>; type: string }>;
  } {
    // getStyle().layers enumerates the layers in their current draw order
    // (bottom to top); the insertion-ordered layers Map already holds them in
    // that order because addLayer honors beforeId. Each stored value is the full
    // layer spec, so type + layout (read by the language relabel) come through.
    return {
      layers: [...this.layers.values()] as Array<{
        id: string;
        layout?: Record<string, unknown>;
        type: string;
      }>,
    };
  }

  getLayersOrder(): string[] {
    // The draw-order ids alone: what beforeIdForRank walks to resolve an
    // anchor, where getStyle above keeps the full specs the assertions read.
    return [...this.layers.keys()];
  }

  setPaintProperty(layerId: string, name: string, value: unknown): void {
    const props = this.paintProps.get(layerId) ?? {};
    props[name] = value;
    this.paintProps.set(layerId, props);
  }

  setLayoutProperty(layerId: string, name: string, value: unknown): void {
    const props = this.layoutProps.get(layerId) ?? {};
    props[name] = value;
    this.layoutProps.set(layerId, props);
  }

  setFilter(layerId: string, filter: unknown): void {
    this.filters.set(layerId, filter);
  }

  removeLayer(id: string): void {
    this.layers.delete(id);
  }

  removeSource(id: string): void {
    this.sources.delete(id);
  }

  setStyle(
    style: string | StyleSpecification,
    options?: {
      transformStyle?: (
        previous: StyleSpecification | undefined,
        next: StyleSpecification,
      ) => StyleSpecification;
    },
  ): void {
    this.sources.clear();
    this.layers.clear();

    // The renderer fetches the style url into a style document; model that fetched
    // vector style as an empty document, then run the caller's transformStyle to
    // bake in the relief, and ingest the result. A style passed as an object is
    // ingested directly.
    const fetched: StyleSpecification =
      typeof style === "string" ? { layers: [], sources: {}, version: 8 } : style;
    const applied = options?.transformStyle ? options.transformStyle(undefined, fetched) : fetched;

    for (const [id, source] of Object.entries(applied.sources ?? {})) {
      this.sources.set(id, source);
    }

    for (const layer of applied.layers ?? []) {
      this.layers.set(layer.id, layer);
    }

    this.terrain = applied.terrain
      ? { exaggeration: applied.terrain.exaggeration ?? 1, source: String(applied.terrain.source) }
      : null;
    // A new style invalidates any work queued against the previous style.load;
    // only callbacks registered after this setStyle should run on the next one.
    this.pendingStyleLoadQueue.length = 0;
    this.styleLoaded = false;
  }

  zoomIn(): void {
    this.zoom += 1;
  }

  zoomOut(): void {
    this.zoom -= 1;
  }

  resetNorthPitch(): void {
    this.bearing = 0;
  }

  // The last jumpTo payload the camera-recenter calls land on, so a test can
  // assert the position-only contract of setMiniCenter (and the position+zoom
  // contract of setViewport) without modeling animation timing. The shape
  // mirrors the slice of the SDK options the client actually writes: center +
  // zoom for the recenter callers, plus bearing + pitch for the full-anchor jump
  // applyCamera makes when a default-view center is present.
  lastJumpTo: {
    bearing?: number;
    center?: [number, number];
    pitch?: number;
    zoom?: number;
  } | null = null;

  jumpTo(options: {
    bearing?: number;
    center?: [number, number];
    pitch?: number;
    zoom?: number;
  }): void {
    this.lastJumpTo = options;
    if (options.center) {
      this.center = options.center;
    }

    if (options.zoom !== undefined) {
      this.zoom = options.zoom;
    }

    if (options.bearing !== undefined) {
      this.bearing = options.bearing;
    }

    if (options.pitch !== undefined) {
      this.pitch = options.pitch;
    }
  }

  // The last easeTo payload applyCamera lands on when it overlays a partial view
  // (no center) on the current center: an animated move the test reads without
  // modeling the animation, exactly as lastJumpTo does for the instant path.
  lastEaseTo: {
    bearing?: number;
    center?: [number, number];
    pitch?: number;
    zoom?: number;
  } | null = null;

  easeTo(options: {
    bearing?: number;
    center?: [number, number];
    pitch?: number;
    zoom?: number;
  }): void {
    this.lastEaseTo = options;
    if (options.center) {
      this.center = options.center;
    }

    if (options.zoom !== undefined) {
      this.zoom = options.zoom;
    }

    if (options.bearing !== undefined) {
      this.bearing = options.bearing;
    }

    if (options.pitch !== undefined) {
      this.pitch = options.pitch;
    }
  }

  getBearing(): number {
    return this.bearing;
  }

  getZoom(): number {
    return this.zoom;
  }

  getCenter(): { lat: number; lng: number } {
    return { lat: this.center[1], lng: this.center[0] };
  }

  // Every flight asked for, a fit's included: the client flies to the camera the contract's
  // fit computes rather than handing the renderer a box. A flight lands where it is asked to,
  // as the jump and the ease do here, with no animation modelled.
  readonly flyToCalls: {
    animate?: boolean;
    bearing?: number;
    center?: [number, number];
    zoom?: number;
  }[] = [];

  flyTo(options: {
    animate?: boolean;
    bearing?: number;
    center?: [number, number];
    zoom?: number;
  }): void {
    this.flyToCalls.push({ ...options });
    if (options.center) {
      this.center = options.center;
    }

    if (options.zoom !== undefined) {
      this.zoom = options.zoom;
    }

    if (options.bearing !== undefined) {
      this.bearing = options.bearing;
    }
  }

  // The limits a map states before anything constrains it.
  getMinZoom(): number {
    return this.minZoom ?? 0;
  }

  getMaxZoom(): number {
    return this.maxZoom ?? 22;
  }

  // The renderer holds each limit against the other as it stands, and refuses one that
  // crosses it with an Error of its own: a window is moved one limit at a time, in the order
  // that never crosses.
  setMinZoom(zoom: number): void {
    if (!(zoom >= -2 && zoom <= this.getMaxZoom())) {
      throw new Error("minZoom must be between -2 and the current maxZoom, inclusive");
    }

    this.minZoom = zoom;
  }

  setMaxZoom(zoom: number): void {
    if (!(zoom >= this.getMinZoom())) {
      throw new Error("maxZoom must be greater than the current minZoom");
    }

    this.maxZoom = zoom;
  }

  setMaxBounds(bounds: unknown): void {
    // MapLibre 6.10 wraps both longitude edges of a pan lock into one world before it measures
    // the lock, so the edges of a lock a whole turn wide meet, as do those of a lock with no
    // width at all, the lock measures nothing, and its constrain divides by that and throws a
    // TypeError from inside its transform rather than locking anything. It divides by the lock's
    // height the same way, so a lock with no height ends on the same line. Modelled rather than
    // accepting every lock, because a fake that took the whole world written as [-180, 180], or
    // a lock on one meridian, would pass here the lock that throws in a browser.
    if (Array.isArray(bounds) && bounds.length === 4) {
      const [west, south, east, north] = bounds.map(Number);
      const meridian = (lng: number | undefined): number =>
        ((((lng ?? 0) + 180) % 360) + 360) % 360;
      if (meridian(west) === meridian(east) || south === north) {
        throw new TypeError("Cannot read properties of null (reading '0')");
      }
    }

    this.maxBounds = bounds;
  }

  unproject(point: [number, number]): { toArray: () => [number, number] } {
    // Echo the input as a fake lng/lat so the client's toArray() pass-through is
    // observable without a real projection.
    return { toArray: () => point };
  }

  project(lngLat: [number, number]): { x: number; y: number } {
    // Model a fixed lng/lat→pixel mapping (scale up the degrees) so the projected
    // point is deterministic and distinct from the input coordinate.
    return { x: lngLat[0] * 10, y: lngLat[1] * 10 };
  }

  // The layers filter the last queryRenderedFeatures was called with (undefined
  // when unscoped), so a test can assert the overlay query scoped itself to the
  // active overlay's layers.
  lastQueryLayers: string[] | undefined = undefined;
  // The pixel the last queryRenderedFeatures was asked at, so a test can hold which position
  // of a burst of pointer moves the hover seam hit-tests.
  lastQueryPoint: { x: number; y: number } | undefined = undefined;
  // How many hit-tests the client has asked for, which is the cost the hover seam's budget
  // counts: a query walks every feature the scoped layers render at the pixel.
  queryCalls = 0;

  queryRenderedFeatures(
    point: { x: number; y: number },
    options?: { layers?: string[] },
  ): FakeFeature[] {
    this.lastQueryLayers = options?.layers;
    this.lastQueryPoint = point;
    this.queryCalls += 1;

    // A feature that names its layer is answered only to a query scoped to that layer, as the
    // renderer scopes it. One that names none is answered to every query, which is the shape
    // the POI, overlay and zone readouts seed.
    const layers = options?.layers;

    return this.queryFeatures.filter(
      (feature) =>
        feature.layer === undefined || layers === undefined || layers.includes(feature.layer.id),
    );
  }

  // The image registry the POI symbol layer reads its icon-image from. Tests
  // pre-populate the relevant ids so the search-highlight POI path skips the
  // real (DOM-bound) rasterization and the layer paints with the registered
  // sprite, exactly as the missing-image resolver would on a live map.
  readonly images = new Set<string>();
  hasImage(id: string): boolean {
    return this.images.has(id);
  }
  addImage(id: string, _data: unknown, _options?: unknown): void {
    this.images.add(id);
  }
  triggerRepaint = vi.fn();
  // isMoving returns false so the FakeMap reads as idle: the branch where repaintBustedTiles
  // reconciles a bust with the zoom jog (easeTo), not the plain repaint it falls back to while a
  // camera animation is already running. MapLibre 6 forwards no isEasing from the Camera the Map
  // composes, and isMoving is true for the whole of an ease.
  isMoving(): boolean {
    return false;
  }

  // MapLibre 6 holds the missing-sprite resolver on the map rather than taking it as a
  // `styleimagemissing` listener. The overlay renderer installs one at construction and the
  // event engine clears it on dispose, so both halves land here.
  //
  // Held rather than merely recorded: what the tests below ask is what the map is LEFT
  // holding, and a call log answers that only if you replay it. One slot, so an install and
  // a clear are the same assertion read at two times.
  missingImageResolver: ((id: string) => void | Promise<void>) | null = null;
  setMissingStyleImageResolver(resolver: ((id: string) => void | Promise<void>) | null): void {
    this.missingImageResolver = resolver;
  }

  // Whether drag-pan is enabled. The edit lock never toggles it (each engine owns
  // pan, disabling it only while dragging its own handle) so these stubs model the
  // surface a real map exposes rather than behavior the client drives.
  dragPanEnabled = true;
  readonly dragPan = {
    disable: () => {
      this.dragPanEnabled = false;
    },
    enable: () => {
      this.dragPanEnabled = true;
    },
  };
}

/**
 * FakeMouseEvent is the slice of a MapLibre mouse event the contextmenu handler
 * reads: the lng/lat under the cursor, the container pixel, and a preventDefault
 * the handler calls to suppress the browser's native menu (recorded so a test can
 * assert it was suppressed).
 */
interface FakeMouseEvent {
  // Whether a listener took the gesture. The renderer's event answers it from preventDefault,
  // and a case that reads the mark builds an event that does the same.
  defaultPrevented?: boolean;
  lngLat: { lat: number; lng: number };
  // The browser's own event, which counts the clicks made in a row on one spot.
  originalEvent?: { detail: number };
  point: { x: number; y: number };
  preventDefault: () => void;
}

/**
 * FakeFeature is the slice of a queried vector feature the POI mapper reads: the
 * source-layer it came from (the query filters on this) and its properties
 * (name + class/subclass name the category).
 */
interface FakeFeature {
  // The tile feature id, which the itinerary tiles leave unset.
  id?: string | number;
  // The style layer that rendered the feature, which a layer-scoped hit-test routes on. The
  // readouts that filter on the source-layer alone seed none.
  layer?: { id: string };
  properties: Record<string, unknown>;
  sourceLayer: string;
}

/**
 * FakeLayerMouseEvent is the slice of a layer-scoped click/hover event the
 * layer-event seam reads: the features under the pointer (each a tile feature
 * with an optional id + properties), topmost first. A leave event carries none.
 */
interface FakeLayerMouseEvent {
  features?: Array<{ id?: string | number; properties: Record<string, unknown> }>;
  // The lng/lat under a layer-scoped click, read by the routed-line via-insert
  // handler. A hover enter/leave carries none.
  lngLat?: { lat: number; lng: number };
}

/**
 * FakeErrorEvent is the slice of a MapLibre "error" event the tiles-access seam
 * reads: the `error` it carries. A failed tile fetch carries an AJAXError whose
 * `status` is the HTTP code; a style/layer error carries a plain Error with no
 * status. The `error` is typed `unknown` so a test can hand either shape (a
 * `{ status: 402 }`, a bare `Error`) through the same emit helper.
 */
interface FakeErrorEvent {
  error: unknown;
  sourceId?: string;
}

/**
 * FakeSourceDataEvent is the slice of a MapLibre "sourcedata" event the tiles-access seam reads:
 * the id of the source it concerns and, when a tile of that source loaded, the tile.
 */
interface FakeSourceDataEvent {
  dataType: "source";
  sourceDataType?: "metadata";
  sourceId: string;
  tile?: object;
}

const asMap = (fake: FakeMap): MapLibreMap => fake as unknown as MapLibreMap;

/**
 * refuted holds a claim that must not type-check: its argument is a conditional type that
 * resolves to `false` while the claim is refused, and the call stops compiling the day it is
 * not.
 */
const refuted = <T extends false>(_probe: T): void => {};

const baseTerrain = (): BaseTerrainConfig => ({
  styleUrl: "https://styles.test/v1/terrain/topo/style.json",
});

const terrainWithDem = (): BaseTerrainConfig => ({
  demUrl: "https://tiles.test/v1/terrain-rgb/tiles.json",
  styleUrl: "https://styles.test/v1/terrain/topo/style.json",
});

const hillshadeSource = (): TileSchema.TileSource => ({
  id: "hillshade-src",
  layers: [
    {
      id: "hillshade-layer",
      key: "hillshade",
      layout: null,
      paint: null,
      source: "hillshade-src",
      source_layer: "",
      type: "hillshade",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.test/v1/hillshade/{z}/{x}/{y}"],
  type: "raster-dem",
  zoom_max: 14,
  zoom_min: 0,
});

const zonesSource = (): TileSchema.TileSource => ({
  id: "zones-src",
  layers: [
    {
      id: "zones-lines",
      key: "zone_lines",
      layout: null,
      paint: null,
      source: "zones-src",
      source_layer: "zone_lines",
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.test/v1/zones/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

// A zone tile source on the REAL backend source-layer contract (fills),
// unlike zonesSource above which carries a non-contract "zone_lines"
// layer that ranks as a generic overlay. Using the real source-layers makes the
// renderer attach the synthetic diagonal-stripe FILL + clock SYMBOL overlays and
// makes a zone the layer-scoped right-click query (zoneAtPoint) resolves: the two
// behaviors the generic-overlay zonesSource cannot exercise. The fill layer id is
// the one the stripe/clock layers suffix.
const zoneFillSource = (): TileSchema.TileSource => ({
  id: "zones-real-src",
  layers: [
    {
      id: "zones-fills",
      key: "fills",
      layout: null,
      paint: null,
      source: "zones-real-src",
      source_layer: "fills",
      type: "fill",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.test/v1/zones/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

// The itineraries tile source mirrors the manifest: a solid and a dashed line
// layer (both bound to the itinerary_lines source-layer) plus a points symbol
// layer (bound to itinerary_points). The emphasis paint targets layers by their
// source-layer, so these three are the ones it rebuilds.
const itinerariesSource = (): TileSchema.TileSource => ({
  id: "itineraries-src",
  layers: [
    {
      id: "itineraries/itineraries-src/lines",
      key: "itinerary_lines",
      layout: null,
      paint: null,
      source: "itineraries-src",
      source_layer: "itinerary_lines",
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    },
    {
      id: "itineraries/itineraries-src/lines-dashed",
      key: "itinerary_lines",
      layout: null,
      paint: null,
      source: "itineraries-src",
      source_layer: "itinerary_lines",
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    },
    {
      id: "itineraries/itineraries-src/points",
      key: "itinerary_points",
      layout: null,
      paint: null,
      source: "itineraries-src",
      source_layer: "itinerary_points",
      type: "symbol",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.test/v1/itineraries/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

let fake: FakeMap;
let client: MapLibreClient;
// Every base-map switch the client has started in the current test: the promise the facade
// hands back for each, which settles when the swap's replay does.
let styleSwaps: Promise<void>[] = [];

// Stub the image decoder + the 2D canvas context for every test. The client
// constructor warms the marker-sprite registry (prebakeMarkerIcons) and
// addTileSources warms the zone clock sprite: both rasterize a marker SVG through
// HTMLImageElement.decode + canvas.getContext("2d"), neither of which happy-dom
// implements. Left unstubbed, those fire-and-forget rasterizations reject with
// "could not get canvas 2D context" and surface as unhandled rejections that
// Vitest flags. The stubs resolve them deterministically (the same shims
// icons.test.ts installs) so the sprite-warming side effects of constructing a
// client and mounting a zone manifest run cleanly. The rasterized bytes are never
// asserted here (this file tests tile/edit wiring, not sprite pixels), so a zeroed
// pixel block is enough.
//
// A `beforeEach` rather than a `beforeAll`, because `restoreMocks` takes every spy off
// before each test and a spy made once would be gone before the first. Registered ahead
// of the `beforeEach` that constructs the client, so the stubs are in place before the
// constructor warms a sprite.
beforeEach(() => {
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () =>
      ({
        drawImage: () => {},
        getImageData: () => ({
          data: new Uint8ClampedArray(4),
          height: 1,
          width: 1,
        }),
      }) as unknown as CanvasRenderingContext2D,
  );
});

/**
 * A VideoSeam that records what it was asked to do and does none of it.
 *
 * The client's side of the recording contract is delegation: forward the call, return what the
 * seam returns, and no-op when there is no seam. What a real recorder then paints (the moving
 * dot, the camera restore) is asserted against the recorder itself, in the package that has
 * one. A fake here keeps this file free of a video encoder, which is the property the seam
 * exists for.
 */
const recordingVideoSeam = (calls: string[]): VideoSeam => ({
  dispose: () => calls.push("dispose"),
  previewPoses: async () => {
    calls.push("previewPoses");
  },
  recordPoses: async (_poses, output) => {
    calls.push("recordPoses");

    return { blob: null, cancelled: false, extension: output.format };
  },
  setVideoFocusMarker: (lngLat) => calls.push(`setVideoFocusMarker:${lngLat ? "set" : "clear"}`),
});

const videoCalls: string[] = [];

beforeEach(() => {
  fake = new FakeMap();
  const mountayaMap = createMountayaMapDouble(asMap(fake));
  // Keep each switch's promise, so `settle` can wait out the replay it settles on. The client
  // lets the promise go (it routes a failure to the map's error stream and has nothing else to
  // do when it lands), so this is the one place a test can still reach it.
  styleSwaps = [];
  const setStyle = mountayaMap.setStyle.bind(mountayaMap);
  mountayaMap.setStyle = (style, options) => {
    const swap = setStyle(style, options);
    styleSwaps.push(swap);

    return swap;
  };
  // A RECORDING seam, not a real recorder. What this file can assert about video is that the
  // client forwards to whatever it was given and reports honestly when it was given nothing;
  // what a recorder then draws is asserted where the recorder lives.
  videoCalls.length = 0;
  client = new MapLibreClient(mountayaMap, { video: recordingVideoSeam(videoCalls) });
  markerInstances.length = 0;
  directionsInstances.length = 0;
  mockDraw = null;
});

// Each test's client is disposed once the test is done with it, as an owner disposes one. A
// client left alive keeps its direction arrows' animation loop running on the document's
// frames, which outlives the test and is still running when the file closes. A test that
// disposes its client itself makes this a second call, which finds nothing left to tear down.
afterEach(() => {
  client.dispose();
});

/**
 * switchBaseTerrainDespiteEditLock runs a base-map switch while an edit is armed, which the
 * edit's lock would hold until the edit ends.
 *
 * No caller of the client reaches this state: an edit engine is live exactly while the lock is
 * up. The client still detaches every live engine before a swap and replays it after, so that a
 * restyle which did get past the lock would keep the edit on screen, and these suites hold
 * that replay. The lock is private to the client because no caller needs it, so it is read by
 * name and checked: a field that moves fails here, and not as a switch quietly held.
 */
const switchBaseTerrainDespiteEditLock = (config: BaseTerrainConfig): void => {
  const lock: unknown = Reflect.get(client, "lock");
  if (!(lock instanceof MapLockGuard)) {
    throw new Error(
      "MapLibreClient holds no MapLockGuard named `lock`: point switchBaseTerrainDespiteEditLock at the guard the client's edits raise.",
    );
  }

  // Every holder lets go, whichever of them the test armed: the record names each one, so a
  // holder added to the guard fails to compile here until it is released too.
  const everyHolder: Record<MapLockHolder, true> = {
    boundary: true,
    "point-pick": true,
    segment: true,
    waypoint: true,
    zone: true,
  };
  for (const holder of Object.keys(everyHolder) as MapLockHolder[]) {
    lock.release(holder);
  }
  client.setBaseTerrain(config);
};

/**
 * settle waits until everything the client has asked the map to draw has landed: every slot
 * write its overlay renderer has queued, and the replay of every base-map switch it started.
 *
 * Every drawing the client mounts (a manifest tile source, the category overlay, an
 * enrichment) holds a facade slot, and mounting one is asynchronous: it is held until the
 * map is ready to take sources and layers, and every slot write is chained onto one tail so
 * the last call wins. A base-map switch redraws every slot onto the incoming style, and the
 * facade's promise for it settles when that replay does. A test that asserted straight after
 * the call would read the map before the write landed, so this awaits the two signals the
 * drawing settles on rather than a timer that happens to outlast both: it holds under fake
 * timers, and it cannot pass early on a slow turn.
 *
 * The tail is private to the renderer, and the renderer to the client, because no caller needs
 * their bookkeeping, so both are read by name and checked: a field that moves fails here,
 * loudly, rather than leaving every assertion below racing the write it was meant to wait for.
 * A switch the facade refuses is settled too, since the client reports it on the map's error
 * stream, and a test reading that stream reads it after this.
 */
const settle = async (): Promise<void> => {
  const overlay: unknown = Reflect.get(client, "overlay");
  const tail: unknown =
    overlay instanceof OverlayRenderer ? Reflect.get(overlay, "slotWrites") : undefined;
  if (!(tail instanceof Promise)) {
    throw new Error(
      "MapLibreClient holds no OverlayRenderer named `overlay` with a slot-write tail named `slotWrites`: point settle at the promise the client's slot writes chain onto.",
    );
  }

  await Promise.allSettled([tail, ...styleSwaps]);
};

test("addTileSources adds the source and its layers with remapped zoom bounds", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  expect(fake.sources.has("zones-src")).toBe(true);
  expect(fake.sources.get("zones-src")).toMatchObject({ maxzoom: 14, minzoom: 0 });
  expect(fake.layers.has("zones-lines")).toBe(true);
});

test("addTileSources draws unchanged content once, however often it is restated", async () => {
  const addSourceSpy = vi.spyOn(fake, "addSource");

  client.addTileSources([zonesSource()]);
  await settle();

  client.addTileSources([zonesSource()]);
  await settle();

  // The second call restates a structurally identical source, so its slot is left alone
  // rather than torn down and redrawn, which is what lets the hook that declares the
  // manifest restate it on every render at no cost.
  expect(addSourceSpy).toHaveBeenCalledTimes(1);
  expect(fake.layers.has("zones-lines")).toBe(true);
});

test("addTileSources holds the draw until the style is ready to take it", async () => {
  fake.styleLoaded = false;

  client.addTileSources([zonesSource()]);
  // The mount reaches its wait: it asks the map to say when the style can take it.
  await fake.whenStyleDataArmed();

  // Nothing is added onto a style that is not ready; the mount waits for one that is.
  expect(fake.sources.size).toBe(0);
  // No setStyle is in flight, so there is no style.load coming and nothing may be queued on
  // one. The wait is on the map's own readiness instead, armed on both of its signals.
  expect(fake.pendingStyleLoad).toBeNull();
  expect(fake.styleDataHandlers.size).toBe(1);

  fake.styleLoaded = true;
  fake.emitIdle();
  await settle();

  expect(fake.sources.has("zones-src")).toBe(true);
  expect(fake.layers.has("zones-lines")).toBe(true);
  // The wait took both of its listeners back off the map, so a later idle does not re-run
  // the mount and a map that keeps rendering does not accumulate one dead listener per
  // source it was ever asked to draw.
  expect(fake.styleDataHandlers.size).toBe(0);
});

test("addTileSources still lands when the map never reaches idle", async () => {
  // The stall this closes, measured in a real WebGL context: a style holding a source whose
  // tiles cannot load never fires idle, and tiles DO fail in production, most quietly when a
  // tile credential is scoped to a different origin and every request 401s. Waiting on idle
  // alone would park the mount forever, and because every slot write chains onto one
  // promise, ONE parked mount would silently drop every overlay, enrichment and zone layer
  // added after it for the life of the map. `emitIdle` is deliberately never called here.
  fake.styleLoaded = false;

  client.addTileSources([zonesSource()]);
  await fake.whenStyleDataArmed();

  expect(fake.sources.size).toBe(0);

  // A styledata while the style still reports unloaded is not the signal: releasing here
  // would write onto a style that cannot take it. A release takes its listeners off the map
  // before anything else, so a listener still armed is a wait still holding the draw.
  fake.emitStyleData();

  expect(fake.styleDataHandlers.size).toBe(1);
  expect(fake.sources.size).toBe(0);

  // The source gave up on its tiles, the style reports loaded again, and the write lands
  // without the map ever having been idle.
  fake.styleLoaded = true;
  fake.emitStyleData();
  await settle();

  expect(fake.sources.has("zones-src")).toBe(true);
  expect(fake.layers.has("zones-lines")).toBe(true);
});

test("removeTileSources removes a source's layers before the source itself", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  const order: string[] = [];
  vi.spyOn(fake, "removeLayer").mockImplementation((id: string) => {
    order.push(`layer:${id}`);
    fake.layers.delete(id);
  });
  vi.spyOn(fake, "removeSource").mockImplementation((id: string) => {
    order.push(`source:${id}`);
    fake.sources.delete(id);
  });

  client.removeTileSources(["zones-src"]);
  await settle();

  // MapLibre rejects removing a source still referenced by a layer, so the
  // layer must come off first.
  expect(order).toEqual(["layer:zones-lines", "source:zones-src"]);
  expect(fake.sources.size).toBe(0);
  expect(fake.layers.size).toBe(0);
});

test("removeTileSources is a no-op for an unknown source id", async () => {
  client.removeTileSources(["never-added"]);
  await settle();

  // The removal rides the slot-write tail, so a failure would surface on the map's error
  // stream rather than as a throw at the call site: an empty stream is the no-op.
  expect(fake.firedEvents).toEqual([]);
});

test("a zone fill source paints the clock badge ABOVE its diagonal-stripe overlay", async () => {
  client.addTileSources([zoneFillSource()]);
  await settle();
  // A second zone source, mounted after the badges are on the map: its fill and its stripes
  // must land under them too.
  const collection = zoneFillSource();
  client.addTileSources([
    {
      ...collection,
      id: "collection-src",
      layers: collection.layers.map((layer) => ({
        ...layer,
        id: "collection-fills",
        source: "collection-src",
      })),
    },
  ]);
  await settle();

  // The renderer attaches a diagonal-stripe FILL overlay per zone fill layer, at the ZONE
  // rank, and draws the clock badges of every zone source on ONE symbol layer a rank above
  // it. An insert is anchored beneath the first layer ranked STRICTLY higher, so each
  // stripe lands under the badges whichever was added first, and a badge is never hidden
  // under a filled stripe area.
  const order = fake.getStyle().layers.map((layer) => layer.id);
  const clockIndex = order.indexOf("zone-clock-badges-icon");

  // The stripes of both sources are attached, and one badge layer…
  expect(order.indexOf("zones-fills__zone-stripe")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("collection-fills__zone-stripe")).toBeGreaterThanOrEqual(0);
  expect(order.filter((id) => id === "zone-clock-badges-icon")).toHaveLength(1);
  // …which sits ABOVE every stripe fill so a badge reads on top of the area.
  expect(clockIndex).toBeGreaterThan(order.indexOf("zones-fills__zone-stripe"));
  expect(clockIndex).toBeGreaterThan(order.indexOf("collection-fills__zone-stripe"));
  // No symbol is laid out on the zones' own tiles, which draws one per tile piece.
  expect(order).not.toContain("zones-fills__zone-clock");
});

test("dispose takes the zone clock badges' layer and source off the map it hands back", async () => {
  client.addTileSources([zoneFillSource()]);
  await settle();
  expect(fake.layers.has("zone-clock-badges-icon")).toBe(true);
  expect(fake.sources.has("zone-clock-badges")).toBe(true);

  client.dispose();

  // The badges are the renderer's own drawing, not a slot of the map's: nothing would replay
  // them, so a map that outlives its client keeps none.
  expect(fake.layers.has("zone-clock-badges-icon")).toBe(false);
  expect(fake.sources.has("zone-clock-badges")).toBe(false);
});

test("setBaseTerrain re-adds the tile sources and their layers onto the new style", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  expect(fake.sources.has("zones-src")).toBe(true);
  expect(fake.layers.has("zones-lines")).toBe(true);

  client.setBaseTerrain(baseTerrain());

  // setStyle wiped every source and layer and left the new style unloaded, so the replay is
  // held for the incoming style rather than applied synchronously. It is held by the event
  // manager rather than on the map's one-shot queue, which is why nothing is asserted about
  // that queue here: the absence below is the observable.
  expect(fake.sources.has("zones-src")).toBe(false);
  expect(fake.layers.has("zones-lines")).toBe(false);

  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // Once the new style loads the overlay is back: each source holds a slot of its own, and
  // the swap redraws every slot onto the incoming style.
  expect(fake.sources.has("zones-src")).toBe(true);
  expect(fake.layers.has("zones-lines")).toBe(true);
});

test("setBaseTerrain does not replay tile sources that were removed before the switch", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  client.removeTileSources(["zones-src"]);
  await settle();

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // The slot was released on removal, so the terrain switch has nothing to
  // replay and leaves the source off the map.
  expect(fake.sources.has("zones-src")).toBe(false);
  expect(fake.layers.has("zones-lines")).toBe(false);
});

test("an overlay added after the itinerary stays beneath the route's lines and points", async () => {
  // Add the itinerary first, then a generic overlay. The overlay would cover the
  // route if z-order followed add order; ordered insertion sinks it beneath both
  // the itinerary lines and points instead.
  client.addTileSources([itinerariesSource()]);
  client.addTileSources([zonesSource()]);
  await settle();

  const order = fake.getStyle().layers.map((layer) => layer.id);
  expect(order.indexOf("zones-lines")).toBeLessThan(
    order.indexOf("itineraries/itineraries-src/lines"),
  );
  expect(order.indexOf("itineraries/itineraries-src/lines")).toBeLessThan(
    order.indexOf("itineraries/itineraries-src/points"),
  );
});

test("a hillshade added after an overlay sinks to the bottom band beneath it", async () => {
  // Hillshade shades the terrain, so it belongs at the very bottom even when its
  // source is added after a generic overlay.
  client.addTileSources([zonesSource()]);
  client.addTileSources([hillshadeSource()]);
  await settle();

  const order = fake.getStyle().layers.map((layer) => layer.id);
  expect(order.indexOf("hillshade-layer")).toBeLessThan(order.indexOf("zones-lines"));
});

test("the deterministic layer order self-heals across a base-terrain switch", async () => {
  // Add the overlay after the itinerary, switch terrain, then let the replay
  // land. The replay re-adds each layer through the ordered insert, so the route
  // is back above the overlay on the new style with no manual re-sort.
  client.addTileSources([itinerariesSource()]);
  client.addTileSources([zonesSource()]);
  await settle();

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const order = fake.getStyle().layers.map((layer) => layer.id);
  expect(order.indexOf("zones-lines")).toBeLessThan(
    order.indexOf("itineraries/itineraries-src/lines"),
  );
  expect(order.indexOf("itineraries/itineraries-src/lines")).toBeLessThan(
    order.indexOf("itineraries/itineraries-src/points"),
  );
});

test("zoomIn and zoomOut step the map zoom", () => {
  const before = fake.zoom;

  client.zoomIn();
  expect(fake.zoom).toBe(before + 1);

  client.zoomOut();
  expect(fake.zoom).toBe(before);
});

test("resetNorth resets the bearing to true north", () => {
  fake.bearing = 90;

  client.resetNorth();

  expect(fake.bearing).toBe(0);
});

test("applyCamera jumps to the full anchor when a center is present", () => {
  // A captured default view carries the whole anchor (center + zoom + bearing + pitch),
  // so the camera JUMPS to it at once: no fit-then-pan, no easing toward a center the
  // visitor never picked. The instant path lands every channel in one jumpTo.
  client.applyCamera({ bearing: 120, center: [7.1, 46.2], pitch: 60, zoom: 14.5 });

  expect(fake.lastJumpTo).toEqual({ bearing: 120, center: [7.1, 46.2], pitch: 60, zoom: 14.5 });
  // No ease ran: the move was instant.
  expect(fake.lastEaseTo).toBeNull();
  expect(fake.center).toEqual([7.1, 46.2]);
  expect(fake.zoom).toBe(14.5);
  expect(fake.bearing).toBe(120);
  expect(fake.pitch).toBe(60);
});

test("applyCamera eases only the named channels when no center is present", () => {
  const beforeCenter = fake.center;

  // Without a center the view is an angle/zoom overlay on the current center, so it
  // EASES only the channels it names and never re-centers (the tilt-without-recenter
  // case): the in-app and partial-default-view behaviour.
  client.applyCamera({ bearing: 90, pitch: 45 });

  expect(fake.lastEaseTo).toEqual({ bearing: 90, pitch: 45 });
  // No jump ran, and the center is untouched.
  expect(fake.lastJumpTo).toBeNull();
  expect(fake.center).toEqual(beforeCenter);
  expect(fake.bearing).toBe(90);
  expect(fake.pitch).toBe(45);
});

test("applyCamera is a no-op when the view names no channel", () => {
  client.applyCamera({});

  // Neither path ran: an empty view must not fire a move (which would emit move
  // events for nothing).
  expect(fake.lastJumpTo).toBeNull();
  expect(fake.lastEaseTo).toBeNull();
});

test("setConstraints applies only the provided fields", () => {
  client.setConstraints({ maxZoom: 17, minZoom: 4 });

  expect(fake.minZoom).toBe(4);
  expect(fake.maxZoom).toBe(17);
  // maxBounds was not provided, so it is left untouched.
  expect(fake.maxBounds).toBeUndefined();
});

test("setConstraints writes the zoom window through the map, which tells its listeners a window that moved", () => {
  // A zoom control over the map greys its buttons at the limits by the map's
  // `zoomlimitschange`, which only the map's own `setConstraints` tells: a window the client
  // wrote straight onto the renderer would move with nobody told.
  const double = createMountayaMapDouble(asMap(new FakeMap()));
  const written = vi.spyOn(double, "setConstraints");
  const own = new MapLibreClient(double);

  own.setConstraints({ maxZoom: 14, minZoom: 6 });
  own.setConstraints({ maxBounds: [6, 45, 7, 46] });
  own.setConstraints({ minZoom: null });

  expect(written.mock.calls).toEqual([
    [{ zoom: { max: 14, min: 6 } }],
    [{ zoom: { min: MAP_ZOOM_FLOOR } }],
  ]);
  expect(double.getZoomLimits()).toEqual({ max: 14, min: MAP_ZOOM_FLOOR });
  own.dispose();
});

describe("setConstraints with a zoom window", () => {
  test.each([
    ["upward", { maxZoom: 8, minZoom: 2 }, { maxZoom: 14, minZoom: 10 }],
    ["downward", { maxZoom: 14, minZoom: 10 }, { maxZoom: 8, minZoom: 2 }],
    ["onto one zoom", { maxZoom: 14, minZoom: 10 }, { maxZoom: 12, minZoom: 12 }],
  ])(
    "a window moved %s applies both limits, whatever the last call left",
    (_direction, first, second) => {
      client.setConstraints(first);

      // The renderer refuses a limit that crosses the other as it stands, so the limit that
      // moves away from the other is written first.
      expect(() => client.setConstraints(second)).not.toThrow();
      expect(fake.minZoom).toBe(second.minZoom);
      expect(fake.maxZoom).toBe(second.maxZoom);

      // And a base-map switch asserts the window that stands, with nothing left to throw from
      // inside its replay.
      expect(() => client.setBaseTerrain(baseTerrain())).not.toThrow();
      expect(fake.minZoom).toBe(second.minZoom);
      expect(fake.maxZoom).toBe(second.maxZoom);
    },
  );

  test.each([
    ["a pair with its minimum above its maximum", { maxZoom: 9, minZoom: 12 }, "minZoom is 12"],
    ["a minimum above the maximum in force", { minZoom: 10 }, "minZoom is 10"],
    ["a maximum below the minimum in force", { maxZoom: 1 }, "maxZoom is 1"],
    ["a minimum that is no number", { minZoom: Number.NaN }, "minZoom is NaN"],
    ["a maximum that is not finite", { maxZoom: Number.POSITIVE_INFINITY }, "maxZoom is Infinity"],
  ])("%s is refused by name, and the window in force stands", (_what, window, named) => {
    client.setConstraints({ maxZoom: 8, minZoom: 2 });
    const refused = (): void => client.setConstraints(window);

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow(named);
    expect(fake.minZoom).toBe(2);
    expect(fake.maxZoom).toBe(8);

    // Nothing of the refused call is stored, so a base-map switch asserts the window that stands.
    expect(() => client.setBaseTerrain(baseTerrain())).not.toThrow();
    expect(fake.minZoom).toBe(2);
    expect(fake.maxZoom).toBe(8);
  });

  test("a lone minimum above the map's own maximum is refused by name, with nothing stated before it", () => {
    const refused = (): void => client.setConstraints({ minZoom: 23 });

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow("minZoom is 23");
    expect(fake.minZoom).toBeNull();
  });

  test("a refused window applies nothing of its call, its pan lock included", () => {
    expect(() =>
      client.setConstraints({ maxBounds: [6, 45, 7, 46], maxZoom: 9, minZoom: 12 }),
    ).toThrow(MountayaElementsError);

    expect(fake.maxBounds).toBeUndefined();
  });

  test("a limit the renderer refuses for a reason of its own is reported in the package's family", () => {
    // Below the renderer's own floor, which no rule here restates.
    const refused = (): void => client.setConstraints({ minZoom: -5 });

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow("minZoom");
    expect(() => client.setBaseTerrain(baseTerrain())).not.toThrow();
  });

  test("a window whose minimum equals its maximum holds one zoom and is applied", () => {
    expect(() => client.setConstraints({ maxZoom: 9, minZoom: 9 })).not.toThrow();

    expect(fake.getMinZoom()).toBe(9);
    expect(fake.getMaxZoom()).toBe(9);
  });
});

describe("setConstraints with a zoom limit stated as null", () => {
  test("a null minimum puts the floor back where a map is built with none, and a null maximum the ceiling", () => {
    client.setConstraints({ maxZoom: 12, minZoom: 4 });

    client.setConstraints({ minZoom: null });
    expect(fake.minZoom).toBe(-2);
    expect(fake.maxZoom).toBe(12);

    client.setConstraints({ maxZoom: null });
    expect(fake.maxZoom).toBe(22);
  });

  test("both released in one call leave the window a map is built with", () => {
    client.setConstraints({ maxZoom: 12, minZoom: 4 });

    expect(() => client.setConstraints({ maxZoom: null, minZoom: null })).not.toThrow();

    expect(fake.minZoom).toBe(-2);
    expect(fake.maxZoom).toBe(22);
  });

  test("a released limit stays released across a base-map switch", () => {
    client.setConstraints({ maxZoom: 12, minZoom: 4 });
    client.setConstraints({ maxZoom: null, minZoom: null });
    // The incoming style starts from whatever the renderer holds: here, a window someone
    // narrowed outside the client.
    fake.minZoom = 6;
    fake.maxZoom = 9;

    client.setBaseTerrain(baseTerrain());
    fake.styleLoaded = true;
    fake.emitStyleLoad();

    expect(fake.minZoom).toBe(-2);
    expect(fake.maxZoom).toBe(22);
  });

  test("a minimum stated over a released maximum is held against the released ceiling", () => {
    client.setConstraints({ maxZoom: 8 });
    client.setConstraints({ maxZoom: null });

    expect(() => client.setConstraints({ minZoom: 15 })).not.toThrow();
    expect(fake.minZoom).toBe(15);

    const refused = (): void => client.setConstraints({ minZoom: 23 });
    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow("minZoom is 23");
  });
});

test("setConstraints clears the bound when maxBounds is null", () => {
  client.setConstraints({ maxBounds: [6, 45, 7, 46] });
  expect(fake.maxBounds).toEqual([6, 45, 7, 46]);

  client.setConstraints({ maxBounds: null });
  expect(fake.maxBounds).toBeNull();
});

describe("setConstraints with a pan lock a turn or more wide", () => {
  /** lockOf reads the lock the client handed MapLibre last. */
  const lockOf = (): [number, number, number, number] =>
    fake.maxBounds as [number, number, number, number];

  test.each([
    ["the whole world as normalizeBoundingBox writes it", [-180, -60, 180, 70], 0],
    ["a turn written from the prime meridian", [0, -60, 360, 70], 180],
    ["more than a turn", [-200, -60, 200, 70], 0],
  ] as const)(
    "hands MapLibre the whole world a hair under a turn, centred on the box: %s",
    (_label, box, centre) => {
      // MapLibre wraps both edges of a lock into one world before it measures it, so the edges
      // of a lock a whole turn wide meet and it throws a TypeError from inside its transform, out
      // of the package's error family.
      expect(() => client.setConstraints({ maxBounds: [...box] })).not.toThrow();

      const [west, south, east, north] = lockOf();
      expect(east - west).toBeLessThan(360);
      expect(east - west).toBeGreaterThan(359.999_999);
      expect(((((west + east) / 2 - centre) % 360) + 360) % 360).toBeCloseTo(0, 6);
      expect([south, north]).toEqual([-60, 70]);
    },
  );

  test("a base-map switch re-asserts the whole-world lock in the form MapLibre takes", () => {
    client.setConstraints({ maxBounds: [-180, -60, 180, 70] });
    fake.maxBounds = undefined;

    expect(() => client.setBaseTerrain(baseTerrain())).not.toThrow();

    const [west, , east] = lockOf();
    expect(east - west).toBeLessThan(360);
  });

  test("a lock drawn from its north-east corner is handed over ordered", () => {
    client.setConstraints({ maxBounds: [7, 46, 6, 45] });

    expect(fake.maxBounds).toEqual([6, 45, 7, 46]);
  });

  test("is written by the one rule paddedMaxBounds and the map write it by", () => {
    // The same lock is pinned in the rule's own suite and in the map's, so every one of them
    // answers the same edges for it.
    client.setConstraints({ maxBounds: [-200, -60, 200, 70] });

    const [west, , east] = lockOf();
    expect([west, east]).toEqual(maxBoundsLongitudes(-200, 200));
    expect([west, east]).toEqual([-179.9999999999, 179.9999999999]);
    expect([west, east]).toEqual([
      paddedMaxBounds([-200, -60, 200, 70])[0],
      paddedMaxBounds([-200, -60, 200, 70])[2],
    ]);
  });
});

describe("setConstraints with a pan lock that encloses no area", () => {
  test.each([
    [
      "no width",
      [5, 45, 5, 46],
      "The maxBounds [5,45,5,46] has no width: its west and east edges are one meridian. " +
        "A pan lock needs an area to hold the camera in: give it two finite longitudes that " +
        "differ and two finite latitudes that differ, or pass null to lift the lock.",
    ],
    [
      "no height",
      [5, 45, 7, 45],
      "The maxBounds [5,45,7,45] has no height: its south and north edges are one parallel. " +
        "A pan lock needs an area to hold the camera in: give it two finite longitudes that " +
        "differ and two finite latitudes that differ, or pass null to lift the lock.",
    ],
    [
      "latitudes held onto one parallel",
      [5, 91, 6, 95],
      "The maxBounds [5,91,6,95] has no height: held within the latitudes a map draws, its " +
        "south and north edges are one parallel, 85.051129.",
    ],
    [
      "an edge at no finite coordinate",
      [Number.NaN, 45, 6, 46],
      "The maxBounds [NaN,45,6,46] has an edge at no finite coordinate.",
    ],
  ] as const)("refuses a lock with %s in the words the map refuses it in", (_label, box, said) => {
    // MapLibre divides by the width and the height of a lock, so one with neither throws a
    // TypeError from inside its transform, naming nothing the caller wrote.
    const refused = (): void => client.setConstraints({ maxBounds: [...box] });

    expect(refused).toThrow(MountayaElementsError);
    expect(refused).toThrow(said);
    expect(fake.maxBounds).toBeUndefined();
  });

  test("leaves the zoom limits of the same call unapplied", () => {
    // One call, one answer: a refused lock applies nothing, so the caller corrects it and calls
    // again from the limits it had.
    expect(() =>
      client.setConstraints({ maxBounds: [5, 45, 5, 46], maxZoom: 17, minZoom: 4 }),
    ).toThrow(MountayaElementsError);

    expect(fake.minZoom).toBeNull();
    expect(fake.maxZoom).toBeNull();
  });

  test("keeps the lock a base-map switch asserts again as it was", () => {
    // A refused lock is never stored, so the switch asserts the last lock that was taken and
    // never throws from inside the style reload.
    client.setConstraints({ maxBounds: [6, 45, 7, 46] });
    expect(() => client.setConstraints({ maxBounds: [5, 45, 5, 46] })).toThrow(
      MountayaElementsError,
    );
    fake.maxBounds = undefined;

    expect(() => client.setBaseTerrain(baseTerrain())).not.toThrow();

    expect(fake.maxBounds).toEqual([6, 45, 7, 46]);
  });
});

test("setBaseTerrain re-asserts the stored constraints so a terrain switch never drops them", () => {
  client.setConstraints({ maxBounds: [6, 45, 7, 46], maxZoom: 17, minZoom: 4 });

  // setStyle resets the renderer; the client must push the remembered bounds
  // back onto the new style.
  fake.minZoom = null;
  fake.maxZoom = null;
  fake.maxBounds = undefined;

  client.setBaseTerrain(baseTerrain());

  expect(fake.minZoom).toBe(4);
  expect(fake.maxZoom).toBe(17);
  expect(fake.maxBounds).toEqual([6, 45, 7, 46]);
});

/**
 * The canvas MapLibre lays a map out on where its container lays out at none, as the test runtime
 * lays out every element: MapLibre's own 400 by 300 pixels.
 */
const unlaidCanvas: [number, number] = [400, 300];

test("cameraForBounds answers the camera the contract's fit computes, and moves nothing", () => {
  const viewport = client.cameraForBounds([6, 45, 7, 46], 56, 13);

  // The padding and the ceiling frame the box on the canvas the map lays out, under the
  // window's ceiling, and the camera comes back as a plain centre and zoom.
  const camera = cameraForBounds([6, 45, 7, 46], {
    canvas: unlaidCanvas,
    maxZoom: 13,
    padding: 56,
    window: { max: fake.getMaxZoom(), min: MAP_ZOOM_FLOOR },
  });
  expect(viewport).toEqual({ center: camera?.center, zoom: camera?.zoom });
  expect(fake.flyToCalls).toEqual([]);
});

test("cameraForBounds holds the camera under the window's ceiling and not by its floor", () => {
  fake.minZoom = 9;
  fake.maxZoom = 14;

  // A box past the floor answers the zoom it fits at, under it: the embed lowers its floor to
  // that zoom, and a fit of the box then lands on this very camera.
  const wide = client.cameraForBounds([5, 44, 9, 47], 40);
  expect(wide?.zoom).toBeLessThan(9);
  fake.minZoom = wide?.zoom ?? null;
  client.fitBounds([5, 44, 9, 47], 40);
  expect(fake.flyToCalls).toEqual([{ bearing: 0, ...wide }]);

  // A short box stops at the window's ceiling, under the fit's own.
  expect(client.cameraForBounds([6.864, 45.828, 6.866, 45.8295], 20, 18)?.zoom).toBe(14);
});

test("cameraForBounds reads a box by its corners, a west edge east of the east one across the antimeridian", () => {
  const across = client.cameraForBounds([179.5, -17, 180.5, -16]);

  expect(client.cameraForBounds([179.5, -17, -179.5, -16])).toEqual(across);
  expect(across?.center[0]).toBeCloseTo(180, 9);
});

test("cameraForBounds returns null where the padding leaves the canvas no room", () => {
  // The seam surfaces that as null, so the embed falls back to its unrelaxed pan floor rather
  // than a bogus zoom.
  expect(
    client.cameraForBounds([6, 45, 7, 46], { bottom: 150, left: 0, right: 0, top: 150 }),
  ).toBeNull();
});

test("hadInitialViewHash reflects the construction-time default-view presence", () => {
  // The default (no flag) is false: a map built without a `#view` hash, the preview
  // case that always frames the route.
  expect(client.hadInitialViewHash()).toBe(false);

  // A client told it was constructed with a `#view` reports true, the signal the embed
  // reads to defer its fit to the publisher's captured camera.
  expect(
    new MapLibreClient(createMountayaMapDouble(asMap(fake)), {
      initialViewHash: true,
    }).hadInitialViewHash(),
  ).toBe(true);
});

test("onViewportChange emits the bearing, zoom, and center on a move and stops after unsubscribe", () => {
  const seen: Array<{ bearing: number; center: [number, number]; zoom: number }> = [];
  const unsubscribe = client.onViewportChange((viewport) => seen.push(viewport));

  fake.bearing = 45;
  fake.zoom = 13;
  fake.center = [7, 46];
  fake.emitMove();

  expect(seen).toEqual([{ bearing: 45, center: [7, 46], zoom: 13 }]);

  unsubscribe();
  fake.emitMove();

  // No further emissions land after unsubscribe: the listener was removed.
  expect(seen).toHaveLength(1);
});

test("onViewportSettle tells the bearing, zoom and center where a camera move ends, until it is unsubscribed or the client is disposed", () => {
  const seen: Array<{ bearing: number; center: [number, number]; zoom: number }> = [];
  const unsubscribe = client.onViewportSettle((viewport) => seen.push(viewport));

  fake.bearing = 45;
  fake.zoom = 13;
  fake.center = [7, 46];
  // A frame of the move is no end of it.
  fake.emitMove();
  expect(seen).toEqual([]);

  fake.emitMoveEnd();
  expect(seen).toEqual([{ bearing: 45, center: [7, 46], zoom: 13 }]);

  unsubscribe();
  fake.emitMoveEnd();
  expect(seen).toHaveLength(1);

  // A listener its caller never unsubscribed goes with the client.
  client.onViewportSettle((viewport) => seen.push(viewport));
  client.dispose();
  fake.emitMoveEnd();
  expect(seen).toHaveLength(1);
});

test("onResize tells each resize of the canvas, until it is unsubscribed or the client is disposed", () => {
  let told = 0;
  const unsubscribe = client.onResize(() => {
    told += 1;
  });

  fake.emitResize();
  expect(told).toBe(1);

  unsubscribe();
  fake.emitResize();
  expect(told).toBe(1);

  // A listener its caller never unsubscribed goes with the client.
  client.onResize(() => {
    told += 1;
  });
  client.dispose();
  fake.emitResize();
  expect(told).toBe(1);
});

test.each([
  [401, "Unauthorized"],
  [402, "Payment Required"],
  [403, "Forbidden"],
])(
  "onTilesAccessRequired fires on a %i tile error and stops after unsubscribe",
  (status, message) => {
    const fired = vi.fn();
    const unsubscribe = client.onTilesAccessRequired(fired);

    // A request the Tile API refuses for want of access arrives on the map's error stream as an
    // error carrying its status: the one definition the map's `accessrequired` event reads too.
    fake.emitError({ message, status });

    expect(fired).toHaveBeenCalledTimes(1);

    unsubscribe();
    fake.emitError({ message, status });

    // Nothing lands after the unsubscribe, which removed the listener.
    expect(fired).toHaveBeenCalledTimes(1);
  },
);

test("onTilesAccessRequired ignores an HTTP tile error that refuses no access", () => {
  const fired = vi.fn();
  client.onTilesAccessRequired(fired);

  // A missing tile (404) and a server error (500) are ordinary tile failures a map recovers
  // from, so the signal stays down.
  fake.emitError({ message: "Not Found", status: 404 });
  fake.emitError({ message: "Internal Server Error", status: 500 });

  expect(fired).not.toHaveBeenCalled();
});

test("onTilesAccessRequired ignores a non-HTTP error that carries no status", () => {
  const fired = vi.fn();
  client.onTilesAccessRequired(fired);

  // A style or layer error is a plain Error with no status, so it is no refusal.
  fake.emitError(new Error("style is not done loading"));

  expect(fired).not.toHaveBeenCalled();
});

test("onTilesAccessRequired, and the refusals that stand, pass over a refusal the map tells nobody of", () => {
  const fired = vi.fn();
  client.onTilesAccessRequired(fired);

  // A refusal of a credential the map has replaced since, as the map's own listener records it,
  // ahead of every client's, before a client hears it.
  const superseded = { message: "Unauthorized", status: 401 };
  tellNobodyOf(superseded);
  fake.emitError(superseded, "outdoor");

  expect(fired).not.toHaveBeenCalled();
  expect(client.isTilesAccessRequired()).toBe(false);

  // A refusal the map tells is heard as ever.
  fake.emitError({ message: "Unauthorized", status: 401 }, "outdoor");

  expect(fired).toHaveBeenCalledTimes(1);
  expect(client.isTilesAccessRequired()).toBe(true);
});

test("onTilesAccessRequired detaches its error listener on dispose", () => {
  const fired = vi.fn();
  client.onTilesAccessRequired(fired);

  client.dispose();
  fake.emitError({ message: "Payment Required", status: 402 });

  // dispose() sweeps the listener even though the caller never unsubscribed, so a
  // late 402 after teardown reaches no one.
  expect(fired).not.toHaveBeenCalled();
});

describe("onTilesAccessRestored", () => {
  // A refusal as MapLibre reports one for a tile of a source: the request error with its status,
  // stamped with the source's id.
  const refuse = (sourceId?: string, status = 401): void => {
    fake.emitError({ message: "refused", status }, sourceId);
  };

  beforeEach(() => {
    fake.sources.set("outdoor", {});
    fake.sources.set("overlay", {});
    fake.sources.set("itinerary", {});
  });

  test("calls back when a refused source loads a tile", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    // One tile sent with a session token that had just expired, then the next tile of the
    // same source sent with the fresh one.
    refuse("outdoor");

    expect(restored).not.toHaveBeenCalled();

    fake.emitTileLoad("outdoor");

    expect(restored).toHaveBeenCalledTimes(1);
  });

  test.each([401, 402, 403])("holds a %i with no later tile of that source", (status) => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    // A standing refusal: every tile of the source is refused, its description loads, and the
    // itinerary drawn over it keeps loading its own tiles.
    refuse("outdoor", status);
    refuse("outdoor", status);
    fake.emitSourceMetadata("outdoor");
    fake.emitTileLoad("itinerary");

    expect(restored).not.toHaveBeenCalled();
  });

  test("waits for every refused source", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    refuse("outdoor");
    refuse("overlay", 403);
    fake.emitTileLoad("outdoor");

    // The base map is back and the overlay the credential may not read is still refused.
    expect(restored).not.toHaveBeenCalled();

    fake.emitTileLoad("overlay");

    expect(restored).toHaveBeenCalledTimes(1);
  });

  test("calls back once per refusal that ends", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    refuse("outdoor");
    fake.emitTileLoad("outdoor");
    fake.emitTileLoad("outdoor");

    // The second tile ends nothing: no refusal stood when it loaded.
    expect(restored).toHaveBeenCalledTimes(1);

    refuse("outdoor");
    fake.emitTileLoad("outdoor");

    expect(restored).toHaveBeenCalledTimes(2);
  });

  test("stays silent on a map nothing has refused", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    // A missing tile and a server error are failures a map recovers from, never a refusal.
    fake.emitError({ message: "Not Found", status: 404 }, "outdoor");
    fake.emitError({ message: "Internal Server Error", status: 500 }, "outdoor");
    fake.emitTileLoad("outdoor");
    fake.emitStyleLoad();

    expect(restored).not.toHaveBeenCalled();
  });

  test("drops the refusal of a source that left the style at the next tile", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    // An overlay the credential may not read, which the user then turns off: it can never
    // load a tile, so the next tile of any source finds it gone.
    refuse("overlay", 403);
    fake.sources.delete("overlay");
    fake.emitTileLoad("outdoor");

    expect(restored).toHaveBeenCalledTimes(1);
  });

  test("holds a refusal that names no source until a style loads", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    // A style or a sprite is requested once per style, so no tile answers for it.
    refuse(undefined, 402);
    fake.emitTileLoad("outdoor");

    expect(restored).not.toHaveBeenCalled();

    fake.emitStyleLoad();

    expect(restored).toHaveBeenCalledTimes(1);
  });

  test("keeps a source the new style still refuses across a style load", () => {
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    refuse("outdoor", 402);
    fake.emitStyleLoad();

    // The source is in the style that loaded and none of its tiles has, so it stands.
    expect(restored).not.toHaveBeenCalled();
  });

  test("stops after unsubscribe, and dispose sweeps a subscription nobody ended", () => {
    const ended = vi.fn();
    const swept = vi.fn();
    const unsubscribe = client.onTilesAccessRestored(ended);
    client.onTilesAccessRestored(swept);

    refuse("outdoor");
    unsubscribe();
    client.dispose();
    fake.emitTileLoad("outdoor");

    expect(ended).not.toHaveBeenCalled();
    expect(swept).not.toHaveBeenCalled();
    expect(fake.sourceDataHandlers.size).toBe(0);
  });

  test("a subscription ended by a subscriber told before it hears nothing", () => {
    const heard: string[] = [];
    let endSecond = (): void => {};
    client.onTilesAccessRestored(() => {
      heard.push("first");
      endSecond();
    });
    endSecond = client.onTilesAccessRestored(() => heard.push("second"));

    refuse("outdoor");
    fake.emitTileLoad("outdoor");

    expect(heard).toEqual(["first"]);
  });
});

describe("isTilesAccessRequired", () => {
  beforeEach(() => {
    fake.sources.set("outdoor", {});
    fake.sources.set("overlay", {});
  });

  test("answers false on a map nothing has refused, whatever else failed", () => {
    fake.emitError({ message: "Not Found", status: 404 }, "outdoor");
    fake.emitError(new Error("style is not done loading"));

    expect(client.isTilesAccessRequired()).toBe(false);
  });

  test("answers true for a refusal that landed before anything subscribed", () => {
    // A host is handed the client once the map is ready, and the map's first tiles went out
    // before that: a refusal among them is reported to nobody, and stands all the same.
    fake.emitError({ message: "Payment Required", status: 402 }, "outdoor");

    expect(client.isTilesAccessRequired()).toBe(true);
  });

  test("is already true when the required signal calls back", () => {
    const seen: boolean[] = [];
    client.onTilesAccessRequired(() => seen.push(client.isTilesAccessRequired()));

    fake.emitError({ message: "Unauthorized", status: 401 }, "outdoor");

    expect(seen).toEqual([true]);
  });

  test("comes down when the last refused source loads a tile, and is down when the restored signal calls back", () => {
    fake.emitError({ message: "Unauthorized", status: 401 }, "outdoor");
    fake.emitError({ message: "Forbidden", status: 403 }, "overlay");

    const seen: boolean[] = [];
    client.onTilesAccessRestored(() => seen.push(client.isTilesAccessRequired()));

    fake.emitTileLoad("outdoor");

    expect(client.isTilesAccessRequired()).toBe(true);
    expect(seen).toEqual([]);

    fake.emitTileLoad("overlay");

    expect(client.isTilesAccessRequired()).toBe(false);
    expect(seen).toEqual([false]);
  });

  test("a subscription made while a refusal stands is told when it ends", () => {
    // The reader of the standing answer subscribes after it read `true`. Were the end of that
    // refusal told only to a subscriber that had heard it begin, its flag would never come down.
    fake.emitError({ message: "Unauthorized", status: 401 }, "outdoor");
    const restored = vi.fn();
    client.onTilesAccessRestored(restored);

    fake.emitTileLoad("outdoor");

    expect(restored).toHaveBeenCalledTimes(1);
  });

  test("answers false on a disposed client", () => {
    fake.emitError({ message: "Unauthorized", status: 401 }, "outdoor");
    client.dispose();

    expect(client.isTilesAccessRequired()).toBe(false);
  });

  test("answers false once the refusal ends, whatever a restored subscriber throws", () => {
    fake.sources.set("outdoor", {});
    fake.emitError({ message: "Unauthorized", status: 401 }, "outdoor");
    const failure = new Error("a subscriber's own failure");
    client.onTilesAccessRestored(() => {
      throw failure;
    });
    let later = 0;
    client.onTilesAccessRestored(() => {
      later += 1;
    });
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    try {
      // The throw is the subscriber's: it reaches the runtime on a microtask and never the
      // renderer's dispatch, and the subscriber after it is told.
      expect(() => fake.emitTileLoad("outdoor")).not.toThrow();
    } finally {
      vi.unstubAllGlobals();
    }

    expect(client.isTilesAccessRequired()).toBe(false);
    expect(later).toBe(1);
    expect(surfaced).toHaveLength(1);
    expect(surfaced[0]).toThrow(failure);
  });
});

test("unproject converts a pixel point to a lng/lat coordinate via toArray", () => {
  const unprojectSpy = vi.spyOn(fake, "unproject");

  expect(client.unproject([100, 200])).toEqual([100, 200]);
  expect(unprojectSpy).toHaveBeenCalledWith([100, 200]);
});

test("project converts a lng/lat coordinate to its container pixel", () => {
  const projectSpy = vi.spyOn(fake, "project");

  // The fake scales degrees by 10, so the pixel is distinct from the input.
  expect(client.project([6.88, 45.85])).toEqual([68.8, 458.5]);
  expect(projectSpy).toHaveBeenCalledWith([6.88, 45.85]);
});

/**
 * gesture is a click or a right-click as the renderer hands it to a listener: where it landed,
 * and the mark a listener that takes the gesture leaves on it for the ones that read it
 * afterwards.
 */
const gesture = (lngLat: { lat: number; lng: number }, point: { x: number; y: number }) => {
  const event = {
    defaultPrevented: false,
    lngLat,
    point,
    preventDefault: vi.fn(() => {
      event.defaultPrevented = true;
    }),
  };

  return event;
};

test("onContextMenu emits the lng/lat and pixel once the right-click is dispatched, and stops after unsubscribe", async () => {
  const seen: Array<{ lngLat: [number, number]; point: [number, number] }> = [];
  const unsubscribe = client.onContextMenu((event) => seen.push(event));

  const event = gesture({ lat: 45.85, lng: 6.88 }, { x: 320, y: 240 });
  fake.emitContextMenu(event);
  await Promise.resolve();

  expect(seen).toEqual([{ lngLat: [6.88, 45.85], point: [320, 240] }]);
  // The subscription leaves no mark on the gesture: the renderer suppresses the browser's own
  // menu for as long as a right-click listener stands, and a mark here would tell every reader
  // after this one that somebody took the right-click.
  expect(event.preventDefault).not.toHaveBeenCalled();

  unsubscribe();
  fake.emitContextMenu(gesture({ lat: 0, lng: 0 }, { x: 0, y: 0 }));
  await Promise.resolve();

  // No further emissions land after unsubscribe: the listener was removed.
  expect(seen).toHaveLength(1);
});

test("onContextMenu leaves a right-click to the listener that took it, attached before or after", async () => {
  const seen: unknown[] = [];
  fake.on("contextmenu", (event: FakeMouseEvent) => {
    if (event.point.x === 1) {
      event.preventDefault();
    }
  });
  client.onContextMenu((event) => seen.push(event.point));
  // An edit engine attaches its own right-click listener when its edit begins, which is after
  // a host subscribed here, and takes a right-click that lands on one of its handles.
  fake.on("contextmenu", (event: FakeMouseEvent) => {
    if (event.point.x === 2) {
      event.preventDefault();
    }
  });

  fake.emitContextMenu(gesture({ lat: 0, lng: 0 }, { x: 1, y: 0 }));
  fake.emitContextMenu(gesture({ lat: 0, lng: 0 }, { x: 2, y: 0 }));
  fake.emitContextMenu(gesture({ lat: 0, lng: 0 }, { x: 3, y: 0 }));
  await Promise.resolve();

  // Only the right-click nobody took opens the host's menu.
  expect(seen).toEqual([[3, 0]]);
});

test("every onContextMenu subscription hears a right-click nobody took", async () => {
  const first = vi.fn();
  const second = vi.fn();
  client.onContextMenu(first);
  client.onContextMenu(second);

  fake.emitContextMenu(gesture({ lat: 45.85, lng: 6.88 }, { x: 320, y: 240 }));
  await Promise.resolve();

  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
});

test("a right-click still being dispatched when its subscription ends, or the client goes, reaches nobody", async () => {
  const ended = vi.fn();
  const swept = vi.fn();
  const unsubscribe = client.onContextMenu(ended);
  client.onContextMenu(swept);

  fake.emitContextMenu(gesture({ lat: 45.85, lng: 6.88 }, { x: 320, y: 240 }));
  unsubscribe();
  client.dispose();
  await Promise.resolve();

  expect(ended).not.toHaveBeenCalled();
  expect(swept).not.toHaveBeenCalled();
});

/**
 * styleLayers puts layers in the fake style as the renderer answers them from `getLayer`: each
 * with its id and the source-layer it draws, which is what tells a POI layer from the rest.
 */
const styleLayers = (...layers: [id: string, sourceLayer: string][]): void => {
  for (const [id, sourceLayer] of layers) {
    fake.addLayer(Object.assign({ id }, { sourceLayer }));
  }
};

test("queryPoisAt maps the POI source-layer features under a coordinate to PoiInfo", () => {
  styleLayers(["poi-food", "poi_food"], ["poi-accommodation", "poi_accommodation"]);
  fake.queryFeatures = [
    {
      properties: { class: "food", name: "Refuge du Goûter", subclass: "restaurant" },
      sourceLayer: "poi_food",
    },
    {
      properties: { class: "accommodation", name: "Hôtel du Mont" },
      sourceLayer: "poi_accommodation",
    },
  ];

  const pois = client.queryPoisAt([6.88, 45.85]);

  // subclass is preferred over class for the category; the second feature has no
  // subclass, so it falls back to its class.
  expect(pois).toEqual([
    { category: "restaurant", id: null, name: "Refuge du Goûter" },
    { category: "accommodation", id: null, name: "Hôtel du Mont" },
  ]);
});

test("queryPoisAt hands on the tile feature's id as a string", () => {
  styleLayers(["poi-food", "poi_food"]);
  fake.queryFeatures = [
    { id: 4211, properties: { class: "food", name: "Le Refuge" }, sourceLayer: "poi_food" },
    { id: "n-87", properties: { class: "food", name: "La Cabane" }, sourceLayer: "poi_food" },
  ];

  expect(client.queryPoisAt([6.88, 45.85]).map(({ id }) => id)).toEqual(["4211", "n-87"]);
});

test("queryPoisAt keeps an unnamed-but-categorized POI and surfaces a null name", () => {
  styleLayers(["poi-tourism", "poi_tourism"]);
  fake.queryFeatures = [
    { properties: { class: "tourism", subclass: "viewpoint" }, sourceLayer: "poi_tourism" },
  ];

  const pois = client.queryPoisAt([6.88, 45.85]);

  // A viewpoint with no name still names a place via its category, so it surfaces
  // with a null name rather than being dropped.
  expect(pois).toEqual([{ category: "viewpoint", id: null, name: null }]);
});

test("queryPoisAt asks the renderer about the POI layers alone, and de-dupes repeats", () => {
  styleLayers(
    ["roads", "transportation"],
    ["parking-fill", "parking"],
    ["parking-icon", "parking"],
    ["water", "water"],
  );
  fake.queryFeatures = [
    // The same parking place stacks a polygon and an icon; only one row results.
    { properties: { class: "parking", name: "P1" }, sourceLayer: "parking" },
    { properties: { class: "parking", name: "P1" }, sourceLayer: "parking" },
  ];

  const pois = client.queryPoisAt([6.88, 45.85]);

  expect(pois).toEqual([{ category: "parking", id: null, name: "P1" }]);
  // The hit-test names the layers that draw a POI source-layer, in the style's order. A POI
  // pick asks once a frame while the pointer moves, and an unscoped query walks every layer
  // the style renders at the pixel to hand back features the readout then throws away.
  expect(fake.lastQueryLayers).toEqual(["parking-fill", "parking-icon"]);
});

test("queryPoisAt asks the renderer nothing on a style with no POI layer", () => {
  styleLayers(["roads", "transportation"]);
  fake.queryFeatures = [{ properties: { name: "A road" }, sourceLayer: "transportation" }];
  const asked = fake.queryCalls;

  // A base map with no POI vector layer yields no POIs, the coordinate-only floor, and there
  // is no layer to name in a query.
  expect(client.queryPoisAt([6.88, 45.85])).toEqual([]);
  expect(fake.queryCalls).toBe(asked);
});

test("queryPoisAt returns an empty list when no POI feature is rendered there", () => {
  styleLayers(["poi-food", "poi_food"]);
  fake.queryFeatures = [];

  expect(client.queryPoisAt([6.88, 45.85])).toEqual([]);
});

test("queryOverlayFeaturesAt returns an empty list when no overlay query layers are set", () => {
  fake.queryFeatures = [{ properties: { temperature_c: 4 }, sourceLayer: "weather" }];

  // No setOverlayQueryLayers call means no active vector overlay, so the query is
  // a clean no-op rather than returning every rendered feature.
  expect(client.queryOverlayFeaturesAt([6.88, 45.85])).toEqual([]);
});

test("queryOverlayFeaturesAt scopes queryRenderedFeatures to the overlay's layers and returns their properties", () => {
  client.setOverlayQueryLayers(["weather-cells"]);
  fake.queryFeatures = [
    { properties: { id: 7, temperature_c: 4, wind_speed: 12 }, sourceLayer: "weather" },
  ];

  const features = client.queryOverlayFeaturesAt([6.88, 45.85]);

  // The query is scoped to the overlay's layers (not unscoped), and the feature's
  // display properties come back with the renderer's internal id dropped.
  expect(fake.lastQueryLayers).toEqual(["weather-cells"]);
  expect(features).toEqual([{ temperature_c: 4, wind_speed: 12 }]);
});

test("queryOverlayFeaturesAt de-dupes identical property sets stacked at the cursor", () => {
  client.setOverlayQueryLayers(["weather-cells"]);
  // An overlay can stack a fill and a symbol for the same cell, so the raw query
  // returns the same properties twice; only one row results.
  fake.queryFeatures = [
    { properties: { temperature_c: 4 }, sourceLayer: "weather" },
    { properties: { temperature_c: 4 }, sourceLayer: "weather" },
  ];

  expect(client.queryOverlayFeaturesAt([6.88, 45.85])).toEqual([{ temperature_c: 4 }]);
});

test("queryOverlayFeaturesAt drops a feature whose only properties are internal or empty", () => {
  client.setOverlayQueryLayers(["weather-cells"]);
  // A feature carrying only the renderer's internal keys (and a null-valued one)
  // names nothing the popup can show, so it is dropped rather than surfaced empty.
  fake.queryFeatures = [
    { properties: { _symbol: 0, id: 7, precipitation_mm: null }, sourceLayer: "weather" },
  ];

  expect(client.queryOverlayFeaturesAt([6.88, 45.85])).toEqual([]);
});

test("setOverlayQueryLayers can be cleared so the next query is a no-op again", () => {
  client.setOverlayQueryLayers(["weather-cells"]);
  client.setOverlayQueryLayers([]);
  fake.queryFeatures = [{ properties: { temperature_c: 4 }, sourceLayer: "weather" }];

  // Clearing the scope (the hook's no-overlay cleanup) restores the no-op so the
  // readout never leaks the previous overlay's features.
  expect(client.queryOverlayFeaturesAt([6.88, 45.85])).toEqual([]);
});

test("a base-terrain switch that fails reports on the map's own error stream", async () => {
  // The swap is fire-and-forget by design: nothing on this surface waits for the new
  // style. That makes a rejection invisible unless it is routed somewhere, and an
  // unhandled rejection is not something an application can act on.
  const double = createMountayaMapDouble(asMap(fake));
  const failure = new Error("the style document is not valid");
  const refused = Promise.reject(failure);
  vi.spyOn(double, "setStyle").mockReturnValueOnce(refused);
  const failing = new MapLibreClient(double);

  failing.setBaseTerrain({ demUrl: "https://tiles.test/dem.json", styleUrl: "https://s/x.json" });
  // The client took the refusal before this test could: waiting for it to settle now runs
  // after the client's own handler, so the stream below is read once the report is in it.
  await Promise.allSettled([refused]);

  expect(fake.firedEvents).toEqual([{ error: failure, type: "error" }]);
  failing.dispose();
});

test.each<
  [
    string,
    (double: ReturnType<typeof createMountayaMapDouble>) => void,
    (failing: MapLibreClient) => void,
    string,
  ]
>([
  [
    "a base-terrain switch",
    (double) => {
      vi.spyOn(double, "setStyle").mockRejectedValueOnce({ status: 503 });
    },
    (failing) =>
      failing.setBaseTerrain({
        demUrl: "https://tiles.test/dem.json",
        styleUrl: "https://s/x.json",
      }),
    "The base-map switch failed.",
  ],
  [
    "an overlay mount",
    (double) => {
      vi.spyOn(double, "setOverlaySpecification").mockRejectedValueOnce({ status: 503 });
    },
    (failing) =>
      failing.setCategoryOverlay(
        asOverlay("weather", [overlaySource("weather-src", "weather-cells")]),
      ),
    "A write to an overlay slot failed.",
  ],
])(
  "%s that fails with a value that is no Error reports an Error that names what failed, with the value as its cause",
  async (_label, refuse, act, failure) => {
    // The stream's listeners read an Error: its message says what failed and its cause is what
    // the map rejected with, so nothing is flattened into "[object Object]".
    const local = new FakeMap();
    const double = createMountayaMapDouble(asMap(local));
    refuse(double);
    const failing = new MapLibreClient(double);

    act(failing);
    // The client lets the failed promise go, so its report lands a turn of the loop later.
    await new Promise((done) => setTimeout(done, 0));

    expect(local.firedEvents).toHaveLength(1);
    const reported: unknown = Reflect.get(local.firedEvents[0] ?? {}, "error");
    expect(reported).toBeInstanceOf(MountayaElementsRejectionError);
    expect(reported instanceof Error ? reported.message : "").toContain(failure);
    expect(reported instanceof Error ? reported.cause : undefined).toEqual({ status: 503 });
    failing.dispose();
  },
);

test("ensureOverlayInZoomRange eases up to an overlay's floor from below it", () => {
  // An overlay whose layers start at zoom 10 renders NOTHING below it and reports no error,
  // so a user who activates one while zoomed out sees an empty map and no explanation. The
  // camera meets the layer rather than the other way round.
  fake.zoom = 7;

  client.ensureOverlayInZoomRange({ maxzoom: 14, minzoom: 10, slug: "weather" });

  expect(fake.lastEaseTo).toEqual({ duration: ZOOM_EASE_MS, zoom: 10 });
});

test("ensureOverlayInZoomRange eases down to an overlay's ceiling from above it", () => {
  fake.zoom = 17;

  client.ensureOverlayInZoomRange({ maxzoom: 14, minzoom: 10, slug: "weather" });

  expect(fake.lastEaseTo).toEqual({ duration: ZOOM_EASE_MS, zoom: 14 });
});

test("ensureOverlayInZoomRange leaves a camera already inside the range alone", () => {
  // The camera is the user's; a layer arriving is not a reason to move it.
  fake.zoom = 12;

  client.ensureOverlayInZoomRange({ maxzoom: 14, minzoom: 10, slug: "weather" });

  expect(fake.lastEaseTo).toBeNull();
});

test("zoneAtPoint returns null when no zone tile source is mounted", () => {
  // A zone feature could be in the (unscoped) query, but with no zone layers
  // mounted the scope is empty, so the query is a clean no-op rather than an
  // unscoped read of every rendered feature.
  fake.queryFeatures = [{ properties: { id: "zone-1", level: "danger" }, sourceLayer: "fills" }];

  expect(client.zoneAtPoint([6.88, 45.85])).toBeNull();
});

test("zoneAtPoint scopes the query to the zone layers and returns the zone's tile details", async () => {
  client.addTileSources([zoneFillSource()]);
  await settle();

  fake.queryFeatures = [
    {
      properties: {
        description: "Avalanche danger",
        end_at: 1_700_003_600,
        id: "zone-1",
        level: "danger",
        name: "Couloir Nord",
        organization_id: "org-1",
        start_at: 1_700_000_000,
      },
      sourceLayer: "fills",
    },
  ];

  const zone = client.zoneAtPoint([6.88, 45.85]);

  // The query is scoped to the mounted zone geometry layers (resolved from the
  // manifest by their source-layer), and the zone's tile properties come back as
  // the cleaned ContextMenuZone the popup renders.
  expect(fake.lastQueryLayers).toEqual(["zones-fills"]);
  expect(zone).toEqual({
    description: "Avalanche danger",
    endAt: 1_700_003_600,
    id: "zone-1",
    level: "danger",
    name: "Couloir Nord",
    organizationId: "org-1",
    startAt: 1_700_000_000,
  });
});

test("zoneAtPoint reads an unbounded zone's null window and absent organization", async () => {
  client.addTileSources([zoneFillSource()]);
  await settle();

  // A zone with no active window carries no start_at/end_at (or null), and a
  // personal zone, owned by no organization, carries no organization_id: both map
  // to null rather than failing the parse, so the popup omits the window row and
  // the owner. A zone with no description carries none, which reads as the empty
  // string beside its name.
  fake.queryFeatures = [
    {
      properties: { id: "zone-2", level: "info", name: "Quiet area" },
      sourceLayer: "fills",
    },
  ];

  expect(client.zoneAtPoint([6.88, 45.85])).toEqual({
    description: "",
    endAt: null,
    id: "zone-2",
    level: "info",
    name: "Quiet area",
    organizationId: null,
    startAt: null,
  });
});

test("zoneAtPoint returns null when the scoped query yields no zone feature", async () => {
  client.addTileSources([zoneFillSource()]);
  await settle();

  // The cursor is over the zone layers' extent but no zone feature is rendered
  // there, so the right-click falls back to the existing POI/coordinate behavior.
  fake.queryFeatures = [];

  expect(client.zoneAtPoint([6.88, 45.85])).toBeNull();
});

test("tryGeolocate reports no_api when geolocation is unavailable", async () => {
  vi.stubGlobal("navigator", {});

  await expect(client.tryGeolocate()).resolves.toEqual({ ok: false, reason: "no_api" });
});

test("tryGeolocate frames the fix accuracy circle and never constructs a marker", async () => {
  // Stub a successful fix so the promise resolves through the success branch
  // rather than the unavailability fallback. The Marker mock above counts every
  // construction, so any leftover marker draw would show up in markerInstances.
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (
        success: (position: {
          coords: { accuracy: number; latitude: number; longitude: number };
        }) => void,
      ) => {
        success({ coords: { accuracy: 25, latitude: 45.85, longitude: 6.88 } });
      },
    },
  });

  await expect(client.tryGeolocate()).resolves.toEqual({ ok: true });

  // The camera frames the box the fix's accuracy spans, as the map's own locate does, under
  // the zoom cap so a pinpoint accuracy does not slam to the maximum.
  const framed = cameraForBounds(accuracyBounds([6.88, 45.85], 25), {
    canvas: unlaidCanvas,
    maxZoom: LOCATE_MAX_ZOOM,
    window: { max: fake.getMaxZoom(), min: fake.getMinZoom() },
  });
  expect(fake.flyToCalls).toEqual([framed]);
  // No marker is constructed: the on-map indicator and the accuracy halo are
  // intentionally absent, so the camera move is the only side effect.
  expect(markerInstances).toHaveLength(0);
});

test("tryGeolocate passes a coarse-fix PositionOptions to getCurrentPosition", () => {
  const getCurrentPosition = vi.fn();
  vi.stubGlobal("navigator", { geolocation: { getCurrentPosition } });

  client.tryGeolocate();

  // The hook configures a coarse fix (no enableHighAccuracy) with a 60-second
  // cache and a 10-second timeout, so the camera move never waits on a stalled
  // GPS sensor and a re-click within the session reuses a recent fix.
  expect(getCurrentPosition).toHaveBeenCalledTimes(1);
  const options = getCurrentPosition.mock.calls[0]?.[2];
  expect(options).toEqual({
    enableHighAccuracy: false,
    maximumAge: 60_000,
    timeout: 10_000,
  });
});

test("tryGeolocate distinguishes a denied permission from an unreachable sensor", async () => {
  // PERMISSION_DENIED (code 1) maps to "denied" so the caller surfaces the
  // settings-recovery toast.
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (
        _success: unknown,
        failure: (error: { PERMISSION_DENIED: 1; code: 1 }) => void,
      ) => {
        failure({ code: 1, PERMISSION_DENIED: 1 });
      },
    },
  });
  await expect(client.tryGeolocate()).resolves.toEqual({ ok: false, reason: "denied" });

  // Every other code (POSITION_UNAVAILABLE, TIMEOUT) maps to "unavailable" so a
  // stalled sensor surfaces the transient-failure toast rather than the
  // settings-recovery one.
  vi.stubGlobal("navigator", {
    geolocation: {
      getCurrentPosition: (
        _success: unknown,
        failure: (error: { PERMISSION_DENIED: 1; code: 2 }) => void,
      ) => {
        failure({ code: 2, PERMISSION_DENIED: 1 });
      },
    },
  });
  await expect(client.tryGeolocate()).resolves.toEqual({ ok: false, reason: "unavailable" });
});

test("setProfileMarker drops a marker at the hovered coordinate", () => {
  client.setProfileMarker([6.88, 45.85]);

  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.added).toBe(true);
  expect(markerInstances[0]?.lngLat).toEqual([6.88, 45.85]);
});

test("setProfileMarker moves the one marker in place rather than stacking on a sweep", () => {
  client.setProfileMarker([6.88, 45.85]);
  client.setProfileMarker([6.9, 45.86]);

  // A second position reuses the same marker (moved twice: the initial placement
  // plus the move): the chart cursor sweep never accumulates markers.
  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.lngLat).toEqual([6.9, 45.86]);
  expect(markerInstances[0]?.moves).toBe(2);
});

test("setProfileMarker renders a tip-anchored teardrop element with no glyph when no icon is given", () => {
  client.setProfileMarker([6.88, 45.85]);

  const element = markerInstances[0]?.element;
  // The custom element marks itself with the profile-marker data attribute and
  // carries the SVG teardrop; with no icon the pin head (a div sibling of the SVG)
  // is never built, so the element holds only the SVG.
  expect(element?.getAttribute("data-mountaya-profile-marker")).toBe("");
  expect(element?.querySelector("svg")).not.toBeNull();
  expect(element?.querySelector("div")).toBeNull();
});

test("setProfileMarker stamps the activity glyph in the pin head when an icon is given", () => {
  client.setProfileMarker([6.88, 45.85], {
    background: "rgba(0, 0, 0, 0.04)",
    color: "rgb(100, 116, 139)",
    url: "/glyph.svg",
  });

  const element = markerInstances[0]?.element;
  // The head (the div sibling of the SVG) paints the badge background; its child
  // glyph div masks the activity silhouette url in the glyph color, the
  // vanilla-DOM twin of ActivityIcon's mask. The mask props are read off the style
  // object directly (happy-dom serializes mask-* onto the property, not the
  // style attribute string, so an attribute-substring query would miss them).
  //
  // Only the unprefixed half is asserted. `setProfileMarker` writes a `-webkit-mask-*`
  // twin beside each of these for Safari, and happy-dom has carried NO `webkit*`
  // property since 20.13.0: neither `style.webkitMaskImage` nor
  // `setProperty("-webkit-mask-image")` records a value, so there is nothing here to
  // compare against: the assertion would read `undefined` however the engine behaved.
  // Those lines are only observable in a real browser engine.
  const head = element?.querySelector<HTMLElement>("div");
  expect(head?.style.backgroundColor).toBe("rgba(0, 0, 0, 0.04)");
  const glyph = head?.firstElementChild as HTMLElement | null;
  expect(glyph?.style.maskImage).toBe('url("/glyph.svg")');
  expect(glyph?.style.backgroundColor).toBe("rgb(100, 116, 139)");
});

test("setProfileMarker inlines generated markup when the icon names a glyph", () => {
  client.setProfileMarker([6.88, 45.85], {
    background: "#228be6",
    color: "#ffffff",
    glyph: "split",
  });

  const element = markerInstances[0]?.element;
  // The glyph form skips the mask entirely: the head holds an SVG painted in the glyph
  // color, stroked because the bundled set is one of outlines, whose body is the set's
  // markup, so a caller naming a glyph the map's set holds ships no asset of its own.
  const head = element?.querySelector<HTMLElement>("div");
  expect(head?.style.backgroundColor).toBe("#228be6");
  const glyph = head?.querySelector("svg");
  expect(glyph?.getAttribute("stroke")).toBe("#ffffff");
  expect(glyph?.getAttribute("viewBox")).toBe("0 0 24 24");
  expect(glyph?.innerHTML).toContain("<path");
});

test("setProfileMarker turns a glyph when the descriptor asks for it, and leaves it alone otherwise", () => {
  client.setProfileMarker([6.88, 45.85], {
    background: "#228be6",
    color: "#ffffff",
    glyph: "split",
    rotate: 90,
  });

  // Orientation belongs to the caller, not to the glyph table: the compiled glyph is
  // drawn once at the angle the icon set ships it, and a surface that wants it pointing
  // another way turns it here rather than committing every other consumer to the turn.
  const turned = markerInstances[0]?.element
    ?.querySelector<HTMLElement>("div")
    ?.querySelector<SVGElement>("svg");
  expect(turned?.style.transform).toBe("rotate(90deg)");

  client.setProfileMarker([6.9, 45.86], {
    background: "#228be6",
    color: "#ffffff",
    glyph: "split",
  });

  // Omitted means untouched, not `rotate(0deg)`, which would be a transform the
  // browser still has to compose on a glyph that asked for nothing.
  const upright = markerInstances
    .at(-1)
    ?.element?.querySelector<HTMLElement>("div")
    ?.querySelector<SVGElement>("svg");
  expect(upright?.style.transform).toBe("");
});

test("setProfileMarker repaints when only the glyph's rotation changes", () => {
  client.setProfileMarker([6.88, 45.85], { background: "#228be6", color: "#fff", glyph: "split" });
  client.setProfileMarker([6.88, 45.85], {
    background: "#228be6",
    color: "#fff",
    glyph: "split",
    rotate: 90,
  });

  // The rotation changes what is painted, so it has to ride the descriptor key the
  // renderer compares: two pins that differ only by it are two different pins, and a
  // Marker takes its element at construction, so the second has to replace the first.
  // Left out of the key, the turn would silently never arrive.
  expect(markerInstances).toHaveLength(2);
  expect(markerInstances[0]?.removed).toBe(true);
  expect(
    markerInstances[1]?.element?.querySelector<HTMLElement>("div")?.querySelector<SVGElement>("svg")
      ?.style.transform,
  ).toBe("rotate(90deg)");
});

test("setProfileMarker leaves the head empty when the named glyph is unknown", () => {
  client.setProfileMarker([6.88, 45.85], {
    background: "#228be6",
    color: "#ffffff",
    glyph: "not-a-glyph",
  });

  // Best-effort, like every other sprite path: an unresolvable name degrades to a
  // plain colored head rather than taking the marker down.
  const glyph = markerInstances[0]?.element
    ?.querySelector<HTMLElement>("div")
    ?.querySelector("svg");
  expect(glyph?.innerHTML).toBe("");
});

/**
 * profileGlyphUnder builds a client over a map whose glyph set is `icons`, places the profile
 * marker with the glyph named `glyph`, and answers the head's glyph element.
 */
const profileGlyphUnder = (icons: IconProvider, glyph: string): SVGElement | null => {
  const hosted = new MapLibreClient(
    Object.assign(createMountayaMapDouble(asMap(new FakeMap())), { icons }),
  );
  hosted.setProfileMarker([6.88, 45.85], { background: "#228be6", color: "#ffffff", glyph });
  hosted.dispose();

  return (
    markerInstances
      .at(-1)
      ?.element?.querySelector<HTMLElement>("div")
      ?.querySelector<SVGElement>("svg") ?? null
  );
};

test("setProfileMarker builds a glyph from the shapes its markup parses to, and nothing else a provider supplies reaches the page", () => {
  const glyph = profileGlyphUnder(
    createIconProvider({
      markup: {
        pin:
          '<path d="M2 2h20" onclick="steal()"/><script>steal()</script>' +
          '<image href="https://example.com/x.svg" onerror="steal()"/>',
      },
      name: "unvetted",
      paint: "fill",
    }),
    "pin",
  );

  // The one shape the markup holds is on the page, with the one attribute a glyph may carry.
  // A handler, a script and an image a provider wrote beside it are not: a host can build its
  // set from a source it does not control.
  expect([...(glyph?.children ?? [])].map((child) => child.tagName.toLowerCase())).toEqual([
    "path",
  ]);
  expect(glyph?.firstElementChild?.getAttributeNames()).toEqual(["d"]);
});

test("setProfileMarker paints a glyph as its provider says: stroked for a stroke set, filled for a fill set", () => {
  const shape = '<path d="M2 2h20"/>';

  const stroked = profileGlyphUnder(
    createIconProvider({
      markup: { pin: shape },
      name: "outlines",
      paint: "stroke",
      strokeWidth: 3,
      viewBox: 48,
    }),
    "pin",
  );
  // An outline filled draws nothing or a blob, so the head reads the set's paint mode, its
  // stroke width and its view box, as the map's own markers do.
  expect(stroked?.getAttribute("fill")).toBe("none");
  expect(stroked?.getAttribute("stroke")).toBe("#ffffff");
  expect(stroked?.getAttribute("stroke-width")).toBe("3");
  expect(stroked?.getAttribute("viewBox")).toBe("0 0 48 48");

  const filled = profileGlyphUnder(
    createIconProvider({ markup: { pin: shape }, name: "solids", paint: "fill" }),
    "pin",
  );
  expect(filled?.getAttribute("fill")).toBe("#ffffff");
  expect(filled?.getAttribute("stroke")).toBe("none");
});

test("setProfileMarker states the glyph's colour on the svg, so a shape that fills with currentColor reads it", () => {
  const glyph = profileGlyphUnder(
    createIconProvider({
      markup: { pin: '<path d="M2 2h20"/><circle cx="12" cy="12" r="1" fill="currentColor"/>' },
      name: "dotted",
      paint: "stroke",
    }),
    "pin",
  );

  // A stroke set draws its dots as shapes that fill with currentColor, which resolves to the
  // svg's own colour and not to its stroke.
  expect(glyph?.querySelector("circle")?.getAttribute("fill")).toBe("currentColor");
  expect(glyph?.getAttribute("color")).toBe("#ffffff");
});

test.each([
  ["viewBox", { viewBox: 0 }],
  ["strokeWidth", { strokeWidth: Number.NaN }],
] as const)(
  "a client refused for its map's glyph set is refused by its own name over icons.%s, and leaves no listener on the map",
  (member, numbers) => {
    const local = new FakeMap();
    const double = Object.assign(createMountayaMapDouble(asMap(local)), {
      icons: { ...createIconProvider({ markup: {}, name: "flat", paint: "stroke" }), ...numbers },
    });
    const listeners = (): number[] => [
      local.errorHandlers.size,
      local.sourceDataHandlers.size,
      local.styleLoadHandlers.size,
      local.mouseOutHandlers.size,
    ];
    const before = listeners();

    // The refusal comes before the client attaches anything: a constructor that throws hands
    // back no client to dispose, so a listener attached first would stay on the map.
    expect(() => new MapLibreClient(double)).toThrow(MountayaElementsError);
    expect(() => new MapLibreClient(double)).toThrow(`MapLibreClient: icons.${member} is `);
    expect(listeners()).toEqual(before);
  },
);

test("setProfileMarker rebuilds the marker when the head descriptor changes", () => {
  client.setProfileMarker([6.88, 45.85], {
    background: "rgb(1, 2, 3)",
    color: "rgb(4, 5, 6)",
    url: "/activity.svg",
  });
  client.setProfileMarker([6.9, 45.86], {
    background: "#228be6",
    color: "#ffffff",
    glyph: "split",
  });

  // A Marker takes its element at construction, so a hand-off between the two
  // surfaces that drive this marker (the chart's activity pin and an armed
  // gesture's own glyph) has to replace it. Without that, the gesture inherits
  // whichever head happened to be built first.
  expect(markerInstances).toHaveLength(2);
  expect(markerInstances[0]?.removed).toBe(true);
  expect(
    markerInstances[1]?.element?.querySelector<HTMLElement>("div")?.querySelector("svg"),
  ).not.toBeNull();
});

test("setProfileMarker moves in place while the head descriptor is unchanged", () => {
  const icon = { background: "#228be6", color: "#ffffff", glyph: "split" } as const;
  client.setProfileMarker([6.88, 45.85], icon);
  client.setProfileMarker([6.9, 45.86], icon);

  // The armed gesture re-sends its icon every frame, so an equal descriptor must
  // stay the cheap coordinate write rather than rebuilding a DOM element per frame.
  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.moves).toBe(2);
});

test("setProfileMarker with null removes the marker when the cursor leaves the chart", () => {
  client.setProfileMarker([6.88, 45.85]);
  client.setProfileMarker(null);

  expect(markerInstances[0]?.removed).toBe(true);

  // A later hover after a clear builds a fresh marker rather than reviving the
  // removed one.
  client.setProfileMarker([6.9, 45.86]);
  expect(markerInstances).toHaveLength(2);
  expect(markerInstances[1]?.added).toBe(true);
});

test("setProfileMarker with null before any hover is a no-op", () => {
  client.setProfileMarker(null);

  expect(markerInstances).toHaveLength(0);
});

test("dispose removes a lingering profile marker", () => {
  client.setProfileMarker([6.88, 45.85]);
  client.dispose();

  expect(markerInstances[0]?.removed).toBe(true);
});

/**
 * The recording seam is optional, and these assert that the absence is a defined
 * behavior rather than a crash: a map mounted by a host that never wanted a video
 * encoder still draws, still edits, and still disposes.
 *
 * They are also the negative control for the tests above. Those wire a real
 * VideoRunEngine; if the seam were ignored and the facade kept constructing its own,
 * they would pass either way. Here nothing is wired, so the dot must NOT appear, which
 * only holds if the injected seam is the one the facade actually reads.
 */
test("forwards every recording call to the seam it was given", async () => {
  client.setVideoFocusMarker([6.88, 45.85]);
  client.setVideoFocusMarker(null);
  await client.previewPoses([], { signal: new AbortController().signal });
  await client.recordPoses(
    [],
    { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    {
      signal: new AbortController().signal,
    },
  );
  client.dispose();

  expect(videoCalls).toEqual([
    "setVideoFocusMarker:set",
    "setVideoFocusMarker:clear",
    "previewPoses",
    "recordPoses",
    "dispose",
  ]);
});

test("hands the seam a caller's statement that it has just warmed these poses", async () => {
  const handed: unknown[] = [];
  const seam = recordingVideoSeam([]);
  const warmedClient = new MapLibreClient(createMountayaMapDouble(asMap(new FakeMap())), {
    video: {
      ...seam,
      recordPoses: async (poses, output, options) => {
        handed.push(options);

        return seam.recordPoses(poses, output, options);
      },
    },
  });

  await warmedClient.recordPoses(
    [],
    { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
    { signal: new AbortController().signal, warmed: true },
  );
  warmedClient.dispose();

  expect(handed).toEqual([expect.objectContaining({ warmed: true })]);
});

test("returns the seam's own recording result rather than synthesising one", async () => {
  // The no-seam path below answers with a cancelled result. This is the other half: with a
  // seam, the client is a pass-through and must not rewrite what came back.
  const result = await client.recordPoses(
    [],
    { aspect: "16:9", format: "webm-vp9", fps: 30, resolution: "1080p" },
    { signal: new AbortController().signal },
  );

  expect(result).toEqual({ blob: null, cancelled: false, extension: "webm-vp9" });
});

describe("a map built with no recording seam", () => {
  let bare: MapLibreClient;

  beforeEach(() => {
    bare = new MapLibreClient(createMountayaMapDouble(asMap(new FakeMap())));
    markerInstances.length = 0;
  });

  test("places no focus dot, because nothing is recording", () => {
    bare.setVideoFocusMarker([6.88, 45.85]);

    expect(markerInstances).toHaveLength(0);
  });

  test("resolves a preview flight instead of rejecting", async () => {
    await expect(
      bare.previewPoses([{ bearing: 0, center: [6.88, 45.85], pitch: 0, zoom: 12 }], {
        signal: new AbortController().signal,
      }),
    ).resolves.toBeUndefined();
  });

  test("resolves recordPoses as a run that could not start, which nobody cancelled", async () => {
    // recordPoses never rejects, with no recorder as with one, so a caller branches on `blob`.
    // The result keeps the cancel's shape and states why nothing recorded.
    const result = await bare.recordPoses(
      [{ bearing: 0, center: [6.88, 45.85], pitch: 0, zoom: 12 }],
      { aspect: "16:9", format: "mp4", fps: 30, resolution: "1080p" },
      { signal: new AbortController().signal },
    );

    expect(result).toEqual({
      blob: null,
      cancelled: true,
      extension: "mp4",
      reason: "unavailable",
    });
  });

  test.each([
    ["mp4", "mp4"],
    ["webm-vp9", "webm"],
    ["webm-vp8", "webm"],
  ] as const)(
    "answers the extension a recorder answers for a %s output: %s",
    async (format, extension) => {
      // The extension names the file a caller would save, so it is the container's and never
      // the output's codec: a map with no recorder and a recorder that cannot start agree.
      const result = await bare.recordPoses(
        [{ bearing: 0, center: [6.88, 45.85], pitch: 0, zoom: 12 }],
        { aspect: "16:9", format, fps: 30, resolution: "1080p" },
        { signal: new AbortController().signal },
      );

      expect(result.extension).toBe(extension);
    },
  );

  test("disposes cleanly", () => {
    expect(() => bare.dispose()).not.toThrow();
  });
});

test("setMiniBearingMarker defers placement until the renderer reports idle", async () => {
  // The mini-map mounts as soon as the modal opens, which can fire before the
  // renderer has finished painting (map.loaded() still false, a source still
  // loading). A Marker added against a half-loaded map is dropped silently on
  // first paint, so the placement defers through waitForRender and lands on the
  // next idle.
  fake.loadedState = false;

  client.setMiniBearingMarker([6.88, 45.85], 90);

  // Nothing landed yet: the placement is queued behind an idle handler the
  // waitForRender wait registered.
  expect(markerInstances).toHaveLength(0);
  expect(fake.idleHandlers.size).toBe(1);

  fake.loadedState = true;
  fake.emitIdle();

  // The idle handler resolves on its own microtask, so let the queued .then
  // run before asserting the marker landed.
  await Promise.resolve();

  // Once idle fires the marker is built, positioned, and added, the same
  // final shape as the synchronous path.
  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.added).toBe(true);
  expect(markerInstances[0]?.lngLat).toEqual([6.88, 45.85]);
});

test("clearMiniBearingMarker withdraws a placement still waiting for the render", async () => {
  // The panorama opens and closes before the mini-map has painted: the placement is waiting
  // on the render when its clear arrives, and a marker placed afterwards is one nothing
  // would remove until the client goes.
  fake.loadedState = false;
  client.setMiniBearingMarker([6.88, 45.85], 90);
  client.clearMiniBearingMarker();

  fake.loadedState = true;
  fake.emitIdle();
  await Promise.resolve();
  await Promise.resolve();

  expect(markerInstances).toHaveLength(0);
});

test("the last of several placements waiting for the render is the one that lands", async () => {
  fake.loadedState = false;
  client.setMiniBearingMarker([6.88, 45.85], 90);
  client.setMiniBearingMarker([6.9, 45.86], 180);

  fake.loadedState = true;
  fake.emitIdle();
  await Promise.resolve();
  await Promise.resolve();

  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.lngLat).toEqual([6.9, 45.86]);
});

test("a placement that waited for the render never moves the marker back over a later one", async () => {
  fake.loadedState = false;
  client.setMiniBearingMarker([6.88, 45.85], 90);

  // The map settles and the panorama steps on before the first placement's wait resumes.
  fake.loadedState = true;
  client.setMiniBearingMarker([6.9, 45.86], 180);
  fake.emitIdle();
  await Promise.resolve();
  await Promise.resolve();

  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.lngLat).toEqual([6.9, 45.86]);
});

test("setMiniBearingMarker lands once the renderer settles even when no style reload is in flight", async () => {
  // The case the idle gate holds: the mini-map mounts while the seed style is
  // mid-load but no setStyle reload is queued (the mini reuses the base style
  // the main map already cached, so onClientReady's setBaseTerrain is a same-
  // url no-op). A gate on style.load would park the placement behind an event
  // that never re-fires and leave the marker invisible; the idle gate
  // resolves on the next idle without needing a style.load at all.
  fake.styleLoaded = false;
  fake.loadedState = false;

  client.setMiniBearingMarker([6.88, 45.85], 0);

  // No style reload was started, so nothing was queued on style.load: the
  // placement is parked on idle alone.
  expect(markerInstances).toHaveLength(0);
  expect(fake.idleHandlers.size).toBe(1);
  expect(fake.pendingStyleLoad).toBeNull();

  // A source/tile load settles; the renderer fires idle without ever firing
  // a fresh style.load.
  fake.loadedState = true;
  fake.emitIdle();
  await Promise.resolve();

  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.added).toBe(true);
  expect(markerInstances[0]?.lngLat).toEqual([6.88, 45.85]);
});

test("setMiniBearingMarker paints the arrow's disc in the accent the map is drawn under", () => {
  client.setMiniBearingMarker([6.88, 45.85], 0);

  const rotator = markerInstances[0]?.element?.querySelector(
    "[data-mountaya-mini-bearing-rotator]",
  );
  if (!(rotator instanceof HTMLElement)) {
    throw new Error("expected the bearing marker to render its rotating disc");
  }

  // The token's own default stands in where no ancestor of the map defines it, so the disc is
  // never an invisible drag handle on a host that themes nothing.
  expect(rotator.style.backgroundColor).toBe("var(--mtya-accent, #1c7ed6)");
});

test("setMiniBearingMarker arrow apex sits at the top-center of the SVG viewBox so rotate(heading) points the tip at the heading", () => {
  // The marker's directional contract: rotating the wrapper by `heading` degrees
  // must put the arrow tip exactly at the heading direction, which means at
  // rotation 0 the tip must point straight up the SVG y axis (true north of the
  // mini-map's north-up camera). The polygon apex is the smallest-y vertex of
  // the points list; that vertex's x must equal viewBox.width / 2 = 12 (centered
  // horizontally) and its y must be the minimum y across all vertices (top of
  // the SVG, since SVG y grows downward).
  client.setMiniBearingMarker([6.88, 45.85], 0);

  const element = markerInstances[0]?.element;
  if (!element) {
    throw new Error("expected the bearing marker DOM root to be captured by the fake Marker");
  }

  const svg = element.querySelector("svg");
  const polygon = element.querySelector("polygon");
  if (!svg || !polygon) {
    throw new Error("expected the bearing marker to render an svg with a polygon arrow");
  }

  const viewBox = svg.getAttribute("viewBox") ?? "";
  const viewBoxParts = viewBox.split(/\s+/).map(Number);
  const viewBoxWidth = viewBoxParts[2] ?? Number.NaN;
  expect(viewBoxWidth).toBe(24);

  interface PolygonPoint {
    x: number;
    y: number;
  }

  const points: PolygonPoint[] = (polygon.getAttribute("points") ?? "")
    .trim()
    .split(/\s+/)
    .map((point: string): PolygonPoint => {
      const [x, y] = point.split(",").map(Number);

      return { x: x ?? Number.NaN, y: y ?? Number.NaN };
    });
  expect(points.length).toBeGreaterThanOrEqual(3);

  const apex = points.reduce((min: PolygonPoint, current: PolygonPoint): PolygonPoint =>
    current.y < min.y ? current : min,
  );
  // Top-center of the viewBox at rotation 0 = the heading-0 (north) contract.
  expect(apex.x).toBe(viewBoxWidth / 2);
  expect(apex.y).toBe(Math.min(...points.map((point: PolygonPoint) => point.y)));
});

test("setMiniBearingMarker updates the existing marker without deferring through readiness", () => {
  // A heading sweep updates the existing marker every frame; the fast path
  // must write straight through rather than parking each tick behind an idle
  // gate (the marker would still update correctly, but the indirection would
  // needlessly accumulate queued microtasks).
  client.setMiniBearingMarker([6.88, 45.85], 0);
  expect(markerInstances).toHaveLength(1);

  // Snapshot the readiness wait state so the next call's path is observable.
  const idleSizeBefore = fake.idleHandlers.size;
  client.setMiniBearingMarker([6.9, 45.86], 45);

  expect(markerInstances).toHaveLength(1);
  expect(markerInstances[0]?.lngLat).toEqual([6.9, 45.86]);
  // The fast path registered no new idle handler: the move went straight
  // through to setLngLat.
  expect(fake.idleHandlers.size).toBe(idleSizeBefore);
});

test("setMiniCenter recenters at the requested coordinate without changing zoom, pitch, or bearing", () => {
  // The mini-map is pinned to its initial framing (zoom 14, top-down, north
  // up) for the life of the panorama, so a recenter is a position-only move:
  // jumpTo with only `center` keeps the camera's other dimensions intact.
  client.setMiniCenter([6.9, 45.86]);

  expect(fake.lastJumpTo).toEqual({ center: [6.9, 45.86] });
});

test("setSearchHighlight place drops the POI pin, carrying a point, at the result coordinate", () => {
  fake.images.add("poi-icon-point-1c7ed6");

  client.setSearchHighlight({ kind: "place", point: [6.88, 45.85] });

  // A place has no category icon, so it takes the POI's own sprite with a point on it, in the
  // accent the map is drawn under: the same pin a POI result is, and no DOM marker beside it.
  expect(fake.sources.get("search-highlight")).toMatchObject({ type: "geojson" });
  const layer = fake.layers.get("search-highlight-place") as
    | { layout: Record<string, unknown>; type: string }
    | undefined;
  expect(layer?.type).toBe("symbol");
  expect(layer?.layout["icon-image"]).toBe("poi-icon-point-1c7ed6");
  expect(markerInstances).toHaveLength(0);
});

test("setSearchHighlight poi adds the source and symbol layer at the result coordinate", () => {
  // Pre-register the sprite so the lazy loadPoiIcon path short-circuits: the
  // path under test is the source + layer registration, not the
  // happy-dom-incompatible canvas rasterization.
  fake.images.add("poi-icon-mountain-5d4037");

  client.setSearchHighlight({ category: "PEAK", kind: "poi", point: [6.86, 45.83] });

  // The transient source carries the Point geometry; the symbol layer
  // references it by id and paints the category icon at the search-highlight
  // size.
  expect(fake.sources.get("search-highlight")).toMatchObject({ type: "geojson" });
  const layer = fake.layers.get("search-highlight-poi") as
    | { layout: Record<string, unknown>; source: string; type: string }
    | undefined;
  expect(layer?.type).toBe("symbol");
  expect(layer?.source).toBe("search-highlight");
  expect(layer?.layout["icon-image"]).toBe("poi-icon-mountain-5d4037");
  expect(layer?.layout["icon-size"]).toBe(0.7);
  // The POI variant never drops a generic pin alongside the symbol.
  expect(markerInstances).toHaveLength(0);
});

test("setSearchHighlight way with coordinates adds the line layer in the accent", () => {
  const coordinates = [
    [6.88, 45.85],
    [6.9, 45.86],
    [6.92, 45.87],
  ];
  client.setSearchHighlight({ anchor: [6.88, 45.85], coordinates, kind: "way" });

  // The source carries the polyline; the line layer paints it in the accent the map is drawn
  // under, over a white casing and a soft halo, with a dot at each end.
  expect(fake.sources.get("search-highlight")).toMatchObject({ type: "geojson" });
  const layer = fake.layers.get("search-highlight-line") as
    | { paint: Record<string, unknown>; source: string; type: string }
    | undefined;
  expect(layer?.type).toBe("line");
  expect(layer?.source).toBe("search-highlight");
  expect(layer?.paint["line-color"]).toBe("#1c7ed6");
  expect(layer?.paint["line-width"]).toBe(5);
  expect(fake.layers.has("search-highlight-casing")).toBe(true);
  expect(fake.layers.has("search-highlight-halo")).toBe(true);
  expect(fake.layers.has("search-highlight-endpoints")).toBe(true);
  // The polyline path never drops a pin alongside the line.
  expect(markerInstances).toHaveLength(0);
  expect(fake.layers.has("search-highlight-place")).toBe(false);
  // And the bounds fallback layer is not painted when the polyline is usable.
  expect(fake.layers.has("search-highlight-bounds")).toBe(false);
});

test("a search highlight survives a base-map switch", async () => {
  const coordinates = [
    [6.88, 45.85],
    [6.9, 45.86],
  ];
  client.setSearchHighlight({ anchor: [6.88, 45.85], coordinates, kind: "way" });
  expect(fake.layers.has("search-highlight-line")).toBe(true);

  client.setBaseTerrain(baseTerrain());

  // setStyle wiped the highlight's source and layer, and nothing about the highlight
  // itself noticed: every write it makes is gated on `afterStyleLoad`, which answers
  // whether the style can TAKE a layer and not whether the switch removed one. So the
  // answer to what the user just searched for came off the map with nothing saying so.
  expect(fake.layers.has("search-highlight-line")).toBe(false);

  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.sources.has("search-highlight")).toBe(true);
  expect(fake.layers.has("search-highlight-line")).toBe(true);
});

test("a base-map switch replays no search highlight once one has been cleared", async () => {
  client.setSearchHighlight({ kind: "place", point: [6.88, 45.85] });
  client.setSearchHighlight(null);

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // A clear is a `set(null)` like any other and records the ABSENCE, so the switch has
  // nothing to replay. Held the other way (the last non-null payload), a terrain toggle
  // would bring back the selection the user dismissed.
  expect(fake.sources.has("search-highlight")).toBe(false);
  // Read on the instance rather than on the count: the pin the first selection dropped is
  // in the list for the rest of the test, so the question is whether one is on the map.
  expect(markerInstances.every((marker) => marker.removed)).toBe(true);
});

test("setSearchHighlight way with bounds falls back to the dashed rectangle when no polyline is usable", () => {
  client.setSearchHighlight({
    anchor: [6.88, 45.85],
    bounds: [6.88, 45.85, 6.9, 45.87],
    kind: "way",
  });

  // The fallback paints the bbox as a closed-ring Polygon traced by the dashed
  // line layer: the user reads it as an approximate extent rather than the
  // actual geometry.
  expect(fake.sources.get("search-highlight")).toMatchObject({ type: "geojson" });
  const layer = fake.layers.get("search-highlight-bounds") as
    | { paint: Record<string, unknown>; type: string }
    | undefined;
  expect(layer?.type).toBe("line");
  expect(layer?.paint["line-color"]).toBe("#1c7ed6");
  expect(layer?.paint["line-width"]).toBe(2);
  expect(layer?.paint["line-dasharray"]).toEqual([2, 2]);
  // The polyline path is skipped entirely in this fallback.
  expect(fake.layers.has("search-highlight-line")).toBe(false);
  expect(markerInstances).toHaveLength(0);
});

test("setSearchHighlight way with neither a usable polyline nor bounds falls back to the anchor pin", () => {
  // The polyline is below the two-vertex floor and the bbox is degenerate
  // (min == max on every axis), so both fallback rungs are skipped and the
  // anchor pin is the last resort.
  client.setSearchHighlight({
    anchor: [6.88, 45.85],
    bounds: [6.88, 45.85, 6.88, 45.85],
    coordinates: [[6.88, 45.85]],
    kind: "way",
  });

  expect(fake.layers.has("search-highlight-place")).toBe(true);
  expect(fake.layers.has("search-highlight-line")).toBe(false);
  expect(fake.layers.has("search-highlight-bounds")).toBe(false);
  expect(markerInstances).toHaveLength(0);
});

test("setSearchHighlight(null) tears down every layer and source the highlight may carry", () => {
  // Set each variant and clear it; the clear removes everything regardless of
  // which combination was on screen.
  fake.images.add("poi-icon-utensils-e53935");
  client.setSearchHighlight({ category: "RESTAURANT", kind: "poi", point: [6.88, 45.85] });
  expect(fake.layers.has("search-highlight-poi")).toBe(true);

  client.setSearchHighlight(null);

  expect(fake.sources.has("search-highlight")).toBe(false);
  expect(fake.layers.has("search-highlight-line")).toBe(false);
  expect(fake.layers.has("search-highlight-bounds")).toBe(false);
  expect(fake.layers.has("search-highlight-poi")).toBe(false);

  // A second clear with nothing on screen is idempotent: no throw, no work.
  expect(() => client.setSearchHighlight(null)).not.toThrow();
});

test("setSearchHighlight replaces the previous render so a rapid selection never stacks layers", () => {
  // First a way polyline lands the line layer; then a place selection should
  // tear the line down and leave only the pin. The teardown step running at
  // the head of every call is the guarantee against stacking.
  client.setSearchHighlight({
    anchor: [6.88, 45.85],
    coordinates: [
      [6.88, 45.85],
      [6.9, 45.86],
    ],
    kind: "way",
  });
  expect(fake.layers.has("search-highlight-line")).toBe(true);

  client.setSearchHighlight({ kind: "place", point: [7.0, 46.0] });

  // One pin on screen, the most recent place selection, and nothing of the line under it.
  expect(fake.layers.has("search-highlight-line")).toBe(false);
  expect(fake.layers.has("search-highlight-casing")).toBe(false);
  expect(fake.sources.has("search-highlight-endpoints")).toBe(false);
  expect(fake.layers.has("search-highlight-place")).toBe(true);
});

test("dispose removes a lingering search-highlight place pin", () => {
  client.setSearchHighlight({ kind: "place", point: [6.88, 45.85] });
  client.dispose();

  expect(fake.layers.has("search-highlight-place")).toBe(false);
  expect(fake.sources.has("search-highlight")).toBe(false);
});

test("setBaseTerrain bakes the raster-dem source and relief into the style document", () => {
  client.setBaseTerrain(terrainWithDem());

  // transformStyle injects the DEM source + root-level terrain block into the
  // freshly-loaded vector style, so the relief is active the moment setStyle runs,
  // no style.load needed.
  expect(fake.sources.get("dem")).toMatchObject({ tileSize: 512, type: "raster-dem" });
  expect(fake.terrain).toEqual({ exaggeration: 1, source: "dem" });
});

test("setBaseTerrain re-applies the relief on a later base-map switch", () => {
  client.setBaseTerrain(terrainWithDem());
  expect(fake.terrain).not.toBeNull();

  // A second switch with no DEM url loads a flat vector style, so the relief is
  // gone; a switch back to a DEM config restores it: transformStyle decides the
  // relief afresh on each setStyle.
  client.setBaseTerrain(baseTerrain());
  expect(fake.terrain).toBeNull();

  client.setBaseTerrain(terrainWithDem());
  expect(fake.terrain).toEqual({ exaggeration: 1, source: "dem" });
});

test("setBaseTerrain bakes no relief when the config carries no DEM url", () => {
  client.setBaseTerrain(baseTerrain());

  // The flat vector style omits both the DEM source and the terrain block.
  expect(fake.sources.has("dem")).toBe(false);
  expect(fake.terrain).toBeNull();
});

test("setSourceTiles refreshes a tile source's URLs in place via setTiles", () => {
  const setTiles = vi.fn();
  fake.sources.set("weather-src", { setTiles });

  client.setSourceTiles("weather-src", ["https://tiles.test/v1/weather/{z}/{x}/{y}?timestamp=t"]);

  expect(setTiles).toHaveBeenCalledWith(["https://tiles.test/v1/weather/{z}/{x}/{y}?timestamp=t"]);
});

test("setSourceTiles refreshes the source even while the style reports as mid-load", () => {
  const setTiles = vi.fn();
  fake.sources.set("weather-src", { setTiles });
  // A second source is still streaming, so the style reports unloaded. The
  // refresh must still land on the already-present source rather than waiting on
  // a style-load event that has already fired and never re-fires.
  fake.styleLoaded = false;

  client.setSourceTiles("weather-src", ["https://tiles.test/v1/weather/{z}/{x}/{y}?timestamp=t1"]);

  expect(setTiles).toHaveBeenCalledWith(["https://tiles.test/v1/weather/{z}/{x}/{y}?timestamp=t1"]);
});

test("setSourceTiles is a no-op for an unknown source id", () => {
  expect(() =>
    client.setSourceTiles("never-added", ["https://tiles.test/v1/x/{z}/{x}/{y}"]),
  ).not.toThrow();
});

test("setStreetviewCoverage adds the coverage source and layer when shown", () => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));

  client.setStreetviewCoverage(true);

  expect(fake.sources.get("sv-coverage")).toMatchObject({ tileSize: 256, type: "raster" });
  // raster-fade-duration is 0 so the draped coverage paints the instant its
  // tiles decode rather than ramping from transparent over the default fade,
  // which the short pegman drag could outlast.
  expect(fake.layers.get("sv-coverage-layer")).toMatchObject({
    paint: { "raster-fade-duration": 0, "raster-opacity": 0.75 },
    type: "raster",
  });
});

test("setStreetviewCoverage rotates toward the accent's default when none is in effect", () => {
  // The bearing disc paints `var(--mtya-accent, #1c7ed6)`, so a map mounted under no element that
  // declares the token paints its disc in the token's default. The coverage takes the same
  // default rather than keeping Google's blue, so the two agree wherever the map is mounted.
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));

  client.setStreetviewCoverage(true);

  // #1c7ed6 sits at hue 208 and Google's coverage blue at 217.
  expect(fake.layers.get("sv-coverage-layer")).toMatchObject({
    paint: { "raster-hue-rotate": 208 - 217 },
  });
});

test("setStreetviewCoverage rotates the coverage toward the accent the map is drawn under", () => {
  // The accent is the one token the rendering family reads, `--mtya-accent`, taken where the map
  // is drawn, so a host that themes it once themes the coverage too. A design system's own
  // variable is set, and ignored: this package ships no design system.
  const accents: Record<string, string> = {
    "--mantine-color-blue-6": "#228be6",
    "--mtya-accent": "#e9501e",
  };
  const readFrom: unknown[] = [];
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", (element: unknown) => {
    readFrom.push(element);

    return { getPropertyValue: (name: string) => accents[name] ?? "" };
  });

  client.setStreetviewCoverage(true);

  // #e9501e sits at hue 15 and Google's coverage blue at 217.
  expect(fake.layers.get("sv-coverage-layer")).toMatchObject({
    paint: { "raster-hue-rotate": 15 - 217 },
  });
  expect(readFrom).toEqual([fake.getContainer()]);
});

test("setStreetviewCoverage inserts the coverage above an overlay but below the itinerary lines", async () => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));

  // A generic overlay and an itinerary source are on the map. The coverage
  // outranks the overlay but is below the itinerary lines, so it anchors before
  // the first itinerary line layer: above the overlay, beneath the route.
  client.addTileSources([zonesSource(), itinerariesSource()]);
  await settle();

  client.setStreetviewCoverage(true);

  expect(fake.lastBeforeId).toBe("itineraries/itineraries-src/lines");

  // The resulting draw order confirms the band: overlay, then coverage, then the
  // itinerary lines and points above it.
  const order = fake.getStyle().layers.map((layer) => layer.id);
  expect(order.indexOf("zones-lines")).toBeLessThan(order.indexOf("sv-coverage-layer"));
  expect(order.indexOf("sv-coverage-layer")).toBeLessThan(
    order.indexOf("itineraries/itineraries-src/lines"),
  );
});

test("setStreetviewCoverage is idempotent while shown and removes the layer then source when hidden", () => {
  vi.stubGlobal("document", { documentElement: {} });
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  const addSourceSpy = vi.spyOn(fake, "addSource");

  client.setStreetviewCoverage(true);
  client.setStreetviewCoverage(true);
  expect(addSourceSpy).toHaveBeenCalledTimes(1);

  const order: string[] = [];
  vi.spyOn(fake, "removeLayer").mockImplementation((id: string) => {
    order.push(`layer:${id}`);
    fake.layers.delete(id);
  });
  vi.spyOn(fake, "removeSource").mockImplementation((id: string) => {
    order.push(`source:${id}`);
    fake.sources.delete(id);
  });

  client.setStreetviewCoverage(false);

  expect(order).toEqual(["layer:sv-coverage-layer", "source:sv-coverage"]);
  expect(fake.sources.has("sv-coverage")).toBe(false);
});

describe("setStreetviewCorridor", () => {
  // A route along the 60th parallel, where a ground meter is half as long on screen as at the
  // equator: the cosine is one half, so a width off by the latitude is off by a factor of two.
  const alongSixty: [number, number][][] = [
    [
      [6, 60],
      [6.5, 60],
    ],
  ];
  const elsewhere: [number, number][][] = [
    [
      [7, 60],
      [7.5, 60],
    ],
  ];

  /** The band's layer as the map holds it, or `undefined` while none is drawn. */
  const band = (): { paint: Record<string, unknown> } | undefined =>
    fake.layers.get("sv-corridor-layer") as { paint: Record<string, unknown> } | undefined;

  /** The lines the band's source holds, as the coordinates of its features. */
  const bandLines = (): unknown =>
    (
      fake.sources.get("sv-corridor") as
        | { data: { features: { geometry: { coordinates: unknown } }[] } }
        | undefined
    )?.data.features.map((feature) => feature.geometry.coordinates);

  test("draws the band at its true ground width: twice the radius, at the route's mid-latitude", () => {
    client.setStreetviewCorridor(alongSixty, 50);

    // 100 m of ground at zoom 0 and 60 degrees north, where a pixel spans 39 135.758 m, and
    // doubling with each zoom level.
    const width = band()?.paint["line-width"] as unknown[];
    expect(width.slice(0, 4)).toEqual(["interpolate", ["exponential", 2], ["zoom"], 0]);
    expect(width[4]).toBeCloseTo(0.0025552079192464293, 15);
    expect(width[5]).toBe(24);
    expect(width[6]).toBeCloseTo(42_869.2751861079, 6);
  });

  test("paints the band in the accent the bearing disc falls back to", () => {
    client.setStreetviewCorridor(alongSixty, 50);
    client.setMiniBearingMarker([6, 60], 0);

    // One default accent on the map: the band, and the disc where no host themes the token.
    const disc = markerInstances
      .at(-1)
      ?.element?.querySelector<HTMLElement>("[data-mountaya-mini-bearing-rotator]");
    expect(disc?.style.backgroundColor).toBe(
      `var(--mtya-accent, ${String(band()?.paint["line-color"])})`,
    );
  });

  test("a second draw replaces the band: its lines and its width", () => {
    client.setStreetviewCorridor(alongSixty, 50);
    client.setStreetviewCorridor(elsewhere, 80);

    expect(bandLines()).toEqual(elsewhere);
    // The width of a layer already drawn is a paint write, which the fake keeps apart from
    // the layer it was added with.
    const width = fake.paintProps.get("sv-corridor-layer")?.["line-width"] as unknown[];
    expect(width[4]).toBeCloseTo(0.0040883326707942865, 15);
    expect(fake.addedSourceIds.filter((id) => id === "sv-corridor")).toHaveLength(1);
  });

  test("null and an empty list clear the band and its source", () => {
    client.setStreetviewCorridor(alongSixty, 50);
    client.setStreetviewCorridor(null, 50);

    expect(band()).toBeUndefined();
    expect(fake.sources.has("sv-corridor")).toBe(false);

    client.setStreetviewCorridor(alongSixty, 50);
    client.setStreetviewCorridor([], 50);

    expect(band()).toBeUndefined();
    expect(fake.sources.has("sv-corridor")).toBe(false);
  });

  test.each([0, -50, Number.NaN, Number.POSITIVE_INFINITY])(
    "a radius of %f is refused by name before anything is drawn, and the next draw lands",
    (radius) => {
      const draw = (): void => client.setStreetviewCorridor(alongSixty, radius);

      expect(draw).toThrow(MountayaElementsError);
      expect(draw).toThrow(`radiusMeters is ${String(radius)}`);
      expect(fake.sources.has("sv-corridor")).toBe(false);

      client.setStreetviewCorridor(alongSixty, 50);

      expect(band()).toBeDefined();
    },
  );

  test("a clear reads no radius", () => {
    client.setStreetviewCorridor(alongSixty, 50);

    expect(() => client.setStreetviewCorridor(null, Number.NaN)).not.toThrow();
    expect(band()).toBeUndefined();
  });
});

test("setHillshadeIllumination sets the illumination direction on hillshade layers only", async () => {
  client.addTileSources([zonesSource(), hillshadeSource()]);
  await settle();

  client.setHillshadeIllumination(135);

  expect(fake.paintProps.get("hillshade-layer")).toEqual({
    "hillshade-illumination-anchor": "map",
    "hillshade-illumination-direction": 135,
  });
  // The non-hillshade zones layer is left untouched.
  expect(fake.paintProps.has("zones-lines")).toBe(false);
});

test.each([
  // The renderer takes a direction from 0 to 359 and refuses any other, so a sun azimuth in
  // the last degree of the turn is written as the nearer end of that range.
  [359.6, 0],
  [359.4, 359],
  [359, 359],
  [360, 0],
  [495, 135],
  [-90, 270],
  [0, 0],
  [135.5, 135.5],
])(
  "setHillshadeIllumination writes a direction of %f inside the renderer's range, as %f",
  async (direction, written) => {
    client.addTileSources([hillshadeSource()]);
    await settle();

    client.setHillshadeIllumination(direction);

    expect(fake.paintProps.get("hillshade-layer")).toEqual({
      "hillshade-illumination-anchor": "map",
      "hillshade-illumination-direction": written,
    });
  },
);

test.each([Number.NaN, Number.POSITIVE_INFINITY])(
  "setHillshadeIllumination leaves the lighting as it is for a direction of %f, and replays no such value",
  async (direction) => {
    client.addTileSources([hillshadeSource()]);
    await settle();
    client.setHillshadeIllumination(135);

    client.setHillshadeIllumination(direction);

    expect(fake.paintProps.get("hillshade-layer")).toEqual({
      "hillshade-illumination-anchor": "map",
      "hillshade-illumination-direction": 135,
    });

    // A base-map switch lights the replayed layers from the direction that stands.
    client.setBaseTerrain(baseTerrain());
    fake.paintProps.clear();
    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    expect(fake.paintProps.get("hillshade-layer")).toEqual({
      "hillshade-illumination-anchor": "map",
      "hillshade-illumination-direction": 135,
    });
  },
);

/**
 * The transitions the itinerary folds write beside each value: none, so a dim or a focus lands in
 * the frame it is set, where an ease would leave a line drawn into the 3D relief's drape at the
 * strength it had.
 */
const uneased = { delay: 0, duration: 0 };
const uneasedLine = { "line-opacity-transition": uneased, "line-width-transition": uneased };
const uneasedPoint = { "icon-opacity-transition": uneased };

test("setItineraryEmphasis dimAll dims every itinerary layer and leaves other overlays untouched", async () => {
  client.addTileSources([zonesSource(), itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ mode: "dimAll" });

  // Lines dim via line-opacity and keep their base width (dimAll singles out no
  // feature, so the width multiplier is absent); points dim via icon-opacity.
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": 0.25,
    "line-width": 1,
  });
  expect(fake.paintProps.get("itineraries/itineraries-src/lines-dashed")).toEqual({
    ...uneasedLine,
    "line-opacity": 0.25,
    "line-width": 1,
  });
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": 0.25,
  });
  // The zones overlay is not an itinerary layer, so its opacity is never set.
  expect(fake.paintProps.has("zones-lines")).toBe(false);
});

test("setItineraryEmphasis itinerary keeps the matching feature at full opacity via a case expression", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ id: "itin-7", mode: "itinerary" });

  const opacity = ["case", ["==", ["get", "itinerary_id"], "itin-7"], 1, 0.25];
  const width = ["*", 1, ["case", ["==", ["get", "itinerary_id"], "itin-7"], 1.75, 1]];
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": opacity,
    "line-width": width,
  });
  // Points compare the same itinerary_id property for opacity and carry no width.
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": opacity,
  });
});

test("setItineraryEmphasis segment focuses the line by segment_id and dims the points", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ id: "seg-3", mode: "segment" });

  // Lines compare segment_id, so the focused segment's line stays full opacity and
  // thickens via the width multiplier.
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": ["case", ["==", ["get", "segment_id"], "seg-3"], 1, 0.25],
    "line-width": ["*", 1, ["case", ["==", ["get", "segment_id"], "seg-3"], 1.75, 1]],
  });
  // Points carry no segment_id, so they simply dim: the focus is the line.
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": 0.25,
  });
});

test("setItineraryEmphasis segments focuses every id in the set and dims the rest", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ ids: ["seg-3", "seg-4"], mode: "segments" });

  // The same focus as the single-segment variant over a run, matching with `in`, so a
  // caller that reads several chain entries as one row lights all of them at once.
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": [
      "case",
      ["in", ["get", "segment_id"], ["literal", ["seg-3", "seg-4"]]],
      1,
      0.25,
    ],
    "line-width": [
      "*",
      1,
      ["case", ["in", ["get", "segment_id"], ["literal", ["seg-3", "seg-4"]]], 1.75, 1],
    ],
  });
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": 0.25,
  });
});

test("setItineraryEmphasis waypoint dims the other points and leaves the route alone", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ id: "wp-3", mode: "waypoint" });

  // Points compare waypoint_id, so the focused waypoint's point stays full opacity
  // while the rest dim.
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": ["case", ["==", ["get", "waypoint_id"], "wp-3"], 1, 0.25],
  });
  // The lines keep BOTH their base width and their full opacity. A waypoint is a dot
  // on a route, and the route is the only thing that says where the dot is: dimming
  // it would be worst exactly where the focus matters most, dragging a waypoint onto a
  // route drawn at a quarter strength that is also the magnet's snap target.
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": 1,
    "line-width": 1,
  });
});

test("setItineraryEmphasis none restores full opacity", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ mode: "dimAll" });

  client.setItineraryEmphasis({ mode: "none" });

  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": 1,
    "line-width": 1,
  });
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": 1,
  });
});

test("setItineraryEmphasis is a guarded no-op before the itinerary layers are added", () => {
  // No tile sources on the map yet: the emphasis is remembered but writes
  // nothing because every getLayer check fails.
  expect(() => client.setItineraryEmphasis({ id: "itin-7", mode: "itinerary" })).not.toThrow();
  expect(fake.paintProps.size).toBe(0);
});

test("setItineraryEmphasis is re-asserted after a base-terrain switch replays the layers", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryEmphasis({ id: "itin-7", mode: "itinerary" });

  // setStyle wipes the layers; switching terrain must bring the emphasis back
  // once the replayed layers land on the new style. Clear the recorded paint
  // after the switch so the assertion proves the re-assert ran (not a leftover
  // value from before the switch).
  client.setBaseTerrain(baseTerrain());
  fake.paintProps.clear();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const opacity = ["case", ["==", ["get", "itinerary_id"], "itin-7"], 1, 0.25];
  const width = ["*", 1, ["case", ["==", ["get", "itinerary_id"], "itin-7"], 1.75, 1]];
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")).toEqual({
    ...uneasedLine,
    "line-opacity": opacity,
    "line-width": width,
  });
  expect(fake.paintProps.get("itineraries/itineraries-src/points")).toEqual({
    ...uneasedPoint,
    "icon-opacity": opacity,
  });
});

test("setItineraryEmphasis scales a zoom-interpolated base width per stop, keeping zoom top-level", async () => {
  // The real manifest line-width is a zoom interpolation. MapLibre rejects a
  // ["zoom"] reference buried inside ["*", …]; the focus multiplier must be pushed
  // into each interpolation OUTPUT while ["zoom"] stays the top-level input. This
  // is the case the numeric-base fixtures above never exercise.
  const base = itinerariesSource();
  const source: TileSchema.TileSource = {
    ...base,
    layers: base.layers.map((layer) =>
      layer.id === "itineraries/itineraries-src/lines"
        ? { ...layer, paint: { "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 16, 6] } }
        : layer,
    ),
  };
  client.addTileSources([source]);
  await settle();

  client.setItineraryEmphasis({ id: "itin-7", mode: "itinerary" });

  // Zoom is still the top-level interpolation input; only the stop outputs (2, 6)
  // carry the per-feature factor: a valid expression MapLibre accepts.
  const factor = ["case", ["==", ["get", "itinerary_id"], "itin-7"], 1.75, 1];
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")?.["line-width"]).toEqual([
    "interpolate",
    ["linear"],
    ["zoom"],
    10,
    ["*", 2, factor],
    16,
    ["*", 6, factor],
  ]);
});

// The manifest's own per-segment color expression: the backend coalesces each
// feature's `color` attribute over a platform default.
const MANIFEST_LINE_COLOR = ["coalesce", ["get", "color"], "#3b82f6"];

// The manifest's own icon-image expression: the backend concatenates the sprite id
// from the feature's icon and the SLICED, downcased feature color.
const MANIFEST_ICON_IMAGE = [
  "concat",
  "section-icon-",
  ["coalesce", ["get", "icon"], "map-pin"],
  "-",
  ["downcase", ["slice", ["coalesce", ["get", "color"], "#3b82f6"], 1]],
];

// The itineraries source with the paint + layout the REAL manifest ships, rather
// than the nulls the emphasis fixtures get away with. The segment-color override
// reads both as the base it wraps or restores, so only a faithful fixture can prove
// clearing the tint returns the pristine expression.
const itinerariesSourceWithManifestPaint = (): TileSchema.TileSource => {
  const base = itinerariesSource();

  return {
    ...base,
    layers: base.layers.map((layer) =>
      layer.source_layer === "itinerary_lines"
        ? { ...layer, paint: { "line-color": MANIFEST_LINE_COLOR, "line-width": 1 } }
        : { ...layer, layout: { "icon-image": MANIFEST_ICON_IMAGE, "icon-size": 0.7 } },
    ),
  };
};

test("setItinerarySegmentColor paints every itinerary line layer in the one color", async () => {
  client.addTileSources([zonesSource(), itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setItinerarySegmentColor("#ff6b00");

  expect(fake.paintProps.get("itineraries/itineraries-src/lines")?.["line-color"]).toBe("#ff6b00");
  expect(fake.paintProps.get("itineraries/itineraries-src/lines-dashed")?.["line-color"]).toBe(
    "#ff6b00",
  );
  // A non-itinerary overlay is never touched.
  expect(fake.paintProps.get("zones-src/zones-lines")?.["line-color"]).toBeUndefined();
});

test("setAccessRestrictionsVisibility hides the restricted stretches of the itinerary tiles", async () => {
  client.addTileSources([itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setAccessRestrictionsVisibility(false);

  const restrictionLayers = [...fake.layoutProps.keys()].filter((id) =>
    id.includes("__road-access-"),
  );
  expect(restrictionLayers.length).toBeGreaterThan(0);
  for (const id of restrictionLayers) {
    expect(fake.layoutProps.get(id)?.visibility).toBe("none");
  }
  // The route is no part of the choice.
  expect(fake.layoutProps.get("itineraries/itineraries-src/lines")?.visibility).toBeUndefined();
});

test("an untinted surface writes no itinerary color at all", async () => {
  // The studio and share-view guarantee: those surfaces never set a color, so
  // the renderer must issue zero line-color / icon-image writes and the manifest's
  // own per-segment expressions paint untouched.
  client.addTileSources([itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setItinerarySegmentColor(null);

  expect(fake.paintProps.get("itineraries/itineraries-src/lines")?.["line-color"]).toBeUndefined();
  expect(
    fake.layoutProps.get("itineraries/itineraries-src/points")?.["icon-image"],
  ).toBeUndefined();
});

test("setItinerarySegmentColor swaps the endpoint sprites and leaves waypoints on their own color", async () => {
  client.addTileSources([itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setItinerarySegmentColor("#ff6b00");

  // Only the two synthetic endpoint rows (which carry the SEGMENT color) resolve to
  // the tint's sprite; every other feature falls through to the manifest branch, so
  // an author's waypoint pins keep the colors they were given.
  expect(fake.layoutProps.get("itineraries/itineraries-src/points")?.["icon-image"]).toEqual([
    "match",
    ["coalesce", ["get", "icon"], ""],
    "flag-start",
    "section-icon-flag-start-ff6b00",
    "flag-end",
    "section-icon-flag-end-ff6b00",
    MANIFEST_ICON_IMAGE,
  ]);
});

test("clearing the segment color restores the manifest's per-segment expressions", async () => {
  client.addTileSources([itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setItinerarySegmentColor("#ff6b00");

  client.setItinerarySegmentColor(null);

  // The pristine manifest expression comes back, not the literal written before it.
  expect(fake.paintProps.get("itineraries/itineraries-src/lines")?.["line-color"]).toEqual(
    MANIFEST_LINE_COLOR,
  );
  expect(fake.layoutProps.get("itineraries/itineraries-src/points")?.["icon-image"]).toEqual(
    MANIFEST_ICON_IMAGE,
  );
});

test("setItinerarySegmentColor is re-asserted after a base-terrain switch replays the layers", async () => {
  client.addTileSources([itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setItinerarySegmentColor("#ff6b00");

  // setStyle wipes the layers; the replay must bring the tint back. Clearing the
  // recorded paint after the switch proves the re-assert ran rather than a value
  // left over from before it.
  client.setBaseTerrain(baseTerrain());
  fake.paintProps.clear();
  fake.layoutProps.clear();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.paintProps.get("itineraries/itineraries-src/lines")?.["line-color"]).toBe("#ff6b00");
  expect(fake.layoutProps.get("itineraries/itineraries-src/points")?.["icon-image"]).toBeDefined();
});

test("the segment color and the emphasis compose without either clobbering the other", async () => {
  // The two folds own disjoint properties (color vs opacity/width) so whichever
  // runs second must leave the other's write standing, in either order.
  client.addTileSources([itinerariesSourceWithManifestPaint()]);
  await settle();

  client.setItinerarySegmentColor("#ff6b00");
  client.setItineraryEmphasis({ id: "itin-7", mode: "itinerary" });

  const afterEmphasis = fake.paintProps.get("itineraries/itineraries-src/lines");
  expect(afterEmphasis?.["line-color"]).toBe("#ff6b00");
  expect(afterEmphasis?.["line-opacity"]).toBeDefined();
  expect(afterEmphasis?.["line-width"]).toBeDefined();

  // Re-issuing the color must not drop the emphasis it now sits beside. The setter
  // short-circuits an unchanged value, so change it to force a real re-apply.
  client.setItinerarySegmentColor("#00aa55");

  const afterRecolor = fake.paintProps.get("itineraries/itineraries-src/lines");
  expect(afterRecolor?.["line-color"]).toBe("#00aa55");
  expect(afterRecolor?.["line-opacity"]).toEqual(afterEmphasis?.["line-opacity"]);
  expect(afterRecolor?.["line-width"]).toEqual(afterEmphasis?.["line-width"]);
});

test("setItinerarySegmentColor is a guarded no-op before the itinerary layers are added", () => {
  expect(() => client.setItinerarySegmentColor("#ff6b00")).not.toThrow();
  expect(fake.paintProps.size).toBe(0);
  expect(fake.layoutProps.size).toBe(0);
});

// A point layer carrying a manifest base filter, so the exclusion tests can prove
// the suppression filter is combined with (rather than replacing) the manifest's
// own predicate. The lines layer keeps no base filter, isolating the bare case.
const itinerariesSourceWithPointFilter = (): TileSchema.TileSource => {
  const base = itinerariesSource();

  return {
    ...base,
    layers: base.layers.map((layer) =>
      layer.id === "itineraries/itineraries-src/points"
        ? { ...layer, filter: ["==", ["get", "kind"], "summit"] }
        : layer,
    ),
  };
};

test("setItineraryExclusions filters excluded segment_ids out of the line layers", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setItineraryExclusions({ segmentIds: ["seg-1", "seg-2"], waypointIds: [] });

  // The lines drop the excluded segments via a negated `in` over segment_id; with
  // no manifest base filter the result is the bare exclusion.
  const lineFilter = ["!", ["in", ["get", "segment_id"], ["literal", ["seg-1", "seg-2"]]]];
  expect(fake.filters.get("itineraries/itineraries-src/lines")).toEqual(["all", lineFilter]);
  expect(fake.filters.get("itineraries/itineraries-src/lines-dashed")).toEqual(["all", lineFilter]);
});

test("setItineraryExclusions filters excluded waypoint_ids and preserves the manifest base filter", async () => {
  client.addTileSources([itinerariesSourceWithPointFilter()]);
  await settle();

  client.setItineraryExclusions({ segmentIds: [], waypointIds: ["wp-1"] });

  // The points keep the manifest's own predicate (kind == summit) AND drop the
  // excluded waypoint, combined under a top-level `all`.
  expect(fake.filters.get("itineraries/itineraries-src/points")).toEqual([
    "all",
    ["==", ["get", "kind"], "summit"],
    ["!", ["in", ["get", "waypoint_id"], ["literal", ["wp-1"]]]],
  ]);
});

test("setItineraryExclusions resets each layer to its manifest base filter when its id list is empty", async () => {
  client.addTileSources([itinerariesSourceWithPointFilter()]);
  await settle();

  // Suppress one of each, then clear with empty lists: each layer falls back to
  // its manifest base: the points to their own predicate, the lines (which carry
  // no base filter) to null.
  client.setItineraryExclusions({ segmentIds: ["seg-1"], waypointIds: ["wp-1"] });
  client.setItineraryExclusions({ segmentIds: [], waypointIds: [] });

  expect(fake.filters.get("itineraries/itineraries-src/points")).toEqual([
    "==",
    ["get", "kind"],
    "summit",
  ]);
  expect(fake.filters.get("itineraries/itineraries-src/lines")).toBeNull();
  expect(fake.filters.get("itineraries/itineraries-src/lines-dashed")).toBeNull();
});

test("setItineraryExclusions reads the base filter fresh so a repeated change never stacks", async () => {
  client.addTileSources([itinerariesSourceWithPointFilter()]);
  await settle();

  client.setItineraryExclusions({ segmentIds: [], waypointIds: ["wp-1"] });
  // A second call must wrap the pristine manifest filter, not the combined one
  // from the first call.
  client.setItineraryExclusions({ segmentIds: [], waypointIds: ["wp-2"] });

  expect(fake.filters.get("itineraries/itineraries-src/points")).toEqual([
    "all",
    ["==", ["get", "kind"], "summit"],
    ["!", ["in", ["get", "waypoint_id"], ["literal", ["wp-2"]]]],
  ]);
});

test("setItineraryExclusions is a guarded no-op before the itinerary layers are added", () => {
  // No tile sources on the map yet: the exclusions are remembered but write
  // nothing because every getLayer check fails.
  expect(() =>
    client.setItineraryExclusions({ segmentIds: ["seg-1"], waypointIds: [] }),
  ).not.toThrow();
  expect(fake.filters.size).toBe(0);
});

test("setItineraryExclusions is re-asserted after a base-terrain switch replays the layers", async () => {
  client.addTileSources([itinerariesSourceWithPointFilter()]);
  await settle();

  client.setItineraryExclusions({ segmentIds: ["seg-1"], waypointIds: ["wp-1"] });

  // setStyle wipes the layers and replays them with the manifest's own filters;
  // the switch must bring the exclusion filter back once the replayed layers land.
  // Clear the recorded filters after the switch so the assertion proves the
  // re-assert ran (not a leftover from before the switch).
  client.setBaseTerrain(baseTerrain());
  fake.filters.clear();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.filters.get("itineraries/itineraries-src/lines")).toEqual([
    "all",
    ["!", ["in", ["get", "segment_id"], ["literal", ["seg-1"]]]],
  ]);
  expect(fake.filters.get("itineraries/itineraries-src/points")).toEqual([
    "all",
    ["==", ["get", "kind"], "summit"],
    ["!", ["in", ["get", "waypoint_id"], ["literal", ["wp-1"]]]],
  ]);
});

// A zone tile source whose two geometry layers both ride the real backend
// source-layer (fills): the area, and its outline. The time-styling walk and the
// edited-zone exclusion both key off it, unlike the placeholder zonesSource() above
// which only the ordering/visibility tests use. The fill layer carries a manifest
// base filter so a test can prove the exclusion combines with (rather than
// replaces) the manifest predicate; it also carries a deliberately-wrong manifest
// fill-opacity (0.5) so a test can prove the renderer IGNORES the manifest opacity
// and pins the renderer's uniform base instead. The outline carries no filter, isolating
// the bare exclusion case, and a manifest line-opacity the renderer leaves alone.
const ZONE_FILL_LAYER = "zones/zones-src/fills";
const ZONE_OUTLINE_LAYER = "zones/zones-src/fills-outline";

const zonesGeometrySource = (): TileSchema.TileSource => ({
  id: "zones-src",
  layers: [
    {
      filter: ["==", ["get", "level"], "danger"],
      id: ZONE_FILL_LAYER,
      key: "zone_fills",
      layout: null,
      paint: { "fill-opacity": 0.5 },
      source: "zones-src",
      source_layer: ZONE_FILL_SOURCE_LAYER,
      type: "fill",
      zoom_max: 22,
      zoom_min: 0,
    },
    {
      id: ZONE_OUTLINE_LAYER,
      key: "zone_outlines",
      layout: null,
      paint: { "line-opacity": 0.8 },
      source: "zones-src",
      source_layer: ZONE_FILL_SOURCE_LAYER,
      type: "line",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: ["https://tiles.test/v1/zones/{z}/{x}/{y}"],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

// A circle-mode zone edit keyed on a zone id, the begin option the suppression
// tests arm. `circle` arms one TerraDraw polygon-family draw mode (mocked inert),
// so the edit builds without the WebGL draw runtime and the client's setEditedZone
// fires regardless of which mode is picked.
const zoneEditFor = (featureId: string): Parameters<MapLibreClient["beginZoneEdit"]>[0] => ({
  color: "#f03e3e",
  featureId,
  mode: "circle",
});

test("beginZoneEdit suppresses the edited zone's tile copy on every layer of the zone source-layer", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginZoneEdit(zoneEditFor("zone-1"));

  // Each zone geometry layer drops the edited zone via `id != zone-1`. The outline
  // carries no manifest base, so the result is the bare exclusion under `all`; the
  // fill keeps its manifest predicate (level == danger) AND the exclusion, combined
  // under a top-level `all`.
  const exclude = ["!=", ["get", "id"], "zone-1"];
  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toEqual(["all", exclude]);
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual([
    "all",
    ["==", ["get", "level"], "danger"],
    exclude,
  ]);

  client.endZoneEdit();

  // Ending the edit clears the excluded id, so each layer falls back to its
  // manifest base (the fill to its own predicate, the outline, which carries no
  // base filter, to null), and the saved zone repaints.
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual(["==", ["get", "level"], "danger"]);
  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toBeNull();
});

test("endZoneEdit clears the zone suppression on a cancel-style teardown with no persist", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginZoneEdit(zoneEditFor("zone-1"));
  // The cancel path (Esc) and the commit path both funnel through endZoneEdit, so
  // a bare end (no persist in between) must still restore the tile copy.
  client.endZoneEdit();

  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toBeNull();
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual(["==", ["get", "level"], "danger"]);
});

test("re-arming a zone edit on a different zone reads the base filter fresh so the exclusion never stacks", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginZoneEdit(zoneEditFor("zone-1"));
  // Arming a different zone disposes the first engine and re-suppresses; the new
  // filter must wrap the pristine manifest predicate, not the combined one from
  // the first arm (which would nest two `all`s and leak zone-1's exclusion).
  client.beginZoneEdit(zoneEditFor("zone-2"));

  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual([
    "all",
    ["==", ["get", "level"], "danger"],
    ["!=", ["get", "id"], "zone-2"],
  ]);
  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toEqual(["all", ["!=", ["get", "id"], "zone-2"]]);
});

test("the zone suppression filter coexists with the uniform base-opacity paint rather than replacing it", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // Drive a zone time reference so the fill carries the uniform base opacity (a
  // PAINT write), then arm the edit (a FILTER write). The two ride independent layer
  // properties, so the fill keeps BOTH: its base opacity AND the exclusion that
  // hides the zone under edit.
  client.setZoneTimeReference(1_700_000_000);
  client.beginZoneEdit(zoneEditFor("zone-1"));

  // The opacity is the renderer's uniform base (a plain number, never a per-time `case` and
  // never the manifest's 0.5), untouched by the exclusion.
  const opacity = fake.paintProps.get(ZONE_FILL_LAYER)?.["fill-opacity"];
  expect(opacity).toBe(ZONE_FILL_OPACITY);
  expect(JSON.stringify(opacity)).not.toContain("case");
  // The filter is the combined manifest-predicate-plus-exclusion the suppression
  // wrote, untouched by the time styling.
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual([
    "all",
    ["==", ["get", "level"], "danger"],
    ["!=", ["get", "id"], "zone-1"],
  ]);
});

test("the zone base opacity is uniform and time-independent: active == out-of-window == the FE constant", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // The base opacity is the same regardless of the reference: a zone that is active
  // at one instant and out-of-window at another paints its fill at the identical
  // constant either way. The ONLY time difference is the additive
  // stripe overlay + clock layers (separate layers, asserted elsewhere), never a dim
  // of the base. Drive two very different references and assert the base layers are
  // byte-identical: a plain number, never a per-time `case`, and never the
  // manifest's 0.5 fill-opacity (so a stale/cached manifest can't push it to 1).
  client.setZoneTimeReference(1_000_000_000);
  const fillEarly = fake.paintProps.get(ZONE_FILL_LAYER)?.["fill-opacity"];

  client.setZoneTimeReference(2_000_000_000);
  const fillLate = fake.paintProps.get(ZONE_FILL_LAYER)?.["fill-opacity"];

  // The fill takes the renderer's low fill base.
  expect(fillEarly).toBe(ZONE_FILL_OPACITY);

  // Unchanged across the reference flip: active and out-of-window share the base.
  expect(fillLate).toBe(fillEarly);

  // The outline on the same source-layer keeps its manifest paint: the renderer pins
  // the area's opacity and writes none on the outline.
  expect(fake.paintProps.get(ZONE_OUTLINE_LAYER)?.["line-opacity"]).toBeUndefined();

  // Neither is a per-time `case`, and the manifest's 0.5 was ignored.
  expect(JSON.stringify(fillEarly)).not.toContain("case");
  expect(fillEarly).not.toBe(0.5);
});

test("the zone suppression survives a tile-source replay after a base-map switch", async () => {
  client.addTileSources([zonesGeometrySource()]);
  await settle();

  client.beginZoneEdit(zoneEditFor("zone-1"));

  // A zone edit holds the terrain lock, so a normal setBaseTerrain is refused;
  // switchBaseTerrainDespiteEditLock drives the otherwise-unreachable mid-edit
  // restyle race the renderer's re-assert exists to survive. setStyle wipes the
  // zone layers and replays them with the manifest's own filters; the re-assert
  // must bring the suppression filter back once the replayed layers land. Clear
  // the recorded filters after the switch so the assertion proves the re-assert
  // ran (not a leftover from before the switch).
  switchBaseTerrainDespiteEditLock(baseTerrain());
  fake.filters.clear();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toEqual(["all", ["!=", ["get", "id"], "zone-1"]]);
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual([
    "all",
    ["==", ["get", "level"], "danger"],
    ["!=", ["get", "id"], "zone-1"],
  ]);
});

test("beginZoneEdit drives the renderer's edited-zone seam and endZoneEdit clears it", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // setEditedZone is the single seam begin/end drive in place of touching the
  // exclusion state directly, the zone mirror of setEditedSegment. Spy on it
  // through the renderer prototype (cast for the strict typing at vi.spyOn).
  const proto = OverlayRenderer.prototype as unknown as Record<string, (id: string | null) => void>;
  const editedZoneSpy = vi.spyOn(proto, "setEditedZone");

  client.beginZoneEdit(zoneEditFor("zone-9"));
  expect(editedZoneSpy).toHaveBeenLastCalledWith("zone-9");

  client.endZoneEdit();
  expect(editedZoneSpy).toHaveBeenLastCalledWith(null);
});

test("a zone create (id not yet in the tile) leaves every zone layer at its manifest base", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // A fresh create keys the edit on a draft id the tile does not carry yet, so the
  // `id != draft` filter matches every persisted feature, a harmless no-op that
  // hides nothing, exactly as the segment create path tolerates a not-yet-persisted
  // segment. The filter is still WRITTEN (the layers gain the combined `all`), it
  // just excludes no on-screen feature.
  client.beginZoneEdit(zoneEditFor("zone-draft"));

  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toEqual([
    "all",
    ["!=", ["get", "id"], "zone-draft"],
  ]);
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual([
    "all",
    ["==", ["get", "level"], "danger"],
    ["!=", ["get", "id"], "zone-draft"],
  ]);
});

test("with no zone edit armed the zone layers carry only their manifest base filter", async () => {
  // addTileSources re-asserts the exclusion after the zone layers land; with
  // nothing excluded that writes each layer's manifest base (the fill its own
  // predicate, the outline null), so the bare zone render never gains a
  // spurious exclusion. Driving the time reference (a paint write) does not add one.
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.setZoneTimeReference(1_700_000_000);

  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual(["==", ["get", "level"], "danger"]);
  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toBeNull();
});

// A polygon seed for the re-key test: the create→edit promotion re-arms the
// SAME shape under the server id, so the engine reads back this geometry and the
// id swap is absorbed in place. The FakeTerraDraw stores a seed via addFeatures,
// so a seeded begin makes readDraft() return this polygon.
const rekeyPolygon = (): Polygon => ({
  coordinates: [
    [
      [6, 45],
      [6.1, 45],
      [6.1, 45.1],
      [6, 45],
    ],
  ],
  type: "Polygon",
});

test("getZoneDraft reads the drawn shape as a settled, programmatic snapshot", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const polygon = rekeyPolygon();
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "zone-1",
    mode: "polygon",
    seedGeometry: polygon,
  });

  // A read originates nothing, so it is programmatic, and it is whole: a caller persisting it
  // (the commit reads the draft this way) never receives a frame of a gesture.
  expect(client.getZoneDraft()).toEqual({
    geometry: polygon,
    mode: "polygon",
    phase: "settled",
    programmatic: true,
  });
});

test("beginZoneEdit re-keys in place (no dispose/rebuild) when the id swaps but the mode + drawn shape are unchanged", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // setEditedZone is the single suppression seam; spy on it to prove a re-key does
  // NOT dispose + rebuild (which would call it with null then the new id). The
  // create→edit promotion must keep the live engine and only re-point the id.
  const proto = OverlayRenderer.prototype as unknown as Record<string, (id: string | null) => void>;
  const editedZoneSpy = vi.spyOn(proto, "setEditedZone");

  // Arm a (seeded) polygon edit under the client-minted draft id; the engine reads
  // back this geometry.
  const polygon = rekeyPolygon();
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "draft-1",
    mode: "polygon",
    seedGeometry: polygon,
  });
  expect(editedZoneSpy).toHaveBeenLastCalledWith("draft-1");
  editedZoneSpy.mockClear();

  // Re-key onto the server id with the SAME mode + the SAME drawn shape (the seam
  // the editing hook fires after the create persists). The engine is retargeted in
  // place: setEditedZone is called once with the new id and NEVER with null (a
  // dispose would have written null first).
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "zone-real",
    mode: "polygon",
    seedGeometry: polygon,
  });

  expect(editedZoneSpy).toHaveBeenCalledTimes(1);
  expect(editedZoneSpy).toHaveBeenCalledWith("zone-real");
  expect(editedZoneSpy).not.toHaveBeenCalledWith(null);
  // The suppression filter follows the new id so the just-created zone's tile copy
  // stays hidden under the live draft.
  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toEqual(["all", ["!=", ["get", "id"], "zone-real"]]);
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual([
    "all",
    ["==", ["get", "level"], "danger"],
    ["!=", ["get", "id"], "zone-real"],
  ]);
});

test("a re-key in place paints the colour its options state", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const polygon = rekeyPolygon();
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "draft-1",
    mode: "polygon",
    seedGeometry: polygon,
  });
  const restyled = vi.spyOn(TerraDrawZoneEngine.prototype, "setDraftStyle");

  client.beginZoneEdit({
    color: "#0c8",
    featureId: "zone-real",
    mode: "polygon",
    seedGeometry: polygon,
  });

  // The engine is kept, and the zone it now edits is drawn in the colour this begin states.
  expect(client.isZoneEditing("zone-real")).toBe(true);
  expect(restyled).toHaveBeenCalledExactlyOnceWith({ color: "#0c8" });
});

test("a re-key in place refuses a colour no engine draws, and the edit stands under its id", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const polygon = rekeyPolygon();
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "draft-1",
    mode: "polygon",
    seedGeometry: polygon,
  });

  const rekey = (): void =>
    client.beginZoneEdit({
      color: "red",
      featureId: "zone-real",
      mode: "polygon",
      seedGeometry: polygon,
    });

  expect(rekey).toThrow(MountayaElementsError);
  expect(rekey).toThrow('color is "red"');
  expect(client.isZoneEditing("draft-1")).toBe(true);
});

test("a begin that repeats the zone edit that stands paints the colour it states, and only a new one", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const polygon = rekeyPolygon();
  const begin = (color: string): void =>
    client.beginZoneEdit({ color, featureId: "zone-1", mode: "polygon", seedGeometry: polygon });
  begin("#f03e3e");
  const restyled = vi.spyOn(TerraDrawZoneEngine.prototype, "setDraftStyle");

  begin("#f03e3e");
  expect(restyled).not.toHaveBeenCalled();

  begin("#0c8");
  expect(restyled).toHaveBeenCalledExactlyOnceWith({ color: "#0c8" });
  expect(client.isZoneEditing("zone-1")).toBe(true);
});

test("a begin that repeats the edit that stands refuses what its engine would refuse", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const polygon = rekeyPolygon();
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "zone-1",
    mode: "polygon",
    seedGeometry: polygon,
  });

  expect(() =>
    client.beginZoneEdit({
      color: "red",
      featureId: "zone-1",
      mode: "polygon",
      seedGeometry: polygon,
    }),
  ).toThrow('color is "red"');
  expect(client.isZoneEditing("zone-1")).toBe(true);
});

test("beginZoneEdit does NOT re-key in place when the drawn shape differs: it disposes + rebuilds", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const proto = OverlayRenderer.prototype as unknown as Record<string, (id: string | null) => void>;
  const editedZoneSpy = vi.spyOn(proto, "setEditedZone");

  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "draft-1",
    mode: "polygon",
    seedGeometry: rekeyPolygon(),
  });
  editedZoneSpy.mockClear();

  // A DIFFERENT geometry under a new id is a genuine re-arm, not the create→edit
  // promotion, so the engine disposes (setEditedZone(null) via endZoneEdit) and
  // rebuilds (setEditedZone with the new id). The in-place fast path must not
  // swallow this.
  const moved: Polygon = {
    coordinates: [
      [
        [7, 45],
        [7.1, 45],
        [7.1, 45.1],
        [7, 45],
      ],
    ],
    type: "Polygon",
  };
  client.beginZoneEdit({
    color: "#f03e3e",
    featureId: "zone-real",
    mode: "polygon",
    seedGeometry: moved,
  });

  expect(editedZoneSpy).toHaveBeenCalledWith(null);
  expect(editedZoneSpy).toHaveBeenLastCalledWith("zone-real");
});

// The base style ships its own symbol layers; seeding them straight into the
// layer set models the OpenMapTiles labels the language relabel walks. A label
// layer reads a name field (the `place` label below uses the legacy `{name}`
// token, the `poi` label an expression that gets `name:latin`), a road-shield
// layer reads only `ref`, and an icon-only layer carries no text-field at all.
const seedBaseStyleSymbols = (target: FakeMap): void => {
  target.layers.set("place-label", {
    id: "place-label",
    layout: { "text-field": "{name}" },
    type: "symbol",
  });
  target.layers.set("poi-label", {
    id: "poi-label",
    layout: { "text-field": ["coalesce", ["get", "name:latin"], ["get", "name"]] },
    type: "symbol",
  });
  target.layers.set("road-shield", {
    id: "road-shield",
    layout: { "text-field": ["get", "ref"] },
    type: "symbol",
  });
  target.layers.set("poi-icon", { id: "poi-icon", layout: {}, type: "symbol" });
};

const coalesceFor = (language: string) => [
  "coalesce",
  ["get", `name:${language}`],
  ["get", "name"],
];

test("setMapLanguage relabels every name-bearing symbol layer with the coalesce expression", () => {
  seedBaseStyleSymbols(fake);

  client.setMapLanguage("fr");

  // Both the token-form and expression-form name labels are rewritten to prefer
  // the localized name and fall back to the default `name`.
  expect(fake.layoutProps.get("place-label")).toEqual({ "text-field": coalesceFor("fr") });
  expect(fake.layoutProps.get("poi-label")).toEqual({ "text-field": coalesceFor("fr") });
});

test("setMapLanguage leaves a road-shield and an icon-only symbol layer untouched", () => {
  seedBaseStyleSymbols(fake);

  client.setMapLanguage("de");

  // The shield reads `ref` and the icon layer reads no text-field, so neither
  // references a name and both keep their original label.
  expect(fake.layoutProps.has("road-shield")).toBe(false);
  expect(fake.layoutProps.has("poi-icon")).toBe(false);
});

test("setMapLanguage leaves non-symbol layers untouched", () => {
  // A line layer is not a label layer; the relabel only ever rewrites symbol
  // text-fields, so a non-symbol layer is never inspected.
  fake.layers.set("water-line", {
    id: "water-line",
    layout: { "line-cap": "round" },
    type: "line",
  });

  client.setMapLanguage("es");

  expect(fake.layoutProps.has("water-line")).toBe(false);
});

test("setMapLanguage is a no-op before a language is set", () => {
  seedBaseStyleSymbols(fake);

  // applyMapLanguage writes nothing until a language has been chosen, so an
  // untouched client leaves the style's own labels in place.
  expect(fake.layoutProps.size).toBe(0);
});

test("setMapLanguage holds the relabel until the style can take it", () => {
  fake.styleLoaded = false;

  client.setMapLanguage("ja");

  // Nothing is relabeled synchronously; the relabel waits for a style that will keep it.
  expect(fake.layoutProps.size).toBe(0);
  expect(fake.styleDataHandlers.size).toBe(1);

  seedBaseStyleSymbols(fake);
  fake.styleLoaded = true;
  fake.emitIdle();

  expect(fake.layoutProps.get("place-label")).toEqual({ "text-field": coalesceFor("ja") });
});

test("setMapLanguage is re-asserted after a base-terrain switch relabels the new style's symbols", () => {
  seedBaseStyleSymbols(fake);
  client.setMapLanguage("it");
  expect(fake.layoutProps.get("place-label")).toEqual({ "text-field": coalesceFor("it") });

  // setStyle wipes the symbol layers and loads the new style's own labels. Clear
  // the recorded layout after the switch so the assertion proves the re-assert
  // ran on the fresh layers, then seed the new style's symbols before style.load
  // fires (modeling the fetched vector style bringing its labels).
  client.setBaseTerrain(baseTerrain());
  fake.layoutProps.clear();
  seedBaseStyleSymbols(fake);
  fake.styleLoaded = true;
  fake.emitStyleLoad();

  expect(fake.layoutProps.get("place-label")).toEqual({ "text-field": coalesceFor("it") });
  expect(fake.layoutProps.get("poi-label")).toEqual({ "text-field": coalesceFor("it") });
});

test("the missing-sprite resolver is installed at construction", () => {
  // The client installs the on-demand marker sprite resolver the moment it is built, so a
  // missing waypoint/POI glyph rasterizes the first time the renderer asks for it.
  //
  // A resolver rather than a `styleimagemissing` listener: from MapLibre 6 on that event is
  // notify-only and reports a sprite that is STILL missing after the resolver declined, so a
  // listener that called `addImage` there would register the image one frame too late to
  // answer the request that fired it.
  expect(fake.missingImageResolver).not.toBeNull();
});

test("the right-click and viewport listeners keep firing after a base-map switch", async () => {
  // A terrain switch swaps the style but leaves the map's listeners attached, so
  // a viewport readout and a right-click handler subscribed before the switch
  // must still fire afterwards with no re-subscribe.
  const moves: number[] = [];
  const rightClicks: Array<[number, number]> = [];
  client.onViewportChange((viewport) => moves.push(viewport.zoom));
  client.onContextMenu((event) => rightClicks.push(event.lngLat));

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();

  fake.zoom = 14;
  fake.emitMove();
  fake.emitContextMenu({
    lngLat: { lat: 45.85, lng: 6.88 },
    point: { x: 10, y: 20 },
    preventDefault: vi.fn(),
  });
  // A right-click is reported once its dispatch is over.
  await Promise.resolve();

  expect(moves).toEqual([14]);
  expect(rightClicks).toEqual([[6.88, 45.85]]);
});

test("the missing-sprite resolver survives a base-map switch", () => {
  // The resolver is map-level, so a terrain switch must not drop it: a glyph still missing
  // on the new style rasterizes just as it did on the old. `setStyle` replaces the style,
  // and the resolver is held on the map above it.
  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();

  expect(fake.missingImageResolver).not.toBeNull();
});

test("dispose clears the missing-sprite resolver and detaches the live subscriptions", () => {
  const moves: number[] = [];
  client.onViewportChange((viewport) => moves.push(viewport.zoom));

  client.dispose();

  // Everything map-level the client owns is released: the sprite resolver (overwritten
  // with null, because a slot on the map has no `off()` to call) and the viewport
  // subscription the caller never unsubscribed. Nothing is left to leak.
  expect(fake.missingImageResolver).toBeNull();
  expect(fake.moveHandlers.size).toBe(0);

  fake.emitMove();
  expect(moves).toEqual([]);
});

test("an explicit unsubscribe detaches the viewport listener before dispose", () => {
  const moves: number[] = [];
  const unsubscribe = client.onViewportChange((viewport) => moves.push(viewport.zoom));

  unsubscribe();
  fake.emitMove();

  // The unsubscribe removed the listener immediately; dispose then has nothing
  // left to detach for it.
  expect(moves).toEqual([]);
  expect(fake.moveHandlers.size).toBe(0);

  expect(() => client.dispose()).not.toThrow();
});

test("applyCursor writes the requested cursor to the canvas when nothing is locked", () => {
  client.applyCursor("pointer");

  expect(fake.canvas.style.cursor).toBe("pointer");
});

test("lockCursor pins the cursor and sets the data-cursor-lock attribute on the container", () => {
  // The editor pins a custom edit cursor (here a url() crosshair) for the length
  // of a gesture; the primitive takes whatever string it is given.
  client.lockCursor("url(/cross.svg) 12 12, crosshair");

  expect(fake.canvas.style.cursor).toBe("url(/cross.svg) 12 12, crosshair");
  // The container carries the lock value so CSS can target [data-cursor-lock].
  expect(fake.container.dataset.cursorLock).toBe("url(/cross.svg) 12 12, crosshair");
});

test("a locked cursor survives a layer mouseleave clearing the cursor", () => {
  // A layer hover handler sets "pointer" on enter and clears it on leave; both go
  // through applyCursor. While an edit holds the lock, the leave-clear must not
  // wipe the pinned cursor: the whole reason the lock exists.
  client.lockCursor("crosshair");
  client.applyCursor("pointer");
  client.applyCursor("");

  expect(fake.canvas.style.cursor).toBe("crosshair");
  expect(fake.container.dataset.cursorLock).toBe("crosshair");
});

test("a locked cursor is re-asserted when the pointer re-enters the canvas", () => {
  // The renderer clears the canvas cursor on mouseout, so without the re-assert
  // the lock would visually drop the moment the pointer crossed the canvas edge
  // and came back. The mouseout listener restores it.
  client.lockCursor("crosshair");
  // Model the renderer wiping the canvas cursor as the pointer leaves.
  fake.canvas.style.cursor = "";
  fake.emitMouseOut();

  expect(fake.canvas.style.cursor).toBe("crosshair");
});

test("unlockCursor restores the last base cursor the hover asked for", () => {
  // The pointer is over a clickable feature (base "pointer") when the edit ends;
  // releasing the lock should land on that hover state, not the edit cursor and
  // not a blank cursor.
  client.lockCursor("crosshair");
  client.applyCursor("pointer");

  client.unlockCursor();

  expect(fake.canvas.style.cursor).toBe("pointer");
  // The data attribute is dropped so CSS no longer treats the map as locked.
  expect(fake.container.dataset.cursorLock).toBeUndefined();
});

test("after unlock applyCursor writes through to the canvas again", () => {
  client.lockCursor("crosshair");
  client.unlockCursor();

  client.applyCursor("grab");

  // The lock released, so the next hover write lands directly.
  expect(fake.canvas.style.cursor).toBe("grab");
});

test("a second lockCursor overrides the first and the re-assert listener is not stacked", () => {
  client.lockCursor("crosshair");
  client.lockCursor("copy");

  expect(fake.canvas.style.cursor).toBe("copy");
  expect(fake.container.dataset.cursorLock).toBe("copy");
  // Re-locking without an intervening unlock reuses the one mouseout listener
  // rather than registering a second that would leak.
  expect(fake.mouseOutHandlers.size).toBe(1);
});

test("unlockCursor is a no-op when nothing is locked", () => {
  fake.canvas.style.cursor = "pointer";

  client.unlockCursor();

  // No lock was held, so the cursor is left exactly as the hover set it.
  expect(fake.canvas.style.cursor).toBe("pointer");
  expect(fake.mouseOutHandlers.size).toBe(0);
});

test("unlockCursor detaches the mouseout re-assert listener", () => {
  client.lockCursor("crosshair");
  expect(fake.mouseOutHandlers.size).toBe(1);

  client.unlockCursor();

  // The lock's listener comes off the instant the lock releases, not only on
  // dispose: a re-entry after unlock re-pins nothing.
  expect(fake.mouseOutHandlers.size).toBe(0);
});

test("dispose detaches a still-held cursor lock listener", () => {
  // An edit still in progress when the map tears down (a StrictMode unmount)
  // leaves the lock's mouseout listener attached; dispose must sweep it.
  client.lockCursor("crosshair");

  client.dispose();

  expect(fake.mouseOutHandlers.size).toBe(0);
});

test("the cursor lock survives a StrictMode-style mount, unmount, and remount cleanly", () => {
  // StrictMode mounts, unmounts, and remounts a component without re-running the
  // map construction; modeling it as dispose-then-new-client over the same fake
  // proves a lock from the first life does not leak listeners into the next and
  // the second life locks cleanly.
  client.lockCursor("crosshair");
  client.dispose();
  expect(fake.mouseOutHandlers.size).toBe(0);

  const remounted = new MapLibreClient(createMountayaMapDouble(asMap(fake)));
  remounted.lockCursor("copy");

  expect(fake.canvas.style.cursor).toBe("copy");
  // Exactly one re-assert listener across the remount: the disposed life left
  // none behind.
  expect(fake.mouseOutHandlers.size).toBe(1);

  remounted.dispose();
  expect(fake.mouseOutHandlers.size).toBe(0);
});

test("sampleTerrainElevation returns the terrain readout under the point", () => {
  // sampleTerrainElevation is the bare-elevation readout the camera clearance pass
  // samples; it reads straight through MapLibre's queryTerrainElevation.
  (
    fake as unknown as { queryTerrainElevation: (lngLat: [number, number]) => number | null }
  ).queryTerrainElevation = () => 2_400;

  expect(client.sampleTerrainElevation([6.88, 45.85])).toBe(2_400);
});

test("sampleTerrainElevation returns null when terrain is not loaded under the point", () => {
  (
    fake as unknown as { queryTerrainElevation: (lngLat: [number, number]) => number | null }
  ).queryTerrainElevation = () => null;

  expect(client.sampleTerrainElevation([6.88, 45.85])).toBeNull();
});

test("sampleOverlayAt reads flat ground as a slope of 0 and leaves the aspect out", () => {
  Object.assign(fake, { queryTerrainElevation: (): number => 2_400.4 });

  // Flat ground falls in no direction. An aspect of 0 would read as a north-facing slope, so
  // the readout carries no aspect at all.
  expect(client.sampleOverlayAt([6.88, 45.85])).toEqual({ elevation: 2_400, slope: 0 });
});

test("sampleOverlayAt rounds the elevation, the slope and the aspect of sloping ground", () => {
  // The ground rises to the north, so it falls to the south: a bearing of 180.
  Object.assign(fake, {
    queryTerrainElevation: ([, latitude]: [number, number]): number =>
      2_400 + (latitude - 45.85) * 50_000,
  });

  const readout = client.sampleOverlayAt([6.88, 45.85]);

  expect(readout).toEqual({ aspect: 180, elevation: 2_400, slope: expect.any(Number) });
  expect(Number.isInteger(readout?.slope)).toBe(true);
  expect(readout?.slope).toBeGreaterThan(0);
});

test("sampleOverlayAt answers a slope that falls a hair west of north as a bearing of 0, inside the range the sample states", () => {
  // The ground falls to the north and a third of a degree to the west of it: a bearing of
  // 359.7, which rounds to a whole turn. A turn is north, and north is written 0.
  const latitude = 45.85;
  const westOfNorth = Math.tan(0.3 * DEGREES_TO_RADIANS);
  const eastwardRise = 50_000 * westOfNorth * Math.cos(latitude * DEGREES_TO_RADIANS);
  Object.assign(fake, {
    queryTerrainElevation: ([lng, lat]: [number, number]): number =>
      2_400 - (lat - latitude) * 50_000 + (lng - 6.88) * eastwardRise,
  });

  const readout = client.sampleOverlayAt([6.88, latitude]);

  expect(readout?.aspect).toBe(0);
});

test("sampleOverlayAt answers null where no terrain is loaded under the point", () => {
  Object.assign(fake, { queryTerrainElevation: (): null => null });

  expect(client.sampleOverlayAt([6.88, 45.85])).toBeNull();
});

test("prewarmTerrain fits generously-padded bounds and awaits the render", async () => {
  // The eye and its sightline samples sit well outside the route, so prewarmTerrain
  // pads the route bounds by their span on each side before fitting, then waits for
  // the DEM tiles to settle. The map is already idle here, so the wait resolves at
  // once and the assertion is on the padded fit.
  fake.loadedState = true;
  const fitBounds = vi.fn();
  (fake as unknown as { fitBounds: typeof fitBounds }).fitBounds = fitBounds;

  await client.prewarmTerrain([6.0, 45.0, 6.1, 45.1]);

  // Span is 0.1 in both axes (above the degree floor), so each side is padded by
  // 0.1: [west - 0.1, south - 0.1, east + 0.1, north + 0.1].
  expect(fitBounds).toHaveBeenCalledTimes(1);
  const padded = fitBounds.mock.calls[0]?.[0] as [number, number, number, number];
  expect(padded[0]).toBeCloseTo(5.9, 6);
  expect(padded[1]).toBeCloseTo(44.9, 6);
  expect(padded[2]).toBeCloseTo(6.2, 6);
  expect(padded[3]).toBeCloseTo(45.2, 6);
});

describe("prewarmTerrain over a box the padding takes past what the renderer frames", () => {
  /** The box the warm handed the renderer, with the fit replaced by a spy. */
  const warmed = async (
    bounds: [number, number, number, number],
  ): Promise<[number, number, number, number] | undefined> => {
    fake.loadedState = true;
    const fitBounds = vi.fn();
    Object.assign(fake, { fitBounds });

    await expect(client.prewarmTerrain(bounds)).resolves.toBeUndefined();

    return fitBounds.mock.calls[0]?.[0] as [number, number, number, number] | undefined;
  };

  test("a route that ends near a pole is framed inside the latitudes the renderer takes", async () => {
    // The Alps to the North Cape: 26 degrees of latitude, so the padded north is 97. The
    // renderer throws for a latitude past 90, and the warm is best-effort: it resolves.
    const padded = await warmed([8, 45, 26, 71]);

    expect(padded?.[3]).toBe(WEB_MERCATOR_MAX_LAT);
    expect(padded?.[1]).toBeCloseTo(19, 9);
    expect(padded?.[0]).toBeCloseTo(-10, 9);
    expect(padded?.[2]).toBeCloseTo(44, 9);
  });

  test("a box across the antimeridian is padded by its width across the line", async () => {
    // A box across the line runs past 180, the form the renderer frames across it.
    const padded = await warmed([170, -18, 182, -16]);

    expect(padded).toEqual([158, -20, 194, -14]);
  });

  test("a box written from its east corner is ordered before it is padded", async () => {
    // West above east is a box drawn from the other corner, as every reader of a box here
    // takes it: 348 degrees wide, so its padding covers the turn and the whole world is framed.
    const padded = await warmed([170, -18, -178, -16]);

    expect(padded).toEqual([-180, -20, 180, -14]);
  });

  test.each([
    [[Number.NaN, 45, 26, 71]],
    [[8, Number.NaN, 26, 71]],
    // An edge at an infinity pads to a finite box, the whole world or one held at the latitude
    // limit, so the stated box is what is read.
    [[Number.POSITIVE_INFINITY, 45, 26, 71]],
    [[8, 45, 26, Number.POSITIVE_INFINITY]],
    [[Number.NEGATIVE_INFINITY, 45, 26, 71]],
    [[8, Number.NEGATIVE_INFINITY, 26, 71]],
  ] as const)(
    "a box with an edge at no finite coordinate frames nothing, and the warm resolves",
    async (bounds) => {
      expect(await warmed([...bounds])).toBeUndefined();
    },
  );
});

describe("fitBounds", () => {
  /** The camera the contract's fit computes for the box on the map, in the window it holds. */
  const framed = (
    box: [number, number, number, number],
    fit: {
      maxZoom?: number;
      padding?: number | { bottom: number; left: number; right: number; top: number };
    } = {},
  ) =>
    cameraForBounds(box, {
      ...fit,
      canvas: unlaidCanvas,
      window: { max: fake.getMaxZoom(), min: fake.getMinZoom() },
    });

  test("flies to the bare box when neither padding nor maxZoom is given", () => {
    client.fitBounds([6, 45, 7, 46]);

    expect(fake.flyToCalls).toEqual([framed([6, 45, 7, 46])]);
  });

  test("frames with a numeric padding", () => {
    client.fitBounds([6, 45, 7, 46], 50);

    expect(fake.flyToCalls).toEqual([framed([6, 45, 7, 46], { padding: 50 })]);
  });

  test("frames with a per-edge padding, the centre moved by the difference of opposite edges", () => {
    // The embed reserves a larger bottom inset for the docked profile, so the box sits above it.
    const padding = { bottom: 160, left: 48, right: 48, top: 24 };
    client.fitBounds([6, 45, 7, 46], padding);

    const camera = framed([6, 45, 7, 46], { padding });
    expect(fake.flyToCalls).toEqual([camera]);
    expect(camera?.center[1]).toBeLessThan(framed([6, 45, 7, 46])?.center[1] ?? 0);
  });

  test("holds a short route under a maxZoom ceiling", () => {
    // A maxZoom caps how far a short route may zoom, so the fit frames with context instead
    // of jumping to street level.
    client.fitBounds([6.864, 45.828, 6.866, 45.8295], undefined, 15);

    expect(fake.flyToCalls).toEqual([
      { ...framed([6.864, 45.828, 6.866, 45.8295], { maxZoom: 15 }), zoom: 15 },
    ]);
  });

  test("frames with both the padding and the maxZoom when given together", () => {
    const padding = { bottom: 200, left: 64, right: 64, top: 64 };
    client.fitBounds([6, 45, 7, 46], padding, 15);

    expect(fake.flyToCalls).toEqual([framed([6, 45, 7, 46], { maxZoom: 15, padding })]);
  });

  test("lands an uneven padding under the window's ceiling where the contract's fit lands it", () => {
    // MapLibre's own fit measures the padding's shift at the zoom under the fit's ceiling alone,
    // past the window's here, and its flight keeps that centre as it stops at the window's.
    fake.maxZoom = 15;
    const padding = { bottom: 120, left: 20, right: 80, top: 20 };
    client.fitBounds([6.864, 45.828, 6.866, 45.8295], padding, 20);

    const camera = framed([6.864, 45.828, 6.866, 45.8295], { maxZoom: 20, padding });
    expect(fake.flyToCalls).toEqual([camera]);
    expect(camera?.zoom).toBe(15);
  });

  test("lands with no flight where the caller asks for none, and flies otherwise", () => {
    // The embed's cold-load framing under its cover: the first painted frame is the route.
    client.fitBounds([6, 45, 7, 46], 24, 15, false);
    client.fitBounds([6, 45, 7, 46], 24, 15, true);

    const camera = framed([6, 45, 7, 46], { maxZoom: 15, padding: 24 });
    expect(fake.flyToCalls).toEqual([{ ...camera, animate: false }, camera]);
  });

  test("moves nothing for a padding that leaves the canvas no room", () => {
    client.fitBounds([6, 45, 7, 46], { bottom: 0, left: 200, right: 200, top: 0 });

    expect(fake.flyToCalls).toEqual([]);
  });

  test.each([
    ["a longitude", [6, 45, Number.NaN, 46]],
    ["a latitude", [6, Number.NaN, 7, 46]],
    ["every edge, of a box of six numbers", [6, 45, 0, 7, 46, 900]],
  ] as [string, number[]][])(
    "moves nothing, and answers no camera, for a box where %s is no number",
    (_name, box) => {
      client.fitBounds(box as [number, number, number, number]);

      expect(fake.flyToCalls).toEqual([]);
      expect(client.cameraForBounds(box as [number, number, number, number])).toBeNull();
    },
  );
});

test("prewarmTerrain resolves once the DEM tiles settle on the next idle", async () => {
  // Tiles are still streaming, so the warm waits for the idle the renderer fires
  // when the DEM has loaded: the gate the clearance sampling depends on.
  fake.loadedState = false;
  (fake as unknown as { fitBounds: () => void }).fitBounds = () => {};

  let resolved = false;
  const pending = client.prewarmTerrain([6.0, 45.0, 6.1, 45.1]).then(() => {
    resolved = true;
  });

  expect(resolved).toBe(false);

  fake.emitIdle();
  await pending;

  expect(resolved).toBe(true);
});

test("waitForRender resolves immediately when the map is already idle", async () => {
  // The map has finished rendering, so the read does not wait for an idle that
  // may not fire again until the next interaction.
  fake.loadedState = true;

  await expect(client.waitForRender()).resolves.toBeUndefined();
  // It resolved synchronously off loaded(): no idle listener was left attached.
  expect(fake.idleHandlers.size).toBe(0);
});

test("waitForRender resolves on the next idle when the map is still rendering", async () => {
  // Tiles are still streaming, so the resolve waits for the idle the renderer
  // fires once every requested tile is painted.
  fake.loadedState = false;

  let resolved = false;
  const pending = client.waitForRender().then(() => {
    resolved = true;
  });

  // An idle listener is queued and nothing has resolved yet.
  expect(fake.idleHandlers.size).toBe(1);
  expect(resolved).toBe(false);

  fake.emitIdle();
  await pending;

  expect(resolved).toBe(true);
});

test("waitForRender unsubscribes its idle listener once it resolves so it never leaks", async () => {
  fake.loadedState = false;
  const pending = client.waitForRender();

  fake.emitIdle();
  await pending;

  // The listener is one-shot: it detaches itself on the resolving idle, so a
  // later idle finds nothing registered and the listener never accumulates.
  expect(fake.idleHandlers.size).toBe(0);
});

test("a pending waitForRender is swept AND settled on dispose", async () => {
  // The view never reached idle (a StrictMode unmount mid-render). Two things have to
  // happen, and the second is the one a sweep is easy to write without: the tracked idle
  // listener detaches rather than staying attached to the map, and the promise SETTLES rather
  // than leaving its awaiter parked for the life of the page with nothing left that could ever
  // resolve it.
  fake.loadedState = false;
  const pending = client.waitForRender();
  expect(fake.idleHandlers.size).toBe(1);

  client.dispose();

  expect(fake.idleHandlers.size).toBe(0);
  await expect(pending).resolves.toBeUndefined();
});

test("a waitForRender held behind a style reload settles on dispose", async () => {
  // The worse half of the same case. Work deferred to a style.load is DROPPED on dispose
  // (correct for a callback that would otherwise add layers to a dying map), so a readiness
  // wait queued there would have nothing to settle it at all. It resolves instead.
  fake.styleLoaded = true;
  fake.loadedState = true;
  client.setBaseTerrain(baseTerrain());

  fake.loadedState = false;
  const pending = client.waitForRender();

  client.dispose();

  await expect(pending).resolves.toBeUndefined();
});

test("waitForRender resolves after an overlay queued behind earlier writes has its sources on the map", async () => {
  // Every slot write rides one tail, so the overlay enabled last is drawn last. A caller that
  // enables it and then samples what it painted waits here in between, and a wait that read
  // the map before the write's turn came would find it idle and hand back nothing to sample.
  client.addTileSources([zonesSource()]);
  client.addEnrichmentOverlay(asOverlay("slope", [overlaySource("slope-src", "slope-cells")]));
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));

  await client.waitForRender();

  expect(fake.sources.has("weather-src")).toBe(true);
  expect(fake.layers.has("weather-cells")).toBe(true);
});

test("waitForRender waits for the render of what a queued write drew, not only for the write", async () => {
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  // The write lands on a map that then has tiles to fetch.
  fake.loadedState = false;

  let resolved = false;
  const pending = client.waitForRender().then(() => {
    resolved = true;
  });

  await settle();
  await Promise.resolve();
  await Promise.resolve();

  // The source is on the map and its tiles are not painted, so the wait goes on to the idle
  // the renderer fires once they are.
  expect(fake.sources.has("weather-src")).toBe(true);
  expect(resolved).toBe(false);

  fake.emitIdle();
  await pending;

  expect(resolved).toBe(true);
});

test("a waitForRender held behind a slot write that cannot land settles on dispose", async () => {
  // A mount waits for a style that can take it. On a map that is torn down first, nothing
  // would end that wait, and the caller asked whether the map is done drawing: it is.
  fake.styleLoaded = false;
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));

  const pending = client.waitForRender();
  client.dispose();

  await expect(pending).resolves.toBeUndefined();
});

test("a wait behind a queued slot write subscribes to no promise the client holds for its lifetime", async () => {
  // A promise the client holds until it is disposed keeps every reaction put on it until then,
  // so a wait that subscribed to one would leave its closure behind on every call. The
  // client's own fields are read by enumeration: whichever of them is a promise is watched.
  const held: Array<[field: string, subscribe: { mock: { calls: unknown[] } }]> = [];
  for (const [field, value] of Object.entries(client)) {
    if (value instanceof Promise) {
      held.push([field, vi.spyOn(value, "then")]);
    }
  }

  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await Promise.all([client.waitForRender(), client.waitForRender(), client.waitForRender()]);

  expect(fake.sources.has("weather-src")).toBe(true);
  expect(held.flatMap(([field, subscribe]) => subscribe.mock.calls.map(() => field))).toEqual([]);
});

test("a waitForRender asked of a disposed client behind a write that cannot land resolves", async () => {
  fake.styleLoaded = false;
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  client.dispose();

  await expect(client.waitForRender()).resolves.toBeUndefined();
});

test("each waitForRender held behind one slot write that cannot land settles on dispose", async () => {
  fake.styleLoaded = false;
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));

  const pending = [client.waitForRender(), client.waitForRender()];
  client.dispose();

  await expect(Promise.all(pending)).resolves.toEqual([undefined, undefined]);
});

test("waitForRender re-reads loaded() after a style swap rather than trusting idle", async () => {
  // The drain race. The deferred queue runs synchronously inside the style.load handler,
  // where map.loaded() is still false, so the wait arms an idle listener for a style that
  // may have nothing left to fetch and may therefore never emit one. Nothing here fires
  // idle: only the re-read can resolve this, and without it the test times out rather than
  // failing an assertion, which is exactly how the real hang presented.
  fake.styleLoaded = true;
  fake.loadedState = true;
  client.setBaseTerrain(baseTerrain());

  fake.loadedState = false;
  const pending = client.waitForRender();

  fake.emitStyleLoad();
  fake.loadedState = true;

  await expect(pending).resolves.toBeUndefined();
});

test("waitForRender defers across a style reload until the new style loads", async () => {
  // A base-map switch is in flight: isStyleLoaded() still reports the OLD style
  // as loaded, so the resolve must wait for the new style's load before reading
  // idleness: otherwise it would resolve against the layers being torn down.
  fake.styleLoaded = true;
  fake.loadedState = true;
  client.setBaseTerrain(baseTerrain());

  let resolved = false;
  const pending = client.waitForRender().then(() => {
    resolved = true;
  });

  // setStyle left the style unloaded, so afterStyleLoad has not run the idleness
  // check yet: no resolve and no idle listener.
  expect(resolved).toBe(false);
  expect(fake.idleHandlers.size).toBe(0);

  // The new style loads and is already idle, so firing the queued style.load
  // resolves the read on the replayed layers.
  fake.styleLoaded = true;
  fake.loadedState = true;
  fake.emitStyleLoad();
  await pending;

  expect(resolved).toBe(true);
});

test("waitForRender waits on idle when a source is mid-load, not on a style.load that never refires", async () => {
  // Adding a source drops isStyleLoaded() to false while the source processes,
  // even though no base-map switch is in flight. waitForRender must wait on the
  // next idle in this state, NOT defer to style.load, which fired once on the
  // initial load and never refires for a source add, so deferring there would
  // hang the resolve forever (the wait-for-tiles read would never settle after
  // the overlay tiles it requested were added).
  fake.styleLoaded = false;
  fake.loadedState = false;

  let resolved = false;
  const pending = client.waitForRender().then(() => {
    resolved = true;
  });

  // No setStyle ran, so there is no queued style.load for the resolve to (wrongly)
  // park on; instead an idle listener is attached and nothing has resolved yet.
  expect(fake.pendingStyleLoad).toBeNull();
  expect(fake.idleHandlers.size).toBe(1);
  expect(resolved).toBe(false);

  // The source finishes and the renderer fires idle, resolving the read.
  fake.loadedState = true;
  fake.emitIdle();
  await pending;

  expect(resolved).toBe(true);
});

/**
 * clickAt clicks the map at a container pixel and waits out the dispatch, which is when a
 * feature click is reported.
 */
const clickAt = async (x = 0, y = 0): Promise<void> => {
  fake.emitClick(gesture({ lat: y, lng: x }, { x, y }));
  await Promise.resolve();
};

test("onFeatureClick emits the topmost feature's id, source-layer and properties as a neutral hit", async () => {
  const hits: Array<{
    id: string | number | null;
    properties: Record<string, unknown>;
    sourceLayer?: string | undefined;
  }> = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit));

  // Two features under the click, topmost first; the seam reports only the
  // topmost. A nested-object property is dropped so every value is a primitive.
  fake.queryFeatures = [
    rendered("lines", { kind: "segment", length_m: 4200, nested: { x: 1 } }, "segment-1"),
    rendered("lines", { kind: "segment" }, "segment-2"),
  ];
  await clickAt(320, 240);

  expect(hits).toEqual([
    { id: "segment-1", properties: { kind: "segment", length_m: 4200 }, sourceLayer: "lines" },
  ]);
  expect(fake.lastQueryPoint).toEqual({ x: 320, y: 240 });
});

test("onFeatureClick with `accepts` reports the topmost feature it accepts, through one it refuses", async () => {
  const hits: unknown[] = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit.properties.itinerary_id), {
    accepts: (hit) => hit.properties.itinerary_id === "open",
  });

  // Another itinerary's line is drawn over the open one's on the same layer: the click reaches
  // the open one under it, as if the other were not there.
  fake.queryFeatures = [
    rendered("lines", { itinerary_id: "other" }),
    rendered("lines", { itinerary_id: "open" }),
  ];
  await clickAt();
  // A click on refused features alone reports nothing.
  fake.queryFeatures = [rendered("lines", { itinerary_id: "other" })];
  await clickAt();

  expect(hits).toEqual(["open"]);
});

test("onFeatureClick reports a null id when the feature carries none", async () => {
  const hits: Array<{ id: string | number | null }> = [];
  hoverLayers("points");
  client.onFeatureClick(["points"], (hit) => hits.push({ id: hit.id }));

  fake.queryFeatures = [rendered("points", { kind: "waypoint" })];
  await clickAt();

  expect(hits).toEqual([{ id: null }]);
});

test("onFeatureClick reports how many clicks in a row the click closes, and no count it was not given", async () => {
  const counts: Array<number | undefined> = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => counts.push(hit.clickCount));
  fake.queryFeatures = [rendered("lines", { segment_id: "seg-1" })];

  // A double-click is two clicks, the second counting two.
  for (const detail of [1, 2]) {
    fake.emitClick({ ...gesture({ lat: 0, lng: 0 }, { x: 0, y: 0 }), originalEvent: { detail } });
    await Promise.resolve();
  }
  // A click a keyboard or a script made counts none, and a renderer event with no browser event
  // behind it says nothing either.
  fake.emitClick({ ...gesture({ lat: 0, lng: 0 }, { x: 0, y: 0 }), originalEvent: { detail: 0 } });
  await Promise.resolve();
  await clickAt();

  expect(counts).toEqual([1, 2, undefined, undefined]);
});

test("onFeatureClick ignores a click that hit no feature on its layers", async () => {
  const hits: unknown[] = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit));

  fake.queryFeatures = [];
  await clickAt();

  expect(hits).toEqual([]);
});

test("onFeatureClick scopes its hit-test to the given layer ids", async () => {
  const hits: Array<string | number | null> = [];
  hoverLayers("lines", "points");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit.id));

  // A click on a layer the caller did not subscribe to is not asked about, so it does not fire.
  fake.queryFeatures = [rendered("points", {}, "wp-1")];
  await clickAt();

  expect(fake.lastQueryLayers).toEqual(["lines"]);
  expect(hits).toEqual([]);

  // A click on the subscribed layer does reach the handler.
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  await clickAt();

  expect(hits).toEqual(["seg-1"]);
});

test("one click over a feature on each subscribed layer calls back once, with the topmost feature", async () => {
  const hits: Array<string | number | null> = [];
  hoverLayers("casing", "lines", "points");
  client.onFeatureClick(["casing", "lines", "points"], (hit) => hits.push(hit.id));

  // A waypoint that sits on its route: the click finds the point, the line under it and the
  // line's casing, topmost first. The caller asked which feature was clicked, and it is one.
  fake.queryFeatures = [
    rendered("points", {}, "wp-1"),
    rendered("lines", {}, "seg-1"),
    rendered("casing", {}, "seg-1"),
  ];
  const asked = fake.queryCalls;
  await clickAt();

  expect(hits).toEqual(["wp-1"]);
  // One hit-test across the layers, where a listener scoped to each layer costs one apiece and
  // answers once apiece.
  expect(fake.queryCalls - asked).toBe(1);
  expect(fake.layerHandlers.size).toBe(0);
});

test("a feature-click layer the style does not hold is left out of the hit-test", async () => {
  const hits: Array<string | number | null> = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines", "points"], (hit) => hits.push(hit.id));
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];

  // The renderer refuses a query that names a layer it does not hold, and a base-map switch
  // wipes every layer for a beat.
  await clickAt();

  expect(fake.lastQueryLayers).toEqual(["lines"]);
  expect(hits).toEqual(["seg-1"]);

  // With no subscribed layer live there is nothing to ask.
  fake.removeLayer("lines");
  const asked = fake.queryCalls;
  await clickAt();

  expect(fake.queryCalls).toBe(asked);
  expect(hits).toEqual(["seg-1"]);
});

test("onFeatureClick leaves a click to the listener that took it, attached before or after", async () => {
  const hits: Array<string | number | null> = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit.id));
  // An edit engine attaches its click grammar when its edit begins, which is after a host
  // subscribed here, and takes a click it turns into a vertex of its line.
  fake.on("click", (event: FakeMouseEvent) => {
    if (event.point.x === 2) {
      event.preventDefault();
    }
  });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];

  await clickAt(2, 0);

  expect(hits).toEqual([]);

  await clickAt(3, 0);

  expect(hits).toEqual(["seg-1"]);
});

test.each(["split", "start"] as const)(
  "a click a %s point pick captures is taken, so it reaches no feature-click subscriber",
  async (target) => {
    const hits: Array<string | number | null> = [];
    const picks: [number, number][] = [];
    hoverLayers("lines");
    // The host subscribed to the line before the pick was armed, as the studio's selection
    // does: the pick's click listener is attached after it.
    client.onFeatureClick(["lines"], (hit) => hits.push(hit.id));
    client.onPointPickChange(({ lngLat }) => picks.push(lngLat));
    fake.queryFeatures = [rendered("lines", {}, "seg-1")];

    client.beginPointPick({ target });
    await clickAt(2, 1);

    // The click is the pick's: aimed at the line because the cut goes there, it neither selects
    // the segment nor opens it for editing.
    expect(picks).toEqual([[2, 1]]);
    expect(hits).toEqual([]);

    // Once the pick ends, the line answers a click again.
    client.endPointPick();
    await clickAt(3, 1);

    expect(picks).toEqual([[2, 1]]);
    expect(hits).toEqual(["seg-1"]);
  },
);

test("onMapClick leaves the click untaken, so a feature-click subscriber still hears it", async () => {
  const hits: Array<string | number | null> = [];
  const clicks: [number, number][] = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit.id));
  client.onMapClick((lngLat) => clicks.push(lngLat));
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];

  await clickAt(2, 1);

  expect(clicks).toEqual([[2, 1]]);
  expect(hits).toEqual(["seg-1"]);
});

test("a feature-click unsubscribe detaches its listener, and a click still being dispatched reaches nobody", async () => {
  const hits: Array<string | number | null> = [];
  hoverLayers("lines", "points");
  const unsubscribe = client.onFeatureClick(["lines", "points"], (hit) => hits.push(hit.id));
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];

  // One map-level listener, however many layers the subscription reads.
  expect(fake.clickHandlers.size).toBe(1);

  fake.emitClick(gesture({ lat: 0, lng: 0 }, { x: 0, y: 0 }));
  unsubscribe();
  await Promise.resolve();

  expect(fake.clickHandlers.size).toBe(0);
  expect(hits).toEqual([]);

  await clickAt();

  expect(hits).toEqual([]);
});

test("an empty layer-id list registers no feature-click listener and its unsubscribe is a no-op", () => {
  const unsubscribe = client.onFeatureClick([], () => {});

  expect(fake.clickHandlers.size).toBe(0);
  expect(fake.layerHandlers.size).toBe(0);
  expect(() => unsubscribe()).not.toThrow();
});

test("the feature-click listener survives a base-map switch", async () => {
  const hits: Array<string | number | null> = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => hits.push(hit.id));

  // A base-map switch replaces the style but the event engine re-attaches
  // nothing: the listener keeps firing on the new style, the persistence
  // contract the itinerary selection relies on.
  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = false;
  fake.emitStyleLoad();

  hoverLayers("lines");
  fake.queryFeatures = [rendered("lines", {}, "seg-after-switch")];
  await clickAt();

  expect(hits).toEqual(["seg-after-switch"]);
});

/**
 * The hit-tests one animation frame of pointer moves may cost the hover seam, however many
 * layers are hovered and however many moves the frame holds.
 */
const HIT_TESTS_PER_FRAME = 1;

/**
 * captureFrames stubs the animation-frame globals so a test decides when a frame runs: `run`
 * fires every callback scheduled so far, and `pending` counts the ones still waiting.
 */
const captureFrames = (): { pending: () => number; run: () => void } => {
  const callbacks = new Map<number, FrameRequestCallback>();
  let lastHandle = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    lastHandle += 1;
    callbacks.set(lastHandle, callback);

    return lastHandle;
  });
  vi.stubGlobal("cancelAnimationFrame", (handle: number): void => {
    callbacks.delete(handle);
  });

  return {
    pending: () => callbacks.size,
    run: () => {
      // Snapshotted, so a callback that schedules the next frame waits for the next run.
      const due = [...callbacks.values()];
      callbacks.clear();
      for (const callback of due) {
        callback(0);
      }
    },
  };
};

/** hoverLayers puts bare layers in the fake style, so a hover hit-test finds them live. */
const hoverLayers = (...layerIds: string[]): void => {
  for (const id of layerIds) {
    fake.addLayer({ id });
  }
};

/** rendered is one feature a hit-test answers, on the layer that drew it. */
const rendered = (
  layerId: string,
  properties: Record<string, unknown>,
  id?: string | number,
): FakeFeature => ({ id, layer: { id: layerId }, properties, sourceLayer: layerId });

/** The layer-scoped enter, move and leave listeners the map holds, across every layer. */
const layerScopedHoverListeners = (): number => {
  let count = 0;
  for (const [key, handlers] of fake.layerHandlers) {
    if (/^(?:mouseenter|mousemove|mouseleave)#/.test(key)) {
      count += handlers.size;
    }
  }

  return count;
};

test("dispose detaches the feature-click and feature-hover listeners", async () => {
  const frames = captureFrames();
  const clicks: unknown[] = [];
  const enters: unknown[] = [];
  hoverLayers("lines");
  client.onFeatureClick(["lines"], (hit) => clicks.push(hit));
  client.onFeatureHover(["lines"], { onEnter: (hit) => enters.push(hit), onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", { segment_id: "seg-1" })];
  // A move whose hit-test is still waiting on its frame when the client goes.
  fake.emitMouseMove();

  client.dispose();

  // Every listener came off and the waiting hit-test went with them, so nothing fires after
  // dispose: not the click, not the frame already scheduled, not a later move.
  expect(fake.clickHandlers.size).toBe(0);
  expect(fake.mouseMoveHandlers.size).toBe(0);
  expect(fake.mouseOutHandlers.size).toBe(0);
  expect(frames.pending()).toBe(0);

  await clickAt();
  fake.emitMouseMove();
  frames.run();
  expect(clicks).toEqual([]);
  expect(enters).toEqual([]);
  expect(fake.queryCalls).toBe(0);
});

test("dispose cancels the sprite warm pass the client scheduled, so it never reads a map the client let go of", async () => {
  vi.useFakeTimers();
  try {
    /** Builds a client over a map of its own and answers that map's sprite registry reads. */
    const mounted = (): { client: MapLibreClient; hasImage: ReturnType<typeof vi.spyOn> } => {
      const local = new FakeMap();
      const hasImage = vi.spyOn(local, "hasImage");

      return { client: new MapLibreClient(createMountayaMapDouble(asMap(local))), hasImage };
    };

    // The control: left alone, the pass runs on its own turn and reads the registry.
    const kept = mounted();
    await vi.runAllTimersAsync();
    expect(kept.hasImage).toHaveBeenCalled();
    kept.client.dispose();

    // The pass is put off so the map's first paint is not kept waiting, and a client mounted
    // and unmounted inside one task goes before that turn comes.
    const gone = mounted();
    gone.client.dispose();
    await vi.runAllTimersAsync();

    expect(gone.hasImage).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("dispose takes off the map what the client's commands put there, and its listener off the canvas", async () => {
  // A host that keeps its map past the client, to hand it to the next one.
  const leaveListeners = new Set<() => void>();
  Object.assign(fake.canvas, {
    addEventListener: (_type: string, listener: () => void) => leaveListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => leaveListeners.delete(listener),
  });
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.setItineraryPreview({
    lines: [
      {
        color: "#1c7ed6",
        coordinates: [
          [6, 45],
          [6.1, 45.1],
        ],
        dashed: false,
      },
    ],
    waypoints: [],
  });
  client.setStreetviewCorridor(
    [
      [
        [6, 45],
        [6.1, 45.1],
      ],
    ],
    50,
  );
  client.onPointerLeave(() => {});
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  mockDraw?.emitInteractiveChange(editVias);

  expect(fake.sources.has("itinerary-preview-source")).toBe(true);
  expect(fake.sources.has("itinerary-direction-source")).toBe(true);
  expect(fake.sources.has("sv-corridor")).toBe(true);
  expect(leaveListeners.size).toBe(1);

  client.dispose();

  expect(fake.sources.has("itinerary-preview-source")).toBe(false);
  expect(fake.sources.has("itinerary-direction-source")).toBe(false);
  expect(fake.sources.has("sv-corridor")).toBe(false);
  expect(fake.layers.has("sv-corridor-layer")).toBe(false);
  expect(leaveListeners.size).toBe(0);
  // The segment that was under edit is drawn as every other segment again: no ghost opacity
  // and no dash left on the tile layers of a map the next client inherits.
  for (const layerId of [ITINERARY_LINE_LAYER, ITINERARY_LINE_LAYER_DASHED]) {
    expect(JSON.stringify(fake.paintProps.get(layerId)?.["line-opacity"])).not.toContain("seg-1");
    expect(fake.paintProps.get(layerId)?.["line-dasharray"]).toBeUndefined();
  }
});

test("a feature-hover subscription made after dispose attaches nothing", () => {
  client.dispose();

  // The event engine sweeps its listeners once, at dispose, so one attached afterwards would
  // sit on the map with nothing left to take it off.
  const unsubscribe = client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });

  expect(fake.mouseMoveHandlers.size).toBe(0);
  expect(fake.mouseOutHandlers.size).toBe(0);
  expect(() => unsubscribe()).not.toThrow();
});

test("a dispose-and-remount leaves exactly one feature-click listener, never a duplicate", () => {
  // A mount → unmount → mount must not stack two listeners on the map: the
  // first life's dispose detaches its listener, and the remount adds exactly one.
  client.onFeatureClick(["lines"], () => {});
  expect(fake.clickHandlers.size).toBe(1);

  client.dispose();
  expect(fake.clickHandlers.size).toBe(0);

  const remounted = new MapLibreClient(createMountayaMapDouble(asMap(fake)));
  remounted.onFeatureClick(["lines"], () => {});

  expect(fake.clickHandlers.size).toBe(1);

  remounted.dispose();
  expect(fake.clickHandlers.size).toBe(0);
});

test("ten pointer moves in one animation frame over five hover layers cost one hit-test and no layer-scoped listener", () => {
  const frames = captureFrames();
  // The subscriptions the studio makes, over the layers it hovers: the route's line layers,
  // its waypoint layer, and the zone fill and outline.
  hoverLayers("lines", "lines-dashed", "points", "zones-fill", "zones-line");
  const segments: unknown[] = [];
  const waypoints: unknown[] = [];
  client.onFeatureHover(["lines", "lines-dashed"], {
    onEnter: (hit) => segments.push(hit.properties.segment_id),
    onLeave: () => {},
  });
  client.onFeatureHover(["points"], {
    onEnter: (hit) => waypoints.push(hit.properties.waypoint_id),
    onLeave: () => {},
  });
  client.onFeatureHover(["zones-fill", "zones-line"], { onEnter: () => {}, onLeave: () => {} });

  // MapLibre hit-tests a layer-scoped listener on every mousemove, so each one is a query per
  // move. The seam holds none, and reads the pointer from one map-level listener instead.
  expect(layerScopedHoverListeners()).toBe(0);
  expect(fake.mouseMoveHandlers.size).toBe(1);

  fake.queryFeatures = [
    rendered("points", { waypoint_id: "wp-1" }),
    rendered("lines", { segment_id: "seg-1" }),
  ];
  for (let move = 0; move < 10; move += 1) {
    fake.emitMouseMove({ x: 100 + move, y: 80 });
  }

  // Nothing is asked of the renderer until the frame, and the ten moves share one.
  expect(fake.queryCalls).toBe(0);
  expect(frames.pending()).toBe(1);

  frames.run();

  expect(fake.queryCalls).toBeGreaterThan(0);
  expect(fake.queryCalls).not.toBeGreaterThan(HIT_TESTS_PER_FRAME);
  // It is taken where the pointer ended, the last move of the burst: a hit-test at an earlier
  // position would report a feature the pointer has already crossed.
  expect(fake.lastQueryPoint).toEqual({ x: 109, y: 80 });
  // The one query covers every subscription's layers, and each subscription still hears the
  // topmost feature on its own.
  expect(fake.lastQueryLayers).toEqual([
    "lines",
    "lines-dashed",
    "points",
    "zones-fill",
    "zones-line",
  ]);
  expect(segments).toEqual(["seg-1"]);
  expect(waypoints).toEqual(["wp-1"]);
});

test("onFeatureHover sets the pointer cursor and reports the feature on enter", () => {
  const frames = captureFrames();
  const enters: Array<string | number | null> = [];
  hoverLayers("lines");
  client.onFeatureHover(["lines"], { onEnter: (hit) => enters.push(hit.id), onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];

  fake.emitMouseMove();
  frames.run();

  expect(fake.canvas.style.cursor).toBe("pointer");
  expect(enters).toEqual(["seg-1"]);
});

test("onFeatureHover with `accepts` sets no cursor and reports nothing over a feature it refuses", () => {
  const frames = captureFrames();
  const events: string[] = [];
  hoverLayers("lines");
  client.onFeatureHover(
    ["lines"],
    {
      onEnter: (hit) => events.push(`enter:${String(hit.properties.itinerary_id)}`),
      onLeave: () => events.push("leave"),
    },
    { accepts: (hit) => hit.properties.itinerary_id === "open" },
  );

  // Over another itinerary's line: no pointer, which would promise a click that does nothing.
  fake.queryFeatures = [rendered("lines", { itinerary_id: "other" })];
  fake.emitMouseMove();
  frames.run();
  expect(fake.canvas.style.cursor).toBe("");

  // Onto the open one's line: the pointer and the enter.
  fake.queryFeatures = [
    rendered("lines", { itinerary_id: "other" }),
    rendered("lines", { itinerary_id: "open" }),
  ];
  fake.emitMouseMove();
  frames.run();
  expect(fake.canvas.style.cursor).toBe("pointer");

  // Back onto the other alone: a leave, and the cursor cleared.
  fake.queryFeatures = [rendered("lines", { itinerary_id: "other" })];
  fake.emitMouseMove();
  frames.run();
  expect(fake.canvas.style.cursor).toBe("");
  expect(events).toEqual(["enter:open", "leave"]);
});

test("onFeatureHover clears the cursor and reports the leave when the pointer moves off", () => {
  const frames = captureFrames();
  let leaves = 0;
  hoverLayers("lines");
  client.onFeatureHover(["lines"], {
    onEnter: () => {},
    onLeave: () => {
      leaves += 1;
    },
  });

  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  fake.queryFeatures = [];
  fake.emitMouseMove();
  frames.run();

  expect(fake.canvas.style.cursor).toBe("");
  expect(leaves).toBe(1);

  // A pointer still off every feature has nothing left to leave.
  fake.emitMouseMove();
  frames.run();
  expect(leaves).toBe(1);
});

test("onFeatureHover reports the leave when the pointer leaves the canvas", () => {
  const frames = captureFrames();
  let leaves = 0;
  const enters: unknown[] = [];
  hoverLayers("lines");
  client.onFeatureHover(["lines"], {
    onEnter: (hit) => enters.push(hit.id),
    onLeave: () => {
      leaves += 1;
    },
  });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();

  // A last move whose hit-test is still waiting when the pointer goes: it would answer for a
  // position the pointer no longer holds, so it is dropped with the leave.
  fake.emitMouseMove();
  fake.emitMouseOut();

  expect(leaves).toBe(1);
  expect(fake.canvas.style.cursor).toBe("");
  expect(frames.pending()).toBe(0);

  frames.run();
  expect(enters).toEqual(["seg-1"]);
});

test("onFeatureHover follows the pointer from one feature onto the next on the same layer", () => {
  // The seam reports a feature, not a layer: sliding along a route from one segment onto the
  // next never leaves the layer, and the consumer still has to hear the second segment.
  const frames = captureFrames();
  const events: string[] = [];
  hoverLayers("lines");
  client.onFeatureHover(["lines"], {
    onEnter: (hit) => events.push(`enter:${String(hit.properties.segment_id)}`),
    onLeave: () => events.push("leave"),
  });

  fake.queryFeatures = [rendered("lines", { segment_id: "seg-1" })];
  fake.emitMouseMove();
  frames.run();
  fake.queryFeatures = [rendered("lines", { segment_id: "seg-2" })];
  fake.emitMouseMove();
  frames.run();

  expect(events).toEqual(["enter:seg-1", "enter:seg-2"]);
});

test("each feature-hover subscription hears the topmost feature on its own layers", () => {
  const frames = captureFrames();
  const lines: unknown[] = [];
  const points: unknown[] = [];
  hoverLayers("lines", "points");
  client.onFeatureHover(["lines"], { onEnter: (hit) => lines.push(hit.id), onLeave: () => {} });
  client.onFeatureHover(["points"], { onEnter: (hit) => points.push(hit.id), onLeave: () => {} });

  // Topmost first, as the renderer lists them: a marker standing on its own leg, over a
  // second leg beneath the first.
  fake.queryFeatures = [
    rendered("points", {}, "wp-1"),
    rendered("lines", {}, "seg-top"),
    rendered("lines", {}, "seg-under"),
  ];
  fake.emitMouseMove();
  frames.run();

  expect(lines).toEqual(["seg-top"]);
  expect(points).toEqual(["wp-1"]);
});

test("a feature-hover leave is reported before the enter the same frame brings", () => {
  // Two subscriptions sharing one "what is hovered" slot clear it on a leave and fill it on
  // an enter. Sliding off a marker onto the leg beneath it is both at once, and a leave told
  // last would empty the slot the enter had just filled.
  const frames = captureFrames();
  const events: string[] = [];
  hoverLayers("lines", "points");
  client.onFeatureHover(["lines"], {
    onEnter: () => events.push("line:enter"),
    onLeave: () => events.push("line:leave"),
  });
  client.onFeatureHover(["points"], {
    onEnter: () => events.push("point:enter"),
    onLeave: () => events.push("point:leave"),
  });

  fake.queryFeatures = [rendered("points", {}, "wp-1")];
  fake.emitMouseMove();
  frames.run();
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();

  expect(events).toEqual(["point:enter", "point:leave", "line:enter"]);
  // One subscription left and the other entered, so the pointer cursor never dropped.
  expect(fake.canvas.style.cursor).toBe("pointer");
});

test("a hover layer the style does not hold is left out of the hit-test", () => {
  // A base-map switch wipes every layer for a beat, and the renderer refuses a query that
  // names a layer it does not hold.
  const frames = captureFrames();
  let leaves = 0;
  hoverLayers("lines");
  client.onFeatureHover(["lines", "lines-dashed"], {
    onEnter: () => {},
    onLeave: () => {
      leaves += 1;
    },
  });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();

  expect(fake.lastQueryLayers).toEqual(["lines"]);

  // With none of its layers in the style there is nothing to ask, and the subscription reads
  // as left.
  fake.layers.clear();
  fake.emitMouseMove();
  frames.run();

  expect(fake.queryCalls).toBe(1);
  expect(leaves).toBe(1);
  expect(fake.canvas.style.cursor).toBe("");
});

test("the feature-hover listeners survive a base-map switch", () => {
  const frames = captureFrames();
  const enters: unknown[] = [];
  hoverLayers("lines");
  client.onFeatureHover(["lines"], { onEnter: (hit) => enters.push(hit.id), onLeave: () => {} });

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = false;
  fake.emitStyleLoad();

  // The switch replaced the style and left the map-level listeners attached, so a layer the
  // new style draws under the same id is hovered without a second subscription.
  hoverLayers("lines");
  fake.queryFeatures = [rendered("lines", {}, "seg-after-switch")];
  fake.emitMouseMove();
  frames.run();

  expect(enters).toEqual(["seg-after-switch"]);
});

test("a feature-hover unsubscribe ends one subscription, and the last one detaches the listeners", () => {
  const frames = captureFrames();
  const lines: unknown[] = [];
  const points: unknown[] = [];
  hoverLayers("lines", "points");
  const unsubscribeLines = client.onFeatureHover(["lines"], {
    onEnter: (hit) => lines.push(hit.id),
    onLeave: () => {},
  });
  const unsubscribePoints = client.onFeatureHover(["points"], {
    onEnter: (hit) => points.push(hit.id),
    onLeave: () => {},
  });
  fake.queryFeatures = [rendered("points", {}, "wp-1"), rendered("lines", {}, "seg-1")];

  unsubscribeLines();
  fake.emitMouseMove();
  frames.run();

  // The remaining subscription still hears its layer, through the same one listener.
  expect(lines).toEqual([]);
  expect(points).toEqual(["wp-1"]);
  expect(fake.lastQueryLayers).toEqual(["points"]);
  expect(fake.mouseMoveHandlers.size).toBe(1);

  // A move waiting on its frame when the last subscription goes is dropped with it: the one
  // frame left waiting is the seam's own teardown, and it asks the renderer nothing.
  fake.emitMouseMove();
  const asked = fake.queryCalls;
  unsubscribePoints();

  expect(frames.pending()).toBe(1);

  frames.run();

  expect(fake.queryCalls).toBe(asked);
  expect(fake.mouseMoveHandlers.size).toBe(0);
  expect(fake.mouseOutHandlers.size).toBe(0);
  expect(frames.pending()).toBe(0);
  // A second call finds nothing left to end.
  expect(() => unsubscribePoints()).not.toThrow();
});

test("a feature-hover handler that ends another subscription silences it for the same hit-test", () => {
  // A handler may tear its neighbours down (an edit arming on the hover it was just told
  // about), and a subscription ended mid-report hears nothing more from that report.
  const frames = captureFrames();
  const points: string[] = [];
  hoverLayers("lines", "points");
  client.onFeatureHover(["lines"], {
    onEnter: () => unsubscribePoints(),
    onLeave: () => unsubscribePoints(),
  });
  const unsubscribePoints = client.onFeatureHover(["points"], {
    onEnter: () => points.push("enter"),
    onLeave: () => points.push("leave"),
  });

  fake.queryFeatures = [rendered("points", {}, "wp-1"), rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();

  expect(points).toEqual([]);
});

test("a feature-hover leave that ends another subscription silences that one's leave for the same hit-test", () => {
  // The leave half of the rule above: both subscriptions have a feature, the pointer moves off
  // both, and the first one's leave ends the second before its own leave is told.
  const frames = captureFrames();
  const points: string[] = [];
  hoverLayers("lines", "points");
  client.onFeatureHover(["lines"], {
    onEnter: () => {},
    onLeave: () => unsubscribePoints(),
  });
  const unsubscribePoints = client.onFeatureHover(["points"], {
    onEnter: () => points.push("enter"),
    onLeave: () => points.push("leave"),
  });

  fake.queryFeatures = [rendered("points", {}, "wp-1"), rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  expect(points).toEqual(["enter"]);

  fake.queryFeatures = [];
  fake.emitMouseMove();
  frames.run();

  expect(points).toEqual(["enter"]);
});

test("an empty feature-hover layer list registers nothing and its unsubscribe is a no-op", () => {
  const unsubscribe = client.onFeatureHover([], { onEnter: () => {}, onLeave: () => {} });

  expect(fake.mouseMoveHandlers.size).toBe(0);
  expect(fake.mouseOutHandlers.size).toBe(0);
  expect(() => unsubscribe()).not.toThrow();
});

test("a feature-hover enter does not wipe a held edit cursor lock", () => {
  // The hover sets "pointer" through applyCursor, which is a no-op-to-base while
  // an edit holds the lock, so hovering a segment mid-edit keeps the edit cursor.
  const frames = captureFrames();
  client.lockCursor("crosshair");
  hoverLayers("lines");
  client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];

  fake.emitMouseMove();
  frames.run();

  expect(fake.canvas.style.cursor).toBe("crosshair");
});

test("a pointer cursor left by an ended hover subscription clears on the next move off every feature", () => {
  // An edit arming mid-hover ends the subscriptions with the pointer cursor still asked for.
  // The next subscription's first hit-test over empty map puts the base cursor back, where a
  // leave reported only to a subscription that had seen the enter would leave it standing.
  const frames = captureFrames();
  hoverLayers("lines");
  const unsubscribe = client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  unsubscribe();
  expect(fake.canvas.style.cursor).toBe("pointer");

  let leaves = 0;
  client.onFeatureHover(["lines"], {
    onEnter: () => {},
    onLeave: () => {
      leaves += 1;
    },
  });
  fake.queryFeatures = [];
  fake.emitMouseMove();
  frames.run();

  expect(fake.canvas.style.cursor).toBe("");
  // The new subscription never entered, so it has no leave to hear.
  expect(leaves).toBe(0);
});

test("the pointer cursor is cleared a frame after the last hover subscription ends over a feature", () => {
  const frames = captureFrames();
  hoverLayers("lines");
  const unsubscribe = client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  expect(fake.canvas.style.cursor).toBe("pointer");

  unsubscribe();
  frames.run();

  // Nothing is subscribed, so nothing would ever hit-test again and put the base cursor back:
  // the seam does it as it leaves, with its two listeners and the position it held.
  expect(fake.canvas.style.cursor).toBe("");
  expect(fake.mouseMoveHandlers.size).toBe(0);
  expect(fake.mouseOutHandlers.size).toBe(0);
  expect(frames.pending()).toBe(0);
});

test("a client disposed while the hover seam's teardown waits on its frame leaves no frame behind", () => {
  const frames = captureFrames();
  hoverLayers("lines");
  const unsubscribe = client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  unsubscribe();
  expect(frames.pending()).toBe(1);

  client.dispose();

  expect(frames.pending()).toBe(0);
});

test("a subscription remade in the same task under a resting pointer keeps the pointer cursor and hears its enter", () => {
  const frames = captureFrames();
  hoverLayers("lines");
  const unsubscribe = client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();

  // Every write of the cursor from here on, so a flicker through the base cursor is seen.
  const writes: string[] = [];
  let cursor = fake.canvas.style.cursor;
  Object.defineProperty(fake.canvas.style, "cursor", {
    configurable: true,
    get: () => cursor,
    set: (value: string) => {
      writes.push(value);
      cursor = value;
    },
  });

  // A hook that remakes its subscription ends one and makes the next in one task, with the
  // pointer at rest over the feature and no move coming to ask about it again.
  unsubscribe();
  const enters: Array<string | number | null> = [];
  client.onFeatureHover(["lines"], { onEnter: (hit) => enters.push(hit.id), onLeave: () => {} });
  frames.run();

  expect(writes).not.toContain("");
  expect(fake.canvas.style.cursor).toBe("pointer");
  expect(enters).toEqual(["seg-1"]);
  expect(fake.mouseMoveHandlers.size).toBe(1);
});

test("a subscription made after the pointer left the canvas asks about no resting position", () => {
  const frames = captureFrames();
  hoverLayers("lines", "points");
  client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  fake.emitMouseOut();
  const asked = fake.queryCalls;

  client.onFeatureHover(["points"], { onEnter: () => {}, onLeave: () => {} });
  frames.run();

  // The pointer is over nothing the seam knows of, so there is nothing to hit-test.
  expect(fake.queryCalls).toBe(asked);
});

test("a subscription made after the seam was torn down asks about no resting position", () => {
  const frames = captureFrames();
  hoverLayers("lines", "points");
  const unsubscribe = client.onFeatureHover(["lines"], { onEnter: () => {}, onLeave: () => {} });
  fake.queryFeatures = [rendered("lines", {}, "seg-1")];
  fake.emitMouseMove();
  frames.run();
  unsubscribe();
  frames.run();
  const asked = fake.queryCalls;

  // The listeners are gone, so the seam cannot know where the pointer went meanwhile.
  const enters: unknown[] = [];
  client.onFeatureHover(["points", "lines"], {
    onEnter: (hit) => enters.push(hit.id),
    onLeave: () => {},
  });
  frames.run();

  expect(fake.queryCalls).toBe(asked);
  expect(enters).toEqual([]);
  expect(fake.canvas.style.cursor).toBe("");
});

const editVias: number[][] = [
  [0, 0],
  [10, 0],
  [10, 10],
];

// The ids of the two itinerary line layers from the manifest helper above; the
// edit styling paints the dual-render override onto both so the dashed read is
// consistent regardless of which line layer the manifest declares first.
const ITINERARY_LINE_LAYER = "itineraries/itineraries-src/lines";
const ITINERARY_LINE_LAYER_DASHED = "itineraries/itineraries-src/lines-dashed";
// The suffix of the layer the edited segment is drawn on, dashed, beside each line layer.
const EDIT_GHOST_SUFFIX = "__edit-ghost";
const ITINERARY_POINT_LAYER = "itineraries/itineraries-src/points";

test("a client disposed mid zone edit hands back the zone layers with no edit filter", async () => {
  client.addTileSources([zonesGeometrySource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();
  client.beginZoneEdit(zoneEditFor("zone-1"));
  expect(JSON.stringify(fake.filters.get(ZONE_FILL_LAYER))).toContain("zone-1");

  client.dispose();

  expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toBeNull();
  expect(fake.filters.get(ZONE_FILL_LAYER)).toEqual(["==", ["get", "level"], "danger"]);
});

test("a client disposed mid waypoint edit hands back the point layer with no edit filter", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();
  client.beginWaypointEdit({
    initialColor: "#1c7ed6",
    initialIcon: "map-pin",
    initialLngLat: null,
    mode: "poi-pick",
    waypointId: "wp-1",
  });
  expect(JSON.stringify(fake.filters.get(ITINERARY_POINT_LAYER))).toContain("wp-1");

  client.dispose();

  expect(JSON.stringify(fake.filters.get(ITINERARY_POINT_LAYER) ?? null)).not.toContain("wp-1");
});

test("beginSegmentEdit draws the edited segment dashed at 75% on a ghost layer, taken off on end", async () => {
  // The itinerary tile sources must exist for the edit paint to land on a live
  // layer; reuse the manifest helper and load the style so the layers land.
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // Every itinerary line layer leaves the edited segment out with a case keyed on segment_id,
  // and every other feature keeps the emphasis-derived value. The segment is drawn on a ghost
  // layer beside each line, dashed and at 0.75: the line's own dash is never written, since a
  // drawn line whose dash turns into a data expression throws from the renderer until its
  // tiles are parsed again.
  for (const layerId of [ITINERARY_LINE_LAYER, ITINERARY_LINE_LAYER_DASHED]) {
    expect(fake.paintProps.get(layerId)?.["line-opacity"]).toEqual([
      "case",
      ["==", ["get", "segment_id"], "seg-1"],
      0,
      1,
    ]);
    expect(fake.paintProps.get(layerId)?.["line-dasharray"]).toBeUndefined();
    expect(fake.layers.get(`${layerId}${EDIT_GHOST_SUFFIX}`)).toMatchObject({
      filter: ["==", ["get", "segment_id"], "seg-1"],
      paint: { "line-dasharray": [2, 2], "line-opacity": 0.75 },
      "source-layer": "itinerary_lines",
      type: "line",
    });
  }

  client.endSegmentEdit();

  // Ending the edit takes the ghosts off and resets the opacity to the emphasis-driven base:
  // here the default "none" emphasis paints full opacity (1).
  for (const layerId of [ITINERARY_LINE_LAYER, ITINERARY_LINE_LAYER_DASHED]) {
    expect(fake.layers.has(`${layerId}${EDIT_GHOST_SUFFIX}`)).toBe(false);
    expect(fake.paintProps.get(layerId)?.["line-dasharray"]).toBeUndefined();
    expect(fake.paintProps.get(layerId)?.["line-opacity"]).toBe(1);
  }
});

// The synthetic direction-indicator layer ids, keyed off the first itinerary line
// layer's id. The overview attaches the static chevron symbol layer alone; the flow
// suffix is held so a test can assert no flow layer is added for the tile overview.
const DIRECTION_FLOW_LAYER = `${ITINERARY_LINE_LAYER}__direction-flow`;
const DIRECTION_CHEVRON_LAYER = `${ITINERARY_LINE_LAYER}__direction-chevron`;

test("addTileSources attaches a static chevron layer per itinerary line at the waypoint zoom, with no flow", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // Each itinerary line layer gains a companion chevron symbol layer bound to the
  // itinerary_lines source-layer so it carries segment_id. The overview shows
  // direction through this static stamp alone: no animated flow line, so an idle map
  // induces no per-frame repaint.
  const chevron = fake.layers.get(DIRECTION_CHEVRON_LAYER) as
    | { maxzoom?: number; minzoom?: number; type: string }
    | undefined;
  expect(chevron?.type).toBe("symbol");
  expect(fake.layers.has(DIRECTION_FLOW_LAYER)).toBe(false);

  // The indicator inherits the waypoint (itinerary_points) zoom bounds so it appears
  // at the same zoom as the pins, not from the further-out line zoom.
  expect(chevron?.minzoom).toBe(0);
  expect(chevron?.maxzoom).toBe(22);
});

test("addTileSources registers no flow layer with the shared flow animator for the overview", async () => {
  // Spy on the animator's register: the overview indicator is the static chevron
  // alone, so it animates nothing: the per-frame flow exists only for the live
  // segment edit. The animator is the client-owned instance the overlay was
  // constructed with.
  const registerSpy = vi.spyOn(DirectionFlowAnimator.prototype, "register");

  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(registerSpy).not.toHaveBeenCalled();
});

test("setItineraryEmphasis dims the companion chevron with its line", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.setItineraryEmphasis({ id: "itin-7", mode: "itinerary" });

  // The chevron carries itinerary_id (it rides the line source-layer), so it dims
  // under the SAME line-keyed opacity case the base line uses, multiplied by its own
  // subtle base opacity: the arrows fade with their route yet keep their understated
  // weight rather than snapping to full opacity when focused.
  const lineCase = ["case", ["==", ["get", "itinerary_id"], "itin-7"], 1, 0.25];
  expect(fake.paintProps.get(DIRECTION_CHEVRON_LAYER)?.["icon-opacity"]).toEqual([
    "*",
    lineCase,
    DIRECTION_CHEVRON_OPACITY,
  ]);
});

test("setItineraryExclusions filters the companion chevron by segment_id", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.setItineraryExclusions({ segmentIds: ["seg-9"], waypointIds: [] });

  // The chevron drops the same excluded segments as its line; its base filter is
  // undefined, so the exclusion is the bare negated-in over segment_id.
  const filter = ["all", ["!", ["in", ["get", "segment_id"], ["literal", ["seg-9"]]]]];
  expect(fake.filters.get(DIRECTION_CHEVRON_LAYER)).toEqual(filter);
});

test("beginSegmentEdit hides the edited segment's tile chevron, restored on end", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // The edited segment's tile copy of the chevron is zeroed (a case keyed on
  // segment_id → 0 for seg-1) so the live edit overlay's indicator does not
  // double-render against it; every other segment keeps the emphasis opacity.
  const chevronJson = JSON.stringify(
    fake.paintProps.get(DIRECTION_CHEVRON_LAYER)?.["icon-opacity"],
  );
  expect(chevronJson).toContain("segment_id");
  expect(chevronJson).toContain("seg-1");

  client.endSegmentEdit();

  // The clear path re-folds the emphasis, restoring the chevron to its subtle base
  // opacity (the default "none" emphasis → line opacity 1 multiplied by its base) so
  // the route's direction render hands back to the tiles.
  expect(fake.paintProps.get(DIRECTION_CHEVRON_LAYER)?.["icon-opacity"]).toEqual([
    "*",
    1,
    DIRECTION_CHEVRON_OPACITY,
  ]);
});

test("an emphasis written during a segment edit keeps the edit styling on the edited segment", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  // The pointer crosses another row of the list while the edit is open, which is every
  // enter and every leave of a row.
  client.setItineraryEmphasis({ id: "seg-other", mode: "segment" });

  // The edited segment is still out of its line and drawn as the 75% ghost under the live
  // draft, and its tile chevrons are still hidden: the override is laid over the emphasis,
  // whichever came last.
  for (const layerId of [ITINERARY_LINE_LAYER, ITINERARY_LINE_LAYER_DASHED]) {
    const opacityJson = JSON.stringify(fake.paintProps.get(layerId)?.["line-opacity"]);
    expect(opacityJson).toContain('["==",["get","segment_id"],"seg-1"],0,');
    // And the emphasis is what every other segment reads.
    expect(opacityJson).toContain("seg-other");
    expect(fake.layers.has(`${layerId}${EDIT_GHOST_SUFFIX}`)).toBe(true);
  }

  const chevronJson = JSON.stringify(
    fake.paintProps.get(DIRECTION_CHEVRON_LAYER)?.["icon-opacity"],
  );
  expect(chevronJson).toContain('["==",["get","segment_id"],"seg-1"],0');
  expect(chevronJson).toContain("seg-other");

  client.endSegmentEdit();

  // Out of the edit, the emphasis stands alone.
  expect(JSON.stringify(fake.paintProps.get(ITINERARY_LINE_LAYER)?.["line-opacity"])).not.toContain(
    "seg-1",
  );
});

test("the emphasis and exclusion folds ask the style for no flow companion, which no itinerary line has", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();
  const getLayer = vi.spyOn(fake, "getLayer");

  // The tile view's direction indicator is the chevron layer alone, so a fold that looked for
  // a flow line beside it would ask the style, once per line layer per write, for a layer
  // nothing adds.
  client.setItineraryEmphasis({ id: "seg-1", mode: "segment" });
  client.setItineraryExclusions({ segmentIds: ["seg-2"], waypointIds: [] });

  const asked = getLayer.mock.calls.map(([id]) => String(id));
  expect(asked).toContain(DIRECTION_CHEVRON_LAYER);
  expect(asked.filter((id) => id.endsWith("__direction-flow"))).toEqual([]);
});

test("a segment edit's live draft stands up the edit-view direction overlay and animates it, cleared on end", () => {
  // The edit-view overlay (the live chevrons + flow that follow the drag) is the
  // fixed-id DirectionArrowLayer, distinct from the per-line tile companions above.
  const EDIT_FLOW_LAYER = "itinerary-direction-flow";
  const EDIT_CHEVRON_LAYER = "itinerary-direction-chevron";

  // Spy the animator so the register/unregister wiring is observable without reaching
  // into the loop, the same posture the tile-layer register test takes.
  const registerSpy = vi.spyOn(DirectionFlowAnimator.prototype, "register");
  const unregisterSpy = vi.spyOn(DirectionFlowAnimator.prototype, "unregister");

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // An interactive change emits a draft; the client's emitDraft sink feeds it to the
  // edit-view overlay, which stands up the flow + chevron layers following the live
  // line and registers the flow layer with the shared animator so it streams.
  mockDraw?.emitInteractiveChange([
    [0, 0],
    [11, 1],
    [10, 10],
  ]);

  expect(fake.layers.has(EDIT_FLOW_LAYER)).toBe(true);
  expect(fake.layers.has(EDIT_CHEVRON_LAYER)).toBe(true);
  expect(registerSpy.mock.calls.map((call) => call[0])).toContain(EDIT_FLOW_LAYER);

  // Ending the edit tears the live overlay down and unregisters its flow layer, so the
  // tile render (restored to its base opacity) is the route's only direction indicator.
  client.endSegmentEdit();

  expect(fake.layers.has(EDIT_FLOW_LAYER)).toBe(false);
  expect(fake.layers.has(EDIT_CHEVRON_LAYER)).toBe(false);
  expect(unregisterSpy.mock.calls.map((call) => call[0])).toContain(EDIT_FLOW_LAYER);
});

test("endSegmentEdit re-asserts emphasis, exclusions, and edit styling so the rest of the itinerary repaints immediately", async () => {
  // Itinerary layers must exist so the apply* methods actually walk a paint
  // target: without them the calls would short-circuit and the assertion
  // would prove nothing.
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // Spy on the three private paint-applying methods. They live on the
  // OverlayRenderer (the tile-overlay + itinerary render surface the client
  // delegates to) and are class-private on its prototype; the test reads them
  // through a cast so the strict typing is honoured at the call site of vi.spyOn.
  // endSegmentEdit fans them out via the renderer's reapplyItineraryPaint
  // (emphasis then exclusions) and setEditedSegment(null) (the styling step).
  const proto = OverlayRenderer.prototype as unknown as Record<string, () => void>;
  const emphasisSpy = vi.spyOn(proto, "applyItineraryEmphasis");
  const exclusionsSpy = vi.spyOn(proto, "applyItineraryExclusions");
  const stylingSpy = vi.spyOn(proto, "applyEditStyling");

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // Clear the calls beginSegmentEdit already produced: the contract under
  // test is what endSegmentEdit fans out, not the entry hook.
  emphasisSpy.mockClear();
  exclusionsSpy.mockClear();
  stylingSpy.mockClear();

  client.endSegmentEdit();

  // Every apply method (emphasis, exclusions, edit styling) runs on teardown, so the in-edit
  // emphasis/exclusion state cannot suppress the other itinerary features until the next style
  // reload (a pan or a zoom). An editStyling-only teardown would leave the other segments and
  // waypoints invisible after Esc. Emphasis runs at least once explicitly here; applyEditStyling
  // folds emphasis into the per-layer paint again as the edit clears, so a second call lands as
  // part of the styling step: the canonical addTileSources sequence accepts the same redundancy.
  expect(emphasisSpy).toHaveBeenCalled();
  expect(exclusionsSpy).toHaveBeenCalledTimes(1);
  expect(stylingSpy).toHaveBeenCalledTimes(1);

  // Order matches the addTileSources canonical sequence: emphasis seeds the
  // opacity base, exclusions filter visibility, then edit styling lays its
  // per-feature paint override on top so the contract reads identically here
  // and at every other re-apply site.
  const emphasisOrder = emphasisSpy.mock.invocationCallOrder[0] ?? 0;
  const exclusionsOrder = exclusionsSpy.mock.invocationCallOrder[0] ?? 0;
  const stylingOrder = stylingSpy.mock.invocationCallOrder[0] ?? 0;
  expect(emphasisOrder).toBeLessThan(exclusionsOrder);
  expect(exclusionsOrder).toBeLessThan(stylingOrder);
});

test("beginSegmentEdit stacks its edit opacity on top of the active itinerary emphasis", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // Focus a different segment first: the line layers paint a case expression
  // that keeps seg-other at full opacity and dims everything else. The edit
  // override must layer on top of that base, not replace it.
  client.setItineraryEmphasis({ id: "seg-other", mode: "segment" });
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  const opacityJson = JSON.stringify(fake.paintProps.get(ITINERARY_LINE_LAYER)?.["line-opacity"]);
  // Outer case: the edited seg-1 leaves the line for its ghost.
  expect(opacityJson).toContain('["==",["get","segment_id"],"seg-1"],0,');
  // Inner case (the emphasis-derived base): focus on seg-other dims the rest.
  expect(opacityJson).toContain("seg-other");
  expect(opacityJson).toContain("0.25");

  client.endSegmentEdit();

  // The emphasis case survives the edit's teardown: only the per-feature edit
  // override is unwound.
  const afterJson = JSON.stringify(fake.paintProps.get(ITINERARY_LINE_LAYER)?.["line-opacity"]);
  expect(afterJson).toContain("seg-other");
  expect(afterJson).not.toContain("seg-1");
  expect(fake.layers.has(`${ITINERARY_LINE_LAYER}${EDIT_GHOST_SUFFIX}`)).toBe(false);
});

test("beginSegmentEdit leaves point layers untouched: segment edits key off segment_id only", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // Points carry no segment_id, so the edit styling skips them and they keep
  // their emphasis-driven paint (here full opacity under "none", with no
  // dasharray since points are not lines).
  expect(fake.paintProps.get(ITINERARY_POINT_LAYER)?.["line-dasharray"]).toBeUndefined();
});

test("the organization segment color composes with the edit styling", async () => {
  // Disjoint properties again (the tint owns line-color, the edit styling owns
  // line-opacity and the ghost) so an edit begun over a tint keeps both, and the
  // ghost is drawn in the tint.
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.setItinerarySegmentColor("#ff6b00");

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  const paint = fake.paintProps.get(ITINERARY_LINE_LAYER);
  expect(paint?.["line-color"]).toBe("#ff6b00");
  expect(JSON.stringify(paint?.["line-opacity"])).toContain("seg-1");
  expect(fake.layers.get(`${ITINERARY_LINE_LAYER}${EDIT_GHOST_SUFFIX}`)).toMatchObject({
    paint: { "line-color": "#ff6b00", "line-dasharray": [2, 2] },
  });
});

test("a base-map switch stops the live edit engine before the swap and re-registers it after", async () => {
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  const draw = mockDraw;
  expect(draw?.registered).toBe(true);

  // Read AT the swap rather than after it, because WHEN the detach runs is the half that
  // cannot be recovered. The adapter's `unregister()` removes five layers and three
  // sources unguarded: on the outgoing style every one of them is still there and the
  // removal is silent, while after the swap `removeLayer` on a missing layer fires an
  // ErrorEvent that reaches any consumer who wired onError and `removeSource` throws.
  let registeredAtSwap: boolean | null = null;
  const swapStyle = fake.setStyle.bind(fake);
  vi.spyOn(fake, "setStyle").mockImplementation((style, options) => {
    registeredAtSwap = draw?.registered ?? null;
    swapStyle(style, options);
  });

  switchBaseTerrainDespiteEditLock(baseTerrain());

  expect(registeredAtSwap).toBe(false);
  // And still stopped while the incoming style loads: the replay is held on afterStyleLoad
  // so it lands on the style that survives rather than the one being torn down.
  expect(draw?.registered).toBe(false);

  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // The replay's `start()` reached the adapter, which it does ONLY from a stopped
  // instance. Without the detach above, `TerraDraw.start()` returns on its own `_enabled`
  // flag and the replay re-adds no source and no layer, then re-seeds the feature into a
  // scene that is not there.
  expect(draw?.registered).toBe(true);
});

test("a base-map switch the edit lock refuses detaches nothing", () => {
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  const draw = mockDraw;

  // The ordinary path: an edit holds the terrain lock and setBaseTerrain returns before it
  // touches anything. A detach that ran ahead of that guard would take the edit's scene
  // off a style nobody is replacing, with no swap and no replay to put it back.
  client.setBaseTerrain(baseTerrain());

  expect(draw?.registered).toBe(true);
  expect(draw?.stopped).toBe(false);
});

test("a base-map switch MapLibre refuses outright leaves the edit's scene on the map", async () => {
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  const draw = mockDraw;

  // MapLibre rejects a style document it cannot parse SYNCHRONOUSLY, before it fires
  // anything at all. The engines are detached by then, so the question is whether anything
  // puts the scene back: detaching for a swap that never happens would drop the edit
  // permanently rather than merely failing to replay it.
  vi.spyOn(fake, "setStyle").mockImplementationOnce(() => {
    throw new Error("the style document is not valid");
  });

  switchBaseTerrainDespiteEditLock(baseTerrain());

  // Restored, and by the ordinary replay rather than by a second code path: the throw
  // unwinds through `cancelStyleReload`, which ends the reload (lowering the hold and
  // draining the queue) so every `afterStyleLoad` the rest of setBaseTerrain registers
  // runs immediately, against the style that is still installed. The asynchronous failure
  // path reaches the same place through the event engine's error-then-idle pair.
  expect(draw?.registered).toBe(true);

  // And the refusal still reaches the application, on the map's own error stream.
  await settle();
  expect(fake.firedEvents).toHaveLength(1);
  expect(fake.firedEvents[0]).toMatchObject({ type: "error" });
});

test("beginSegmentEdit's edit styling survives a tile-source replay after a base-map switch", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // A segment edit holds the terrain lock, so a normal setBaseTerrain is refused;
  // switchBaseTerrainDespiteEditLock drives the otherwise-unreachable mid-edit restyle
  // race the re-assert exists to survive. setStyle wipes the itinerary layers and
  // replays them with the manifest's own paint; the re-assert must bring the dashed
  // de-emphasis back once the replayed layers land. Clear the recorded paint after the
  // switch so the assertion proves the re-assert ran, not a leftover from before it.
  switchBaseTerrainDespiteEditLock(baseTerrain());
  fake.paintProps.clear();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const opacityJson = JSON.stringify(fake.paintProps.get(ITINERARY_LINE_LAYER)?.["line-opacity"]);
  expect(opacityJson).toContain('["==",["get","segment_id"],"seg-1"],0,');
  // The style swap took every layer off, so a ghost standing is one the re-assert drew again.
  expect(fake.layers.get(`${ITINERARY_LINE_LAYER}${EDIT_GHOST_SUFFIX}`)).toMatchObject({
    paint: { "line-dasharray": [2, 2], "line-opacity": 0.75 },
  });
});

test("a segment edit leaves drag-pan enabled so a drag over empty map pans", () => {
  // The edit lock holds only the base-map-switch block; each engine owns pan,
  // disabling it only while dragging its own handle and leaving it on over empty
  // map. So the begin/end cycle never flips the map-level drag-pan flag.
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  expect(fake.dragPanEnabled).toBe(true);

  client.endSegmentEdit();

  expect(fake.dragPanEnabled).toBe(true);
});

test("a segment edit holds a base-map switch asked for meanwhile, and ending the edit applies it", () => {
  const setStyle = vi.spyOn(fake, "setStyle");
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // The one lock the segment family holds is the base-map-switch block: a switch asked for
  // mid-edit swaps no style, since the swap would wipe the feature being edited. Drag-pan is
  // untouched: each engine owns pan, so a drag over empty map still pans while editing.
  expect(fake.dragPanEnabled).toBe(true);
  client.setBaseTerrain(terrainWithDem());
  expect(setStyle).not.toHaveBeenCalled();
  expect(fake.terrain).toBeNull();

  // Ending the edit applies the switch it held, so the map and the terrain the caller chose
  // agree again with no second call, and leaves drag-pan as it found it.
  client.endSegmentEdit();
  expect(fake.dragPanEnabled).toBe(true);
  expect(setStyle).toHaveBeenCalledTimes(1);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  expect(fake.terrain).not.toBeNull();
});

test("a waypoint edit holds a base-map switch asked for meanwhile, and ending the edit applies it", () => {
  // poi-pick builds the engine without the DOM pointer cursor (the FakeMap omits
  // getCanvasContainer, which the engine treats as "no visible cursor"), so the
  // lock behavior is exercised without a real canvas: the same terrain lock the
  // point engine raises.
  const setStyle = vi.spyOn(fake, "setStyle");
  client.beginWaypointEdit({
    initialColor: "#1c7ed6",
    initialIcon: "map-pin",
    initialLngLat: null,
    mode: "poi-pick",
    waypointId: "wp-1",
  });

  client.setBaseTerrain(terrainWithDem());
  expect(setStyle).not.toHaveBeenCalled();
  // Drag-pan is NOT touched by a waypoint edit: the user roams the map to find a
  // fresh POI or drop spot, so panning stays enabled throughout.
  expect(fake.dragPanEnabled).toBe(true);

  client.endWaypointEdit();
  expect(fake.dragPanEnabled).toBe(true);
  expect(setStyle).toHaveBeenCalledTimes(1);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  expect(fake.terrain).not.toBeNull();
});

describe("a base-map switch asked for while an edit holds the map", () => {
  const winter: BaseTerrainConfig = { styleUrl: "https://tiles.test/styles/winter.json" };
  const satellite: BaseTerrainConfig = { styleUrl: "https://tiles.test/styles/satellite.json" };

  /** The style of every swap the map was asked for, in order. */
  const swaps = (): unknown[] => vi.mocked(fake.setStyle).mock.calls.map(([style]) => style);

  beforeEach(() => {
    vi.spyOn(fake, "setStyle");
  });

  test.each([
    [
      "a zone edit",
      (): void => client.beginZoneEdit(zoneEditFor("zone-1")),
      (): void => client.endZoneEdit(),
    ],
    [
      "a boundary edit",
      (): void => client.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" }),
      (): void => client.endBoundaryEdit(),
    ],
    [
      "a point pick",
      (): void => client.beginPointPick({ target: "start" }),
      (): void => client.endPointPick(),
    ],
  ])("%s holds the switch, and its end applies it", (_family, begin, end) => {
    begin();
    client.setBaseTerrain(winter);

    expect(swaps()).toEqual([]);

    end();

    expect(swaps()).toEqual([winter.styleUrl]);
  });

  test("the last switch asked for is the one applied, once", () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    client.setBaseTerrain(winter);
    client.setBaseTerrain(satellite);
    client.endZoneEdit();

    expect(swaps()).toEqual([satellite.styleUrl]);

    // Nothing is left held: the next edit ends on the map as it stands.
    client.beginZoneEdit(zoneEditFor("zone-2"));
    client.endZoneEdit();

    expect(swaps()).toEqual([satellite.styleUrl]);
  });

  /** One edit family: how an edit of it begins, how one is re-armed on another target, and its end. */
  type EditFamily = [
    family: string,
    begin: (on: MapLibreClient) => void,
    rearm: (on: MapLibreClient) => void,
    end: (on: MapLibreClient) => void,
  ];

  const segmentEdit = (featureId: string): Parameters<MapLibreClient["beginSegmentEdit"]>[0] => ({
    color: "#1c7ed6",
    featureId,
    mode: "linestring",
    seedVias: editVias,
  });

  const waypointEdit = (
    waypointId: string,
    mode: "point" | "poi-pick",
  ): Parameters<MapLibreClient["beginWaypointEdit"]>[0] => ({
    initialColor: "#1c7ed6",
    initialIcon: "map-pin",
    initialLngLat: null,
    mode,
    waypointId,
  });

  /** The families that build an engine, each re-armed so that its first engine is torn down. */
  const engineFamilies: EditFamily[] = [
    [
      "a segment edit",
      (on) => on.beginSegmentEdit(segmentEdit("seg-1")),
      (on) => on.beginSegmentEdit(segmentEdit("seg-2")),
      (on) => on.endSegmentEdit(),
    ],
    [
      "a waypoint edit",
      (on) => on.beginWaypointEdit(waypointEdit("wp-1", "poi-pick")),
      (on) => on.beginWaypointEdit(waypointEdit("wp-2", "poi-pick")),
      (on) => on.endWaypointEdit(),
    ],
    [
      "a zone edit",
      (on) => on.beginZoneEdit(zoneEditFor("zone-1")),
      // Another mode, since the same mode over the same shape is re-keyed in place.
      (on) => on.beginZoneEdit({ ...zoneEditFor("zone-2"), mode: "polygon" }),
      (on) => on.endZoneEdit(),
    ],
    [
      "a boundary edit",
      (on) => on.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" }),
      (on) => on.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-2" }),
      (on) => on.endBoundaryEdit(),
    ],
  ];

  test.each<EditFamily>([
    ...engineFamilies,
    [
      "a point pick",
      (on) => on.beginPointPick({ target: "start" }),
      (on) => on.beginPointPick({ target: "end" }),
      (on) => on.endPointPick(),
    ],
  ])(
    "%s re-armed on another target goes on holding the switch until the edit ends",
    (_family, begin, rearm, end) => {
      begin(client);
      client.setBaseTerrain(winter);
      // The re-arm tears the first engine down and builds the next. A swap in between would wipe
      // what the next engine is about to draw.
      rearm(client);

      expect(swaps()).toEqual([]);

      end(client);

      expect(swaps()).toEqual([winter.styleUrl]);
    },
  );

  test("a switch an end applied is applied once, whatever ends after it", () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    client.setBaseTerrain(winter);
    client.endZoneEdit();
    client.endZoneEdit();
    client.endSegmentEdit();
    client.endWaypointEdit();
    client.endBoundaryEdit();
    client.endPointPick();

    expect(swaps()).toEqual([winter.styleUrl]);
  });

  test("an end that lowers no lock leaves the switch with the edit that holds it", () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    client.setBaseTerrain(winter);

    // No point pick is armed, so its end has no lock to lower, and a segment edit that cannot
    // be built replaces no edit. The zone edit holds the map through both.
    client.endPointPick();
    expect(() =>
      client.beginSegmentEdit({ color: "#1c7ed6", featureId: "seg-1", mode: "directions" }),
    ).toThrow(MountayaElementsError);

    expect(swaps()).toEqual([]);

    client.endZoneEdit();

    expect(swaps()).toEqual([winter.styleUrl]);
  });

  test("a point pick that ends beside an open segment edit leaves the edit's hold on the map in place", () => {
    client.beginSegmentEdit(segmentEdit("seg-1"));
    client.beginPointPick({ target: "start" });
    client.setBaseTerrain(winter);

    client.endPointPick();

    // The pick let go of its own hold. The edit still holds the map, so the switch waits.
    expect(swaps()).toEqual([]);

    client.endSegmentEdit();

    expect(swaps()).toEqual([winter.styleUrl]);
  });

  test("a switch asked for once the point pick has ended is still held by the edit beside it", () => {
    client.beginSegmentEdit(segmentEdit("seg-1"));
    client.beginPointPick({ target: "start" });
    client.endPointPick();

    client.setBaseTerrain(winter);

    expect(swaps()).toEqual([]);

    client.endSegmentEdit();

    expect(swaps()).toEqual([winter.styleUrl]);
  });

  test.each<[string, (on: MapLibreClient) => void, (on: MapLibreClient) => void]>([
    ["a zone edit", (on) => on.beginZoneEdit(zoneEditFor("zone-1")), (on) => on.endZoneEdit()],
    [
      "a boundary edit",
      (on) => on.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" }),
      (on) => on.endBoundaryEdit(),
    ],
    [
      "a waypoint edit",
      (on) => on.beginWaypointEdit(waypointEdit("wp-1", "poi-pick")),
      (on) => on.endWaypointEdit(),
    ],
  ])(
    "%s that ends beside an open segment edit lifts nothing of the segment's",
    (_family, begin, end) => {
      client.beginSegmentEdit(segmentEdit("seg-1"));
      begin(client);
      client.setBaseTerrain(winter);

      end(client);

      expect(swaps()).toEqual([]);

      client.endSegmentEdit();

      expect(swaps()).toEqual([winter.styleUrl]);
    },
  );

  test("a segment edit re-armed in a mode its engine refuses still stands, and holds its switch until it ends", () => {
    client.beginSegmentEdit(segmentEdit("seg-1"));
    client.setBaseTerrain(winter);

    // A directions edit states a route function, and this one states none.
    expect(() =>
      client.beginSegmentEdit({ color: "#1c7ed6", featureId: "seg-2", mode: "directions" }),
    ).toThrow(MountayaElementsError);

    // The refusal is read before the edit that stands is ended, so the switch still waits.
    expect(client.isSegmentEditing("seg-1")).toBe(true);
    expect(swaps()).toEqual([]);

    client.endSegmentEdit();

    expect(swaps()).toEqual([winter.styleUrl]);
  });

  /**
   * A client whose edit engines cannot be built once `refuses` is raised, as an engine cannot
   * when its drawing library refuses the seed it is handed.
   */
  class RefusingClient extends MapLibreClient {
    refuses = false;

    constructor(...handed: ConstructorParameters<typeof MapLibreClient>) {
      super(...handed);
      const engines = editEngines;
      const refuse = (): void => {
        if (this.refuses) {
          throw new MountayaElementsError("The drawing library refuses the seed.");
        }
      };

      bindEditEngines(this, {
        boundary: (...handed) => {
          refuse();

          return engines.boundary(...handed);
        },
        refuseBoundary: engines.refuseBoundary,
        refuseSegment: engines.refuseSegment,
        refuseWaypoint: engines.refuseWaypoint,
        refuseZone: engines.refuseZone,
        segment: (...handed) => {
          refuse();

          return engines.segment(...handed);
        },
        waypoint: (...handed) => {
          refuse();

          return engines.waypoint(...handed);
        },
        zone: (...handed) => {
          refuse();

          return engines.zone(...handed);
        },
      });
    }
  }

  test.each<EditFamily>(engineFamilies)(
    "%s re-armed with an engine that cannot be built has ended, so the switch it held is applied",
    (_family, begin, rearm) => {
      const local = new FakeMap();
      const setStyle = vi.spyOn(local, "setStyle");
      const refusing = new RefusingClient(createMountayaMapDouble(asMap(local)));
      try {
        begin(refusing);
        refusing.setBaseTerrain(winter);
        refusing.refuses = true;

        expect(() => rearm(refusing)).toThrow(MountayaElementsError);

        // The re-arm ended the edit that held the switch and armed no other, so nothing is left
        // to end and the switch is applied where the edit stopped.
        expect(setStyle.mock.calls.map(([style]) => style)).toEqual([winter.styleUrl]);
      } finally {
        refusing.dispose();
      }
    },
  );

  /**
   * A client each of whose engines reports a draft while it is being built, as an engine does
   * when it seeds itself in its constructor, and whose host asks for a base-map switch on that
   * draft.
   */
  class SwitchOnFirstDraftClient extends MapLibreClient {
    constructor(...handed: ConstructorParameters<typeof MapLibreClient>) {
      super(...handed);
      const engines = editEngines;
      const switchFirst = (): void => {
        this.setBaseTerrain(winter);
      };

      bindEditEngines(this, {
        boundary: (...handed) => {
          switchFirst();

          return engines.boundary(...handed);
        },
        refuseBoundary: engines.refuseBoundary,
        refuseSegment: engines.refuseSegment,
        refuseWaypoint: engines.refuseWaypoint,
        refuseZone: engines.refuseZone,
        segment: (...handed) => {
          switchFirst();

          return engines.segment(...handed);
        },
        waypoint: (...handed) => {
          switchFirst();

          return engines.waypoint(...handed);
        },
        zone: (...handed) => {
          switchFirst();

          return engines.zone(...handed);
        },
      });
    }
  }

  test.each<EditFamily>(engineFamilies)(
    "%s holds a switch asked for while its engine is being built",
    (_family, begin, _rearm, end) => {
      const local = new FakeMap();
      const setStyle = vi.spyOn(local, "setStyle");
      const switching = new SwitchOnFirstDraftClient(createMountayaMapDouble(asMap(local)));
      try {
        begin(switching);

        // The edit holds the map from before its engine draws, so the swap waits for its end.
        expect(setStyle).not.toHaveBeenCalled();

        end(switching);

        expect(setStyle.mock.calls.map(([style]) => style)).toEqual([winter.styleUrl]);
      } finally {
        switching.dispose();
      }
    },
  );

  test.each<EditFamily>([
    ...engineFamilies,
    [
      "a point pick",
      (on) => on.beginPointPick({ target: "start" }),
      (on) => on.beginPointPick({ target: "end" }),
      (on) => on.endPointPick(),
    ],
  ])(
    "%s begun on a disposed client arms nothing and holds nothing",
    (_family, begin, _rearm, end) => {
      const built = mockDraw;
      const directionsBuilt = directionsInstances.length;
      client.dispose();

      expect(() => begin(client)).not.toThrow();

      expect(client.isSegmentEditing()).toBe(false);
      expect(client.isWaypointEditing()).toBe(false);
      expect(client.isZoneEditing()).toBe(false);
      expect(client.isBoundaryEditing()).toBe(false);
      // No engine was built on the map the client let go of.
      expect(mockDraw).toBe(built);
      expect(directionsInstances).toHaveLength(directionsBuilt);
      const lock: unknown = Reflect.get(client, "lock");
      expect(lock instanceof MapLockGuard && lock.isLocked()).toBe(false);

      expect(() => end(client)).not.toThrow();
    },
  );

  /**
   * The families again, each in the mode whose engine draws through the drawing library,
   * so that the suite's double of it says whether the edit is on the style.
   */
  const drawnFamilies: [family: string, begin: () => void, end: () => void][] = [
    [
      "a segment edit",
      () => client.beginSegmentEdit(segmentEdit("seg-1")),
      () => client.endSegmentEdit(),
    ],
    [
      "a waypoint edit",
      () => {
        // A point edit mounts its cursor in the map's canvas container, which the fake map
        // leaves out.
        Object.assign(fake, { getCanvasContainer: () => document.createElement("div") });
        client.beginWaypointEdit(waypointEdit("wp-1", "point"));
      },
      () => client.endWaypointEdit(),
    ],
    ["a zone edit", () => client.beginZoneEdit(zoneEditFor("zone-1")), () => client.endZoneEdit()],
    [
      "a boundary edit",
      () => client.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" }),
      () => client.endBoundaryEdit(),
    ],
  ];

  test.each(drawnFamilies)(
    "%s begun while a switch's style is loading is drawn on the incoming style, and on none when it ends first",
    async (_family, begin, end) => {
      client.setBaseTerrain(winter);
      expect(fake.styleLoaded).toBe(false);

      begin();
      const draw = mockDraw;

      // The outgoing style is the one installed, and the swap wipes what is drawn on it. So the
      // engine draws nothing until the incoming style lands, and is drawn on that one.
      expect(draw).not.toBeNull();
      expect(draw?.registered).toBe(false);

      fake.styleLoaded = true;
      fake.emitStyleLoad();
      await settle();

      expect(draw?.registered).toBe(true);

      // An edit that ends before the style lands has nothing drawn when it does.
      end();
      client.setBaseTerrain(satellite);
      begin();
      const ended = mockDraw;
      end();
      fake.styleLoaded = true;
      fake.emitStyleLoad();
      await settle();

      expect(ended).not.toBe(draw);
      expect(ended?.registered).toBe(false);
    },
  );

  test("a zone edit begun in the task where a segment edit's end applied the held switch is drawn on the incoming style", async () => {
    client.beginSegmentEdit(segmentEdit("seg-1"));
    const segmentDraw = mockDraw;
    client.setBaseTerrain(winter);
    client.endSegmentEdit();
    expect(swaps()).toEqual([winter.styleUrl]);
    expect(fake.styleLoaded).toBe(false);

    // An agent's commit followed by its next edit, or a hook that ends one edit and arms the
    // next: the begin lands before the style the end asked for.
    client.beginZoneEdit(zoneEditFor("zone-1"));
    const draw = mockDraw;

    expect(draw).not.toBe(segmentDraw);
    expect(draw?.registered).toBe(false);

    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    expect(draw?.registered).toBe(true);
  });

  test("a segment edit begun in the task where a zone edit's end applied the held switch is drawn on the incoming style", async () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    const zoneDraw = mockDraw;
    client.setBaseTerrain(winter);
    client.endZoneEdit();
    expect(swaps()).toEqual([winter.styleUrl]);

    client.beginSegmentEdit(segmentEdit("seg-1"));
    const draw = mockDraw;

    expect(draw).not.toBe(zoneDraw);
    expect(draw?.registered).toBe(false);

    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    expect(draw?.registered).toBe(true);
  });

  test("a segment edit re-armed while a switch applied over it is loading is drawn on the incoming style", async () => {
    client.beginSegmentEdit(segmentEdit("seg-1"));
    const first = mockDraw;
    switchBaseTerrainDespiteEditLock(winter);
    expect(swaps()).toEqual([winter.styleUrl]);

    client.beginSegmentEdit(segmentEdit("seg-2"));
    const second = mockDraw;

    expect(second).not.toBe(first);
    expect(second?.registered).toBe(false);

    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    // The switch queued a replay for the engine live when it was asked for, and the re-arm one
    // for the engine it built. The first finds its engine torn down and starts nothing, and
    // the second puts the edit on the style that landed.
    expect(first?.registered).toBe(false);
    expect(second?.registered).toBe(true);
    expect(fake.firedEvents).toEqual([]);
  });

  test("an engine its begin stopped and a later switch reaches again is started once on the style that lands", async () => {
    const replay = vi.spyOn(TerraDrawZoneEngine.prototype, "replayAfterStyleReload");
    client.setBaseTerrain(winter);
    client.beginZoneEdit(zoneEditFor("zone-1"));
    const draw = mockDraw;
    // A switch that gets past the edit's hold is applied over the live zone edit, before the
    // first style has landed.
    switchBaseTerrainDespiteEditLock(satellite);
    expect(swaps()).toEqual([winter.styleUrl, satellite.styleUrl]);

    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    // A replay attaches the engine's listeners again, so a second one with no stop between
    // them would stack them.
    expect(replay).toHaveBeenCalledTimes(1);
    expect(draw?.registered).toBe(true);
  });

  test.each(drawnFamilies)(
    "%s left live is stopped and started again once the style a lost WebGL context brings back has loaded",
    async (_family, begin) => {
      begin();
      const draw = mockDraw;
      expect(draw?.registered).toBe(true);

      fake.returnContext();
      // Nothing is stopped on a style that has not loaded: the engine's own layers are on it
      // only once it has.
      expect(draw?.stopped).toBe(false);

      fake.styleLoaded = true;
      fake.emitStyleLoad();
      await settle();

      // What the engine's library wrote while the context was lost reached no style, so the
      // library is stopped on the style that returned and started again, and draws what the
      // engine holds.
      expect(draw?.stopped).toBe(true);
      expect(draw?.registered).toBe(true);
      expect(swaps()).toEqual([]);
    },
  );

  test("an engine a base-map switch stopped is started once on the style that lands, a context returned meanwhile or not", async () => {
    const replay = vi.spyOn(TerraDrawZoneEngine.prototype, "replayAfterStyleReload");
    client.beginZoneEdit(zoneEditFor("zone-1"));
    switchBaseTerrainDespiteEditLock(winter);

    fake.returnContext();
    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    expect(replay).toHaveBeenCalledTimes(1);
    expect(mockDraw?.registered).toBe(true);
  });

  test.each(drawnFamilies)(
    "%s left live is put back on each style a switch brings",
    async (_family, begin) => {
      begin();
      const draw = mockDraw;

      for (const terrain of [winter, satellite]) {
        // A switch that gets past the edit's hold is applied over the live edit.
        switchBaseTerrainDespiteEditLock(terrain);

        expect(draw?.registered).toBe(false);

        fake.styleLoaded = true;
        fake.emitStyleLoad();
        await settle();

        expect(draw?.registered).toBe(true);
      }

      expect(swaps()).toEqual([winter.styleUrl, satellite.styleUrl]);
    },
  );

  test("a client disposed mid-edit applies no switch it held", () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    client.setBaseTerrain(winter);
    client.dispose();

    expect(swaps()).toEqual([]);
  });

  test("an end that arrives after dispose applies no switch the edit held", () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    client.setBaseTerrain(winter);
    client.dispose();

    // A hook's cleanup that runs after the client's own.
    client.endZoneEdit();
    client.endSegmentEdit();
    client.endPointPick();

    expect(swaps()).toEqual([]);
  });

  test("a switch asked of a client disposed mid-edit is not held for a late end to apply", () => {
    client.beginZoneEdit(zoneEditFor("zone-1"));
    client.dispose();
    client.setBaseTerrain(winter);
    client.endZoneEdit();

    expect(swaps()).toEqual([]);
  });

  test("a switch asked of a disposed client swaps nothing", () => {
    client.dispose();
    client.setBaseTerrain(winter);

    expect(swaps()).toEqual([]);
  });
});

test("the client has no door that switches the base map despite an edit's lock", () => {
  // A switch mid-edit is held and applied when the edit ends, and a published class has no
  // member that exists for a harness alone.
  refuted<"forceBaseTerrainDespiteEditLock" extends keyof MapLibreClient ? true : false>(false);

  expect("forceBaseTerrainDespiteEditLock" in client).toBe(false);
});

test("a linestring edit's interactive draft change flows through onSegmentDraftChange as non-programmatic", () => {
  const drafts: Array<{ programmatic: boolean; vias: number[][] }> = [];
  client.onSegmentDraftChange((draft) =>
    drafts.push({ programmatic: draft.programmatic, vias: draft.vias as number[][] }),
  );
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  const moved = [
    [0, 0],
    [11, 1],
    [10, 10],
  ];
  mockDraw?.emitInteractiveChange(moved);

  // The draft seam is engine-agnostic: the client owns the subscriber registry
  // and the TerraDraw engine emits into it through the client's sink, so an
  // interactive change reaches the subscriber flagged non-programmatic.
  expect(
    drafts.some(
      (draft) => !draft.programmatic && JSON.stringify(draft.vias) === JSON.stringify(moved),
    ),
  ).toBe(true);
});

test("the draft subscription survives switching the edited segment and engine", () => {
  // The subscriber registry lives on the client, not the per-edit engine, so a
  // subscription taken before any edit still fires after a segment/engine swap.
  const drafts: Array<{ programmatic: boolean; vias: number[][] }> = [];
  client.onSegmentDraftChange((draft) =>
    drafts.push({ programmatic: draft.programmatic, vias: draft.vias as number[][] }),
  );

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  // Switch to another linestring segment: the first engine is disposed and a new
  // one built, but the subscription is unaffected.
  client.beginSegmentEdit({
    color: "#fa5252",
    featureId: "seg-2",
    mode: "linestring",
    seedVias: editVias,
  });

  const moved = [
    [0, 0],
    [9, 9],
  ];
  // The change is emitted under the SECOND segment's id: the engine only drives the
  // draft from its own feature's changes, so an emit under the disposed engine's id
  // would (correctly) be ignored and would not prove the subscription survived.
  mockDraw?.emitInteractiveChange(moved, "seg-2");

  expect(
    drafts.some(
      (draft) => !draft.programmatic && JSON.stringify(draft.vias) === JSON.stringify(moved),
    ),
  ).toBe(true);
});

test("the map client holds no draft history, so it has no undo and no redo to answer for", () => {
  // The history of a segment's draft is its caller's: each step is a geometry the caller kept
  // and hands back through applySegmentDraft. A member that could only ever answer false would
  // be one every other map client has to write, for a step none of them takes.
  refuted<"segmentEditUndo" extends keyof MapClient ? true : false>(false);
  refuted<"segmentEditRedo" extends keyof MapClient ? true : false>(false);

  expect("segmentEditUndo" in client).toBe(false);
  expect("segmentEditRedo" in client).toBe(false);
});

test("beginSegmentEdit reports the active edit on begin and endSegmentEdit clears it", () => {
  expect(client.isSegmentEditing()).toBe(false);

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  // The edit pairs the engine lifecycle: arming reports the edit active for its
  // segment id, ending clears it. Whoever arms the edit may arm it again freely,
  // and the client is the single owner. Drag-pan is left enabled (the
  // engine, not the edit lock, owns pan) so a drag over empty map still pans.
  expect(fake.dragPanEnabled).toBe(true);
  expect(client.isSegmentEditing()).toBe(true);
  expect(client.isSegmentEditing("seg-1")).toBe(true);
  expect(client.isSegmentEditing("seg-2")).toBe(false);

  client.endSegmentEdit();

  expect(fake.dragPanEnabled).toBe(true);
  expect(client.isSegmentEditing()).toBe(false);
});

test("beginSegmentEdit re-arms in place (no dispose/rebuild) when the segment, mode, and seed are unchanged", () => {
  // setEditedSegment is the tile-suppression seam beginSegmentEdit drives on arm
  // (with the segment id) and endSegmentEdit clears (with null); spy on it to prove
  // a value-equal re-arm leaves the working engine untouched: neither a dispose
  // (setEditedSegment(null)) nor a rebuild (setEditedSegment(id)) fires.
  const proto = OverlayRenderer.prototype as unknown as Record<string, (id: string | null) => void>;
  const editedSegmentSpy = vi.spyOn(proto, "setEditedSegment");

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  expect(editedSegmentSpy).toHaveBeenLastCalledWith("seg-1");
  editedSegmentSpy.mockClear();

  // Re-arm with an EQUAL-but-fresh seed array (buildSegmentEditOptions copies the
  // seed on every arming, so identity never holds): the value-compare absorbs it,
  // so the working engine is left in place.
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: [
      [0, 0],
      [10, 0],
      [10, 10],
    ],
  });

  expect(editedSegmentSpy).not.toHaveBeenCalled();
});

test("beginSegmentEdit re-seeds (dispose + rebuild) when the seed changes on the same segment + mode", () => {
  const proto = OverlayRenderer.prototype as unknown as Record<string, (id: string | null) => void>;
  const editedSegmentSpy = vi.spyOn(proto, "setEditedSegment");

  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  editedSegmentSpy.mockClear();

  // The co-pilot re-proposes NEW vias on the open edit: the value-compare sees the
  // changed seed and falls through to dispose (setEditedSegment(null) via
  // endSegmentEdit) then rebuild (setEditedSegment(id)), so the engine re-seeds on
  // the new proposal.
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: [
      [1, 1],
      [12, 2],
      [11, 11],
    ],
  });

  expect(editedSegmentSpy).toHaveBeenCalledWith(null);
  expect(editedSegmentSpy).toHaveBeenLastCalledWith("seg-1");
});

test("reseedWaypointEdit moves the armed marker to a new position and no-ops when nothing is armed", () => {
  // Defensive: re-seeding with no engine armed is a no-op (nothing to move).
  expect(() => client.reseedWaypointEdit([7, 46])).not.toThrow();

  client.beginWaypointEdit({
    initialColor: "#1c7ed6",
    initialIcon: "map-pin",
    initialLngLat: null,
    mode: "poi-pick",
    waypointId: "wp-1",
  });
  // Establish a placed draft the way a first proposal / POI click would.
  client.applyWaypointDraft({ color: "#1c7ed6", icon: "map-pin", lngLat: [6, 45] });
  expect(client.getWaypointDraft()).toEqual({ color: "#1c7ed6", icon: "map-pin", lngLat: [6, 45] });

  // The co-pilot re-proposes a new position on the open session: the marker moves,
  // keeping its icon + color, and the write is programmatic: no placement change
  // loops back through onWaypointDraftChange.
  const changes: unknown[] = [];
  client.onWaypointDraftChange((change) => changes.push(change));
  client.reseedWaypointEdit([8, 47]);

  expect(client.getWaypointDraft()).toEqual({ color: "#1c7ed6", icon: "map-pin", lngLat: [8, 47] });
  expect(changes).toHaveLength(0);
});

test("beginSegmentEdit is idempotent for the same segmentId and mode: a re-call leaves the engine intact (linestring)", () => {
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  const firstEngine = mockDraw;
  expect(firstEngine).not.toBeNull();

  // A re-arm with the same {segmentId, mode} is a no-op: SegmentDraftEngine arms
  // the edit again whenever an arming input changes, so an unchanged session must
  // NOT churn the engine. mockDraw is only assigned by the FakeTerraDraw's start(), so an
  // unchanged reference proves no new engine was built.
  client.beginSegmentEdit({
    color: "#fa5252",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  expect(mockDraw).toBe(firstEngine);
  expect(client.isSegmentEditing("seg-1")).toBe(true);
});

test("beginSegmentEdit disposes the existing engine when the segmentId changes (linestring → linestring)", () => {
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });

  const firstEngine = mockDraw;
  expect(firstEngine).not.toBeNull();

  // A different segment forces a fresh engine; the previous one is disposed on
  // the same path endSegmentEdit takes, so the FakeTerraDraw's stop() is
  // recorded on the first instance before the new one is built.
  client.beginSegmentEdit({
    color: "#fa5252",
    featureId: "seg-2",
    mode: "linestring",
    seedVias: editVias,
  });

  expect(firstEngine?.stopped).toBe(true);
  expect(mockDraw).not.toBe(firstEngine);
  expect(client.isSegmentEditing("seg-2")).toBe(true);
  expect(client.isSegmentEditing("seg-1")).toBe(false);
});

/**
 * A router that never answers, for a case that reads the directions engine's lifecycle and no
 * route. A directions edit is refused without a router, and one that never settles leaves the
 * engine as it was armed.
 */
const pendingRoute: SegmentRouteFn = () => new Promise(() => {});

test("beginSegmentEdit is idempotent for the same segmentId and mode: a re-call leaves the engine intact (directions)", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    activitySlug: "hiking",
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "directions",
    routeFn: pendingRoute,
    seedVias: editVias,
  });

  // The directions SDK mock captures every construction; one engine is built.
  expect(directionsInstances.length).toBe(1);

  // The unchanged-session re-arm is a no-op: no new SDK instance is constructed
  // and the existing one is not destroyed.
  client.beginSegmentEdit({
    activitySlug: "hiking",
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "directions",
    routeFn: pendingRoute,
    seedVias: editVias,
  });

  expect(directionsInstances.length).toBe(1);
  expect(directionsInstances[0]?.destroyed).toBe(false);
});

test("beginSegmentEdit disposes the existing engine when the segmentId changes (directions → directions)", async () => {
  client.addTileSources([itinerariesSource()]);
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  client.beginSegmentEdit({
    activitySlug: "hiking",
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "directions",
    routeFn: pendingRoute,
    seedVias: editVias,
  });

  const firstSdk = directionsInstances[0];
  expect(firstSdk).toBeDefined();

  client.beginSegmentEdit({
    activitySlug: "hiking",
    color: "#fa5252",
    featureId: "seg-2",
    mode: "directions",
    routeFn: pendingRoute,
    seedVias: editVias,
  });

  // The first SDK instance was destroyed (the dispose path the engine teardown
  // calls) and a fresh one was constructed for the new segment.
  expect(firstSdk?.destroyed).toBe(true);
  expect(directionsInstances.length).toBe(2);
});

test.each([
  ["routeFn", { activitySlug: "hiking" }],
  ["activitySlug", { routeFn: pendingRoute }],
] as const)(
  "a directions begin refused for its %s leaves the edit that stood open, with its draft stream attached",
  async (member, routing) => {
    client.addTileSources([itinerariesSource()]);
    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();
    const drafts: unknown[] = [];
    client.onSegmentDraftChange((draft) => drafts.push(draft));
    client.beginSegmentEdit({
      color: "#1c7ed6",
      featureId: "seg-1",
      mode: "linestring",
      seedVias: editVias,
    });
    const standing = mockDraw;

    // The refusal changes nothing: the engine a refused begin would replace is still the one
    // that draws, on the segment it was armed for.
    expect(() =>
      client.beginSegmentEdit({
        ...routing,
        color: "#fa5252",
        featureId: "seg-2",
        mode: "directions",
        seedVias: editVias,
      }),
    ).toThrow(`DirectionsSegmentEngine: ${member} is undefined`);

    expect(standing?.stopped).toBe(false);
    expect(mockDraw).toBe(standing);
    expect(directionsInstances.length).toBe(0);
    expect(client.isSegmentEditing("seg-1")).toBe(true);
    expect(client.isSegmentEditing("seg-2")).toBe(false);
    const heard = drafts.length;
    standing?.emitInteractiveChange(editVias);
    expect(drafts.length).toBe(heard + 1);
  },
);

test("refreshItineraryTiles busts every itinerary tile source's URLs via setTiles and skips other overlays", async () => {
  client.addTileSources([itinerariesSource(), zonesSource()]);
  await settle();

  // Each registered itinerary source carries a `setTiles` spy so the bust
  // helper has something to call: the manifest specs `addTileSources` stores
  // expose `setTiles` on every MapLibre vector source at runtime; the spy
  // captures the rewritten URL list the bust hands through.
  const setTilesSpies = new Map<string, ReturnType<typeof vi.fn>>();
  for (const id of fake.sources.keys()) {
    setTilesSpies.set(id, vi.fn());
  }
  fake.getSource = (id: string) =>
    setTilesSpies.has(id) ? ({ setTiles: setTilesSpies.get(id) } as unknown) : undefined;

  const startZoom = fake.getZoom();
  const easeToSpy = vi.spyOn(fake, "easeTo");
  client.refreshItineraryTiles();

  // The itinerary source got the bust treatment; the zones overlay did
  // not: `refreshItineraryTiles` only touches sources whose layers paint an
  // itinerary line or point source-layer.
  const itineraryCall = setTilesSpies.get("itineraries-src");
  expect(itineraryCall).toHaveBeenCalledTimes(1);
  expect(setTilesSpies.get("zones-src")).not.toHaveBeenCalled();

  // The bust is followed by a brief zoom jog (out a notch, then restored) so the refetched
  // tiles reconcile on a static camera, rather than staying blank until the next pan/zoom (the
  // "zoom to make it reappear" bug).
  expect(easeToSpy).toHaveBeenCalledWith(expect.objectContaining({ zoom: startZoom - 0.1 }));

  // The URL handed to setTiles carries the bust token under a `_t` query
  // param, matching the template the manifest declared.
  const callArgs = itineraryCall?.mock.calls[0] as [string[]] | undefined;
  expect(callArgs?.[0]?.[0]).toMatch(
    /^https:\/\/tiles\.test\/v1\/itineraries\/\{z\}\/\{x\}\/\{y\}\?_t=\d+$/,
  );
});

test("refreshItineraryTiles busts a pinned source from the URLs it is serving, not the manifest's", async () => {
  // A bust RE-POINTS a source that is already drawing. Rebuilding the URL from the manifest
  // alone would drop whatever pin the source is serving and snap it silently back to "now":
  // the refetch would land, on the wrong tiles.
  const pinned = ["https://tiles.test/v1/itineraries/{z}/{x}/{y}?timestamp=2026-01-01T00:00:00Z"];

  client.addTileSources([itinerariesSource()]);
  await settle();

  client.setSourceTiles("itineraries-src", pinned);

  const setTiles = vi.fn();
  fake.getSource = (id: string) =>
    id === "itineraries-src" ? ({ setTiles } as unknown) : undefined;

  client.refreshItineraryTiles();

  // The pin survives the bust, and the bust token rides beside it.
  const busted = (setTiles.mock.calls[0] as [string[]] | undefined)?.[0]?.[0];
  expect(busted).toMatch(
    /^https:\/\/tiles\.test\/v1\/itineraries\/\{z\}\/\{x\}\/\{y\}\?timestamp=2026-01-01T00:00:00Z&_t=\d+$/,
  );
});

test("refreshItineraryTiles is a no-op when no itinerary tile sources are mounted", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  const zonesSetTiles = vi.fn();
  fake.getSource = (id: string) =>
    id === "zones-src" ? ({ setTiles: zonesSetTiles } as unknown) : undefined;

  const easeToSpy = vi.spyOn(fake, "easeTo");
  client.refreshItineraryTiles();

  expect(zonesSetTiles).not.toHaveBeenCalled();
  // No itinerary sources are mounted, so the early return skips the bust AND the zoom jog.
  expect(easeToSpy).not.toHaveBeenCalled();
});

/**
 * startRefreshJog mounts an itinerary source, gives it a `setTiles` to bust, and runs a refresh,
 * so the camera is on the jog's first leg when it returns. It returns the zoom the jog left and
 * a spy on every ease from here on.
 */
const startRefreshJog = async (): Promise<{
  easeTo: ReturnType<typeof vi.spyOn>;
  startZoom: number;
}> => {
  client.addTileSources([itinerariesSource()]);
  await settle();
  fake.getSource = (id: string) =>
    id === "itineraries-src" ? ({ setTiles: vi.fn() } as unknown) : undefined;

  const startZoom = fake.getZoom();
  const easeTo = vi.spyOn(fake, "easeTo");
  client.refreshItineraryTiles();

  return { easeTo, startZoom };
};

test("a refresh jog nothing interrupts returns to the zoom it left", async () => {
  const { easeTo, startZoom } = await startRefreshJog();

  fake.emitMoveEnd();

  expect(easeTo).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: startZoom }));
  expect(fake.getZoom()).toBe(startZoom);
});

test("a gesture that takes the camera during a refresh jog keeps the zoom the user chose", async () => {
  const { easeTo, startZoom } = await startRefreshJog();

  // A wheel turn lands during the jog. MapLibre stops the jog's ease for the gesture, which ends
  // it with a moveend while the map already reports the gesture moving it; the wheel's own zoom
  // is what the user chose.
  vi.spyOn(fake, "isMoving").mockReturnValue(true);
  fake.zoom = startZoom + 1;
  fake.emitMoveEnd();

  expect(easeTo).toHaveBeenCalledTimes(1);
  expect(fake.getZoom()).toBe(startZoom + 1);
});

test("a refresh jog on a map that runs an ease at once ends at the zoom it left, and leaves no ease behind for a later move", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();
  fake.getSource = (id: string) =>
    id === "itineraries-src" ? ({ setTiles: vi.fn() } as unknown) : undefined;

  // Under the reader's "reduce motion" setting the renderer applies an ease in one step: the
  // camera is where it was asked to be, and `moveend` has fired, before easeTo returns.
  const startZoom = fake.getZoom();
  const applied = fake.easeTo.bind(fake);
  const easeTo = vi.spyOn(fake, "easeTo").mockImplementation((options) => {
    applied(options);
    fake.emitMoveEnd();
  });

  client.refreshItineraryTiles();

  // Out a tenth of a level and back, both inside the one call.
  expect(easeTo).toHaveBeenCalledTimes(2);
  expect(fake.getZoom()).toBe(startZoom);

  // The reader then zooms in. The end of that move is theirs, and no restore is waiting on it.
  fake.zoom = 15;
  fake.emitMoveEnd();

  expect(easeTo).toHaveBeenCalledTimes(2);
  expect(fake.getZoom()).toBe(15);
});

test("dispose takes back the restore a refresh jog is waiting on", async () => {
  const { easeTo } = await startRefreshJog();

  client.dispose();
  fake.emitMoveEnd();

  // The map outlives the client, and the next client's camera is not this one's to move.
  expect(easeTo).toHaveBeenCalledTimes(1);
});

test("refreshZoneTiles busts every zone tile source's URLs via setTiles and reconciles on a static camera", async () => {
  // zoneFillSource carries the REAL zone fill source-layer hasZoneLayer keys on; the generic
  // zonesSource ranks as a non-zone overlay, so refreshZoneTiles would skip it.
  client.addTileSources([itinerariesSource(), zoneFillSource()]);
  await settle();

  const setTilesSpies = new Map<string, ReturnType<typeof vi.fn>>();
  for (const id of fake.sources.keys()) {
    setTilesSpies.set(id, vi.fn());
  }
  fake.getSource = (id: string) =>
    setTilesSpies.has(id) ? ({ setTiles: setTilesSpies.get(id) } as unknown) : undefined;

  const startZoom = fake.getZoom();
  const easeToSpy = vi.spyOn(fake, "easeTo");
  client.refreshZoneTiles();

  // Only the zone source is busted: refreshZoneTiles touches sources whose layers paint a
  // zone fill/line/point source-layer, not the itinerary overlay.
  expect(setTilesSpies.get("zones-real-src")).toHaveBeenCalledTimes(1);
  expect(setTilesSpies.get("itineraries-src")).not.toHaveBeenCalled();

  // The bust is followed by the same brief zoom jog the itinerary refresh applies, so the
  // refetched zone tiles reconcile on a static camera.
  expect(easeToSpy).toHaveBeenCalledWith(expect.objectContaining({ zoom: startZoom - 0.1 }));
});

test("refreshZoneTiles is a no-op when no zone tile sources are mounted", async () => {
  client.addTileSources([itinerariesSource()]);
  await settle();

  const itinerariesSetTiles = vi.fn();
  fake.getSource = (id: string) =>
    id === "itineraries-src" ? ({ setTiles: itinerariesSetTiles } as unknown) : undefined;

  const easeToSpy = vi.spyOn(fake, "easeTo");
  client.refreshZoneTiles();

  expect(itinerariesSetTiles).not.toHaveBeenCalled();
  // No zone sources are mounted, so the early return skips the bust AND the zoom jog.
  expect(easeToSpy).not.toHaveBeenCalled();
});

// refreshItineraryTilesWhenSettled defers the itinerary tile bust to a settled
// frame AND then one further requestAnimationFrame: the edit-teardown paths reapply
// paint synchronously, so a same-tick bust would land mid-render, and even the idle
// callback runs inside MapLibre's own idle dispatch: a setTiles fired there evicts
// the tiles but does not refetch the current-zoom tile until the next viewport
// change. So the settle signal (idle OR the double-rAF fallback) only SCHEDULES the
// bust on one more rAF, landing setTiles on a fresh frame. The bust must run EXACTLY
// ONCE: never zero (a deferred bust that never fires is worse than a sync
// bust) and never twice (a double bust on the same commit). The tests below
// pin each settle path. They reach the private overlay's refreshItineraryTiles
// through a spy and drive the map's "idle" listener + the double requestAnimationFrame
// the client schedules, then run the post-settle rAF that lands the bust.

/**
 * captureSettleHooks records every "idle" listener the client registers on the fake
 * map (still registering it, so the client's own detach takes it off) and stubs the
 * global requestAnimationFrame to record its callbacks, so a test can fire the idle
 * path and the rAF-fallback path independently. It returns the recorded callback
 * arrays plus a spy on the private overlay's refreshItineraryTiles (the bust the
 * settled wrapper ultimately runs).
 */
const captureSettleHooks = (
  c: MapLibreClient,
  f: FakeMap,
): {
  idleCallbacks: Array<() => void>;
  overlaySpy: ReturnType<typeof vi.spyOn>;
  rafCallbacks: FrameRequestCallback[];
} => {
  const idleCallbacks: Array<() => void> = [];
  const on = f.on.bind(f);
  f.on = (
    event: string,
    layerOrFn: string | ((event: never) => void),
    fn?: (event: never) => void,
  ): FakeMap => {
    if (event === "idle" && typeof layerOrFn === "function") {
      idleCallbacks.push(layerOrFn as () => void);
    }

    return on(event, layerOrFn, fn);
  };

  // The client schedules requestAnimationFrame(() => requestAnimationFrame(run)),
  // so the stub records the outer callback; the test runs it to register the inner
  // one, then runs that to reach `run`.
  const rafCallbacks: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback): number => {
    rafCallbacks.push(cb);

    return rafCallbacks.length;
  });

  // The private overlay is the bust target; spying on its refreshItineraryTiles
  // proves the wrapper ran the bust without asserting setTiles wiring twice over.
  const overlay = (c as unknown as { overlay: { refreshItineraryTiles: () => void } }).overlay;
  const overlaySpy = vi.spyOn(overlay, "refreshItineraryTiles");

  return { idleCallbacks, overlaySpy, rafCallbacks };
};

/**
 * runRafChain runs the recorded outer rAF callback and then only the inner one it
 * queues, reaching the settle signal (scheduleBust) WITHOUT running the further bust
 * rAF the settle signal itself queues. It snapshots the boundary after the outer runs
 * so the inner's own appended callback (the bust) is left for runLastRaf to fire.
 */
const runRafChain = (rafCallbacks: FrameRequestCallback[]): void => {
  // The outer callback queues the inner; run the outer, then run exactly the
  // callbacks it appended (the inner), captured by the boundary so the bust the
  // inner then schedules is NOT run here.
  const outerIndex = rafCallbacks.length - 1;
  rafCallbacks[outerIndex]?.(0);
  const innerEnd = rafCallbacks.length;
  for (let index = outerIndex + 1; index < innerEnd; index += 1) {
    rafCallbacks[index]?.(0);
  }
};

/**
 * runLastRaf runs the most recently recorded rAF callback: the single post-settle frame the
 * settle signal schedules the bust on.
 */
const runLastRaf = (rafCallbacks: FrameRequestCallback[]): void => {
  rafCallbacks[rafCallbacks.length - 1]?.(0);
};

test("refreshItineraryTilesWhenSettled busts on a post-idle rAF, not synchronously in the idle callback", () => {
  const { idleCallbacks, overlaySpy, rafCallbacks } = captureSettleHooks(client, fake);

  client.refreshItineraryTilesWhenSettled();

  // The bust has not fired yet: it is deferred behind the idle event.
  expect(overlaySpy).not.toHaveBeenCalled();
  expect(idleCallbacks).toHaveLength(1);

  // The teardown's enqueued render settles and MapLibre fires `idle`. The bust must
  // NOT run inside the idle dispatch (setTiles there evicts but never refetches the
  // current-zoom tile): idle only SCHEDULES it on one more rAF.
  idleCallbacks[0]?.();
  expect(overlaySpy).not.toHaveBeenCalled();

  // The scheduled rAF lands the bust on a fresh frame, off MapLibre's idle dispatch.
  runLastRaf(rafCallbacks);
  expect(overlaySpy).toHaveBeenCalledTimes(1);
});

test("refreshItineraryTilesWhenSettled busts once via the double-rAF fallback when idle never fires", () => {
  const { idleCallbacks, overlaySpy, rafCallbacks } = captureSettleHooks(client, fake);

  client.refreshItineraryTilesWhenSettled();
  expect(overlaySpy).not.toHaveBeenCalled();

  // The map was already idle, so `idle` never re-fires; the double-rAF lands the
  // settle signal on the next frame, which schedules the bust on one further rAF.
  runRafChain(rafCallbacks);
  expect(overlaySpy).not.toHaveBeenCalled();
  runLastRaf(rafCallbacks);
  expect(overlaySpy).toHaveBeenCalledTimes(1);

  // Firing the (never-arriving in practice) idle afterward is absorbed by the
  // schedule-once guard, so the bust does not double-run.
  idleCallbacks[0]?.();
  expect(overlaySpy).toHaveBeenCalledTimes(1);
});

test("refreshItineraryTilesWhenSettled busts exactly once when BOTH the idle and rAF paths fire", () => {
  const { idleCallbacks, overlaySpy, rafCallbacks } = captureSettleHooks(client, fake);

  client.refreshItineraryTilesWhenSettled();
  // Snapshot the double-rAF fallback's outer callback (the only rAF queued so far)
  // before idle schedules its own bust rAF, so the fallback chain can be driven by
  // its own reference rather than "the last rAF" (which idle overwrites).
  const fallbackOuter = rafCallbacks[0];

  // Idle wins first: it schedules the bust on one more rAF, which runs it once.
  idleCallbacks[0]?.();
  runLastRaf(rafCallbacks);
  expect(overlaySpy).toHaveBeenCalledTimes(1);

  // The double-rAF fallback fires afterward but the schedule-once guard absorbs the
  // second settle signal (scheduled is already true), so no second bust rAF is queued
  // and the bust never double-runs. Drive the fallback's own outer→inner chain to
  // reach scheduleBust, which is now a no-op.
  const beforeFallback = rafCallbacks.length;
  fallbackOuter?.(0);
  for (let index = beforeFallback; index < rafCallbacks.length; index += 1) {
    rafCallbacks[index]?.(0);
  }

  expect(overlaySpy).toHaveBeenCalledTimes(1);
});

test("dispose cancels the frames and the idle listener a settled tile refresh is waiting on", () => {
  // Frame ids far from any the document's own clock hands out, so a cancel the teardown sends
  // for a frame it did not schedule cannot be mistaken for one of these.
  const frames = new Map<number, FrameRequestCallback>();
  let lastFrame = 1_000_000;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    lastFrame += 1;
    frames.set(lastFrame, callback);

    return lastFrame;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number): void => {
    frames.delete(id);
  });
  const refresh = vi.spyOn(OverlayRenderer.prototype, "refreshItineraryTiles");
  const idleListeners = (): number =>
    fake.idleHandlers.size + (fake.pendingOnce.get("idle")?.length ?? 0);

  client.refreshItineraryTilesWhenSettled("rev-1");

  // The refresh waits on the first of its fallback frames and on the map's next idle.
  expect(frames.size).toBe(1);
  expect(idleListeners()).toBe(1);

  client.dispose();

  // Nothing it scheduled outlives the client: a bust landing now would re-point the tiles of a
  // map this client has let go of, and it may already belong to the next one.
  expect(frames.size).toBe(0);
  expect(idleListeners()).toBe(0);

  fake.emitIdle();
  for (const callback of [...frames.values()]) {
    callback(0);
  }

  expect(refresh).not.toHaveBeenCalled();
});

test("setTileLayerVisibility sets the layout visibility on a layer that is on the map", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  client.setTileLayerVisibility("zones-lines", false);
  expect(fake.layoutProps.get("zones-lines")).toMatchObject({ visibility: "none" });

  client.setTileLayerVisibility("zones-lines", true);
  expect(fake.layoutProps.get("zones-lines")).toMatchObject({ visibility: "visible" });
});

test("setTileLayerVisibility records the desired value for a layer not yet on the map", async () => {
  // Hide a layer before its source is added: no layout write lands (the layer
  // is absent), but the value is recorded so addTileSources bakes it into the
  // layer's spec as the layer comes on: born hidden, with no flash frame.
  client.setTileLayerVisibility("zones-lines", false);
  expect(fake.layoutProps.has("zones-lines")).toBe(false);

  client.addTileSources([zonesSource()]);
  await settle();

  expect(fake.layers.get("zones-lines")).toMatchObject({ layout: { visibility: "none" } });
});

test("a recorded layer visibility survives a base-terrain replay", async () => {
  // Hide a layer, then switch terrain: setStyle wipes the style and the client
  // replays its sources onto the fresh one. The recorded visibility rides the
  // replay so the layer stays hidden rather than snapping back to its manifest
  // default.
  client.addTileSources([zonesSource()]);
  await settle();

  client.setTileLayerVisibility("zones-lines", false);

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.layers.has("zones-lines")).toBe(true);
  expect(fake.layoutProps.get("zones-lines")).toMatchObject({ visibility: "none" });
});

test("removeTileSources drops the recorded visibility so a re-added layer starts at its default", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  client.setTileLayerVisibility("zones-lines", false);

  // Remove the source (forgetting the recorded hidden state), then re-add it.
  client.removeTileSources(["zones-src"]);
  await settle();

  // Clear the layout record so the re-add's effect is observable from a clean slate.
  fake.layoutProps.delete("zones-lines");

  client.addTileSources([zonesSource()]);
  await settle();

  // The re-added layer is back with no recorded visibility re-applied: it
  // starts at its manifest default rather than inheriting the prior hidden state.
  expect(fake.layers.has("zones-lines")).toBe(true);
  expect(fake.layoutProps.has("zones-lines")).toBe(false);
});

test("setTileLayerVisibility writes through a style that is merely still loading", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  // `isStyleLoaded()` goes false whenever a source is still settling, with no restyle
  // involved, and this asserts the write does NOT wait that out.
  //
  // The opposite is the defect this pair of tests pins. `isStyleLoaded()` answers a much
  // stronger question than "can the style take a write" (it additionally requires every tile
  // manager settled and the sprite atlas complete), so a source whose tiles never load holds
  // it false forever. Work queued behind it would never run: `MountayaMap.mount` awaits the
  // same gate and the overlay renderer chains every slot write onto one promise, so one such
  // wait would silently stall every later mount for the life of the map. Holding a layout
  // write here is the same mistake in miniature.
  fake.styleLoaded = false;

  client.setTileLayerVisibility("zones-lines", false);

  expect(fake.layoutProps.get("zones-lines")).toMatchObject({ visibility: "none" });
});

test("setTileLayerVisibility holds the layout write across a real base-map switch", async () => {
  client.addTileSources([zonesSource()]);
  await settle();

  // The case the test above is NOT about, and the one worth holding for: a `setStyle()` in
  // flight. Here the style the write would land on is about to be discarded, so a write that
  // went through now would be wiped by the incoming style with nothing raised.
  client.setBaseTerrain(baseTerrain());
  client.setTileLayerVisibility("zones-lines", false);

  expect(fake.layoutProps.has("zones-lines")).toBe(false);

  fake.emitStyleLoad();
  await settle();

  expect(fake.layoutProps.get("zones-lines")).toMatchObject({ visibility: "none" });
});

// ---------------------------------------------------------------------------------------
// The overlay slots: one exclusive category overlay, and the enrichment stack
// ---------------------------------------------------------------------------------------

/** overlaySource builds a vector overlay source carrying one fill layer. */
const overlaySource = (id: string, layerId: string): TileSchema.TileSource => ({
  id,
  layers: [
    {
      id: layerId,
      key: "overlay",
      layout: null,
      paint: null,
      source: id,
      source_layer: "cells",
      type: "fill",
      zoom_max: 22,
      zoom_min: 0,
    },
  ],
  tiles: [`https://tiles.test/v1/${id}/{z}/{x}/{y}`],
  type: "vector",
  zoom_max: 14,
  zoom_min: 0,
});

/**
 * asOverlay packs sources under a slug as the manifest catalogue entry the slots take.
 * Only the slug and the sources are read, so the rest of the entry is cast away.
 */
const asOverlay = (slug: string, sources: TileSchema.TileSource[]): Overlay =>
  ({ slug, sources }) as unknown as Overlay;

/** tilesOf reads back the URLs a mounted tile source is currently serving. */
const tilesOf = (id: string): string[] | undefined =>
  (fake.sources.get(id) as { tiles?: string[] } | undefined)?.tiles;

test("setCategoryOverlay draws the overlay's sources and layers", async () => {
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await settle();

  expect(fake.sources.has("weather-src")).toBe(true);
  expect(fake.layers.has("weather-cells")).toBe(true);
});

test("setCategoryOverlay replaces the overlay already drawn rather than stacking on it", async () => {
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await settle();

  client.setCategoryOverlay(asOverlay("slopes", [overlaySource("slopes-src", "slopes-fill")]));
  await settle();

  // Category overlays repaint the same ground, so the slot holds one at a time.
  expect(fake.sources.has("weather-src")).toBe(false);
  expect(fake.layers.has("weather-cells")).toBe(false);
  expect(fake.layers.has("slopes-fill")).toBe(true);
});

test("setCategoryOverlay(null) clears the drawn overlay", async () => {
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await settle();

  client.setCategoryOverlay(null);
  await settle();

  expect(fake.sources.has("weather-src")).toBe(false);
  expect(fake.layers.has("weather-cells")).toBe(false);
});

test("a clear issued while a mount is still in flight leaves nothing drawn", async () => {
  // Both calls land in one turn, which is what a selection toggled twice before the
  // browser gets a frame looks like. Mounting is asynchronous and clearing is not, so
  // without one ordered queue the clear runs first and the mount lands after it, leaving
  // an overlay drawn that nobody asked for, with the slot reporting exactly what the
  // caller last requested and nothing on the map to blame.
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  client.setCategoryOverlay(null);
  await settle();

  expect(fake.sources.has("weather-src")).toBe(false);
  expect(fake.layers.has("weather-cells")).toBe(false);
});

test("enrichment overlays stack, and removing one leaves the others drawn", async () => {
  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  client.addEnrichmentOverlay(
    asOverlay("weather", [overlaySource("weather-src", "weather-cells")]),
  );
  await settle();

  expect(fake.layers.has("pois-points")).toBe(true);
  expect(fake.layers.has("weather-cells")).toBe(true);

  client.removeEnrichmentOverlay("pois");
  await settle();

  // Each enrichment holds its own slot, so one leaving disturbs none of the others.
  expect(fake.layers.has("pois-points")).toBe(false);
  expect(fake.sources.has("pois-src")).toBe(false);
  expect(fake.layers.has("weather-cells")).toBe(true);
});

test("an enrichment and the category overlay hold separate slots", async () => {
  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  client.setCategoryOverlay(asOverlay("slopes", [overlaySource("slopes-src", "slopes-fill")]));
  await settle();

  // Replacing the category overlay must not touch the enrichment stacked beside it.
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await settle();

  expect(fake.layers.has("slopes-fill")).toBe(false);
  expect(fake.layers.has("weather-cells")).toBe(true);
  expect(fake.layers.has("pois-points")).toBe(true);
});

test("removeEnrichmentOverlay is a no-op for a slug holding nothing", async () => {
  client.removeEnrichmentOverlay("never-added");
  await settle();

  expect(fake.firedEvents).toEqual([]);
});

test("a base-terrain switch draws a mounted overlay exactly once", async () => {
  // The overlay rides the slot and the zones ride the renderer's own tile bucket. Both
  // are replayed onto the fresh style, by their own owner, and an overlay tracked in
  // BOTH would be replayed twice, which the id-keyed style registry cannot show because
  // the second add lands on the same id. Counting the adds is what makes it visible.
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  client.addTileSources([zonesSource()]);
  await settle();

  fake.addedSourceIds.length = 0;

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.addedSourceIds.filter((id) => id === "weather-src")).toEqual(["weather-src"]);
  expect(fake.addedSourceIds.filter((id) => id === "zones-src")).toEqual(["zones-src"]);
  expect(fake.layers.has("weather-cells")).toBe(true);
  expect(fake.layers.has("zones-lines")).toBe(true);
});

test("a base-terrain switch draws a mounted enrichment exactly once", async () => {
  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  await settle();

  fake.addedSourceIds.length = 0;

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.addedSourceIds.filter((id) => id === "pois-src")).toEqual(["pois-src"]);
  expect(fake.layers.has("pois-points")).toBe(true);
});

test("an overlay cleared before a base-terrain switch is not redrawn by it", async () => {
  // The sharp end of tracking an overlay in two desired sets. The slot forgets it on the
  // clear and the renderer's own bucket does not, so the switch replays a drawing the user
  // switched off, and it comes back looking like a render bug rather than a leak, because
  // every id check on the way in passes.
  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await settle();

  client.setCategoryOverlay(null);
  await settle();

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.sources.has("weather-src")).toBe(false);
});

test("setTileLayerVisibility bakes into a slot's layers on mount and across a terrain switch", async () => {
  // A POI category switched off before its enrichment arrives is a decision the layer has
  // to be BORN with (painted and corrected a frame later reads as a flash) and the same
  // decision has to survive a base-map switch that rebuilds every layer.
  client.setTileLayerVisibility("pois-points", false);

  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  await settle();

  expect(fake.layers.get("pois-points")).toMatchObject({ layout: { visibility: "none" } });

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.layers.get("pois-points")).toMatchObject({ layout: { visibility: "none" } });
});

test("setTileLayerVisibility lands after an enrichment removal queued before it", async () => {
  // A binding that draws an enrichment again (the studio does, for another scope's manifest)
  // removes it and adds it back in one step, then states each layer's visibility. The removal
  // runs later, on the slot queue, and forgets the visibility of every layer it takes off: a
  // value recorded before it ran is forgotten with them, and the overlay comes back with every
  // category shown whatever the reader switched off.
  client.setTileLayerVisibility("pois-points", false);
  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  await settle();

  client.removeEnrichmentOverlay("pois");
  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  client.setTileLayerVisibility("pois-points", false);
  // The fake keeps a layer's layout past its removal, which MapLibre does not: cleared, so what
  // is read below is what reached the layer drawn again.
  fake.layoutProps.delete("pois-points");
  await settle();

  expect(fake.layers.has("pois-points")).toBe(true);
  expect(fake.layoutProps.get("pois-points")).toMatchObject({ visibility: "none" });
});

test("setTileLayerVisibility writes at once while no slot write is queued", async () => {
  // The order above costs nothing at rest: a caller reading the layer back in the same step
  // still reads the value it wrote.
  client.addEnrichmentOverlay(asOverlay("pois", [overlaySource("pois-src", "pois-points")]));
  await settle();

  client.setTileLayerVisibility("pois-points", false);

  expect(fake.layoutProps.get("pois-points")).toMatchObject({ visibility: "none" });
});

test("a slot's hillshade is lit, and stays lit across a base-terrain switch", async () => {
  // Hillshade ships as an enrichment, so its layers are the slot's rather than the
  // renderer's own, and the time-of-day shading has to reach them on the mount, on a
  // later illumination change, and again after a switch rebuilds them. It renders as flat
  // relief rather than as an error when it does not.
  client.addEnrichmentOverlay(asOverlay("hillshade", [hillshadeSource()]));
  await settle();

  client.setHillshadeIllumination(135);

  expect(fake.paintProps.get("hillshade-layer")).toMatchObject({
    "hillshade-illumination-anchor": "map",
    "hillshade-illumination-direction": 135,
  });

  fake.paintProps.delete("hillshade-layer");

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.paintProps.get("hillshade-layer")).toMatchObject({
    "hillshade-illumination-anchor": "map",
    "hillshade-illumination-direction": 135,
  });
});

test("a slot's pinned tile URLs are re-applied across a base-terrain switch", async () => {
  // The slider writes a `timestamp` param onto a server-timestamped overlay through
  // setSourceTiles. The slot replays the specification it was mounted with (the
  // manifest's own URLs) so without the pin being re-asserted onto the fresh source, a
  // base-map switch snaps a pinned overlay silently back to "now".
  const pinned = ["https://tiles.test/v1/weather-src/{z}/{x}/{y}?timestamp=2026-01-01T00:00:00Z"];

  client.setCategoryOverlay(asOverlay("weather", [overlaySource("weather-src", "weather-cells")]));
  await settle();

  client.setSourceTiles("weather-src", pinned);

  expect(tilesOf("weather-src")).toEqual(pinned);

  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(tilesOf("weather-src")).toEqual(pinned);
});

describe("a subscriber of the client that throws", () => {
  const fault = new Error("the host's subscriber failed");

  /** Runs `act` with the runtime's microtasks held, and answers what was handed to it. */
  const surfacedBy = (act: () => void): unknown[] => {
    const tasks: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      tasks.push(task);
    });
    try {
      act();
    } finally {
      vi.unstubAllGlobals();
    }

    return tasks.map((task) => {
      try {
        task();
      } catch (thrown) {
        return thrown;
      }

      return undefined;
    });
  };

  /** A client that hands the test the sinks it gives each engine it builds. */
  class SinkClient extends MapLibreClient {
    readonly sinks: {
      boundary?: Parameters<EditEngineFactories["boundary"]>[2];
      segment?: Parameters<EditEngineFactories["segment"]>[2];
      viaPrompt?: Parameters<EditEngineFactories["segment"]>[3];
      waypoint?: Parameters<EditEngineFactories["waypoint"]>[2];
      zone?: Parameters<EditEngineFactories["zone"]>[2];
    } = {};

    constructor(...handed: ConstructorParameters<typeof MapLibreClient>) {
      super(...handed);
      const engines = editEngines;

      bindEditEngines(this, {
        boundary: (seams, options, emit) => {
          this.sinks.boundary = emit;

          return engines.boundary(seams, options, emit);
        },
        refuseBoundary: engines.refuseBoundary,
        refuseSegment: engines.refuseSegment,
        refuseWaypoint: engines.refuseWaypoint,
        refuseZone: engines.refuseZone,
        segment: (seams, options, emit, emitViaPrompt) => {
          this.sinks.segment = emit;
          this.sinks.viaPrompt = emitViaPrompt;

          return engines.segment(seams, options, emit, emitViaPrompt);
        },
        waypoint: (seams, options, emit) => {
          this.sinks.waypoint = emit;

          return engines.waypoint(seams, options, emit);
        },
        zone: (seams, options, emit) => {
          this.sinks.zone = emit;

          return engines.zone(seams, options, emit);
        },
      });
    }
  }

  const triangle: Polygon = {
    coordinates: [
      [
        [6, 45],
        [7, 45],
        [7, 46],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };

  test.each<[string, (on: SinkClient, cb: () => void) => void, (on: SinkClient) => void]>([
    [
      "a segment draft",
      (on, cb) => {
        on.onSegmentDraftChange(cb);
        on.beginSegmentEdit({ color: "#1c7ed6", featureId: "s", mode: "linestring", seedVias: [] });
      },
      (on) => on.sinks.segment?.({ phase: "settled", programmatic: false, route: null, vias: [] }),
    ],
    [
      "a via prompt",
      (on, cb) => {
        on.onSegmentViaPrompt(cb);
        on.beginSegmentEdit({ color: "#1c7ed6", featureId: "s", mode: "linestring", seedVias: [] });
      },
      (on) => on.sinks.viaPrompt?.({ index: 0, lngLat: [6, 45] }),
    ],
    [
      "a waypoint draft change",
      (on, cb) => {
        on.onWaypointDraftChange(cb);
        on.beginWaypointEdit({
          initialColor: "#1c7ed6",
          initialIcon: "map-pin",
          initialLngLat: null,
          mode: "poi-pick",
          waypointId: "w",
        });
      },
      (on) => on.sinks.waypoint?.({ lngLat: [6, 45], poiSeed: null }),
    ],
    [
      "a zone draft",
      (on, cb) => {
        on.onZoneDraftChange(cb);
        on.beginZoneEdit(zoneEditFor("z"));
      },
      (on) =>
        on.sinks.zone?.({
          geometry: triangle,
          mode: "polygon",
          phase: "settled",
          programmatic: true,
        }),
    ],
    [
      "a boundary draft",
      (on, cb) => {
        on.onBoundaryDraftChange(cb);
        on.beginBoundaryEdit({ color: "#1c7ed6", featureId: "r" });
      },
      (on) => on.sinks.boundary?.({ bbox: [6, 45, 7, 46], phase: "settled", programmatic: true }),
    ],
  ])(
    "of %s stops no subscriber after it, and its fault leaves through no engine",
    (_label, subscribe, emit) => {
      const local = new FakeMap();
      const sinking = new SinkClient(createMountayaMapDouble(asMap(local)));
      try {
        let later = 0;
        subscribe(sinking, () => {
          throw fault;
        });
        subscribe(sinking, () => {
          later += 1;
        });
        later = 0;

        const surfaced = surfacedBy(() => {
          expect(() => emit(sinking)).not.toThrow();
        });

        expect(later).toBe(1);
        expect(surfaced).toEqual([fault]);
      } finally {
        sinking.dispose();
      }
    },
  );

  test("of a point pick stops no subscriber after it", () => {
    let later = 0;
    client.onPointPickChange(() => {
      throw fault;
    });
    client.onPointPickChange(() => {
      later += 1;
    });
    client.beginPointPick({ target: "start" });

    const surfaced = surfacedBy(() => {
      expect(() =>
        fake.emitClick({
          lngLat: { lat: 45, lng: 6 },
          point: { x: 0, y: 0 },
          preventDefault: () => {},
        }),
      ).not.toThrow();
    });

    expect(later).toBe(1);
    expect(surfaced).toContain(fault);
  });

  test.each<[string, (cb: () => void) => void, () => void]>([
    ["a camera move", (cb) => void client.onViewportChange(cb), () => fake.emitMove()],
    [
      "the end of a camera move",
      (cb) => void client.onViewportSettle(cb),
      () => fake.emitMoveEnd(),
    ],
    [
      "a click on the map",
      (cb) => void client.onMapClick(cb),
      () =>
        fake.emitClick({
          lngLat: { lat: 45, lng: 6 },
          point: { x: 0, y: 0 },
          preventDefault: () => {},
        }),
    ],
    ["a pointer move", (cb) => void client.onPointerMove(cb), () => fake.emitMouseMove()],
  ])(
    "to %s leaves the renderer's own dispatch standing: the listener after it is told",
    (_label, subscribe, fire) => {
      let later = 0;
      subscribe(() => {
        throw fault;
      });
      subscribe(() => {
        later += 1;
      });

      const surfaced = surfacedBy(() => {
        expect(fire).not.toThrow();
      });

      expect(later).toBe(1);
      expect(surfaced).toContain(fault);
    },
  );
});

describe("a click over a copy of the world", () => {
  // A map panned across the antimeridian keeps counting: over a copy of the world the meridian
  // at -170 reads 190, and the camera's centre reads past 180 with it.
  const overACopy = (): void => {
    fake.center = [185, 10];
    fake.emitClick({
      lngLat: { lat: 10, lng: 190 },
      point: { x: 1900, y: 100 },
      preventDefault: () => {},
    });
  };

  test("reaches a subscriber of onMapClick as the same meridian inside the range", () => {
    const clicks: [number, number][] = [];
    client.onMapClick((lngLat) => clicks.push(lngLat));

    overACopy();

    expect(clicks).toEqual([[-170, 10]]);
  });

  test("reaches the host of a point pick inside the range", () => {
    const picks: [number, number][] = [];
    client.onPointPickChange(({ lngLat }) => picks.push(lngLat));
    client.beginPointPick({ target: "start" });

    overACopy();

    expect(picks).toEqual([[-170, 10]]);
  });

  test("captures the POI under the pointer, on the copy the pointer is over, and hands the host the place inside the range", () => {
    styleLayers(["poi-tourism", "poi_tourism"]);
    fake.queryFeatures = [
      {
        properties: { class: "tourism", name: "Col", subclass: "viewpoint" },
        sourceLayer: "poi_tourism",
      },
    ];
    const drafts: ([number, number] | null)[] = [];
    client.onWaypointDraftChange(({ lngLat }) => drafts.push(lngLat));
    client.beginWaypointEdit({
      initialColor: "#1c7ed6",
      initialIcon: "map-pin",
      initialLngLat: null,
      mode: "poi-pick",
      waypointId: "wp-1",
    });

    overACopy();

    // The hit-test is asked at the pixel the pointer is over, on the copy the camera shows.
    expect(fake.lastQueryPoint).toEqual({ x: 1900, y: 100 });
    expect(drafts).toEqual([[-170, 10]]);
  });

  test("a POI query for a place written inside the range is asked on the copy the camera shows", () => {
    styleLayers(["poi-tourism", "poi_tourism"]);
    fake.center = [185, 10];

    client.queryPoisAt([-170, 10]);

    expect(fake.lastQueryPoint).toEqual({ x: 1900, y: 100 });
  });

  test("reaches a subscriber of onContextMenu as the same meridian inside the range", async () => {
    const seen: [number, number][] = [];
    client.onContextMenu(({ lngLat }) => seen.push(lngLat));
    fake.center = [185, 10];

    fake.emitContextMenu(gesture({ lat: 10, lng: 190 }, { x: 1900, y: 100 }));
    await Promise.resolve();

    expect(seen).toEqual([[-170, 10]]);
  });

  test("reaches a subscriber of onPointerMove as the same meridian inside the range, its pixel as read", () => {
    const moves: { lngLat: [number, number]; point: [number, number] }[] = [];
    client.onPointerMove((move) => moves.push(move));
    fake.center = [185, 10];

    // The fake reads a pixel as its own longitude and latitude.
    fake.emitMouseMove({ x: 190, y: 10 });

    expect(moves).toEqual([{ lngLat: [-170, 10], point: [190, 10] }]);
  });

  test("an overlay query for a place written inside the range is asked on the copy the camera shows", () => {
    client.setOverlayQueryLayers(["weather-cells"]);
    fake.center = [185, 10];

    client.queryOverlayFeaturesAt([-170, 10]);

    expect(fake.lastQueryPoint).toEqual({ x: 1900, y: 100 });
  });

  test("a terrain readout for a place written inside the range is read on the copy the camera shows", () => {
    fake.center = [185, 10];
    const asked: [number, number][] = [];
    // The renderer holds the terrain of the copy it draws, and none of the copy a turn away.
    Object.assign(fake, {
      queryTerrainElevation: (lngLat: [number, number]): number | null => {
        asked.push(lngLat);

        return lngLat[0] > 180 ? 1_200 : null;
      },
    });

    expect(client.sampleOverlayAt([-170, 10])).toEqual({ elevation: 1_200, slope: 0 });
    expect(asked[0]).toEqual([190, 10]);
  });

  test("a zone query for a place written inside the range is asked on the copy the camera shows", async () => {
    client.addTileSources([zoneFillSource()]);
    await settle();
    fake.center = [185, 10];

    client.zoneAtPoint([-170, 10]);

    expect(fake.lastQueryPoint).toEqual({ x: 1900, y: 100 });
  });
});

describe("waitForCategoryOverlay", () => {
  const weather = (): Overlay =>
    asOverlay("weather", [overlaySource("weather-src", "weather-cells")]);

  test("answers true once a host mounts the overlay, a turn after the wait was asked for", async () => {
    // A tool selects an overlay in a store and a binding mounts it in reaction, later than the
    // tool's own turn. A wait for the map to settle resolves at once there, since nothing is in
    // flight yet, so the tool waits for the overlay itself.
    const waiting = client.waitForCategoryOverlay("weather");
    let answered: boolean | null = null;
    void waiting.then((mounted) => {
      answered = mounted;
    });

    await settle();
    expect(answered).toBeNull();

    client.setCategoryOverlay(weather());

    await expect(waiting).resolves.toBe(true);
    expect(fake.sources.has("weather-src")).toBe(true);
  });

  test("answers true at once for the overlay the slot already holds", async () => {
    client.setCategoryOverlay(weather());
    await settle();

    await expect(client.waitForCategoryOverlay("weather")).resolves.toBe(true);
  });

  test("answers true during a base-map switch, ahead of the overlay's return, and the render made next waits for it", async () => {
    // The turns a wait that could answer during the switch would answer in. `settle` waits for
    // the slot writes, and a write queued behind the switch lands only once the style has.
    const turnsDuringSwitch = async (): Promise<void> => {
      for (let turn = 0; turn < 20; turn += 1) {
        await Promise.resolve();
      }
    };
    client.setCategoryOverlay(weather());
    await settle();

    fake.styleLoaded = false;
    client.setBaseTerrain(baseTerrain());
    let answered: boolean | null = null;
    void client.waitForCategoryOverlay("weather").then((mounted) => {
      answered = mounted;
    });
    await turnsDuringSwitch();

    // The slot is what the wait reads: it holds the overlay across the switch, while the style
    // on its way holds none of it yet.
    expect(answered).toBe(true);
    expect(fake.sources.has("weather-src")).toBe(false);

    let rendered = false;
    void client.waitForRender().then(() => {
      rendered = true;
    });
    await turnsDuringSwitch();
    expect(rendered).toBe(false);

    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();

    expect(fake.sources.has("weather-src")).toBe(true);
  });

  test("goes on waiting while another overlay holds the slot, and after the slot is cleared", async () => {
    client.setCategoryOverlay(weather());
    await settle();
    client.setCategoryOverlay(null);
    await settle();

    let answered: boolean | null = null;
    const waiting = client.waitForCategoryOverlay("weather").then((mounted) => {
      answered = mounted;
    });
    client.setCategoryOverlay(asOverlay("snowfall", [overlaySource("snow-src", "snow-cells")]));
    await settle();

    expect(answered).toBeNull();

    client.setCategoryOverlay(weather());
    await waiting;

    expect(answered).toBe(true);
  });

  test("answers false when its signal aborts first, and the mount that follows tells nobody", async () => {
    const abort = new AbortController();
    const waiting = client.waitForCategoryOverlay("weather", { signal: abort.signal });

    abort.abort();

    await expect(waiting).resolves.toBe(false);

    // Nothing is held for a wait that ended: the renderer's waits are read by name.
    const renderer: unknown = Reflect.get(client, "overlay");
    const waits: unknown =
      renderer instanceof OverlayRenderer ? Reflect.get(renderer, "overlayMountWaits") : null;
    expect(waits instanceof Map ? waits.size : null).toBe(0);

    client.setCategoryOverlay(weather());
    await settle();
  });

  test("answers false at once under a signal already aborted, and true under one for an overlay already drawn", async () => {
    const aborted = AbortSignal.abort();

    await expect(client.waitForCategoryOverlay("weather", { signal: aborted })).resolves.toBe(
      false,
    );

    client.setCategoryOverlay(weather());
    await settle();

    await expect(client.waitForCategoryOverlay("weather", { signal: aborted })).resolves.toBe(true);
  });

  test("answers false on dispose, and at once on a disposed client", async () => {
    const waiting = client.waitForCategoryOverlay("weather");

    client.dispose();

    await expect(waiting).resolves.toBe(false);
    await expect(client.waitForCategoryOverlay("weather")).resolves.toBe(false);
  });

  test("an enrichment mounted under the same slug is not the category overlay", async () => {
    let answered: boolean | null = null;
    void client.waitForCategoryOverlay("weather").then((mounted) => {
      answered = mounted;
    });

    client.addEnrichmentOverlay(weather());
    await settle();

    expect(answered).toBeNull();
  });

  test("answers false at once on a disposed client, for an overlay it had drawn", async () => {
    // The slot still records the overlay the client drew last, on a map that is gone.
    client.setCategoryOverlay(weather());
    await settle();
    client.dispose();

    await expect(client.waitForCategoryOverlay("weather")).resolves.toBe(false);
  });

  test("asked while the clear of the drawn overlay is queued, it reads the slot once the queue has run", async () => {
    client.setCategoryOverlay(weather());
    await settle();
    client.setCategoryOverlay(null);

    // The slot still records the overlay, and its clear is a turn away: the map holds none of
    // it once the queue has run, so nobody is told that it is drawn.
    const abort = new AbortController();
    let answered: boolean | null = null;
    const waiting = client
      .waitForCategoryOverlay("weather", { signal: abort.signal })
      .then((mounted) => {
        answered = mounted;
      });
    await settle();

    expect({ answered, drawn: fake.sources.has("weather-src") }).toEqual({
      answered: null,
      drawn: false,
    });

    abort.abort();
    await waiting;

    expect(answered).toBe(false);
  });

  test("asked while another overlay is queued over the drawn one, it goes on waiting", async () => {
    client.setCategoryOverlay(weather());
    await settle();
    client.setCategoryOverlay(asOverlay("snowfall", [overlaySource("snow-src", "snow-cells")]));

    let answered: boolean | null = null;
    void client.waitForCategoryOverlay("weather").then((mounted) => {
      answered = mounted;
    });

    await expect(client.waitForCategoryOverlay("snowfall")).resolves.toBe(true);
    expect({ answered, drawn: fake.sources.has("weather-src") }).toEqual({
      answered: null,
      drawn: false,
    });
  });

  test("a mount with a clear queued behind it tells nobody that the overlay is drawn", async () => {
    let answered: boolean | null = null;
    void client.waitForCategoryOverlay("weather").then((mounted) => {
      answered = mounted;
    });

    client.setCategoryOverlay(weather());
    client.setCategoryOverlay(null);
    await settle();

    expect({ answered, drawn: fake.sources.has("weather-src") }).toEqual({
      answered: null,
      drawn: false,
    });
  });

  test("asked while the mount of the overlay is queued, it answers true with the overlay on the map", async () => {
    client.setCategoryOverlay(weather());

    await expect(client.waitForCategoryOverlay("weather")).resolves.toBe(true);
    expect(fake.sources.has("weather-src")).toBe(true);
  });

  test("asked under a signal already aborted while a slot write is queued, it answers false at once", async () => {
    client.setCategoryOverlay(weather());
    await settle();
    client.setCategoryOverlay(null);

    await expect(
      client.waitForCategoryOverlay("weather", { signal: AbortSignal.abort() }),
    ).resolves.toBe(false);
  });

  test("a wait that ends true holds nothing for it, and takes its listener off the signal", async () => {
    const abort = new AbortController();
    const removed = vi.spyOn(abort.signal, "removeEventListener");
    const waiting = client.waitForCategoryOverlay("weather", { signal: abort.signal });

    client.setCategoryOverlay(weather());

    await expect(waiting).resolves.toBe(true);
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));

    const renderer: unknown = Reflect.get(client, "overlay");
    const waits: unknown =
      renderer instanceof OverlayRenderer ? Reflect.get(renderer, "overlayMountWaits") : null;
    expect(waits instanceof Map ? waits.size : null).toBe(0);
  });
});

describe("a pinned overlay cleared and mounted again", () => {
  const pinned = ["https://tiles.test/v1/weather-src/{z}/{x}/{y}?timestamp=2026-01-01T00:00:00Z"];
  const weather = (): Overlay =>
    asOverlay("weather", [overlaySource("weather-src", "weather-cells")]);

  test("under the same slug it is drawn at the instant it was pinned to", async () => {
    // A host that states its overlay again (a manifest answered anew, an entitlement that
    // flips) clears the slot and mounts the same overlay. The instant its reader pinned is
    // still the one on screen, and nothing writes it a second time.
    client.setCategoryOverlay(weather());
    await settle();
    client.setSourceTiles("weather-src", pinned);

    client.setCategoryOverlay(null);
    client.setCategoryOverlay(weather());
    await settle();

    expect(tilesOf("weather-src")).toEqual(pinned);
  });

  test("a pin set while the clear and the mount are still queued is the one drawn", async () => {
    client.setCategoryOverlay(weather());
    await settle();

    // The clear runs on the renderer's queue, after the pin below is recorded.
    client.setCategoryOverlay(null);
    client.setCategoryOverlay(weather());
    client.setSourceTiles("weather-src", pinned);
    await settle();

    expect(tilesOf("weather-src")).toEqual(pinned);
  });

  test("a pin set while the overlay is off replaces the one it left with", async () => {
    const later = ["https://tiles.test/v1/weather-src/{z}/{x}/{y}?timestamp=2026-01-02T00:00:00Z"];
    client.setCategoryOverlay(weather());
    await settle();
    client.setSourceTiles("weather-src", pinned);
    client.setCategoryOverlay(null);
    await settle();

    client.setSourceTiles("weather-src", later);
    client.setCategoryOverlay(weather());
    await settle();

    expect(tilesOf("weather-src")).toEqual(later);
  });

  test("the pin survives a base-map switch made while the overlay is off", async () => {
    client.setCategoryOverlay(weather());
    await settle();
    client.setSourceTiles("weather-src", pinned);
    client.setCategoryOverlay(null);
    await settle();

    client.setBaseTerrain(baseTerrain());
    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();
    expect(fake.sources.has("weather-src")).toBe(false);

    client.setCategoryOverlay(weather());
    await settle();

    expect(tilesOf("weather-src")).toEqual(pinned);
  });

  test("another overlay mounted after the clear, on a source id the first pinned, is born on the manifest's URLs", async () => {
    // The pin describes one overlay. Kept for the next one to reuse the source id, it would be
    // born serving a timestamp nobody chose for it.
    client.setCategoryOverlay(weather());
    await settle();
    client.setSourceTiles("weather-src", pinned);
    client.setCategoryOverlay(null);
    await settle();

    client.setCategoryOverlay(asOverlay("snowfall", [overlaySource("weather-src", "snow-cells")]));
    await settle();

    expect(tilesOf("weather-src")).toEqual(["https://tiles.test/v1/weather-src/{z}/{x}/{y}"]);

    // And the first overlay, back after the other, starts from the manifest's URLs too.
    client.setCategoryOverlay(weather());
    await settle();

    expect(tilesOf("weather-src")).toEqual(["https://tiles.test/v1/weather-src/{z}/{x}/{y}"]);
  });

  test("an enrichment removed and added again under its slug keeps its pin", async () => {
    const stamped = ["https://tiles.test/v1/radar-src/{z}/{x}/{y}?timestamp=2026-01-01T00:00:00Z"];
    const radar = (): Overlay => asOverlay("radar", [overlaySource("radar-src", "radar-cells")]);
    client.addEnrichmentOverlay(radar());
    await settle();
    client.setSourceTiles("radar-src", stamped);

    client.removeEnrichmentOverlay("radar");
    client.addEnrichmentOverlay(radar());
    await settle();

    expect(tilesOf("radar-src")).toEqual(stamped);
  });
});

test("one overlay replacing another forgets the pin, without passing through a clear", async () => {
  // The exclusive slot can change hands without ever being cleared, which is the path a user
  // takes switching straight from one overlay to another. The pin belongs to the drawing that
  // set it, so an overlay arriving on a source id the previous one pinned must be born on the
  // manifest's URLs: otherwise it serves a timestamp chosen for something else, and stale
  // tiles are the only symptom.
  const pinned = ["https://tiles.test/v1/shared-src/{z}/{x}/{y}?timestamp=2026-01-01T00:00:00Z"];

  client.setCategoryOverlay(asOverlay("weather", [overlaySource("shared-src", "weather-cells")]));
  await settle();

  client.setSourceTiles("shared-src", pinned);

  expect(tilesOf("shared-src")).toEqual(pinned);

  client.setCategoryOverlay(asOverlay("snowfall", [overlaySource("shared-src", "snow-cells")]));
  await settle();

  expect(tilesOf("shared-src")).toEqual(["https://tiles.test/v1/shared-src/{z}/{x}/{y}"]);

  // And the forgetting is scoped to what actually departed: a base-map switch after it still
  // replays the incoming overlay rather than dropping it along with the pin.
  client.setBaseTerrain(baseTerrain());
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(tilesOf("shared-src")).toEqual(["https://tiles.test/v1/shared-src/{z}/{x}/{y}"]);
});

describe("the view client, which holds no edit engine", () => {
  let view: MapLibreViewClient;

  beforeEach(() => {
    view = new MapLibreViewClient(createMountayaMapDouble(asMap(fake)));
  });

  afterEach(() => {
    view.dispose();
  });

  test("the editor's client is a view client, so what holds for one member holds for both", () => {
    expect(client).toBeInstanceOf(MapLibreViewClient);
    expect(view).not.toBeInstanceOf(MapLibreClient);
  });

  test.each([
    [
      "beginSegmentEdit",
      (): void =>
        view.beginSegmentEdit({
          color: "#1c7ed6",
          featureId: "seg-1",
          mode: "linestring",
          seedVias: editVias,
        }),
    ],
    [
      "beginWaypointEdit",
      (): void =>
        view.beginWaypointEdit({
          initialColor: "#1c7ed6",
          initialIcon: "map-pin",
          initialLngLat: null,
          mode: "poi-pick",
          waypointId: "wp-1",
        }),
    ],
    ["beginZoneEdit", (): void => view.beginZoneEdit(zoneEditFor("zone-1"))],
    [
      "beginBoundaryEdit",
      (): void => view.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" }),
    ],
  ])("%s is refused by name, and names the entry whose client edits", (method, begin) => {
    // A host that took the view client and then asks for an edit has to be told which class
    // edits, where it had to guess from a drawing that never appeared.
    expect(begin).toThrow(MountayaElementsError);
    expect(begin).toThrow(`MapLibreViewClient.${method}`);
    expect(begin).toThrow('"@mountaya/elements/editor"');
  });

  test("a refused edit leaves the client as it was: nothing armed, and the base map still switches", () => {
    expect(() => view.beginZoneEdit(zoneEditFor("zone-1"))).toThrow(MountayaElementsError);

    expect(view.isZoneEditing()).toBe(false);

    // An edit holds the base-map lock from the moment it is armed. A refused one never armed,
    // so a switch asked for next goes through.
    const setStyle = vi.spyOn(fake, "setStyle");
    view.setBaseTerrain(baseTerrain());

    expect(setStyle).toHaveBeenCalledTimes(1);
  });

  test("a point pick draws nothing, so the view client arms one", () => {
    const picked: [number, number][] = [];
    view.onPointPickChange((change) => picked.push(change.lngLat));

    view.beginPointPick({ target: "start" });
    fake.emitClick({
      lngLat: { lat: 45.85, lng: 6.88 },
      point: { x: 10, y: 10 },
      preventDefault: () => {},
    });

    expect(picked).toEqual([[6.88, 45.85]]);

    view.endPointPick();
  });
});

describe("a begin refused before the edit it would replace is ended", () => {
  /** square is a closed ring with no hole, the seed every zone mode draws. */
  const square: Polygon = {
    coordinates: [
      [
        [6, 45],
        [6, 46],
        [7, 46],
        [7, 45],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };

  test.each([
    ["point", "TerraDrawPointWaypointEngine"],
    ["poi-pick", "PoiPickWaypointEngine"],
  ] as const)(
    "a %s waypoint begin refused for its initialLngLat leaves the open waypoint edit standing",
    (mode, owner) => {
      client.beginWaypointEdit({
        initialColor: "#1c7ed6",
        initialIcon: "map-pin",
        initialLngLat: [6, 45],
        mode: "poi-pick",
        waypointId: "wp-1",
      });

      expect(() =>
        client.beginWaypointEdit({
          initialColor: "#1c7ed6",
          initialIcon: "map-pin",
          initialLngLat: [Number.NaN, 45],
          mode,
          waypointId: "wp-2",
        }),
      ).toThrow(`${owner}: initialLngLat is [NaN,45]`);

      expect(client.isWaypointEditing("wp-1")).toBe(true);
      expect(client.getWaypointDraft()?.lngLat).toEqual([6, 45]);
    },
  );

  test.each([
    [
      "a hole",
      {
        coordinates: [...square.coordinates, square.coordinates[0] ?? []],
        type: "Polygon",
      } satisfies Polygon,
      "TerraDrawZoneEngine: seedGeometry holds 2 rings",
    ],
    [
      "a point",
      { coordinates: [6, 45], type: "Point" },
      "TerraDrawZoneEngine: seedGeometry is a Point",
    ],
  ] as const)(
    "a zone begin refused for a seed with %s leaves the open zone edit standing",
    (_what, seed, message) => {
      client.beginZoneEdit({
        color: "#f03e3e",
        featureId: "zone-1",
        mode: "polygon",
        seedGeometry: square,
      });

      expect(() =>
        client.beginZoneEdit({
          color: "#f03e3e",
          featureId: "zone-2",
          mode: "polygon",
          // A caller with no type-check hands a geometry of any kind.
          seedGeometry: seed as Polygon,
        }),
      ).toThrow(message);

      expect(client.isZoneEditing("zone-1")).toBe(true);
      expect(client.getZoneDraft()?.geometry).toEqual(square);
    },
  );

  test("a directions begin refused for a seed via no map can place leaves the open segment edit standing", () => {
    client.beginSegmentEdit({
      color: "#1c7ed6",
      featureId: "seg-1",
      mode: "linestring",
      seedVias: editVias,
    });

    expect(() =>
      client.beginSegmentEdit({
        activitySlug: "hiking",
        color: "#fa5252",
        featureId: "seg-2",
        mode: "directions",
        routeFn: pendingRoute,
        seedVias: [
          [0, 0],
          [6, 120],
        ],
      }),
    ).toThrow("DirectionsSegmentEngine: seedVias[1] is [6,120]");

    expect(client.isSegmentEditing("seg-1")).toBe(true);
    expect(directionsInstances.length).toBe(0);
  });

  test("a freehand begin refused for a pin no map can place leaves the open segment edit standing", () => {
    client.beginSegmentEdit({
      color: "#1c7ed6",
      featureId: "seg-1",
      mode: "linestring",
      seedVias: editVias,
    });

    expect(() =>
      client.beginSegmentEdit({
        color: "#1c7ed6",
        featureId: "seg-2",
        mode: "linestring",
        pinnedStart: [Number.NaN, 45],
        seedVias: editVias,
      }),
    ).toThrow("TerraDrawLinestringSegmentEngine: pinnedStart is [NaN,45]");

    expect(client.isSegmentEditing("seg-1")).toBe(true);
  });

  test.each([
    ["directions", "DirectionsSegmentEngine"],
    ["linestring", "TerraDrawLinestringSegmentEngine"],
  ] as const)(
    "a %s segment begin refused for its colour leaves the open segment edit standing",
    (mode, owner) => {
      client.beginSegmentEdit({
        color: "#1c7ed6",
        featureId: "seg-1",
        mode: "linestring",
        seedVias: editVias,
      });

      expect(() =>
        client.beginSegmentEdit({
          activitySlug: "hiking",
          color: "red",
          featureId: "seg-2",
          mode,
          routeFn: pendingRoute,
          seedVias: editVias,
        }),
      ).toThrow(`${owner}: color is "red"`);

      expect(client.isSegmentEditing("seg-1")).toBe(true);
      expect(directionsInstances.length).toBe(0);
    },
  );

  test("a zone begin refused for its colour leaves the open zone edit standing", () => {
    client.beginZoneEdit({
      color: "#f03e3e",
      featureId: "zone-1",
      mode: "polygon",
      seedGeometry: square,
    });

    expect(() =>
      client.beginZoneEdit({
        color: "red",
        featureId: "zone-2",
        mode: "polygon",
        // Another shape, so the begin is no re-key of the zone that stands.
        seedGeometry: {
          ...square,
          coordinates: [[...(square.coordinates[0] ?? []).slice(0, 3), [6, 45]]],
        },
      }),
    ).toThrow('TerraDrawZoneEngine: color is "red"');

    expect(client.isZoneEditing("zone-1")).toBe(true);
    expect(client.getZoneDraft()?.geometry).toEqual(square);
  });

  test("a boundary begin refused for its colour leaves the open boundary edit standing", () => {
    client.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" });

    expect(() => client.beginBoundaryEdit({ color: "red", featureId: "region-2" })).toThrow(
      'TerraDrawBoundaryEngine: color is "red"',
    );

    expect(client.isBoundaryEditing()).toBe(true);
  });

  test("a segment begin that repeats the edit that stands refuses what its engine would refuse", () => {
    const begin = (color: string): void =>
      client.beginSegmentEdit({
        color,
        featureId: "seg-1",
        mode: "linestring",
        seedVias: editVias,
      });
    begin("#1c7ed6");

    expect(() => begin("red")).toThrow('TerraDrawLinestringSegmentEngine: color is "red"');

    expect(client.isSegmentEditing("seg-1")).toBe(true);
  });

  test("a waypoint begin that repeats the edit that stands refuses what its engine would refuse", () => {
    const begin = (initialLngLat: [number, number]): void =>
      client.beginWaypointEdit({
        initialColor: "#1c7ed6",
        initialIcon: "map-pin",
        initialLngLat,
        mode: "poi-pick",
        waypointId: "wp-1",
      });
    begin([6, 45]);

    expect(() => begin([Number.NaN, 45])).toThrow(
      "PoiPickWaypointEngine: initialLngLat is [NaN,45]",
    );

    expect(client.isWaypointEditing("wp-1")).toBe(true);
    expect(client.getWaypointDraft()?.lngLat).toEqual([6, 45]);
  });

  test("a boundary begin that repeats the edit that stands refuses what its engine would refuse", () => {
    client.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" });

    expect(() => client.beginBoundaryEdit({ color: "red", featureId: "region-1" })).toThrow(
      'TerraDrawBoundaryEngine: color is "red"',
    );

    expect(client.isBoundaryEditing()).toBe(true);
  });

  test("a directions begin whose seed starts elsewhere than its pinned start opens on the pin", () => {
    client.beginSegmentEdit({
      activitySlug: "hiking",
      color: "#fa5252",
      featureId: "seg-2",
      mode: "directions",
      pinnedStart: [5, 45],
      routeFn: pendingRoute,
      seedVias: [
        [6, 45],
        [7, 45],
      ],
    });

    expect(client.isSegmentEditing("seg-2")).toBe(true);
    expect(client.getSegmentDraft()).toEqual([
      [5, 45],
      [7, 45],
    ]);
  });

  test("a segment begun in a three-digit colour draws it as its six-digit form", () => {
    expect(() =>
      client.beginSegmentEdit({
        color: "#f0a",
        featureId: "seg-1",
        mode: "linestring",
        seedVias: editVias,
      }),
    ).not.toThrow();

    expect(client.isSegmentEditing("seg-1")).toBe(true);
  });
});

describe("a client disposed over a map that lives on", () => {
  test("a client built after it over the same map hears the map's clicks", () => {
    const map = createMountayaMapDouble(asMap(fake));
    new MapLibreClient(map).dispose();
    const next = new MapLibreClient(map);
    const clicks: [number, number][] = [];
    next.onMapClick((lngLat) => clicks.push(lngLat));

    fake.emitClick(gesture({ lat: 45, lng: 6 }, { x: 0, y: 0 }));

    expect(clicks).toEqual([[6, 45]]);
    next.dispose();
  });

  test("leaves every listener another owner attached through the map's events", () => {
    const map = createMountayaMapDouble(asMap(fake));
    let heard = 0;
    map.events.on("click", () => {
      heard += 1;
    });
    const owned = new MapLibreClient(map);
    owned.onMapClick(() => {
      throw new Error("a disposed client's listener ran");
    });

    owned.dispose();
    fake.emitClick(gesture({ lat: 45, lng: 6 }, { x: 0, y: 0 }));

    expect(heard).toBe(1);
  });
});

describe("a disposed client", () => {
  test("adds no profile marker to the map", () => {
    client.dispose();

    client.setProfileMarker([6.88, 45.85]);

    expect(markerInstances).toHaveLength(0);
  });

  test("adds no bearing marker to the map", () => {
    fake.loadedState = true;
    client.dispose();

    client.setMiniBearingMarker([6.88, 45.85], 90);

    expect(markerInstances).toHaveLength(0);
  });

  test("puts no pointer-leave listener on the canvas, and hands back an unsubscribe that does nothing", () => {
    const leaveListeners = new Set<() => void>();
    Object.assign(fake.canvas, {
      addEventListener: (_type: string, listener: () => void) => leaveListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => leaveListeners.delete(listener),
    });
    client.dispose();

    const unsubscribe = client.onPointerLeave(() => {});

    expect(leaveListeners.size).toBe(0);
    expect(() => unsubscribe()).not.toThrow();
  });

  test("moves no camera for a fix that lands after the dispose, and answers it as unavailable", async () => {
    type Answer = (position: {
      coords: { accuracy: number; latitude: number; longitude: number };
    }) => void;
    const pending: { answer: Answer | null } = { answer: null };
    vi.stubGlobal("navigator", {
      geolocation: {
        getCurrentPosition: (success: Answer) => {
          pending.answer = success;
        },
      },
    });
    const located = client.tryGeolocate();
    client.dispose();
    pending.answer?.({
      coords: { accuracy: 25, latitude: 45.85, longitude: 6.88 },
    });

    await expect(located).resolves.toEqual({ ok: false, reason: "unavailable" });
    expect(fake.flyToCalls).toEqual([]);
  });
});

test("a drag's drafts inside one frame rewrite the live direction indicator once, with the last line", () => {
  const frames = captureFrames();
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  mockDraw?.emitInteractiveChange(editVias);
  frames.run();
  const source = fake.getSource("itinerary-direction-source") as {
    data: { features: { geometry: { coordinates: number[][] } }[] };
    setData: (data: unknown) => void;
  };
  const setData = vi.spyOn(source, "setData");

  const last = [
    [0, 0],
    [12, 3],
  ];
  mockDraw?.emitInteractiveChange([
    [0, 0],
    [10, 1],
  ]);
  mockDraw?.emitInteractiveChange([
    [0, 0],
    [11, 2],
  ]);
  mockDraw?.emitInteractiveChange(last);
  expect(setData).not.toHaveBeenCalled();

  frames.run();

  expect(setData).toHaveBeenCalledTimes(1);
  expect(source.data.features[0]?.geometry.coordinates).toEqual(last);
});

test("a line drawn while the style a switch brings loads waits for that style", async () => {
  const frames = captureFrames();
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  mockDraw?.emitInteractiveChange(editVias);
  frames.run();
  // A drag's line waits for the next frame.
  const last = [
    [0, 0],
    [12, 3],
  ];
  mockDraw?.emitInteractiveChange(last);

  // The frame comes once a switch has asked for another style. A style on its way holds no
  // source of the one before, and refuses one in MapLibre's own words until it has loaded. The
  // style a lost WebGL context brings back is announced as the same reload.
  switchBaseTerrainDespiteEditLock({ styleUrl: "https://tiles.test/styles/winter.json" });
  fake.sources.delete("itinerary-direction-source");
  const addSource = fake.addSource.bind(fake);
  vi.spyOn(fake, "addSource").mockImplementation((id: string, source: unknown) => {
    if (!fake.styleLoaded) {
      throw new Error("Style is not done loading.");
    }
    addSource(id, source);
  });

  expect(() => frames.run()).not.toThrow();
  expect(fake.sources.has("itinerary-direction-source")).toBe(false);

  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  const source = fake.getSource("itinerary-direction-source") as {
    data: { features: { geometry: { coordinates: number[][] } }[] };
  };
  expect(source.data.features[0]?.geometry.coordinates).toEqual(last);
});

test("an end of the segment edit while a style loads takes the indicator off that style once it has", async () => {
  const frames = captureFrames();
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  mockDraw?.emitInteractiveChange(editVias);
  frames.run();
  // The style a lost WebGL context brings back carries the indicator as it stood, and refuses
  // to give up a source until it has loaded. A switch's style is announced as the same reload.
  switchBaseTerrainDespiteEditLock({ styleUrl: "https://tiles.test/styles/winter.json" });
  const carried = { setData: vi.fn(), type: "geojson" };
  fake.sources.set("itinerary-direction-source", carried);
  const addSource = vi.spyOn(fake, "addSource");
  const removeSource = fake.removeSource.bind(fake);
  vi.spyOn(fake, "removeSource").mockImplementation((id: string) => {
    if (!fake.styleLoaded) {
      throw new Error("Style is not done loading.");
    }
    removeSource(id);
  });

  expect(() => client.endSegmentEdit()).not.toThrow();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  // The ended edit's line is drawn on no style again: the indicator is only taken off.
  expect(carried.setData).not.toHaveBeenCalled();
  expect(addSource).not.toHaveBeenCalledWith("itinerary-direction-source", expect.anything());
  expect(fake.sources.has("itinerary-direction-source")).toBe(false);
});

test("a client disposed while a style loads takes the indicator off that style once it has", async () => {
  const frames = captureFrames();
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  mockDraw?.emitInteractiveChange(editVias);
  frames.run();
  // The style a lost WebGL context brings back carries the indicator as it stood, so the map
  // the host keeps would hold it with no owner once the client is gone.
  switchBaseTerrainDespiteEditLock({ styleUrl: "https://tiles.test/styles/winter.json" });
  fake.sources.set("itinerary-direction-source", { setData: vi.fn(), type: "geojson" });
  const removeSource = fake.removeSource.bind(fake);
  vi.spyOn(fake, "removeSource").mockImplementation((id: string) => {
    if (!fake.styleLoaded) {
      throw new Error("Style is not done loading.");
    }
    removeSource(id);
  });

  expect(() => client.dispose()).not.toThrow();
  fake.styleLoaded = true;
  fake.emitStyleLoad();
  await settle();

  expect(fake.sources.has("itinerary-direction-source")).toBe(false);
});

test("an end of the segment edit drops the indicator frame still waiting", () => {
  const frames = captureFrames();
  client.beginSegmentEdit({
    color: "#1c7ed6",
    featureId: "seg-1",
    mode: "linestring",
    seedVias: editVias,
  });
  mockDraw?.emitInteractiveChange(editVias);
  frames.run();
  mockDraw?.emitInteractiveChange([
    [0, 0],
    [12, 3],
  ]);

  client.endSegmentEdit();

  expect(frames.pending()).toBe(0);
  expect(fake.sources.has("itinerary-direction-source")).toBe(false);
});

describe("a client disposed with an edit open", () => {
  // A client is disposed as its mount goes, whatever is open on it. Its own listeners, the edit's
  // drawing library and its overlay renderer are released in every case, and a second dispose
  // finds nothing left to release.

  /** opened arms one kind of edit on the client, on a style that has loaded. */
  const opened = async (open: () => void): Promise<void> => {
    client.addTileSources([zonesGeometrySource(), itinerariesSource()]);
    fake.styleLoaded = true;
    fake.emitStyleLoad();
    await settle();
    open();
  };

  test.each([
    [
      "a drawn segment edit",
      (): void =>
        client.beginSegmentEdit({
          color: "#1c7ed6",
          featureId: "seg-1",
          mode: "linestring",
          seedVias: editVias,
        }),
    ],
    [
      "a routed segment edit",
      (): void =>
        client.beginSegmentEdit({
          activitySlug: "hiking",
          color: "#1c7ed6",
          featureId: "seg-1",
          mode: "directions",
          routeFn: pendingRoute,
          seedVias: editVias,
        }),
    ],
    [
      "a waypoint edit",
      (): void =>
        client.beginWaypointEdit({
          initialColor: "#1c7ed6",
          initialIcon: "map-pin",
          initialLngLat: null,
          mode: "poi-pick",
          waypointId: "wp-1",
        }),
    ],
    ["a zone edit", (): void => client.beginZoneEdit(zoneEditFor("zone-1"))],
    [
      "a boundary edit",
      (): void => client.beginBoundaryEdit({ color: "#1c7ed6", featureId: "region-1" }),
    ],
    ["a point pick", (): void => client.beginPointPick({ target: "start" })],
  ])(
    "with %s open, throws nothing and lets go of its listeners and its overlay",
    async (_open, open) => {
      await opened(open);
      const zooms: number[] = [];
      client.onViewportChange((viewport) => zooms.push(viewport.zoom));
      const overlay = client.waitForCategoryOverlay("weather");

      expect(() => client.dispose()).not.toThrow();

      fake.emitMove();
      expect(zooms).toEqual([]);
      expect(fake.moveHandlers.size).toBe(0);
      await expect(overlay).resolves.toBe(false);
      expect(() => client.dispose()).not.toThrow();
    },
  );

  test("with a zone edit whose library throws as it stops, throws nothing, releases the rest, and surfaces the fault on a microtask", async () => {
    // MapLibre holds no style while the renderer's WebGL context is lost, and a removal made
    // then throws from inside the library's stop, as this one does once it has stopped.
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    try {
      await opened(() => client.beginZoneEdit(zoneEditFor("zone-1")));
      // The double of the zone's library is the one started last. Its stop is reached through
      // the class the suite mocks, which the shared handle does not type.
      const library = mockDraw as unknown as { stop: () => void; stopped: boolean };
      const stop = library.stop.bind(library);
      const fault = new TypeError("Cannot read properties of null (reading 'removeLayer')");
      const stopping = vi.spyOn(library, "stop").mockImplementation(() => {
        stop();
        throw fault;
      });
      const zooms: number[] = [];
      client.onViewportChange((viewport) => zooms.push(viewport.zoom));
      const overlay = client.waitForCategoryOverlay("weather");

      expect(() => client.dispose()).not.toThrow();

      // The library was asked to stop, and did, before its map write failed.
      expect(stopping).toHaveBeenCalledOnce();
      expect(library.stopped).toBe(true);
      // The client's listeners went with the event engine, and the overlay's waits ended.
      fake.emitMove();
      expect(zooms).toEqual([]);
      expect(fake.moveHandlers.size).toBe(0);
      await expect(overlay).resolves.toBe(false);
      // The zone layers are handed back with no edit filter.
      expect(fake.filters.get(ZONE_OUTLINE_LAYER)).toBeNull();
      // The fault leaves the dispose and reaches the runtime, once.
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(fault);

      // A second dispose finds nothing left to release.
      expect(() => client.dispose()).not.toThrow();
      expect(stopping).toHaveBeenCalledOnce();
      expect(surfaced).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("over a map whose own events went first, still ends the edit it holds", () => {
    // The client's listeners read as gone once the map's are, which a host that destroys its
    // map before it disposes the client brings about. The edit is the client's all the same.
    const map = createMountayaMapDouble(asMap(fake));
    const owned = new MapLibreClient(map);
    owned.beginZoneEdit(zoneEditFor("zone-2"));
    const library = mockDraw as unknown as { stopped: boolean };
    // The double's events are the engine a map's are, published as the narrower surface.
    if (!(map.events instanceof MapEventEngine)) {
      throw new Error("the map double's events are no MapEventEngine to dispose");
    }

    map.events.dispose();
    owned.dispose();

    expect(library.stopped).toBe(true);
  });
});

describe("the live restricted stretches of a segment edit", () => {
  const ROAD_ACCESS_SOURCE = "itinerary-road-access-source";

  /** A client that hands the test the sink its segment engine pushes drafts at. */
  class SegmentSinkClient extends MapLibreClient {
    sink: Parameters<EditEngineFactories["segment"]>[2] | undefined;

    constructor(...handed: ConstructorParameters<typeof MapLibreClient>) {
      super(...handed);
      bindEditEngines(this, {
        ...editEngines,
        segment: (seams, options, emit, emitViaPrompt) => {
          this.sink = emit;

          return editEngines.segment(seams, options, emit, emitViaPrompt);
        },
      });
    }
  }

  /** A routed line of three positions whose first stretch carries the given access values. */
  const routed = (values: RoadAccessInfo["values"]): SegmentRoute => ({
    distance: 300,
    duration: 200,
    geometry: {
      coordinates: [
        [6.8, 45.9],
        [6.81, 45.9],
        [6.82, 45.9],
      ],
      type: "LineString",
    },
    roadAccessInfo: [{ from_index: 0, to_index: 1, values }],
  });

  /** The kinds the live source holds, in its order. */
  const liveKinds = (map: FakeMap): unknown[] => {
    const source = map.sources.get(ROAD_ACCESS_SOURCE) as
      | { data: { features: { properties: { kind: string } }[] } }
      | undefined;

    return source?.data.features.map((feature) => feature.properties.kind) ?? [];
  };

  let local: FakeMap;
  let sinking: SegmentSinkClient;

  beforeEach(() => {
    local = new FakeMap();
    sinking = new SegmentSinkClient(createMountayaMapDouble(asMap(local)));
    sinking.beginSegmentEdit({
      color: "#1c7ed6",
      featureId: "s",
      mode: "linestring",
      seedVias: [],
    });
  });

  afterEach(() => {
    sinking.dispose();
  });

  test("a draft's route stripes its restricted stretches, grouped into the kind each is shown as", () => {
    const vias = [
      [6.8, 45.9],
      [6.82, 45.9],
    ];

    sinking.sink?.({
      phase: "settled",
      programmatic: true,
      route: routed(["destination", "private"]),
      vias,
    });

    expect(liveKinds(local)).toEqual(["private"]);
    expect(local.layers.has("itinerary-road-access-stripe")).toBe(true);
    expect(local.layers.has("itinerary-road-access-icon")).toBe(true);
  });

  test("a draft that carries the route already drawn writes nothing", () => {
    const route = routed(["no"]);
    const vias = [
      [6.8, 45.9],
      [6.82, 45.9],
    ];
    sinking.sink?.({ phase: "settled", programmatic: true, route, vias });
    const drawn = local.sources.get(ROAD_ACCESS_SOURCE) as { data: unknown };
    const data = drawn.data;

    // A drag reports a draft on every move, carrying the last route until a new one answers.
    sinking.sink?.({ phase: "live", programmatic: false, route, vias: [[6.8, 45.9]] });

    expect(drawn.data).toBe(data);
    expect(local.addedSourceIds.filter((id) => id === ROAD_ACCESS_SOURCE)).toHaveLength(1);
  });

  test("a route that crosses none, or no route, takes the stretches off", () => {
    const vias = [
      [6.8, 45.9],
      [6.82, 45.9],
    ];
    sinking.sink?.({ phase: "settled", programmatic: true, route: routed(["private"]), vias });

    // A permissive way is information, not a restriction.
    sinking.sink?.({ phase: "settled", programmatic: true, route: routed(["permissive"]), vias });
    expect(local.sources.has(ROAD_ACCESS_SOURCE)).toBe(false);

    sinking.sink?.({ phase: "settled", programmatic: true, route: routed(["permit"]), vias });
    expect(liveKinds(local)).toEqual(["permit"]);

    sinking.sink?.({ phase: "settled", programmatic: true, route: null, vias });
    expect(local.sources.has(ROAD_ACCESS_SOURCE)).toBe(false);
  });

  test("the end of the edit hands the stretches back to the tiles", () => {
    sinking.sink?.({
      phase: "settled",
      programmatic: true,
      route: routed(["service"]),
      vias: [
        [6.8, 45.9],
        [6.82, 45.9],
      ],
    });
    expect(liveKinds(local)).toEqual(["service"]);

    sinking.endSegmentEdit();

    expect(local.sources.has(ROAD_ACCESS_SOURCE)).toBe(false);
    expect(local.layers.has("itinerary-road-access-stripe")).toBe(false);
  });
});
