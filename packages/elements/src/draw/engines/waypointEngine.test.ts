// @vitest-environment happy-dom

import type { Feature, LineString, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { GeoJSONStoreFeatures, TerraDraw } from "terra-draw";
import { describe, expect, test, vi } from "vite-plus/test";

import { FakePlacement } from "../../../test/placementFake.js";
import { MapEventEngine } from "../../compose/engines/events.js";
import { CursorEngine } from "../../editing/engines/cursor.js";
import type { EmitWaypointDraftChange } from "../../editing/rules/engine.js";
import type { WaypointEditOptions, WaypointEngineDraftChange } from "../../editing/rules/types.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import { lucideIconProvider } from "../../icons/rules/lucideMarkers.gen.js";
import type { DrawFactory } from "../rules/terraDrawShared.js";
import type { PointerWaypointCursorOptions } from "./pointerCursor.js";
import { buildWaypointPointMode, TerraDrawPointWaypointEngine } from "./waypointEngine.js";

/**
 * The point waypoint engine owns a TerraDraw instance in point mode over a
 * MapLibre map for click-to-drop edits. terra-draw is a renderer-coupled
 * runtime, so it is faked at the engine's createDraw seam: FakeTerraDraw
 * records the store-API calls and exposes the captured change listener so a
 * test can drive an interactive vs. programmatic change without a GL context.
 * The real WebGL behaviors — clean teardown leaving no leaked layers, TerraDraw
 * actually painting — are covered by the studio-edit Playwright spec. The
 * directions engine is the sibling covered by directions.test.ts.
 */

type ChangeListener = (ids: (string | number)[], type: string, context?: unknown) => void;
type Validation = (feature: GeoJSONStoreFeatures) => { valid: boolean; reason?: string };

/**
 * cameraPoseStub returns the four camera-pose accessors the engine's
 * `snapCameraKey` reads to fingerprint the projection (zoom, center, bearing,
 * pitch). The map fakes below scale lng/lat by 100 with a static camera, so a
 * fixed pose keeps the snap index's cached projection valid for the duration of
 * a test. `getCanvas` is supplied per-fake rather than here: the cursor-wired
 * fakes share one canvas object with the cursor controller, while the plain
 * fakes use a bare size object, so spreading a shared `getCanvas` would collide
 * with those explicit definitions. Typed structurally and spread into each
 * `as unknown as MapLibreMap` stub.
 */
const cameraPoseStub = (): {
  getBearing: () => number;
  getCenter: () => { lat: number; lng: number };
  getPitch: () => number;
  getZoom: () => number;
} => ({
  getBearing: () => 0,
  getCenter: () => ({ lat: 0, lng: 0 }),
  getPitch: () => 0,
  getZoom: () => 10,
});

/**
 * dedupedPush mirrors `TerraDraw.on`, which is `i.includes(e) || i.push(e)` — re-registering
 * the SAME reference is a no-op and a fresh closure is a second binding.
 */
const dedupedPush = <T>(held: T[], listener: T): T[] =>
  held.includes(listener) ? held : [...held, listener];

/**
 * FakeTerraDraw stands in for the real TerraDraw runtime: it holds one
 * feature's geometry, records the mode/selection/lifecycle calls the engine
 * makes, and captures the change listener the engine attaches so a test can
 * emit an interactive or programmatic ({ origin: "api" }) change.
 * updateFeatureGeometry mirrors the real instance by emitting an api-origin
 * change, so the engine's own change listener fires exactly as it would
 * against terra-draw.
 */
class FakeTerraDraw {
  started = false;
  stopped = false;
  // Whether the adapter is REGISTERED, which is what decides whether TerraDraw's sources
  // and layers are on the style at all. It is tracked separately from `started` because
  // the library ties the two together in one direction only: `start()` returns before
  // `_adapter.register()` when `_enabled` is already raised, and only `stop()` lowers it.
  // A fake whose `start()` always "worked" is what let four replay tests assert an
  // intent the library could not honour — every one of them passed against a style with
  // no sources on it.
  registered = false;
  cleared = false;
  mode = "";
  selectedId: string | null = null;
  readonly addedFeatures: GeoJSONStoreFeatures[] = [];
  readonly removedIds: Array<string | number> = [];
  readonly modeOptions: Array<{ mode: unknown; options: unknown }> = [];
  // Keyed by id, as the library's store is: `removeFeatures` refuses an id the store does not
  // hold, and a fake with one slot for every feature could not tell a point it holds from one a
  // stop already emptied.
  private readonly features = new Map<string | number, Feature<LineString>>();
  // Held as a LIST rather than as one slot, because a slot cannot express the failure this
  // fake exists to catch: a replay that re-`on`s a fresh closure every time stacks a binding
  // per base-map switch, and an overwriting slot reports one listener forever. The real
  // instance dedupes by reference (`i.includes(e) || i.push(e)`), which is modelled in `on`
  // — so a STABLE handler re-registered is a no-op and a fresh one is not.
  changeListeners: ChangeListener[] = [];

  constructor(readonly validation: Validation) {}

  /**
   * The library's read-only `enabled` accessor — what `checkEnabled()` consults before
   * every store mutation, and so what an engine has to read before clearing an instance a
   * style-reload detach may already have stopped.
   */
  get enabled(): boolean {
    return this.started;
  }

  start(): void {
    // The library's own early return. `TerraDraw.start()` is `this._enabled || (this._enabled
    // = true, this._adapter.register(...))` — a start on an already-enabled instance
    // re-registers nothing, so a replay that only re-starts re-adds no source and no layer.
    if (this.started) {
      return;
    }

    this.started = true;
    this.registered = true;
  }

  stop(): void {
    // Guarded the way `TerraDraw.stop()` is: it unregisters the adapter only while enabled,
    // so a second stop is a no-op rather than a second unregister. That matters here because
    // dispose() runs after a detach may already have stopped the instance.
    if (!this.started) {
      return;
    }

    this.stopped = true;
    this.started = false;
    this.registered = false;
    // `stop()` EMPTIES THE STORE, which is the half of the teardown a reader does not
    // expect: it unregisters the adapter, whose base `unregister()` ends in its own
    // `clear()`, which calls back through `onClear` into `_store.clear()`. A fake that kept
    // its features let a replay read back a draft the library had already thrown away — so
    // the browser came back to re-registered layers with nothing in them while every unit
    // test agreed the shape had been re-seeded.
    this.features.clear();
  }

  clear(): void {
    // `TerraDraw.clear()` runs `checkEnabled()` first and THROWS on a stopped instance.
    // Modelled because the detach-before-swap window makes that reachable: a dispose landing
    // between `detachBeforeStyleReload` and the replay would hit it.
    if (!this.started) {
      throw new Error("Terra Draw is not enabled");
    }

    this.cleared = true;
    this.features.clear();
  }

  setMode(mode: string): void {
    this.mode = mode;
  }

  selectFeature(id: string): void {
    this.selectedId = id;
  }

  on(_event: "change", listener: ChangeListener): void {
    this.changeListeners = dedupedPush(this.changeListeners, listener);
  }

  off(_event: "change", listener: ChangeListener): void {
    this.changeListeners = this.changeListeners.filter((entry) => entry !== listener);
  }

  private emitChange(ids: (string | number)[], type: string, context: unknown): void {
    for (const listener of [...this.changeListeners]) {
      listener(ids, type, context);
    }
  }

  addFeatures(features: GeoJSONStoreFeatures[]): Array<{ valid: boolean }> {
    for (const feature of features) {
      this.addedFeatures.push(feature);
      const id = feature.id as string | number;
      this.features.set(id, feature as Feature<LineString>);
      // A store-API create tags its change with an api origin, as the library's does: the
      // engine hears of its own seed, and a fake that added in silence hid what it did then.
      this.emitChange([id], "create", { origin: "api" });
    }

    return features.map(() => ({ valid: true }));
  }

  removeFeatures(ids: Array<string | number>): void {
    for (const id of ids) {
      // The library's own refusal: `removeFeatures` throws for an id its store does not hold,
      // and `stop()` empties the store.
      if (!this.features.delete(id)) {
        throw new Error(`No feature with id ${id}, can not delete`);
      }

      this.removedIds.push(id);
    }
  }

  updateFeatureGeometry(
    id: string,
    geometry: { coordinates: Position[]; type: "LineString" },
  ): void {
    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    // The real instance tags a programmatic write with an api origin; mirror it so
    // the engine's change listener flags the resulting draft programmatic.
    this.emitChange([id], "update", { origin: "api" });
  }

  updateModeOptions(mode: unknown, options: unknown): void {
    this.modeOptions.push({ mode, options });
  }

  getSnapshotFeature(id: string | number): Feature<LineString> | undefined {
    return this.features.get(id);
  }

  /** dropPoint simulates the point mode creating a point, firing the create change. */
  dropPoint(id: string, coordinates: Position): void {
    this.features.set(id, {
      geometry: { coordinates, type: "Point" },
      id,
      properties: {},
      type: "Feature",
    } as unknown as Feature<LineString>);
    this.emitChange([id], "create", undefined);
  }
}

const waypointOptions = (overrides: Partial<WaypointEditOptions> = {}): WaypointEditOptions => ({
  initialColor: "#1c7ed6",
  initialIcon: "map-pin",
  initialLngLat: null,
  mode: "point",
  waypointId: "wp-new",
  ...overrides,
});

/**
 * waypointHarness builds a TerraDrawPointWaypointEngine over a fresh
 * FakeTerraDraw and a stand-in MapLibre map shaped only enough to keep the
 * draft marker's source/layer calls from throwing.
 */
const waypointHarness = (
  options: WaypointEditOptions,
): {
  changes: WaypointEngineDraftChange[];
  draw: FakeTerraDraw;
  engine: TerraDrawPointWaypointEngine;
} => {
  const draws: FakeTerraDraw[] = [];
  const factory: DrawFactory = ({ validation }) => {
    const draw = new FakeTerraDraw(validation);
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };

  const changes: WaypointEngineDraftChange[] = [];
  const emit: EmitWaypointDraftChange = (change) => changes.push(change);

  // The draft marker reaches getSource / addSource / addLayer /
  // setLayoutProperty / getLayer / removeLayer / removeSource on the map;
  // stub them all as no-ops so the engine wiring runs without a GL context.
  const map = {
    ...cameraPoseStub(),
    addLayer: () => {},
    addSource: () => {},
    getCanvas: () => ({ height: 600, width: 800 }),
    getLayer: () => null,
    getSource: () => undefined,
    removeLayer: () => {},
    removeSource: () => {},
    setLayoutProperty: () => {},
  } as unknown as MapLibreMap;
  const engine = new TerraDrawPointWaypointEngine(
    map,
    new FakePlacement(map),
    options,
    emit,
    factory,
  );

  const draw = draws.at(-1);
  if (!draw) {
    throw new Error("the engine did not build a draw instance");
  }

  return { changes, draw, engine };
};

test("the point waypoint engine constructor starts TerraDraw in point mode", () => {
  const { draw } = waypointHarness(waypointOptions());

  expect(draw.started).toBe(true);
  expect(draw.mode).toBe("point");
});

test("the point mode a waypoint edit listens through paints nothing of its own", () => {
  // TerraDraw asks its mode how to paint each point it stores, and the MapLibre adapter hands
  // the answer to a circle layer as its fill and outline opacity. The marker a user sees is the
  // draft marker's sprite, so a point left at the library's default is a second marker: a blue
  // circle wherever the sprite has not drawn yet, which the studio-edit paint check reads as the
  // marker before the marker's tile has even asked for its sprite.
  const mode = buildWaypointPointMode();
  const styling = mode.styleFeature({
    geometry: { coordinates: [6.86, 45.83], type: "Point" },
    id: "pt-1",
    properties: { mode: mode.mode },
    type: "Feature",
  });

  expect(styling.pointOpacity).toBe(0);
  expect(styling.pointOutlineOpacity).toBe(0);
});

test("the point waypoint engine emits a draft-change for each click and enforces the single-feature invariant", () => {
  const { changes, draw } = waypointHarness(waypointOptions());

  draw.dropPoint("pt-1", [6.5, 45.2]);
  draw.dropPoint("pt-2", [6.6, 45.3]);

  // Two clicks land two changes. The single-feature invariant deletes the
  // first point's feature before adopting the second one's, so the
  // TerraDraw store never carries more than one feature.
  expect(changes).toEqual([
    { lngLat: [6.5, 45.2], poiSeed: null },
    { lngLat: [6.6, 45.3], poiSeed: null },
  ]);
  expect(draw.removedIds).toEqual(["pt-1"]);
});

test("the point waypoint engine dispose tears the TerraDraw instance down cleanly", () => {
  const { draw, engine } = waypointHarness(waypointOptions());

  engine.dispose();

  expect(draw.cleared).toBe(true);
  expect(draw.stopped).toBe(true);
});

test("a style reload re-registers the point waypoint engine's TerraDraw instance", () => {
  const { draw, engine } = waypointHarness(waypointOptions());

  // This family's VISIBLE overlay is the shared draft marker, which the client re-adds
  // itself — so the surface looks like it survived a switch while the instance under it
  // did not, and nothing says so until the edit ends and the teardown reaches sources the
  // switch removed. The pair is what closes that, and `registered` is the only reading
  // that can tell the two apart.
  engine.detachBeforeStyleReload();
  expect(draw.registered).toBe(false);

  engine.replayAfterStyleReload();

  expect(draw.registered).toBe(true);
  expect(draw.mode).toBe("point");
});

test("repeated style reloads leave the point waypoint instance with one change listener", () => {
  const { draw, engine } = waypointHarness(waypointOptions());

  // A TerraDraw listener lives on the INSTANCE, not on the adapter, so `stop()` leaves it
  // attached. The constructor used to subscribe with an inline closure, which the replay
  // could not take back off — three terrain switches and a single click emitted four
  // changes. The engine holds its handler as a field for exactly this.
  for (let pass = 0; pass < 3; pass++) {
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
  }

  expect(draw.changeListeners).toHaveLength(1);
});

test("disposing a waypoint edit after a detach the swap never replayed does not throw", () => {
  const { draw, engine } = waypointHarness(waypointOptions());

  // The window a failed or hanging style load opens: the engine is detached, the replay
  // is still waiting on a `style.load` that has not come, and the user ends the edit.
  // `TerraDraw.clear()` runs `checkEnabled()` and throws on a stopped instance, so the
  // teardown has to read `enabled` before it clears.
  engine.detachBeforeStyleReload();

  expect(() => {
    engine.dispose();
  }).not.toThrow();
  expect(draw.stopped).toBe(true);
});

test("the point waypoint engine ignores programmatic changes from applyDraft", () => {
  const { changes, draw, engine } = waypointHarness(waypointOptions());

  engine.applyDraft({ color: "#fa5252", icon: "camping", lngLat: [6.5, 45.2] });

  // A programmatic apply does not fire the change subscribers — the seam
  // carries interactive clicks only, so undo/redo restores cannot loop
  // through it.
  expect(changes).toEqual([]);
  // TerraDraw was not asked to add the apply'd feature; the marker is the
  // render target, not TerraDraw.
  expect(draw.addedFeatures).toEqual([]);
});

/**
 * waypointSnapHarness builds the point engine wired with a magnet provider
 * and a map whose project/unproject pair scales lng/lat by 100 — same identity
 * the snap unit tests use, so the pixel math reads straight from the
 * coordinates.
 */
const waypointSnapHarness = (
  options: WaypointEditOptions,
  getSegments: () => readonly Position[][],
) => {
  const draws: FakeTerraDraw[] = [];
  const factory: DrawFactory = ({ validation }) => {
    const draw = new FakeTerraDraw(validation);
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };

  const changes: WaypointEngineDraftChange[] = [];
  const emit: EmitWaypointDraftChange = (change) => changes.push(change);

  const map = {
    ...cameraPoseStub(),
    addLayer: () => {},
    addSource: () => {},
    getCanvas: () => ({ height: 600, width: 800 }),
    getLayer: () => null,
    getSource: () => undefined,
    project: (input: { lat: number; lng: number }) => ({ x: input.lng * 100, y: input.lat * 100 }),
    removeLayer: () => {},
    removeSource: () => {},
    setLayoutProperty: () => {},
    unproject: (point: [number, number]) => ({ lat: point[1] / 100, lng: point[0] / 100 }),
  } as unknown as MapLibreMap;
  const engine = new TerraDrawPointWaypointEngine(
    map,
    new FakePlacement(map),
    options,
    emit,
    factory,
    getSegments,
  );

  const draw = draws.at(-1);
  if (!draw) {
    throw new Error("the engine did not build a draw instance");
  }

  return { changes, draw, engine };
};

test("the point waypoint engine snaps a click within 40px of the active itinerary onto the segment line", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { changes, draw } = waypointSnapHarness(waypointOptions(), () => segments);

  // (10.5, 10.005) projects to (1050, 1000.5) — 0.5 pixels above the segment,
  // well inside the 40px threshold; the magnet pulls the placement onto the
  // segment's perpendicular foot.
  draw.dropPoint("pt-1", [10.5, 10.005]);

  // The emitted lng/lat lies on the segment line (lat ≈ 10).
  expect(changes).toHaveLength(1);
  expect(changes[0]?.lngLat[1]).toBeCloseTo(10, 3);
});

test("the point waypoint engine leaves a click beyond the snap threshold at the raw cursor position", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { changes, draw } = waypointSnapHarness(waypointOptions(), () => segments);

  // (10.5, 10.5) projects to (1050, 1050) — 50 pixels above the segment,
  // outside the 40px threshold; the raw click rides through verbatim.
  draw.dropPoint("pt-1", [10.5, 10.5]);

  expect(changes).toHaveLength(1);
  expect(changes[0]?.lngLat).toEqual([10.5, 10.5]);
});

test("a placement over a copy of the world reaches the host inside the range, as the same meridian", () => {
  const { changes, draw } = waypointSnapHarness(waypointOptions(), () => []);

  // A map panned across the antimeridian keeps counting: the pointer over the meridian at
  // -170 reads 190 there.
  draw.dropPoint("pt-1", [190, 45]);
  draw.dropPoint("pt-2", [-190.25, 45]);

  expect(changes.map((change) => change.lngLat)).toEqual([
    [-170, 45],
    [169.75, 45],
  ]);
});

test("a placement over a copy of the world still snaps onto the itinerary it is drawn over", () => {
  const segments: readonly Position[][] = [
    [
      [-170, 10],
      [-169, 10],
    ],
  ];
  const { changes, draw } = waypointSnapHarness(waypointOptions(), () => segments);

  // Half a pixel off the line, one copy of the world to the east of where it is written.
  draw.dropPoint("pt-1", [190.5, 10.005]);

  expect(changes).toHaveLength(1);
  expect(changes[0]?.lngLat[0]).toBeCloseTo(-169.5, 3);
  expect(changes[0]?.lngLat[1]).toBeCloseTo(10, 3);
});

/**
 * waypointMagnetHarness builds the point engine with both a snap provider
 * and a live `MapEventEngine`, then exposes the canvas container the engine
 * mounted its pointer cursor into so a test can fire a synthetic mousemove
 * and read the cursor's transform — the visible cursor IS the magnet, so a
 * snap-aware mousemove lands a position that matches the segment foot, and
 * a free-roam move lands the raw pixel. Also exposes captured listeners +
 * a `flushFrame` helper draining the rAF queue happy-dom defers to.
 */
const waypointMagnetHarness = (
  options: WaypointEditOptions,
  getSegments: () => readonly Position[][],
) => {
  const draws: FakeTerraDraw[] = [];
  const factory: DrawFactory = ({ validation }) => {
    const draw = new FakeTerraDraw(validation);
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };

  const changes: WaypointEngineDraftChange[] = [];
  const emit: EmitWaypointDraftChange = (change) => changes.push(change);

  type ListenerEntry = { eventType: string; handler: (...args: never[]) => void };
  const listeners: ListenerEntry[] = [];
  const sourceData: { setData?: (data: unknown) => void } = { setData: () => {} };
  let hasSource = false;
  // The canvas container the PointerWaypointCursor appends its element to.
  // A test reads `canvasContainer.firstElementChild` to inspect the cursor's
  // transform after a coalesced mousemove frame.
  const canvasContainer = document.createElement("div");
  // The canvas the cursor controller writes the locked cursor onto; held so a
  // test can read it after a mousemove drives the engine's re-assert. Carries a
  // pixel size too so the same object serves `snapCameraKey`, which
  // fingerprints the canvas dimensions.
  const canvas = { height: 600, style: { cursor: "" }, width: 800 };
  // The container the controller mirrors the held lock onto (data-cursor-lock).
  const container = document.createElement("div");

  // The drag-pan handle a waypoint edit must leave untouched: panning stays
  // enabled during a point edit, so the re-assert must NOT disable it (unlike
  // the directions engine). enabled flips on disable()/enable() so a test reads
  // the net effect.
  const dragPan = {
    disable: () => {
      dragPan.enabled = false;
    },
    enable: () => {
      dragPan.enabled = true;
    },
    enabled: true,
  };

  const map = {
    ...cameraPoseStub(),
    addLayer: () => {},
    addSource: () => {
      hasSource = true;
    },
    dragPan,
    // The cursor controller reads `getCanvas().style` and `snapCameraKey` reads
    // its `width`/`height`, so the single `canvas` object carries both.
    getCanvas: () => canvas,
    getCanvasContainer: () => canvasContainer,
    getContainer: () => container,
    getLayer: () => null,
    getSource: () => (hasSource ? sourceData : undefined),
    isStyleLoaded: () => true,
    off: (eventType: string, handler: (...args: never[]) => void) => {
      const index = listeners.findIndex((l) => l.eventType === eventType && l.handler === handler);
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    on: (eventType: string, handler: (...args: never[]) => void) => {
      listeners.push({ eventType, handler });
    },
    project: (input: { lat: number; lng: number }) => ({ x: input.lng * 100, y: input.lat * 100 }),
    removeLayer: () => {},
    removeSource: () => {
      hasSource = false;
    },
    setLayoutProperty: () => {},
    unproject: (point: [number, number]) => ({ lat: point[1] / 100, lng: point[0] / 100 }),
  } as unknown as MapLibreMap;

  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const engine = new TerraDrawPointWaypointEngine(
    map,
    new FakePlacement(map),
    options,
    emit,
    factory,
    getSegments,
    events,
    cursor,
    // The glyph set and canvas size the visible cursor is drawn with. Wired here because the
    // magnet assertions below read the cursor ELEMENT: without a provider the engine builds
    // no cursor at all, which is the honest degradation for a host that licensed no glyphs
    // and would silently turn every transform assertion into a read of `null`.
    { provider: lucideIconProvider, size: 48 },
  );

  const draw = draws.at(-1);
  if (!draw) {
    throw new Error("the engine did not build a draw instance");
  }

  /**
   * fireMouseMove dispatches a synthetic mousemove the engine listens for
   * through the event engine. The payload shape matches the MapMouseEvent
   * the engine reads from — both the geographic and pixel positions ride
   * through so the cursor can park on the raw pixel when no snap engages.
   */
  const fireMouseMove = (lng: number, lat: number): void => {
    const moves = listeners.filter((l) => l.eventType === "mousemove");
    if (moves.length === 0) {
      throw new Error("no mousemove listener registered");
    }
    // MapLibre dispatches a move to every registered handler; the engine wires
    // two — the visible-cursor magnet and the lock re-assert — so fire both.
    for (const move of moves) {
      (move.handler as (event: unknown) => void)({
        lngLat: { lat, lng },
        point: { x: lng * 100, y: lat * 100 },
      });
    }
  };

  /**
   * readCursorTransform parses the pointer cursor element's `translate3d`
   * back into pixel coordinates the test can compare. The cursor is
   * centred on the point, so the transform x/y is `pixel - half`; the
   * helper adds half back so the result is the pixel the engine drove to.
   */
  const readCursorTransform = (): { x: number; y: number } | null => {
    const node = canvasContainer.firstElementChild as HTMLElement | null;
    if (!node) {
      return null;
    }
    const match = node.style.transform.match(/translate3d\((-?\d+\.?\d*)px, (-?\d+\.?\d*)px,/);
    if (!match) {
      return null;
    }
    const half = 48 / 2;

    return { x: Number(match[1]) + half, y: Number(match[2]) + half };
  };

  /**
   * flushFrame runs the pending rAF callbacks happy-dom queues. The engine
   * coalesces cursor recomputes into one frame, so this drains that
   * coalescing layer in a deterministic way for the assertions below.
   */
  const flushFrame = async (): Promise<void> => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve();
      });
    });
  };

  return {
    canvas,
    canvasContainer,
    changes,
    cursor,
    dragPan,
    draw,
    engine,
    fireMouseMove,
    flushFrame,
    listeners,
    readCursorTransform,
  };
};

test("the point waypoint engine visibly snaps the cursor onto a segment as the pointer moves within threshold", async () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { fireMouseMove, flushFrame, readCursorTransform } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  // (10.5, 10.005) projects to (1050, 1000.5) — 0.5 pixels above the segment,
  // inside the 40px threshold; the magnet pulls the cursor onto the line.
  fireMouseMove(10.5, 10.005);
  await flushFrame();

  const transform = readCursorTransform();
  expect(transform).not.toBeNull();
  // The segment runs along y=1000 in pixel space; the cursor snaps to the
  // perpendicular foot at (1050, 1000) — its y collapses onto the line.
  expect(transform?.y).toBeCloseTo(1000, 0);
});

test("over a copy of the world the cursor snaps onto the segment drawn under the pointer, on that copy", async () => {
  const segments: readonly Position[][] = [
    [
      [-170, 10],
      [-169, 10],
    ],
  ];
  const { fireMouseMove, flushFrame, readCursorTransform } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  // The pointer reads 190.5 over the copy east of the range: the meridian at -169.5. It is ten
  // pixels off the line, inside the magnet's threshold, so a foot on the line is the snap's.
  fireMouseMove(190.5, 10.1);
  await flushFrame();

  const transform = readCursorTransform();
  // The foot is on the line, and under the pointer: not a world's width away on the copy the
  // segment is written on.
  expect(transform?.y).toBeCloseTo(1000, 0);
  expect(transform?.x).toBeCloseTo(19050, 0);
});

test("the point waypoint engine paints the cursor at the raw pointer pixel when no segment is within snap threshold", async () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { fireMouseMove, flushFrame, readCursorTransform } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  // (10.5, 10.5) projects to (1050, 1050) — 50 pixels above the segment,
  // outside the 40px threshold; the cursor rides at the raw pixel.
  fireMouseMove(10.5, 10.5);
  await flushFrame();

  const transform = readCursorTransform();
  expect(transform).not.toBeNull();
  expect(transform?.x).toBe(1050);
  expect(transform?.y).toBe(1050);
});

test("the point waypoint engine coalesces a burst of pointer moves into a single cursor write per animation frame", async () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { fireMouseMove, flushFrame, readCursorTransform } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  // Ten synthetic moves arrive before the rAF frame runs. The engine queues
  // one frame and the last pixel wins; the other nine are coalesced out.
  // The cursor ends at the last move's pixel, not at every intermediate one.
  for (let i = 0; i < 10; i += 1) {
    fireMouseMove(10.5 + i * 0.001, 10.5);
  }

  await flushFrame();

  const transform = readCursorTransform();
  expect(transform).not.toBeNull();
  // The tenth move was (10.5 + 9 * 0.001, 10.5) = (10.509, 10.5) → pixel
  // (1050.9, 1050). The cursor lands on the last pixel only.
  expect(transform?.x).toBeCloseTo(1050.9, 1);
});

test("the point waypoint engine detaches its mousemove listener on dispose", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { engine, listeners } = waypointMagnetHarness(waypointOptions(), () => segments);

  expect(listeners.some((l) => l.eventType === "mousemove")).toBe(true);

  engine.dispose();

  expect(listeners.some((l) => l.eventType === "mousemove")).toBe(false);
});

test("the point waypoint engine removes its pointer cursor element from the canvas container on dispose", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { canvasContainer, engine } = waypointMagnetHarness(waypointOptions(), () => segments);

  expect(canvasContainer.children).toHaveLength(1);

  engine.dispose();

  expect(canvasContainer.children).toHaveLength(0);
});

test("a map-level move re-pins the locked cursor after TerraDraw's point mode clears the canvas cursor", () => {
  // TerraDraw's point mode writes `setCursor("crosshair")` through the adapter
  // on every move — over empty map that would wipe the `"none"` lock the hook
  // holds. The engine's map-level move re-assert re-pins it after TerraDraw
  // runs, so the DOM pointer cursor stays the only visible cursor.
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { canvas, cursor, fireMouseMove } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  cursor.lock("none");

  // Simulate TerraDraw's direct clobber, then the same move reaching our listener.
  canvas.style.cursor = "crosshair";
  fireMouseMove(10.5, 10.5);

  expect(canvas.style.cursor).toBe("none");
});

test("the map-level move re-assert leaves drag-pan enabled so a waypoint edit can still pan the map", () => {
  // Unlike the directions engine, a waypoint edit never locks the map: panning
  // stays enabled, and TerraDraw only toggles drag-pan inside a drag gesture.
  // The re-assert must therefore touch the cursor only and never disable
  // drag-pan on a plain move.
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { cursor, dragPan, fireMouseMove } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  cursor.lock("none");
  expect(dragPan.enabled).toBe(true);

  fireMouseMove(10.5, 10.5);

  expect(dragPan.enabled).toBe(true);
});

test("the map-level cursor re-assert detaches on dispose so a stray move cannot re-pin a lock for an ended edit", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { canvas, cursor, engine, listeners } = waypointMagnetHarness(
    waypointOptions(),
    () => segments,
  );

  cursor.lock("none");
  engine.dispose();
  cursor.unlock();

  // Every mousemove listener came off with dispose; firing one now would be a
  // no-op, so nothing re-pins the cursor for an edit that has ended.
  expect(listeners.some((l) => l.eventType === "mousemove")).toBe(false);
  canvas.style.cursor = "default";
  for (const move of listeners.filter((l) => l.eventType === "mousemove")) {
    (move.handler as (event: unknown) => void)({
      lngLat: { lat: 10.5, lng: 10.5 },
      point: { x: 1050, y: 1050 },
    });
  }
  expect(canvas.style.cursor).toBe("default");
});

/**
 * leakHarness holds ONE map/event-engine/cursor triple and a single listener
 * registry across many engine construct → dispose cycles, so a test can prove a
 * cycle leaves zero net listeners on the map rather than measuring an absolute
 * baseline. `build` constructs a fully-wired point engine (events + cursor +
 * canvas container present), so it attaches the magnet's map-level pointer
 * subscriptions and the cursor re-assert — exactly what an edit leaves on the
 * map and what dispose must take back off. `count` reads the live number of
 * listeners the manager currently holds against the map.
 */
const leakHarness = (
  getSegments: () => readonly Position[][],
): {
  build: (pointerCursorOptions?: PointerWaypointCursorOptions) => TerraDrawPointWaypointEngine;
  built: () => number;
  count: () => number;
} => {
  type ListenerEntry = { eventType: string; handler: (...args: never[]) => void };
  const listeners: ListenerEntry[] = [];
  const canvasContainer = document.createElement("div");
  // Carries a pixel size alongside the lock-write surface so the same object
  // serves `snapCameraKey`, which fingerprints the canvas dimensions.
  const canvas = { height: 600, style: { cursor: "" }, width: 800 };
  const container = document.createElement("div");
  let hasSource = false;
  const sourceData: { setData?: (data: unknown) => void } = { setData: () => {} };
  const dragPan = { disable: () => {}, enable: () => {}, enabled: true };

  const map = {
    ...cameraPoseStub(),
    addLayer: () => {},
    addSource: () => {
      hasSource = true;
    },
    dragPan,
    // The lock-write surface and the projection fingerprint share one canvas
    // object: the controller reads `.style`, `snapCameraKey` reads `.width`/`.height`.
    getCanvas: () => canvas,
    getCanvasContainer: () => canvasContainer,
    getContainer: () => container,
    getLayer: () => null,
    getSource: () => (hasSource ? sourceData : undefined),
    isStyleLoaded: () => true,
    off: (eventType: string, handler: (...args: never[]) => void) => {
      const index = listeners.findIndex((l) => l.eventType === eventType && l.handler === handler);
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    on: (eventType: string, handler: (...args: never[]) => void) => {
      listeners.push({ eventType, handler });
    },
    project: (input: { lat: number; lng: number }) => ({ x: input.lng * 100, y: input.lat * 100 }),
    removeLayer: () => {},
    removeSource: () => {
      hasSource = false;
    },
    setLayoutProperty: () => {},
    unproject: (point: [number, number]) => ({ lat: point[1] / 100, lng: point[0] / 100 }),
  } as unknown as MapLibreMap;

  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  let draws = 0;
  const factory: DrawFactory = ({ validation }) => {
    draws += 1;

    return new FakeTerraDraw(validation) as unknown as TerraDraw;
  };
  const emit: EmitWaypointDraftChange = () => {};

  return {
    build: (pointerCursorOptions) =>
      new TerraDrawPointWaypointEngine(
        map,
        new FakePlacement(map),
        waypointOptions(),
        emit,
        factory,
        getSegments,
        events,
        cursor,
        pointerCursorOptions,
      ),
    built: () => draws,
    count: () => listeners.length,
  };
};

test("the point waypoint engine leaves zero net map listeners across a begin to end edit cycle", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { build, count } = leakHarness(() => segments);

  // The cursor controller's own listener is attached before any edit; capture
  // that floor so the assertion isolates the engine's net contribution.
  const baseline = count();

  const engine = build();
  // The fully-wired engine attached its magnet pointer subscriptions and the
  // cursor re-assert, so the map now holds more listeners than the floor.
  expect(count()).toBeGreaterThan(baseline);

  engine.dispose();
  // dispose detached every listener the edit added, so the count returns to the
  // pre-edit floor: a begin to end cycle nets zero leaked listeners.
  expect(count()).toBe(baseline);
});

test("the point waypoint engine leaves zero net map listeners across repeated style-reload replays", () => {
  const segments: readonly Position[][] = [
    [
      [10, 10],
      [11, 10],
    ],
  ];
  const { build, count } = leakHarness(() => segments);

  const engine = build();
  // The count right after construction is the steady state a live edit holds.
  const afterConstruct = count();

  // Each replay re-renders the scene after a base-map switch. The magnet's
  // map-level pointer subscriptions survive setStyle, so the replay must not
  // re-attach them; only the cursor re-assert is detached and rebuilt. A
  // double-attach regression would grow the count on every pass, so several
  // replays in a row must hold the count flat.
  for (let pass = 0; pass < 3; pass++) {
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
    expect(count()).toBe(afterConstruct);
  }

  engine.dispose();
});

test("the point waypoint engine refuses a cursor size that is no length before it starts TerraDraw", () => {
  // The cursor is the last thing the engine stands up. Refused there, the edit would be left
  // with a started TerraDraw and its listeners on the map and no engine to dispose them, so the
  // size is read before anything starts.
  const { build, built, count } = leakHarness(() => []);
  const baseline = count();

  expect(() => build({ provider: lucideIconProvider, size: Number.NaN })).toThrow(
    MountayaElementsError,
  );
  expect(built()).toBe(0);
  expect(count()).toBe(baseline);
});

test("the point waypoint engine shows its cursor again when the pointer comes back over the canvas", async () => {
  // MapLibre fires `mouseout` and `mouseover` for its canvas container and `mouseenter` for a
  // layer alone, so a cursor shown again on a map-level `mouseenter` is never shown again. The
  // operating system's cursor is locked to `none` for the whole edit: a pointer that went to a
  // side panel and came back would cross the map with no cursor at all.
  const { canvasContainer, fireMouseMove, flushFrame, listeners } = waypointMagnetHarness(
    waypointOptions(),
    () => [],
  );
  const fire = (eventType: "mouseout" | "mouseover"): void => {
    for (const listener of listeners.filter((entry) => entry.eventType === eventType)) {
      (listener.handler as (event: unknown) => void)({});
    }
  };
  const node = canvasContainer.firstElementChild as HTMLElement;

  fire("mouseout");
  expect(node.style.visibility).toBe("hidden");

  fire("mouseover");
  fireMouseMove(10.5, 10.5);
  await flushFrame();

  expect(node.style.visibility).toBe("visible");
});

test("a click after a style reload moves the waypoint, though the stop emptied TerraDraw's store", () => {
  // Stopping TerraDraw for the swap empties its store, so the point the last click drew is
  // gone when the next one lands. Asked to remove it, the library throws out of the change
  // listener, on that click and on every one after it.
  const { changes, draw, engine } = waypointHarness(waypointOptions());

  draw.dropPoint("pt-1", [6.5, 45.2]);
  engine.detachBeforeStyleReload();
  engine.replayAfterStyleReload();

  expect(() => {
    draw.dropPoint("pt-2", [6.6, 45.3]);
    draw.dropPoint("pt-3", [6.7, 45.4]);
  }).not.toThrow();
  expect(changes.map((change) => change.lngLat)).toEqual([
    [6.5, 45.2],
    [6.6, 45.3],
    [6.7, 45.4],
  ]);
  // The point drawn after the reload is still one the store holds, and it goes as before.
  expect(draw.removedIds).toEqual(["pt-2"]);
});

test("applyDraft repaints the pointer cursor with the snapshot's icon and colour", () => {
  // The cursor is the preview of the marker the next click drops, and that click takes the
  // snapshot's icon and colour. After an undo or a redo that changes them, a cursor left as it
  // was previews a marker no click will produce.
  const { canvasContainer, engine } = waypointMagnetHarness(waypointOptions(), () => []);
  const glyphOf = (): string =>
    [...canvasContainer.querySelectorAll("g > *")]
      .map((shape) => `${shape.tagName} ${shape.getAttribute("d") ?? ""}`)
      .join("|");
  const before = glyphOf();

  engine.applyDraft({ color: "#0000ff", icon: "airport", lngLat: [10, 10] });

  expect(canvasContainer.querySelector("circle")?.getAttribute("fill")).toBe("#0000ff");
  expect(glyphOf()).not.toBe(before);
});

test("a snap after the camera's padding moved projects the segments again", () => {
  // Padding moves where every coordinate lands on screen and changes none of zoom, centre,
  // bearing, pitch or the canvas size. A snap read off the projection cached before it pulls the
  // click onto pixels the line has left.
  const padding = { left: 0 };
  const segment: Position[] = [
    [10, 10],
    [11, 10],
  ];
  let vertexProjections = 0;
  const map = {
    ...cameraPoseStub(),
    addLayer: () => {},
    addSource: () => {},
    getCanvas: () => ({ height: 600, width: 800 }),
    getLayer: () => null,
    getSource: () => undefined,
    project: (input: { lat: number; lng: number }) => {
      if (segment.some(([lng]) => lng === input.lng)) {
        vertexProjections += 1;
      }

      return { x: input.lng * 100 + padding.left / 2, y: input.lat * 100 };
    },
    removeLayer: () => {},
    removeSource: () => {},
    setLayoutProperty: () => {},
    unproject: (point: [number, number]) => ({
      lat: point[1] / 100,
      lng: (point[0] - padding.left / 2) / 100,
    }),
  } as unknown as MapLibreMap;
  const draws: FakeTerraDraw[] = [];
  const changes: WaypointEngineDraftChange[] = [];
  const segments = [segment];
  new TerraDrawPointWaypointEngine(
    map,
    new FakePlacement(map),
    waypointOptions(),
    (change) => changes.push(change),
    ({ validation }) => {
      const draw = new FakeTerraDraw(validation);
      draws.push(draw);

      return draw as unknown as TerraDraw;
    },
    () => segments,
  );
  const draw = draws.at(-1);

  draw?.dropPoint("pt-1", [10.5, 10.005]);
  const once = vertexProjections;
  expect(once).toBe(segment.length);

  // The same camera and the same line: the cached projection stands.
  draw?.dropPoint("pt-2", [10.5, 10.005]);
  expect(vertexProjections).toBe(once);

  padding.left = 320;
  draw?.dropPoint("pt-3", [10.5, 10.005]);

  expect(vertexProjections).toBe(once * 2);
  expect(changes.at(-1)?.lngLat[1]).toBeCloseTo(10, 3);
});

describe("a sink of the waypoint engine's host that throws", () => {
  const fault = new Error("the host's sink failed");

  /** Runs `act` with the runtime's microtasks held, and answers what each one threw. */
  const surfacedBy = (act: () => void): unknown[] => {
    const tasks: Array<() => void> = [];
    const runtime = globalThis.queueMicrotask;
    globalThis.queueMicrotask = (task) => {
      tasks.push(task);
    };
    try {
      act();
    } finally {
      globalThis.queueMicrotask = runtime;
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

  test("a change sink that throws leaves the placement on the map, and its fault leaves through no gesture", () => {
    const { changes, draw, engine } = waypointHarness(waypointOptions());
    vi.spyOn(changes, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => draw.dropPoint("pt-1", [6.5, 45.2])).not.toThrow();
    });

    expect(engine.readDraft()?.lngLat).toEqual([6.5, 45.2]);
    expect(surfaced).toEqual([fault]);
  });
});

describe("a first position no map can place", () => {
  test.each([
    ["a longitude that is no number", [Number.NaN, 45], "NaN"],
    ["an infinite latitude", [6, Number.NEGATIVE_INFINITY], "-Infinity"],
    ["a latitude past the pole", [6, 90.5], "90.5"],
    ["no latitude", [6], "[6]"],
  ])(
    "a point waypoint edit begun with an initialLngLat of %s is refused by name, before the library is built",
    (_what, position, written) => {
      const factory = vi.fn<DrawFactory>();
      const map = { addSource: vi.fn(), getSource: () => undefined } as unknown as MapLibreMap;
      const build = () =>
        new TerraDrawPointWaypointEngine(
          map,
          new FakePlacement(map),
          // The tuple is asserted: a caller with no type-check hands over what it holds.
          waypointOptions({ initialLngLat: position as [number, number] }),
          () => {},
          factory,
        );

      expect(build).toThrow(MountayaElementsError);
      expect(build).toThrow(
        `TerraDrawPointWaypointEngine: initialLngLat is [${position.join(",")}]`,
      );
      expect(build).toThrow(written);
      expect(factory).not.toHaveBeenCalled();
      expect(map.addSource).not.toHaveBeenCalled();
    },
  );

  test("a point waypoint edit begun at a place a map holds seeds its marker there", () => {
    const { engine } = waypointHarness(waypointOptions({ initialLngLat: [-190.5, 90] }));

    expect(engine.readDraft()?.lngLat).toEqual([-190.5, 90]);
  });
});
