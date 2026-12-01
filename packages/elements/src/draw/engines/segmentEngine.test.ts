// @vitest-environment happy-dom

import type { Feature, LineString, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import type { GeoJSONStoreFeatures, TerraDraw, TerraDrawMouseEvent } from "terra-draw";
import { describe, expect, test, vi } from "vite-plus/test";

import { MapEventEngine } from "../../compose/engines/events.js";
import { CursorEngine, EDIT_CROSS_CURSOR, EDIT_MOVE_CURSOR } from "../../editing/engines/cursor.js";
import type { EmitSegmentDraft, EmitSegmentViaPrompt } from "../../editing/rules/engine.js";
import type {
  SegmentDraft,
  SegmentEditOptions,
  SegmentViaPromptEvent,
} from "../../editing/rules/types.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { SegmentAnalyzeFn, SegmentRoute } from "../../seams/rules/segmentRoute.js";
import type { DrawFactory } from "../rules/terraDrawShared.js";
import { TerraDrawLinestringSegmentEngine } from "./segmentEngine.js";

/**
 * The linestring segment engine owns a TerraDraw instance over a MapLibre map for
 * freehand edits, giving them the directions click grammar: a click adds a point,
 * Save completes the line — no native draw session, no finish gesture. terra-draw
 * is a renderer-coupled runtime, so it is faked at the engine's createDraw seam:
 * FakeTerraDraw models the store-API contract the grammar rests on — addFeatures
 * drops an invalid feature and emits an api-origin create, updateFeatureGeometry
 * validates and THROWS (including on excessive precision), removeFeatures emits a
 * delete — and exposes the captured change listener + validation callback so a
 * test drives an interactive vs. programmatic change and probes the start-vertex
 * guard without a GL context. The real WebGL behaviors (clean teardown leaving no
 * leaked layers, TerraDraw actually painting, real pointerup→click timing) are
 * covered by the studio-edit Playwright spec. The directions engine is the sibling
 * covered by directions.test.ts. The cases under "against the real TerraDraw" drive
 * the library itself, behind an adapter that hands the test the callbacks it registers.
 */

// The mode-constructor options the DEFAULT factory builds, captured through the
// mocked terra-draw module so the factory-options test can assert the select mode
// is built with the click grammar's no-deselect + no-key-events configuration
// without a WebGL context. Hoisted so the vi.mock factory below can close over them.
const { lineStringModeOptions, selectModeOptions } = vi.hoisted(() => ({
  lineStringModeOptions: [] as unknown[],
  selectModeOptions: [] as unknown[],
}));

vi.mock("terra-draw-maplibre-gl-adapter", () => ({
  TerraDrawMapLibreGLAdapter: class {},
}));

vi.mock("terra-draw", () => {
  // The default factory instantiates a TerraDraw and its two modes with `new`, so
  // each mock is a class (a vi.fn arrow is not constructable). Only the mode options
  // matter to the test: the instance is a bag of no-op methods the engine constructor
  // drives, and each mode records the options it was built with.
  class MockTerraDrawInstance {
    start = vi.fn();
    stop = vi.fn();
    clear = vi.fn();
    setMode = vi.fn();
    selectFeature = vi.fn();
    on = vi.fn();
    off = vi.fn();
    addFeatures = vi.fn(() => []);
    removeFeatures = vi.fn();
    updateFeatureGeometry = vi.fn();
    updateModeOptions = vi.fn();
    getSnapshotFeature = vi.fn(() => undefined);
  }

  class MockLineStringMode {
    constructor(options: unknown) {
      lineStringModeOptions.push(options);
    }
  }

  class MockSelectMode {
    constructor(options: unknown) {
      selectModeOptions.push(options);
    }
  }

  return {
    TerraDraw: MockTerraDrawInstance,
    TerraDrawLineStringMode: MockLineStringMode,
    TerraDrawSelectMode: MockSelectMode,
  };
});

type ChangeListener = (ids: string[], type: string, context?: unknown) => void;
type FinishListener = (id: string | number, context?: unknown) => void;
type Validation = (feature: GeoJSONStoreFeatures) => { valid: boolean; reason?: string };

/**
 * exceedsNinePlaces reports whether an ordinate carries more than nine decimal
 * places, the bound TerraDraw's updateFeatureGeometry throws past. Rounding to 9 dp
 * and comparing is the same test the engine's clamp performs, so a coordinate the
 * engine clamped reads false here and an unclamped raw double reads true.
 */
const exceedsNinePlaces = (ordinate: number): boolean =>
  Math.round(ordinate * 1e9) / 1e9 !== ordinate;

const hasExcessivePrecision = (coordinates: Position[]): boolean =>
  coordinates.some((coordinate) => coordinate.some((ordinate) => exceedsNinePlaces(ordinate)));

/**
 * FakeTerraDraw stands in for the real TerraDraw runtime with the store-API
 * semantics the click grammar depends on. It holds one feature's geometry, records
 * the mode/selection/lifecycle calls the engine makes, and captures the change
 * listeners the engine attaches (add via on, drop via off, so a replay's off/on
 * pair does not stack) so a test can emit an interactive (no origin) or programmatic
 * ({ origin: "api" }) change. addFeatures runs the validation and silently drops an
 * invalid feature while emitting an api-origin create for a valid one;
 * updateFeatureGeometry throws when the feature is absent, when the validation
 * rejects it, or when a coordinate exceeds nine decimals (mirroring the precision
 * throw); removeFeatures emits an api-origin delete. A selection change is a property
 * write with no origin, `{ target: "properties" }`, as the select mode makes it: on
 * selectFeature, and on the deselect removeFeatures, clear and stop each run first.
 * Together they let the engine's change listener fire exactly as it would against
 * terra-draw.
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
  private feature: Feature<LineString> | null = null;
  private changeListeners: ChangeListener[] = [];
  finishListeners: FinishListener[] = [];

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
    // test agreed the shape had been re-seeded. The select mode's clean-up deselects first.
    this.deselect();
    this.feature = null;
  }

  clear(): void {
    // `TerraDraw.clear()` runs `checkEnabled()` first and THROWS on a stopped instance.
    // Modelled because the detach-before-swap window makes that reachable: a dispose landing
    // between `detachBeforeStyleReload` and the replay would hit it.
    if (!this.started) {
      throw new Error("Terra Draw is not enabled");
    }

    this.deselect();
    this.cleared = true;
    this.feature = null;
  }

  /**
   * checkEnabled refuses a write to a stopped instance as the library does: `addFeatures`,
   * `removeFeatures`, `setMode` and `updateModeOptions` each run it first.
   */
  private checkEnabled(): void {
    if (!this.started) {
      throw new Error("Terra Draw is not enabled");
    }
  }

  setMode(mode: string): void {
    this.checkEnabled();
    this.mode = mode;
  }

  /**
   * selectFeature selects the feature the way the select mode does, through a property write
   * that reaches the change listener with no origin: the context a pointer frame carries, but
   * for its `target`. Selecting the feature already selected writes nothing.
   */
  selectFeature(id: string): void {
    if (this.selectedId === id) {
      return;
    }

    this.selectedId = id;
    this.emit(id, "update", { target: "properties" });
  }

  /** deselect drops the selection through the same property write, while the feature is still in the store. */
  private deselect(): void {
    const id = this.selectedId;
    if (id === null) {
      return;
    }

    this.selectedId = null;
    this.emit(id, "update", { target: "properties" });
  }

  on(event: "change" | "finish", listener: ChangeListener | FinishListener): void {
    if (event === "finish") {
      this.finishListeners.push(listener as FinishListener);

      return;
    }

    this.changeListeners.push(listener as ChangeListener);
  }

  off(event: "change" | "finish", listener: ChangeListener | FinishListener): void {
    if (event === "finish") {
      this.finishListeners = this.finishListeners.filter((entry) => entry !== listener);

      return;
    }

    this.changeListeners = this.changeListeners.filter((entry) => entry !== listener);
  }

  /**
   * emitFinish fires TerraDraw's `finish` for the selected feature, which is how the select mode
   * closes a coordinate drag, a midpoint insert or a coordinate delete: once, when the pointer
   * lets go, and whether or not the gesture changed anything.
   */
  emitFinish(action: string, id = "seg-1"): void {
    for (const listener of [...this.finishListeners]) {
      listener(id, { action, mode: "select" });
    }
  }

  private emit(id: string, type: string, context: unknown): void {
    for (const listener of [...this.changeListeners]) {
      listener([id], type, context);
    }
  }

  addFeatures(features: GeoJSONStoreFeatures[]): Array<{ reason?: string; valid: boolean }> {
    this.checkEnabled();

    return features.map((feature) => {
      this.addedFeatures.push(feature);
      const result = this.validation(feature);
      if (!result.valid) {
        // The real instance silently drops an invalid feature and returns its
        // validation rather than throwing.
        return result.reason === undefined
          ? { valid: false }
          : { reason: result.reason, valid: false };
      }

      this.feature = feature as Feature<LineString>;
      // A store-API create tags its change with an api origin.
      this.emit(String(feature.id), "create", { origin: "api" });

      return { valid: true };
    });
  }

  removeFeatures(ids: Array<string | number>): void {
    this.checkEnabled();

    for (const id of ids) {
      this.removedIds.push(id);
      // The library deselects a selected feature before it deletes it.
      if (this.selectedId === id) {
        this.deselect();
      }

      this.feature = null;
      this.emit(String(id), "delete", { origin: "api" });
    }
  }

  updateFeatureGeometry(
    id: string,
    geometry: { coordinates: Position[]; type: "LineString" },
  ): void {
    if (!this.feature || this.feature.id !== id) {
      // The real instance throws when no feature with the id is present.
      throw new Error(`No feature with id ${id} present in store`);
    }

    const candidate = {
      geometry,
      id,
      properties: { mode: "linestring" },
      type: "Feature",
    } as GeoJSONStoreFeatures;
    const result = this.validation(candidate);
    if (!result.valid) {
      throw new Error(result.reason ?? "invalid feature");
    }

    if (hasExcessivePrecision(geometry.coordinates)) {
      throw new Error("Feature has coordinates with excessive precision");
    }

    this.feature = candidate as Feature<LineString>;
    // A programmatic geometry write tags its change with an api origin.
    this.emit(id, "update", { origin: "api" });
  }

  updateModeOptions(mode: unknown, options: unknown): void {
    this.checkEnabled();
    this.modeOptions.push({ mode, options });
  }

  getSnapshotFeature(_id: string): Feature<LineString> | undefined {
    return this.feature ?? undefined;
  }

  /** emitInteractiveChange fires a change with no origin — an interactive drag/insert — under the given feature id. */
  emitInteractiveChange(coordinates: Position[], id = "seg-1"): void {
    this.feature = {
      geometry: { coordinates, type: "LineString" },
      id,
      properties: {},
      type: "Feature",
    };
    this.emit(id, "update", undefined);
  }
}

const SEGMENT_COLOR = "#1c7ed6";

const seededLine: Position[] = [
  [0, 0],
  [10, 0],
  [10, 10],
];

/** lineFeature builds the GeoJSONStoreFeatures shape the start-vertex guard validates, so a test can probe the guard directly. */
const lineFeature = (coordinates: Position[], id = "seg-1"): GeoJSONStoreFeatures =>
  ({
    geometry: { coordinates, type: "LineString" },
    id,
    properties: {},
    type: "Feature",
  }) as GeoJSONStoreFeatures;

/**
 * SegmentLayerListener records a layer-scoped map.on/off pair through the
 * structural shape MapEventEngine calls; the harness exposes the captured
 * handlers so a test can fire them directly without a real GL canvas.
 */
type SegmentLayerListener = {
  eventType: string;
  handler: (...args: never[]) => void;
  layerId?: string;
};

/** RenderedFeature is one feature the map double's hit-test answers, on the layer that drew it. */
interface RenderedFeature {
  readonly layer: { readonly id: string };
  readonly properties: Record<string, unknown>;
}

/**
 * SegmentMap is the minimal shape the segment engine + its surrounding
 * MapEventEngine / CursorEngine need: layer-scoped event registration,
 * the cursor surface the controller writes onto, and a project/unproject
 * pair the click grammar drives. A canvas/container pair with a writable
 * cursor field is enough — no GL context is required.
 */
const buildSegmentMap = (): {
  canvas: { style: { cursor: string } };
  container: HTMLDivElement;
  listeners: SegmentLayerListener[];
  map: MapLibreMap;
  under: RenderedFeature[];
} => {
  const canvas = { style: { cursor: "" } };
  const container = document.createElement("div");
  const listeners: SegmentLayerListener[] = [];
  // What the hover cursor's hit-test finds under the pointer.
  const under: RenderedFeature[] = [];

  const map = {
    getCanvas: () => canvas,
    getContainer: () => container,
    getLayer: (id: string) => ({ id }),
    queryRenderedFeatures: (_point: unknown, options: { layers: string[] }) =>
      under.filter((feature) => options.layers.includes(feature.layer.id)),
    off: (eventType: string, layerOrHandler: unknown, maybeHandler?: unknown) => {
      const isLayerScoped = typeof layerOrHandler === "string";
      const layerId = isLayerScoped ? (layerOrHandler as string) : undefined;
      const handler = isLayerScoped
        ? (maybeHandler as (...args: never[]) => void)
        : (layerOrHandler as (...args: never[]) => void);
      const index = listeners.findIndex(
        (entry) =>
          entry.eventType === eventType && entry.layerId === layerId && entry.handler === handler,
      );
      if (index >= 0) {
        listeners.splice(index, 1);
      }
    },
    on: (eventType: string, layerOrHandler: unknown, maybeHandler?: unknown) => {
      const isLayerScoped = typeof layerOrHandler === "string";
      const layerId = isLayerScoped ? (layerOrHandler as string) : undefined;
      const handler = isLayerScoped
        ? (maybeHandler as (...args: never[]) => void)
        : (layerOrHandler as (...args: never[]) => void);
      listeners.push({ eventType, handler, layerId });
    },
    // The lng/lat → pixel identity is scaled by 100 so the screen-space math
    // reads off the coordinates directly: `[10.5, 10.005]` projects to
    // (1050, 1000.5), and the perpendicular drop to a horizontal segment at
    // lat 10 is 0.5 pixels — well inside the 40px click-insert threshold.
    project: (input: { lat: number; lng: number }) => ({
      x: input.lng * 100,
      y: input.lat * 100,
    }),
    unproject: (point: [number, number]) => ({
      lat: point[1] / 100,
      lng: point[0] / 100,
    }),
  } as unknown as MapLibreMap;

  return { canvas, container, listeners, map, under };
};

/**
 * fireMapEvent invokes the first captured map-level listener (no layer
 * scope) for a given event type, dispatching the supplied payload. Used to
 * drive the mousedown + canvas click the click grammar subscribes to.
 */
const fireMapEvent = (
  listeners: SegmentLayerListener[],
  eventType: string,
  payload: unknown,
): void => {
  const entries = listeners.filter((l) => l.eventType === eventType && l.layerId === undefined);
  if (entries.length === 0) {
    throw new Error(`no map-level listener captured for ${eventType}`);
  }
  for (const entry of entries) {
    (entry.handler as (event: unknown) => void)(payload);
  }
};

/**
 * clickAt drives one full pointer sequence at a geographic coordinate: a mousedown
 * that resets the consumed-gesture guard, then the synthetic click the grammar
 * acts on. Real MapLibre pairs the two per gesture, so a test that clicks twice
 * must fire mousedown each time or the second click reads the first's consumed flag.
 */
const clickAt = (listeners: SegmentLayerListener[], lng: number, lat: number): void => {
  fireMapEvent(listeners, "mousedown", {});
  fireMapEvent(listeners, "click", {
    lngLat: { lat, lng },
    originalEvent: { stopPropagation: () => {} },
    preventDefault: () => {},
  });
};

/**
 * segmentHarness builds a TerraDrawLinestringSegmentEngine over a fresh
 * FakeTerraDraw + a structural MapEventEngine / CursorEngine pair,
 * returning the engine, the captured fake draw, the recorded drafts the
 * engine emitted through its sink, and the listener registry so a test can
 * fire a vertex hover or a click.
 */
const segmentHarness = (
  options: SegmentEditOptions,
): {
  canvas: { style: { cursor: string } };
  cursor: CursorEngine;
  draw: FakeTerraDraw;
  drafts: SegmentDraft[];
  engine: TerraDrawLinestringSegmentEngine;
  listeners: SegmentLayerListener[];
  /** hoverOver puts the features under the pointer, moves it there and runs the frame. */
  hoverOver: (...features: RenderedFeature[]) => void;
  viaPrompts: SegmentViaPromptEvent[];
} => {
  const draws: FakeTerraDraw[] = [];
  const factory: DrawFactory = ({ validation }) => {
    const draw = new FakeTerraDraw(validation);
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };

  const drafts: SegmentDraft[] = [];
  const emitDraft: EmitSegmentDraft = (draft) => drafts.push(draft);
  const viaPrompts: SegmentViaPromptEvent[] = [];
  const emitViaPrompt: EmitSegmentViaPrompt = (prompt) => viaPrompts.push(prompt);

  const { canvas, listeners, map, under } = buildSegmentMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const hoverOver = (...features: RenderedFeature[]): void => {
    under.splice(0, under.length, ...features);
    let frame: FrameRequestCallback | null = null;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
      frame = callback;

      return 1;
    });
    fireMapEvent(listeners, "mousemove", {
      originalEvent: { buttons: 0 },
      point: { x: 5, y: 5 },
    });
    (frame as FrameRequestCallback | null)?.(0);
  };
  const engine = new TerraDrawLinestringSegmentEngine(
    map,
    events,
    cursor,
    options,
    emitDraft,
    emitViaPrompt,
    factory,
  );

  const draw = draws.at(-1);
  if (!draw) {
    throw new Error("the engine did not build a draw instance");
  }

  return { canvas, cursor, drafts, draw, engine, hoverOver, listeners, viaPrompts };
};

test("a refused seed leaves nothing started and no listener on the map", () => {
  // The constructor throws, so no engine is handed back to dispose: the click grammar it put on
  // the map and the instance it started before the seed have to come off with the refusal.
  const draws: FakeTerraDraw[] = [];
  // The fake refuses as the library refuses a position it cannot hold: by answering.
  const factory: DrawFactory = () => {
    const draw = new FakeTerraDraw(() => ({
      reason: "Feature has invalid coordinates",
      valid: false,
    }));
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };
  const { listeners, map } = buildSegmentMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const baseline = listeners.length;

  expect(
    () =>
      new TerraDrawLinestringSegmentEngine(
        map,
        events,
        cursor,
        { color: SEGMENT_COLOR, featureId: "seg-1", mode: "linestring", seedVias: seededLine },
        () => {},
        () => {},
        factory,
      ),
  ).toThrow(
    "TerraDrawLinestringSegmentEngine: TerraDraw refuses the line (Feature has invalid coordinates).",
  );
  expect(draws.at(-1)?.stopped).toBe(true);
  expect(draws.at(-1)?.finishListeners).toEqual([]);
  expect(listeners).toHaveLength(baseline);
});

describe("a seed and its pins that describe two different lines", () => {
  // The pin guard is the mode's validation, so the library refuses such a seed itself, under a
  // reason that names a vertex and no option. The engine refuses it first and names the two
  // members that disagree, before it builds anything.
  const build = (options: Partial<SegmentEditOptions>) => {
    const draws: FakeTerraDraw[] = [];
    const factory: DrawFactory = ({ validation }) => {
      const draw = new FakeTerraDraw(validation);
      draws.push(draw);

      return draw as unknown as TerraDraw;
    };
    const { listeners, map } = buildSegmentMap();
    const events = new MapEventEngine(map);
    const cursor = new CursorEngine(map, events);
    const baseline = listeners.length;
    const construct = () =>
      new TerraDrawLinestringSegmentEngine(
        map,
        events,
        cursor,
        { color: SEGMENT_COLOR, featureId: "seg-1", mode: "linestring", ...options },
        () => {},
        () => {},
        factory,
      );

    return { baseline, construct, draws, listeners };
  };

  test("a seed that does not start at the pinned start is refused by both names", () => {
    const { baseline, construct, draws, listeners } = build({
      pinnedStart: [1, 1],
      seedVias: seededLine,
    });

    expect(construct).toThrow(MountayaElementsError);
    expect(construct).toThrow(
      "TerraDrawLinestringSegmentEngine: seedVias starts at [0, 0] and pinnedStart is [1, 1]. " +
        "A pinned start is the line's first via: pass one position for both, or leave " +
        "pinnedStart out to leave the start free.",
    );
    expect(draws).toEqual([]);
    expect(listeners).toHaveLength(baseline);
  });

  test("a seed that does not end at the pinned end is refused by both names", () => {
    const { construct, draws } = build({ pinnedEnd: [9, 9], seedVias: seededLine });

    expect(construct).toThrow(MountayaElementsError);
    expect(construct).toThrow(
      "TerraDrawLinestringSegmentEngine: seedVias ends at [10, 10] and pinnedEnd is [9, 9]. " +
        "A pinned end is the line's last via: pass one position for both, or leave " +
        "pinnedEnd out to leave the end free.",
    );
    expect(draws).toEqual([]);
  });

  test("two pins with no line between them are refused by both names", () => {
    // An edit pinned at one end opens on that pin alone. Pinned at both it has to open on a
    // line that runs from one to the other, and a seed under two vias states none.
    const { construct, draws } = build({ pinnedEnd: [10, 10], pinnedStart: [0, 0], seedVias: [] });

    expect(construct).toThrow(MountayaElementsError);
    expect(construct).toThrow(
      "TerraDrawLinestringSegmentEngine: pinnedStart is [0, 0] and pinnedEnd is [10, 10], with " +
        "fewer than two seedVias. An edit pinned at both ends opens on the line between them: " +
        "pass seedVias that start at pinnedStart and end at pinnedEnd.",
    );
    expect(draws).toEqual([]);
  });

  test("a pin is compared as it is drawn, at nine decimals and without its elevation", () => {
    // A stored position can carry an elevation or a tenth decimal that its neighbour's copy
    // does not. Both are written at the precision the library takes, and compared there.
    const { construct } = build({
      pinnedEnd: [10, 10.0000000001],
      pinnedStart: [0, 0, 1200],
      seedVias: seededLine,
    });

    expect(() => construct().dispose()).not.toThrow();
  });

  test("a pin that differs from the seed in latitude alone is a mismatch", () => {
    const { construct } = build({ pinnedStart: [0, 1], seedVias: seededLine });

    expect(construct).toThrow(
      "TerraDrawLinestringSegmentEngine: seedVias starts at [0, 0] and pinnedStart is [0, 1].",
    );
  });

  test("a pin that is no position is refused by name, ahead of any comparison with the seed", () => {
    // The two positions would be one position, and the fault is the number: the refusal names
    // the pin and what a position takes, not a disagreement between pin and seed.
    const { construct } = build({
      pinnedStart: [Number.NaN, 45],
      seedVias: [
        [Number.NaN, 45],
        [7, 45],
      ],
    });

    expect(construct).toThrow(
      "TerraDrawLinestringSegmentEngine: pinnedStart is [NaN,45]; pass [longitude, latitude]",
    );
  });

  test("a seed via that is no position is refused by its index", () => {
    const { construct } = build({
      seedVias: [
        [6, 45],
        [7, Number.NaN],
      ],
    });

    expect(construct).toThrow("TerraDrawLinestringSegmentEngine: seedVias[1] is [7,NaN]");
  });

  test.each([
    ["pinnedStart", [Number.NaN, 45], "[NaN,45]"],
    ["pinnedStart", [6, Number.POSITIVE_INFINITY], "[6,Infinity]"],
    ["pinnedEnd", [Number.NaN, 45], "[NaN,45]"],
    ["pinnedEnd", [6, 95], "[6,95]"],
  ] as const)(
    "an edit that opens on a %s of %j alone is refused by the member, before the library is built",
    async (member, pin, printed) => {
      const real = realSegmentHarness(linestringOptions({ [member]: [...pin], seedVias: [] }));

      await expect(real).rejects.toThrow(MountayaElementsError);
      await expect(real).rejects.toThrow(
        `TerraDrawLinestringSegmentEngine: ${member} is ${printed}; pass [longitude, latitude]`,
      );
    },
  );

  test("a pin written as negative zero agrees with a via written as zero", () => {
    const { construct } = build({ pinnedStart: [-0, 0], seedVias: seededLine });

    expect(() => construct().dispose()).not.toThrow();
  });
});

const linestringOptions = (overrides: Partial<SegmentEditOptions> = {}): SegmentEditOptions => ({
  color: SEGMENT_COLOR,
  featureId: "seg-1",
  mode: "linestring",
  seedVias: seededLine,
  ...overrides,
});

test("the linestring engine constructor starts TerraDraw, seeds the feature, and selects it", () => {
  const { draw, engine } = segmentHarness(linestringOptions());

  expect(draw.started).toBe(true);
  // A >= 2 seed is a reshape of an existing line: the engine seeds the saved line
  // and arms the select mode for vertex editing (the only mode it enters).
  expect(draw.mode).toBe("select");
  expect(draw.addedFeatures).toHaveLength(1);
  expect(draw.addedFeatures[0]?.id).toBe("seg-1");
  expect(draw.selectedId).toBe("seg-1");
  expect(engine.readDraft()).toEqual(seededLine);
});

test("a from-scratch segment seeds nothing until the first click, then grows by click", () => {
  const { draw, drafts, engine, listeners } = segmentHarness(linestringOptions({ seedVias: [] }));

  // No seed: the select mode idles with no feature until the first click.
  expect(draw.mode).toBe("select");
  expect(draw.addedFeatures).toHaveLength(0);

  // The first click creates the line as a degenerate [click, click] (one effective
  // vertex, below the Save floor) and selects it.
  clickAt(listeners, 0, 0);
  expect(draw.selectedId).toBe("seg-1");
  expect(engine.readDraft()).toEqual([
    [0, 0],
    [0, 0],
  ]);
  // The degenerate normalizes to one via, so the emit is below-floor (route null).
  expect(drafts.at(-1)?.vias).toEqual([[0, 0]]);
  expect(drafts.at(-1)?.route).toBeNull();

  // The second click replaces the duplicate tail, forming the two-vertex line, and
  // emits it as an interactive (user-clicked) draft.
  clickAt(listeners, 1, 1);
  expect(engine.readDraft()).toEqual([
    [0, 0],
    [1, 1],
  ]);
  const last = drafts.at(-1);
  expect(last?.programmatic).toBe(false);
  expect(last?.vias).toEqual([
    [0, 0],
    [1, 1],
  ]);
});

test("a chained segment opens on the pinned degenerate start and grows by click", () => {
  const { draw, drafts, engine, listeners } = segmentHarness(
    linestringOptions({ pinnedStart: [5, 5], seedVias: [[5, 5]] }),
  );

  // A chained segment opens with the previous segment's end pinned and seeded as a
  // degenerate [start, start] line, so the start handle renders immediately and the
  // head is locked from the first paint — the crux of the chained-continuity fix.
  expect(draw.mode).toBe("select");
  expect(draw.addedFeatures).toHaveLength(1);
  expect(draw.selectedId).toBe("seg-1");
  expect(engine.readDraft()).toEqual([
    [5, 5],
    [5, 5],
  ]);

  // The head lock is live from the start: a reshape that drifts the head is rejected,
  // while one that keeps the head validates.
  expect(
    draw.validation(
      lineFeature([
        [9, 9],
        [6, 6],
      ]),
    ).valid,
  ).toBe(false);
  expect(
    draw.validation(
      lineFeature([
        [5, 5],
        [6, 6],
      ]),
    ).valid,
  ).toBe(true);

  // The first click replaces the degenerate tail, chaining a real vertex onto the
  // pinned start, and emits the connected line as an interactive draft.
  clickAt(listeners, 6, 6);
  expect(engine.readDraft()).toEqual([
    [5, 5],
    [6, 6],
  ]);
  const last = drafts.at(-1);
  expect(last?.programmatic).toBe(false);
  expect(last?.vias).toEqual([
    [5, 5],
    [6, 6],
  ]);
});

test("a head insert opens on the pinned degenerate END and grows BACKWARDS by click", () => {
  // The mirror of the chained-append case. Inserting before the first segment has no
  // predecessor, but it does have a successor to meet, so the draw opens on that
  // segment's start and every click lands in front of it. Left unpinned this opened
  // as an empty, unanchored draw with nothing on the map at all.
  const { draw, drafts, engine, listeners } = segmentHarness(
    linestringOptions({ pinnedEnd: [5, 5], seedVias: [[5, 5]] }),
  );

  expect(draw.selectedId).toBe("seg-1");
  expect(engine.readDraft()).toEqual([
    [5, 5],
    [5, 5],
  ]);

  // The first click becomes the START, not the end: the pin stays last so the drawn
  // line finishes on its neighbour.
  clickAt(listeners, 6, 6);
  expect(engine.readDraft()).toEqual([
    [6, 6],
    [5, 5],
  ]);

  const last = drafts.at(-1);
  expect(last?.programmatic).toBe(false);
  expect(last?.vias).toEqual([
    [6, 6],
    [5, 5],
  ]);
});

test("a further click on an end-pinned line splices in front of the pin, never past it", () => {
  const { engine, listeners } = segmentHarness(
    linestringOptions({
      pinnedEnd: [10, 10],
      seedVias: [
        [0, 0],
        [10, 10],
      ],
    }),
  );

  // A click far from the line grows it. With the end pinned, "grows" means one vertex
  // before the neighbour rather than one past it.
  clickAt(listeners, 20, 20);

  expect(engine.readDraft()).toEqual([
    [0, 0],
    [20, 20],
    [10, 10],
  ]);
});

test("the end-vertex guard rejects moving the tail and accepts moving only the head", () => {
  const { draw } = segmentHarness(
    linestringOptions({
      pinnedEnd: [10, 10],
      seedVias: [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
    }),
  );

  const tailMove = lineFeature([
    [0, 0],
    [10, 0],
    [12, 12],
  ]);
  const headMove = lineFeature([
    [9, 9],
    [10, 0],
    [10, 10],
  ]);

  expect(draw.validation(tailMove).valid).toBe(false);
  expect(draw.validation(headMove).valid).toBe(true);
});

test("an insert between two segments locks BOTH boundaries at once", () => {
  // The gutter's Plus between two rows: the seed is the gap itself, and neither
  // neighbour may be dragged off. Only the middle is the user's to shape.
  const { draw } = segmentHarness(
    linestringOptions({
      pinnedEnd: [10, 10],
      pinnedStart: [0, 0],
      seedVias: [
        [0, 0],
        [10, 10],
      ],
    }),
  );

  const middleOnly = lineFeature([
    [0, 0],
    [5, 7],
    [10, 10],
  ]);
  const headMove = lineFeature([
    [1, 1],
    [10, 10],
  ]);
  const tailMove = lineFeature([
    [0, 0],
    [11, 11],
  ]);

  expect(draw.validation(middleOnly).valid).toBe(true);
  expect(draw.validation(headMove).valid).toBe(false);
  expect(draw.validation(tailMove).valid).toBe(false);
});

test("applyDraft re-pins the end so the guard tracks the restored tail", () => {
  const { draw, engine } = segmentHarness(
    linestringOptions({
      pinnedEnd: [10, 10],
      seedVias: [
        [0, 0],
        [10, 10],
      ],
    }),
  );

  engine.applyDraft([
    [3, 3],
    [4, 4],
  ]);

  const keepNewTail = lineFeature([
    [9, 9],
    [4, 4],
  ]);
  const moveNewTail = lineFeature([
    [9, 9],
    [10, 10],
  ]);

  expect(draw.validation(keepNewTail).valid).toBe(true);
  expect(draw.validation(moveNewTail).valid).toBe(false);
});

test("a first-segment reshape (a >= 2 seed with no pin) leaves the head free", () => {
  // A first segment reshapes its saved line but passes no pinnedStart, so vertex 0 is
  // never locked: the guard stays inactive and a reshape that moves the head validates,
  // the same freedom the directions engine gives when no pin is passed. A later-segment
  // reshape passes a pin and stays locked (covered above).
  const { draw, engine } = segmentHarness(linestringOptions());

  // The saved line seeds and is editable.
  expect(engine.readDraft()).toEqual(seededLine);

  // Moving vertex 0 (the head, from [0, 0] to [9, 9]) validates — no pin locks it —
  // whereas the same guard rejects a head move once a pin IS present (the chained case).
  expect(
    draw.validation(
      lineFeature([
        [9, 9],
        [10, 0],
        [10, 10],
      ]),
    ).valid,
  ).toBe(true);
});

test("a restore leaves a from-scratch segment's free head unpinned", () => {
  const { draw, engine, listeners } = segmentHarness(linestringOptions({ seedVias: [] }));

  // Click a two-vertex from-scratch line; its head is free (never pinned).
  clickAt(listeners, 0, 0);
  clickAt(listeners, 1, 1);

  // A restore (undo/redo) must NOT lock the free head: only an already-pinned head
  // is re-pinned. The guard stays inactive, so a later reshape that moves vertex 0
  // still validates — the same freedom the head had right after clicking.
  engine.applyDraft([
    [2, 2],
    [3, 3],
  ]);
  expect(
    draw.validation(
      lineFeature([
        [9, 9],
        [3, 3],
      ]),
    ).valid,
  ).toBe(true);
});

test("a clicked point records as an interactive draft while applyDraft records as programmatic", () => {
  const { drafts, engine, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // A click write is flagged interactive so it enters undo history — directions
  // parity, where every added via is its own undo step.
  clickAt(listeners, 20, 20);
  expect(drafts.at(-1)?.programmatic).toBe(false);
  expect(drafts.at(-1)?.vias).toEqual([
    [10, 10],
    [11, 10],
    [20, 20],
  ]);

  // applyDraft is a programmatic write (an undo/redo restore), so its echo is flagged
  // programmatic and a history subscriber skips it.
  engine.applyDraft([
    [10, 10],
    [12, 12],
  ]);
  expect(drafts.at(-1)?.programmatic).toBe(true);
  expect(drafts.at(-1)?.vias).toEqual([
    [10, 10],
    [12, 12],
  ]);
});

test("a vertex drag emits live frames, then one settled draft when TerraDraw finishes the gesture", () => {
  const { draw, drafts } = segmentHarness(linestringOptions());
  const before = drafts.length;

  // Sixty pointer frames of one drag: TerraDraw writes the dragged vertex on every one of them,
  // and none of them is the shape the user is going to keep.
  for (let frame = 1; frame <= 60; frame += 1) {
    draw.emitInteractiveChange([
      [0, 0],
      [10 + frame / 10, 0],
      [10, 10],
    ]);
  }

  const frames = drafts.slice(before);
  expect(frames).toHaveLength(60);
  expect(frames.every((draft) => draft.phase === "live" && !draft.programmatic)).toBe(true);

  // The pointer lets go and the select mode's finish closes the gesture. The final shape is
  // reported once more, settled, which is the one draft a history subscriber records.
  draw.emitFinish("dragCoordinate");

  const closing = drafts.slice(before + 60);
  expect(closing).toHaveLength(1);
  expect(closing[0]).toMatchObject({
    phase: "settled",
    programmatic: false,
    vias: [
      [0, 0],
      [16, 0],
      [10, 10],
    ],
  });
});

test("a finish that closes no live frame reports nothing", () => {
  const { draw, drafts } = segmentHarness(linestringOptions({ pinnedStart: [0, 0] }));
  const before = drafts.length;

  // A drag on the pinned head is refused at every step, so TerraDraw writes nothing and still
  // fires its finish when the pointer lets go. A settled draft here would record a history step
  // for a gesture that changed nothing.
  draw.emitFinish("dragCoordinate");
  expect(drafts).toHaveLength(before);

  // And a gesture is closed once: a second finish after the settled draft reports nothing.
  draw.emitInteractiveChange([
    [0, 0],
    [12, 0],
    [10, 10],
  ]);
  draw.emitFinish("dragCoordinate");
  draw.emitFinish("dragCoordinate");
  expect(drafts.slice(before).map((draft) => draft.phase)).toEqual(["live", "settled"]);
});

test("a clicked point and a programmatic write are each settled when they land", () => {
  const { drafts, engine, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // A click write is a whole gesture: it lands in one store write and no finish follows it.
  clickAt(listeners, 20, 20);
  expect(drafts.at(-1)).toMatchObject({ phase: "settled", programmatic: false });

  // So is a programmatic write, which is what an undo or a redo restore performs.
  engine.applyDraft([
    [10, 10],
    [12, 12],
  ]);
  expect(drafts.at(-1)).toMatchObject({ phase: "settled", programmatic: true });
});

test("the finish listener is registered once per instance, across a style reload, and dropped on dispose", () => {
  const { draw, engine } = segmentHarness(linestringOptions());
  expect(draw.finishListeners).toHaveLength(1);

  // The replay re-attaches the listener the detach took off, so a base-map switch stacks
  // nothing: a stacked listener would settle every gesture twice.
  engine.detachBeforeStyleReload();
  engine.replayAfterStyleReload();
  expect(draw.finishListeners).toHaveLength(1);

  engine.dispose();
  expect(draw.finishListeners).toHaveLength(0);
});

test("a clicked point closes a gesture its frames opened, so the finish that follows reports nothing", () => {
  const { draw, drafts, listeners } = segmentHarness(linestringOptions());
  const before = drafts.length;

  // A frame opens a gesture and a click write lands before any finish closes it. The click's
  // settled draft is the line as it stands, the frame's move included, so it records the gesture.
  draw.emitInteractiveChange([
    [0, 0],
    [12, 0],
    [10, 10],
  ]);
  clickAt(listeners, 20, 20);
  draw.emitFinish("dragCoordinate");

  expect(drafts.slice(before).map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["live", false],
    ["settled", false],
  ]);
});

test("a programmatic write closes a gesture its frames opened, and a drag that goes on after it settles once", () => {
  const { draw, drafts, engine } = segmentHarness(linestringOptions());
  const before = drafts.length;

  // An undo dispatched while the pointer is still down restores the line through a programmatic
  // write, which is whole when it lands. A settled draft at the release that follows would record
  // the restored line as a new undo step and clear the redo the undo just made.
  draw.emitInteractiveChange([
    [0, 0],
    [12, 0],
    [10, 10],
  ]);
  engine.applyDraft([
    [0, 0],
    [10, 0],
    [10, 10],
  ]);
  draw.emitFinish("dragCoordinate");

  expect(drafts.slice(before).map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["live", false],
    ["settled", true],
  ]);

  // A drag that goes on after the write opens a gesture of its own, which its finish settles once.
  const resumed = drafts.length;
  draw.emitInteractiveChange([
    [0, 0],
    [14, 0],
    [10, 10],
  ]);
  draw.emitFinish("dragCoordinate");

  expect(drafts.slice(resumed).map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["live", false],
    ["settled", false],
  ]);
});

test("a finish on any other feature leaves the gesture open for the line's own finish", () => {
  const { draw, drafts } = segmentHarness(linestringOptions());
  const before = drafts.length;

  // TerraDraw finishes by feature id, and only the editable line's finish closes its gesture.
  draw.emitInteractiveChange([
    [0, 0],
    [12, 0],
    [10, 10],
  ]);
  draw.emitFinish("dragCoordinate", "seg-2");
  expect(drafts.slice(before).map((draft) => draft.phase)).toEqual(["live"]);

  draw.emitFinish("dragCoordinate");
  expect(drafts.slice(before).map((draft) => draft.phase)).toEqual(["live", "settled"]);
});

test("the select mode's selection writes are no frame of any gesture", () => {
  // The select mode flags the feature it selects or deselects through a property write with no
  // origin. The seed selects the line, so a frame read off that write would open a gesture no
  // pointer started, and the next release, a drag the pin guard refused included, would record
  // it as an undo step.
  const { draw, drafts, engine } = segmentHarness(linestringOptions());
  expect(drafts.map((draft) => [draft.phase, draft.programmatic])).toEqual([["settled", true]]);

  draw.emitFinish("dragCoordinate");
  expect(drafts).toHaveLength(1);

  // A style-reload replay re-seeds and re-selects the line, and reports it once, programmatic.
  engine.detachBeforeStyleReload();
  engine.replayAfterStyleReload();
  draw.emitFinish("dragCoordinate");
  expect(drafts.map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["settled", true],
    ["settled", true],
  ]);
});

test("the start-vertex guard rejects moving the head and accepts moving only the tail", () => {
  const { draw } = segmentHarness(linestringOptions({ pinnedStart: [0, 0] }));

  const headMove = lineFeature([
    [9, 9],
    [10, 0],
    [10, 10],
  ]);
  const tailMove = lineFeature([
    [0, 0],
    [10, 0],
    [12, 12],
  ]);

  expect(draw.validation(headMove).valid).toBe(false);
  expect(draw.validation(tailMove).valid).toBe(true);
});

test("applyDraft re-pins the start so the guard tracks the restored head", () => {
  const { draw, engine } = segmentHarness(linestringOptions({ pinnedStart: [0, 0] }));

  // Restore a draft with a new head; the guard's pinned reference must follow it.
  engine.applyDraft([
    [3, 3],
    [4, 4],
  ]);

  const keepNewHead = lineFeature([
    [3, 3],
    [9, 9],
  ]);
  const moveNewHead = lineFeature([
    [0, 0],
    [9, 9],
  ]);

  expect(draw.validation(keepNewHead).valid).toBe(true);
  expect(draw.validation(moveNewHead).valid).toBe(false);
});

test("applyDraft holds a one-point restore as the degenerate, then re-writes a two-point restore", () => {
  const { engine } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // A one-point restore cannot form a line, so it is held as the degenerate [p, p]
  // (its handle renders, the next click extends it).
  engine.applyDraft([[7, 7]]);
  expect(engine.readDraft()).toEqual([
    [7, 7],
    [7, 7],
  ]);

  // A two-point restore writes the line back.
  engine.applyDraft([
    [7, 7],
    [8, 8],
  ]);
  expect(engine.readDraft()).toEqual([
    [7, 7],
    [8, 8],
  ]);
});

test("applyDraft of zero points removes the feature, then re-seeds the pinned degenerate on a chained segment", () => {
  const { draw, engine } = segmentHarness(
    linestringOptions({ pinnedStart: [5, 5], seedVias: [[5, 5]] }),
  );

  // Grow the chained line to a real segment.
  engine.applyDraft([
    [5, 5],
    [6, 6],
  ]);
  expect(engine.readDraft()).toEqual([
    [5, 5],
    [6, 6],
  ]);

  // Zero points removes the feature and re-seeds the pinned degenerate so the start
  // handle survives an undo to empty rather than leaving nothing behind.
  engine.applyDraft([]);
  expect(draw.removedIds).toContain("seg-1");
  expect(engine.readDraft()).toEqual([
    [5, 5],
    [5, 5],
  ]);
});

test("setDraftStyle re-pushes the linestring + select mode styles", () => {
  const { draw, engine } = segmentHarness(linestringOptions());

  const before = draw.modeOptions.length;
  engine.setDraftStyle({ color: "#e8590c" });

  // setDraftStyle re-pushes both the linestring + select mode styles.
  expect(draw.modeOptions.length).toBeGreaterThan(before);
});

test("dispose clears and stops TerraDraw, leaving the engine with no draft", () => {
  const { draw, engine } = segmentHarness(linestringOptions());

  engine.dispose();

  expect(draw.cleared).toBe(true);
  expect(draw.stopped).toBe(true);
});

test("replayAfterStyleReload re-starts the instance and re-seeds the current line", () => {
  const { draw, engine } = segmentHarness(linestringOptions());

  const reshaped: Position[] = [
    [0, 0],
    [12, 2],
    [10, 10],
  ];
  draw.emitInteractiveChange(reshaped);

  // Driven as the PAIR the client drives, in its order: the detach runs before setStyle,
  // while the library's layers are still on the outgoing style; the replay runs once the
  // new one has loaded. Calling the replay alone is the defect this test exists for —
  // `start()` reaches the adapter only from a stopped instance.
  engine.detachBeforeStyleReload();
  expect(draw.registered).toBe(false);

  engine.replayAfterStyleReload();

  // The instance was re-started and the current line re-seeded onto the
  // fresh style (the fake holds the latest feature, so the re-seed matches
  // the reshape), arming the select mode for continued vertex editing.
  // `registered` is the one that matters: without it the three below pass against a
  // style the adapter never re-added a single source to.
  expect(draw.registered).toBe(true);
  expect(draw.started).toBe(true);
  expect(draw.mode).toBe("select");
  expect(engine.readDraft()).toEqual(reshaped);
});

test("disposing a segment edit after a detach the swap never replayed does not throw", () => {
  const { draw, engine } = segmentHarness(linestringOptions());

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

test("replayAfterStyleReload stays in select mode with no feature when no line has been drawn yet", () => {
  const { draw, engine } = segmentHarness(linestringOptions({ seedVias: [] }));

  // A from-scratch segment before its first click has no committed feature; the
  // engine idles in select mode, and a base-map switch replay keeps it there rather
  // than re-seeding an empty line. Clear the mode first so the re-entry is observable.
  expect(draw.mode).toBe("select");
  draw.mode = "";
  engine.replayAfterStyleReload();

  expect(draw.mode).toBe("select");
});

test("a move over a real vertex layers the move cursor over the locked edit cross; leaving reverts to the cross", () => {
  const { canvas, cursor, hoverOver } = segmentHarness(linestringOptions());

  // The editing hook locks the base cross for the whole edit; mirror that
  // here so the override has a base to revert to.
  cursor.lock(EDIT_CROSS_CURSOR);
  expect(canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);

  // A draggable vertex (a point feature with no midPoint flag) on the TerraDraw point layer
  // layers the move cursor over the cross: a drag there reshapes the line.
  hoverOver({ layer: { id: "td-edit-point" }, properties: { mode: "linestring" } });
  expect(canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);

  // Off the handle the locked cross shows again, not the OS default, so the editor stays in the
  // edit gesture.
  hoverOver();
  expect(canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("a move over an insert-midpoint layers the pointer cursor over the locked edit cross", () => {
  const { canvas, cursor, hoverOver } = segmentHarness(linestringOptions());

  cursor.lock(EDIT_CROSS_CURSOR);

  // The point layer also hosts the insert-midpoints between vertices; TerraDraw tags those with
  // the midPoint property, and a click there inserts a point between two existing ones.
  hoverOver({ layer: { id: "td-edit-point" }, properties: { midPoint: true } });
  expect(canvas.style.cursor).toBe("pointer");

  hoverOver();
  expect(canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("dispose detaches the hover cursor so a stray pointer event cannot tear the cross down", () => {
  const { canvas, cursor, engine, hoverOver, listeners } = segmentHarness(linestringOptions());

  cursor.lock(EDIT_CROSS_CURSOR);
  hoverOver({ layer: { id: "td-edit-point" }, properties: {} });
  engine.dispose();

  // No pointer listener of the edit is left on the map, and the hover cursor came off with it:
  // the base lock is still held (dispose does not unlock: the hook does).
  expect(
    listeners.filter(
      (entry) =>
        entry.layerId === undefined &&
        ["mousemove", "mousedown", "mouseup"].includes(entry.eventType),
    ),
  ).toEqual([]);
  expect(canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("a map-level move re-pins the locked edit cross after an external write clears the canvas cursor", () => {
  // TerraDraw's select mode does not clobber the cursor on empty map today, but the
  // engine still attaches the shared map-level re-assert as the uniform regression
  // net: should a TerraDraw version start writing the cursor on a plain move, the
  // re-pin already restores the locked cross. Simulate that external write, then
  // drive the same move through the engine's map-level listener and assert the cross
  // is re-pinned.
  const { canvas, cursor, listeners } = segmentHarness(linestringOptions());

  cursor.lock(EDIT_CROSS_CURSOR);
  canvas.style.cursor = "";
  fireMapEvent(listeners, "mousemove", {});

  expect(canvas.style.cursor).toBe(EDIT_CROSS_CURSOR);
});

test("the map-level re-assert detaches on dispose so a stray move cannot re-pin a lock for an ended edit", () => {
  const { canvas, cursor, engine, listeners } = segmentHarness(linestringOptions());

  cursor.lock(EDIT_CROSS_CURSOR);
  engine.dispose();
  cursor.unlock();

  // Every map-level mousemove listener the engine added came off with dispose; none
  // of its remains to re-pin a cursor for an edit that has ended.
  const remaining = listeners.filter(
    (entry) => entry.eventType === "mousemove" && entry.layerId === undefined,
  );
  canvas.style.cursor = "default";
  for (const move of remaining) {
    (move.handler as (event: unknown) => void)({});
  }
  expect(canvas.style.cursor).toBe("default");
});

test("a click within the edge threshold splices a vertex into the line at the projected foot", () => {
  // Seed a two-point line. A click 0.5 pixels above the midpoint of the
  // single edge projects to (1050, 1000.5) — well within the 40px
  // threshold and clear of both vertices — so the engine splices the
  // projected lng/lat between vertices 0 and 1.
  const { draw, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  clickAt(listeners, 10.5, 10.005);

  const inserted = draw.getSnapshotFeature("seg-1");
  expect(inserted?.geometry.type).toBe("LineString");
  if (inserted?.geometry.type !== "LineString") {
    throw new Error("the spliced feature is not a LineString");
  }
  expect(inserted.geometry.coordinates).toHaveLength(3);
  // The inserted vertex sits between the two original endpoints (index 1).
  expect(inserted.geometry.coordinates[0]).toEqual([10, 10]);
  expect(inserted.geometry.coordinates[2]).toEqual([11, 10]);
  const middle = inserted.geometry.coordinates[1] ?? [];
  expect(middle[0]).toBeCloseTo(10.5, 3);
  expect(middle[1]).toBeCloseTo(10, 3);
});

test("a click beyond the edge threshold appends to the tail so a reshape extends the line", () => {
  const { engine, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // (10.5, 10.5) projects to (1050, 1050) — 50 pixels above the segment and ~70
  // pixels from each vertex, outside the 40px edge + vertex radii. In the click
  // grammar that no longer falls through: it appends a third vertex at the click,
  // the reshape-extends behavior.
  clickAt(listeners, 10.5, 10.5);

  expect(engine.readDraft()).toEqual([
    [10, 10],
    [11, 10],
    [10.5, 10.5],
  ]);
});

test("a click within the snap radius of an existing vertex raises the via prompt and adds no point", () => {
  const { engine, listeners, viaPrompts } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // (10.1, 10) projects to (1010, 1000), 10 pixels from the [10, 10] vertex and inside the 40px
  // radius. What a plain click on a handle means is the user's to say (remove it, or route
  // through it again), so the engine asks and drops no near-duplicate coordinate beside it.
  clickAt(listeners, 10.1, 10);

  expect(viaPrompts).toEqual([{ index: 0, lngLat: [10, 10] }]);
  expect(engine.readDraft()).toEqual([
    [10, 10],
    [11, 10],
  ]);
});

test("a gesture TerraDraw already consumed skips the engine's own click write until the next mousedown", () => {
  const { draw, engine, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // Simulate TerraDraw handling the gesture on pointerup (a drag / midpoint insert):
  // an interactive change lands, marking the current gesture consumed.
  draw.emitInteractiveChange([
    [10, 10],
    [11, 10],
    [12, 12],
  ]);

  // A click on the SAME gesture (no fresh mousedown) is skipped, so the engine does
  // not append on top of what TerraDraw already did (kills the midpoint double-insert).
  fireMapEvent(listeners, "click", {
    lngLat: { lat: 20, lng: 20 },
    originalEvent: { stopPropagation: () => {} },
    preventDefault: () => {},
  });
  expect(engine.readDraft()).toEqual([
    [10, 10],
    [11, 10],
    [12, 12],
  ]);

  // A fresh mousedown resets the guard, so the next click appends again.
  clickAt(listeners, 20, 20);
  expect(engine.readDraft()).toEqual([
    [10, 10],
    [11, 10],
    [12, 12],
    [20, 20],
  ]);
});

test("the degenerate start emits a single via so it stays below the Save floor", () => {
  const { drafts } = segmentHarness(linestringOptions({ pinnedStart: [5, 5], seedVias: [[5, 5]] }));

  // The chained segment opens seeded as [5,5],[5,5]; normalization collapses it to
  // one via, so the emitted draft is below the two-point floor (route null) and Save
  // stays closed until a real second vertex lands.
  const opening = drafts.at(-1);
  expect(opening?.vias).toEqual([[5, 5]]);
  expect(opening?.route).toBeNull();
});

test("the engine clamps a click coordinate to nine decimals so the interactive write never trips the precision throw", () => {
  const { engine, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  // A >9-dp click coordinate (built by arithmetic so the source literal stays within
  // precision — the linter's `no-loss-of-precision`) would trip FakeTerraDraw's excessive-precision
  // throw if written raw. The engine clamps it to 9 dp first, so the append lands
  // cleanly (the fake never throws) and the stored coordinate is the clamped value.
  const preciseLng = 20 + 1e-12;
  clickAt(listeners, preciseLng, 20);

  expect(engine.readDraft()?.at(-1)).toEqual([20, 20]);
});

test("a consumed click is marked default-prevented and its DOM event stops propagating", () => {
  const { listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  let stopped = false;
  let prevented = false;
  fireMapEvent(listeners, "mousedown", {});
  fireMapEvent(listeners, "click", {
    lngLat: { lat: 10.005, lng: 10.5 },
    originalEvent: {
      stopPropagation: () => {
        stopped = true;
      },
    },
    preventDefault: () => {
      prevented = true;
    },
  });

  expect(prevented).toBe(true);
  expect(stopped).toBe(true);
});

test("dispose detaches the click grammar listeners so a stray post-dispose click cannot mutate the line", () => {
  const { engine, listeners } = segmentHarness(
    linestringOptions({
      seedVias: [
        [10, 10],
        [11, 10],
      ],
    }),
  );

  engine.dispose();

  // The map-level click + mousedown listeners came off with dispose; no entry
  // remains in the registry.
  const remaining = listeners.filter(
    (entry) =>
      (entry.eventType === "click" || entry.eventType === "mousedown") &&
      entry.layerId === undefined,
  );
  expect(remaining).toEqual([]);
});

test("the default factory builds the select mode with no manual deselection and no key events", () => {
  // Build the engine through the DEFAULT factory (no injected fake) so the real mode
  // construction runs against the mocked terra-draw module, capturing the options
  // each mode is built with.
  selectModeOptions.length = 0;
  lineStringModeOptions.length = 0;

  const { map } = buildSegmentMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  new TerraDrawLinestringSegmentEngine(
    map,
    events,
    cursor,
    linestringOptions({ seedVias: [] }),
    () => {},
    () => {},
  );

  // The select mode keeps the feature selected (no empty-map deselect) and hands its
  // key handling to the app (Escape cancels the edit, Delete does not wipe the line).
  const selectOptions = selectModeOptions.at(-1) as {
    allowManualDeselection?: boolean;
    keyEvents?: unknown;
  };
  expect(selectOptions.allowManualDeselection).toBe(false);
  expect(selectOptions.keyEvents).toBeNull();

  // The linestring mode carries only the validation (its home + validation role); it
  // is never entered, so it needs no `editable` draw affordance.
  const lineOptions = lineStringModeOptions.at(-1) as { editable?: boolean };
  expect(lineOptions.editable).toBeUndefined();
});

/**
 * segmentLeakHarness builds the linestring engine over ONE map/event-engine/
 * cursor triple, capturing the listener floor the cursor controller holds BEFORE
 * the engine is constructed so a test isolates the engine's net contribution.
 * The engine registers the map-level click + mousedown listeners, the layer-scoped
 * vertex-hover override, and the shared map-level cursor re-assert through the event
 * manager; all must come back off on dispose. `count` reads the live number the map
 * double currently holds.
 */
const segmentLeakHarness = (): {
  baseline: number;
  count: () => number;
  engine: TerraDrawLinestringSegmentEngine;
} => {
  const factory: DrawFactory = ({ validation }) =>
    new FakeTerraDraw(validation) as unknown as TerraDraw;
  const { listeners, map } = buildSegmentMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  // The cursor controller attached its own re-assert in its constructor; this is
  // the floor the engine's net contribution sits above.
  const baseline = listeners.length;

  const engine = new TerraDrawLinestringSegmentEngine(
    map,
    events,
    cursor,
    linestringOptions(),
    () => {},
    () => {},
    factory,
  );

  return { baseline, count: () => listeners.length, engine };
};

test("the linestring engine leaves zero net map listeners across a begin to end edit cycle", () => {
  const { baseline, count, engine } = segmentLeakHarness();

  // The engine attached the click + mousedown listeners and the vertex-hover
  // override, so the map now holds more listeners than the floor.
  expect(count()).toBeGreaterThan(baseline);

  engine.dispose();

  // dispose detached every listener the edit added, so the count returns to the
  // pre-edit floor: a begin to end cycle nets zero leaked map listeners.
  expect(count()).toBe(baseline);
});

test("the linestring engine leaves zero net map listeners across repeated style-reload replays", () => {
  const { count, engine } = segmentLeakHarness();
  // The count right after construction is the steady state a live edit holds.
  const afterConstruct = count();

  // Each replay detaches then re-attaches the click grammar + vertex-hover
  // listeners. A double-attach regression would grow the count on every pass, so
  // several replays in a row must hold the count flat.
  for (let pass = 0; pass < 3; pass++) {
    engine.replayAfterStyleReload();
    expect(count()).toBe(afterConstruct);
  }

  engine.dispose();
});

// Comfortably above the engine's internal analyze debounce so a single timer
// advance clears the window regardless of the exact production value (the
// constant is module-private to the engine; this margin avoids coupling the
// test to its literal). 350 > the 300ms debounce.
const ANALYZE_DEBOUNCE_MS_TEST = 350;

/**
 * analyzeRoute is the canned freehand profile a fake analyzeFn resolves: a 3D
 * line plus the elevation summary the engine caches and re-emits. The values are
 * arbitrary — the test asserts identity (the engine emitted THIS object), not the
 * numbers.
 */
const analyzeRoute: SegmentRoute = {
  analysis: {
    slopeInfo: [],
    speedInfo: [],
    surfaceInfo: [],
    trailDifficultyInfo: [],
    wayTypeInfo: [],
  },
  distance: 1500,
  duration: 0,
  elevation: {
    altitudeMax: 1900,
    altitudeMin: 1200,
    ascent: 350,
    descent: 120,
    gradientMax: 18,
    gradientMin: -9,
  },
  geometry: {
    coordinates: [
      [0, 0, 1200],
      [10, 0, 1900],
    ],
    type: "LineString",
  },
};

const changedLine: Position[] = [
  [0, 0],
  [10, 0],
];

test("the freehand engine emits a null route immediately, then the analyzed route after the debounce resolves", async () => {
  vi.useFakeTimers();
  try {
    const analyzeFn: SegmentAnalyzeFn = vi.fn(async () => analyzeRoute);
    // Seed nothing so the constructor schedules no initial analyze; the
    // interactive change below is the only analyze the test drives.
    const { drafts, draw } = segmentHarness(
      linestringOptions({ activitySlug: "hiking-and-trail", analyzeFn, seedVias: [] }),
    );

    draw.emitInteractiveChange(changedLine);

    // The immediate emit carries route null (nothing analyzed yet) so the panel
    // stays responsive on the last-known (here empty) profile.
    expect(drafts.at(-1)?.route).toBeNull();
    expect(drafts.at(-1)?.vias).toEqual(changedLine);
    expect(analyzeFn).not.toHaveBeenCalled();

    // The analyze fires only after the debounce window elapses.
    await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);

    expect(analyzeFn).toHaveBeenCalledTimes(1);
    expect(analyzeFn).toHaveBeenCalledWith("hiking-and-trail", changedLine, {
      signal: expect.any(AbortSignal),
    });
    // The resolved profile is cached and re-emitted (programmatic — the geometry
    // did not change with the analyze, so a history subscriber must skip it).
    const last = drafts.at(-1);
    expect(last?.route).toBe(analyzeRoute);
    expect(last?.programmatic).toBe(true);
    // Settled, because a programmatic write is whole when it lands: nothing closes it later.
    expect(last?.phase).toBe("settled");
  } finally {
    vi.useRealTimers();
  }
});

test("applyDraft invalidates the cached route so the programmatic re-seed carries no stale route", async () => {
  vi.useFakeTimers();
  try {
    const analyzeFn: SegmentAnalyzeFn = vi.fn(async () => analyzeRoute);
    const { drafts, draw, engine } = segmentHarness(
      linestringOptions({ activitySlug: "hiking-and-trail", analyzeFn, seedVias: [] }),
    );

    // Drive an interactive change and let the analyze resolve so the engine caches a route.
    draw.emitInteractiveChange(changedLine);
    await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);
    expect(drafts.at(-1)?.route).toBe(analyzeRoute);

    // A programmatic re-seed (an undo/redo restore) must NOT echo the cached route: it belongs
    // to the PREVIOUS line, so carrying it would overwrite the restored elevation the store
    // just set (the "profile stuck after cmd+z" bug). applyDraft nulls lastRoute first, so the
    // synchronous {origin:"api"} change echo rides route:null; the re-analyze emits the fresh
    // route for the restored line when it resolves.
    const restored: Position[] = [
      [2, 2],
      [3, 3],
    ];
    engine.applyDraft(restored);

    const echo = drafts.at(-1);
    expect(echo?.programmatic).toBe(true);
    expect(echo?.vias).toEqual(restored);
    expect(echo?.route).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("the freehand engine coalesces a burst of rapid changes into a single analyze for the final line", async () => {
  vi.useFakeTimers();
  try {
    const analyzeFn: SegmentAnalyzeFn = vi.fn(async () => analyzeRoute);
    const { draw } = segmentHarness(
      linestringOptions({ activitySlug: "hiking-and-trail", analyzeFn, seedVias: [] }),
    );

    // Three changes inside one debounce window: each cancels the previous timer,
    // so only the last line is ever analyzed.
    draw.emitInteractiveChange([
      [0, 0],
      [1, 1],
    ]);
    draw.emitInteractiveChange([
      [0, 0],
      [2, 2],
    ]);
    draw.emitInteractiveChange(changedLine);

    await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);

    expect(analyzeFn).toHaveBeenCalledTimes(1);
    expect(analyzeFn).toHaveBeenCalledWith("hiking-and-trail", changedLine, {
      signal: expect.any(AbortSignal),
    });
  } finally {
    vi.useRealTimers();
  }
});

test("dispose cancels the pending debounced analyze so no analyze fires after teardown", async () => {
  vi.useFakeTimers();
  try {
    const analyzeFn: SegmentAnalyzeFn = vi.fn(async () => analyzeRoute);
    const { draw, engine } = segmentHarness(
      linestringOptions({ activitySlug: "hiking-and-trail", analyzeFn, seedVias: [] }),
    );

    draw.emitInteractiveChange(changedLine);
    // Tear down before the debounce window elapses; the pending timer must be
    // cancelled so the analyze never runs against the disposed engine.
    engine.dispose();

    await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);

    expect(analyzeFn).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("the freehand engine drops a stale analyze that resolves after a newer change superseded it", async () => {
  vi.useFakeTimers();
  try {
    // Each analyze returns a controllable promise so the test resolves an OLDER
    // analyze AFTER a newer change has bumped the engine's race token.
    const pending: Array<(route: SegmentRoute | null) => void> = [];
    const analyzeFn: SegmentAnalyzeFn = vi.fn(
      () => new Promise<SegmentRoute | null>((resolve) => pending.push(resolve)),
    );
    const { drafts, draw } = segmentHarness(
      linestringOptions({ activitySlug: "hiking-and-trail", analyzeFn, seedVias: [] }),
    );

    // A distinct object so the assertion can prove the stale route never emitted.
    const staleRoute: SegmentRoute = { ...analyzeRoute, distance: 9999 };

    // Change A → debounce fires → analyze #1 is in flight under the first token.
    draw.emitInteractiveChange([
      [0, 0],
      [1, 1],
    ]);
    await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);
    expect(analyzeFn).toHaveBeenCalledTimes(1);

    // Change B supersedes A before #1 resolves → the engine bumps its token.
    draw.emitInteractiveChange(changedLine);

    // #1 resolves LATE with a stale route: the token mismatch must drop it, so the
    // stale profile never reaches a draft and the panel stays on the null profile.
    pending[0]?.(staleRoute);
    await vi.advanceTimersByTimeAsync(0);
    expect(drafts.every((draft) => draft.route !== staleRoute)).toBe(true);
    expect(drafts.at(-1)?.route).toBeNull();

    // B's debounce fires → analyze #2 → resolving it applies the fresh route.
    await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);
    expect(analyzeFn).toHaveBeenCalledTimes(2);
    pending[1]?.(analyzeRoute);
    await vi.advanceTimersByTimeAsync(0);
    expect(drafts.at(-1)?.route).toBe(analyzeRoute);
  } finally {
    vi.useRealTimers();
  }
});

describe("the analyze the freehand engine asks for", () => {
  /** analyzeHarness opens a freehand edit over an analyzer that holds every call it is asked. */
  const analyzeHarness = (analyzeFn: SegmentAnalyzeFn) =>
    segmentHarness(
      linestringOptions({ activitySlug: "hiking-and-trail", analyzeFn, seedVias: [] }),
    );

  /** The signal each call of an analyzer was handed, in call order. */
  const signalsOf = (analyzeFn: SegmentAnalyzeFn): (AbortSignal | undefined)[] =>
    vi.mocked(analyzeFn).mock.calls.map(([, , options]) => options?.signal);

  test("a change that supersedes an analyze in flight aborts its signal", async () => {
    vi.useFakeTimers();
    try {
      const analyzeFn: SegmentAnalyzeFn = vi.fn(() => new Promise<SegmentRoute | null>(() => {}));
      const { draw } = analyzeHarness(analyzeFn);
      draw.emitInteractiveChange(changedLine);
      await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);
      const [first] = signalsOf(analyzeFn);
      expect(first?.aborted).toBe(false);

      draw.emitInteractiveChange([
        [0, 0],
        [12, 0],
      ]);

      expect(first?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a drag builds one abort controller, for the analyze its last frame asks for", async () => {
    vi.useFakeTimers();
    let built = 0;
    const Native = globalThis.AbortController;
    vi.stubGlobal(
      "AbortController",
      class extends Native {
        constructor() {
          super();
          built += 1;
        }
      },
    );
    try {
      const analyzeFn: SegmentAnalyzeFn = vi.fn(() => new Promise<SegmentRoute | null>(() => {}));
      const { draw } = analyzeHarness(analyzeFn);
      for (let frame = 1; frame <= 10; frame += 1) {
        draw.emitInteractiveChange([
          [0, 0],
          [frame, 0],
        ]);
      }

      await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);

      expect(analyzeFn).toHaveBeenCalledOnce();
      expect(built).toBe(1);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  test("dispose aborts the analyze in flight", async () => {
    vi.useFakeTimers();
    try {
      const analyzeFn: SegmentAnalyzeFn = vi.fn(() => new Promise<SegmentRoute | null>(() => {}));
      const { draw, engine } = analyzeHarness(analyzeFn);
      draw.emitInteractiveChange(changedLine);
      await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);

      engine.dispose();

      expect(signalsOf(analyzeFn)[0]?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    [
      "throws",
      () => {
        throw new Error("the analyzer is down");
      },
    ],
    ["rejects", () => Promise.reject(new Error("the analyzer is down"))],
  ] as const)(
    "an analyzer that %s is reported once in development and leaves the edit open",
    async (_how, fail) => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        const analyzeFn: SegmentAnalyzeFn = vi.fn(fail);
        const { draw, drafts } = analyzeHarness(analyzeFn);

        draw.emitInteractiveChange(changedLine);
        await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);
        draw.emitInteractiveChange([
          [0, 0],
          [12, 0],
        ]);
        await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);

        expect(analyzeFn).toHaveBeenCalledTimes(2);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining("TerraDrawLinestringSegmentEngine: analyzeFn threw"),
          expect.any(Error),
        );
        // The edit is still drawing: the change after the fault reached the sink.
        expect(drafts.at(-1)?.vias).toEqual([
          [0, 0],
          [12, 0],
        ]);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

test("a plain click on an existing vertex raises the ask-the-user prompt and changes nothing", () => {
  // TerraDraw no longer owns the destructive gesture (`deletable` is off), and a
  // click landing on a handle is ambiguous — remove it, or route through it again
  // to close a loop — so the engine asks instead of guessing.
  const { draw, drafts, listeners, viaPrompts } = segmentHarness(linestringOptions());
  drafts.length = 0;

  clickAt(listeners, 10, 0);

  expect(viaPrompts).toEqual([{ index: 1, lngLat: [10, 0] }]);
  // No append, no splice — the geometry is untouched until the prompt resolves.
  expect(drafts).toEqual([]);
  expect(draw.getSnapshotFeature("seg-1")?.geometry.coordinates).toEqual(seededLine);
});

test("a right-click on an existing vertex raises the prompt (TerraDraw deletes nothing)", () => {
  const { draw, drafts, listeners, viaPrompts } = segmentHarness(linestringOptions());
  drafts.length = 0;

  fireMapEvent(listeners, "contextmenu", {
    lngLat: { lat: 10, lng: 10 },
    originalEvent: { stopPropagation: () => {} },
    preventDefault: () => {},
  });

  expect(viaPrompts).toEqual([{ index: 2, lngLat: [10, 10] }]);
  expect(drafts).toEqual([]);
  expect(draw.getSnapshotFeature("seg-1")?.geometry.coordinates).toEqual(seededLine);
});

test("a right-click away from every vertex raises no prompt (it stays the studio's readout menu)", () => {
  const { listeners, viaPrompts } = segmentHarness(linestringOptions());

  fireMapEvent(listeners, "contextmenu", {
    lngLat: { lat: 40, lng: 40 },
    originalEvent: { stopPropagation: () => {} },
    preventDefault: () => {},
  });

  expect(viaPrompts).toEqual([]);
});

test("a gesture TerraDraw already consumed (a vertex drag) raises no prompt", () => {
  const { draw, listeners, viaPrompts } = segmentHarness(linestringOptions());

  // A drag lands an interactive TerraDraw change during the gesture, which sets the
  // consumed flag; the click that closes the gesture must not then read as a plain
  // click on the handle.
  fireMapEvent(listeners, "mousedown", {});
  draw.emitInteractiveChange(seededLine);
  fireMapEvent(listeners, "click", {
    lngLat: { lat: 0, lng: 10 },
    originalEvent: { stopPropagation: () => {} },
    preventDefault: () => {},
  });

  expect(viaPrompts).toEqual([]);
});

test("suspending the via prompt detaches the click grammar, and resuming re-attaches it", () => {
  const { draw, engine, listeners } = segmentHarness(linestringOptions());

  engine.setViaPromptPending(true);

  // With the grammar detached the click that dismisses the popup reaches nothing,
  // so it cannot also append the next point.
  expect(
    listeners.filter((entry) => entry.eventType === "click" && entry.layerId === undefined),
  ).toEqual([]);

  engine.setViaPromptPending(false);
  clickAt(listeners, 40, 40);

  // The append landed once the grammar was back: the click extended the line.
  expect(draw.getSnapshotFeature("seg-1")?.geometry.coordinates).toEqual([...seededLine, [40, 40]]);
});

/** DrawAdapter is the adapter a TerraDraw instance draws through. */
type DrawAdapter = ConstructorParameters<typeof TerraDraw>[0]["adapter"];

/** AdapterCallbacks are the pointer and lifecycle callbacks TerraDraw registers on its adapter. */
type AdapterCallbacks = Parameters<DrawAdapter["register"]>[0];

/**
 * drivingAdapter is a TerraDraw adapter over no map at all that hands the test the callbacks
 * TerraDraw registers, so a case moves the library's own select mode the way a pointer does. It
 * projects a degree to a hundred pixels, the scale buildSegmentMap uses, and its `unregister`
 * ends in `clear` as the MapLibre adapter's does, so `stop()` empties the store as in a browser.
 */
const drivingAdapter = (): { adapter: DrawAdapter; callbacks: () => AdapterCallbacks } => {
  let registered: AdapterCallbacks | null = null;
  const clear = () => {
    registered?.onClear();
  };

  return {
    adapter: {
      clear,
      getCoordinatePrecision: () => 9,
      getLngLatFromEvent: () => null,
      getMapEventElement: () => document.createElement("div"),
      project: (lng, lat) => ({ x: lng * 100, y: lat * 100 }),
      register: (callbacks) => {
        registered = callbacks;
        callbacks.onReady?.();
      },
      render: () => {},
      setCursor: () => {},
      setDoubleClickToZoom: () => {},
      unproject: (x, y) => ({ lat: y / 100, lng: x / 100 }),
      unregister: () => {
        clear();
        registered = null;
      },
    },
    callbacks: () => {
      if (!registered) {
        throw new Error("TerraDraw has not registered on the adapter");
      }

      return registered;
    },
  };
};

/** pointerAt is the left-button pointer event TerraDraw reads at a coordinate. */
const pointerAt = ([lng = 0, lat = 0]: Position): TerraDrawMouseEvent => ({
  button: "left",
  containerX: lng * 100,
  containerY: lat * 100,
  heldKeys: [],
  isContextMenu: false,
  lat,
  lng,
});

/** dragAcross drives one pointer drag through the adapter callbacks, one `onDrag` per frame. */
const dragAcross = (
  callbacks: AdapterCallbacks,
  from: Position,
  to: Position,
  frames: number,
): void => {
  const setMapDraggability = () => {};
  const [fromLng = 0, fromLat = 0] = from;
  const [toLng = 0, toLat = 0] = to;

  callbacks.onMouseMove(pointerAt(from));
  callbacks.onDragStart(pointerAt(from), setMapDraggability);
  for (let frame = 1; frame <= frames; frame += 1) {
    const share = frame / frames;
    callbacks.onDrag(
      pointerAt([fromLng + (toLng - fromLng) * share, fromLat + (toLat - fromLat) * share]),
      setMapDraggability,
    );
  }
  callbacks.onDragEnd(pointerAt(to), setMapDraggability);
};

/** phasesOf reads each draft as its phase and whether the host wrote it. */
const phasesOf = (drafts: SegmentDraft[]): string[] =>
  drafts.map((draft) => `${draft.phase} ${draft.programmatic ? "programmatic" : "interactive"}`);

/**
 * realSegmentHarness builds the engine over the real TerraDraw behind the driving adapter, with
 * the modes and flags the production factory builds (the factory-options case above pins them).
 */
const realSegmentHarness = async (options: SegmentEditOptions) => {
  const terraDraw = await vi.importActual<typeof import("terra-draw")>("terra-draw");
  const driver = drivingAdapter();
  const factory: DrawFactory = ({ validation }) =>
    new terraDraw.TerraDraw({
      adapter: driver.adapter,
      idStrategy: {
        getId: () => crypto.randomUUID(),
        isValidId: (id) => typeof id === "string" || typeof id === "number",
      },
      modes: [
        new terraDraw.TerraDrawLineStringMode({ validation }),
        new terraDraw.TerraDrawSelectMode({
          allowManualDeselection: false,
          flags: {
            linestring: {
              feature: {
                coordinates: { deletable: false, draggable: true, midpoints: true },
                draggable: false,
                validation,
              },
            },
          },
          keyEvents: null,
        }),
      ],
    });

  const drafts: SegmentDraft[] = [];
  const { listeners, map } = buildSegmentMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const engine = new TerraDrawLinestringSegmentEngine(
    map,
    events,
    cursor,
    options,
    (draft) => drafts.push(draft),
    () => {},
    factory,
  );

  return { callbacks: driver.callbacks, drafts, engine, listeners };
};

describe("between the detach before a style reload and the replay after it", () => {
  // Driven against the library itself: its `stop()` is what empties the store, and its own
  // `checkEnabled()` is what refuses a write to a stopped instance.
  const reshape = linestringOptions({
    seedVias: [
      [6, 45],
      [7, 45],
      [8, 45],
    ],
  });
  const undone: Position[] = [
    [6, 45],
    [7, 46],
  ];

  test("readDraft answers the line the engine holds for the replay", async () => {
    const { engine } = await realSegmentHarness(reshape);

    engine.detachBeforeStyleReload();

    // The stop emptied the store, and the line still exists: the replay draws it again.
    expect(engine.readDraft()).toEqual(reshape.seedVias);
  });

  test("a second detach keeps the line the first one read", async () => {
    const { engine } = await realSegmentHarness(reshape);

    engine.detachBeforeStyleReload();
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual(reshape.seedVias);
  });

  test("an applied draft is held, read back, and written when the replay ends", async () => {
    const { drafts, engine } = await realSegmentHarness(reshape);
    engine.detachBeforeStyleReload();
    drafts.length = 0;

    expect(() => engine.applyDraft(undone)).not.toThrow();
    expect(engine.readDraft()).toEqual(undone);
    // Nothing is written to the stopped instance and nothing is emitted for it.
    expect(drafts).toEqual([]);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual(undone);
    expect(drafts.at(-1)).toMatchObject({ phase: "settled", programmatic: true, vias: undone });
  });

  test("the latest of two applied drafts is the one written", async () => {
    const { engine } = await realSegmentHarness(reshape);
    engine.detachBeforeStyleReload();

    engine.applyDraft(undone);
    engine.applyDraft([[7, 47]]);

    // One point is held as the degenerate line it is drawn as.
    expect(engine.readDraft()).toEqual([
      [7, 47],
      [7, 47],
    ]);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual([
      [7, 47],
      [7, 47],
    ]);
  });

  test("an empty applied draft reads as no line, or as the pin the edit opened on", async () => {
    const fresh = await realSegmentHarness(reshape);
    fresh.engine.detachBeforeStyleReload();
    fresh.engine.applyDraft([]);
    expect(fresh.engine.readDraft()).toBeNull();
    fresh.engine.replayAfterStyleReload();
    expect(fresh.engine.readDraft()).toBeNull();

    const chained = await realSegmentHarness(
      linestringOptions({ pinnedStart: [6, 45], seedVias: [[6, 45]] }),
    );
    chained.engine.detachBeforeStyleReload();
    chained.engine.applyDraft([]);
    expect(chained.engine.readDraft()).toEqual([
      [6, 45],
      [6, 45],
    ]);
    chained.engine.replayAfterStyleReload();
    expect(chained.engine.readDraft()).toEqual([
      [6, 45],
      [6, 45],
    ]);
  });

  test("a held draft the library refuses leaves the line as it was and reports the refusal", async () => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    try {
      const { engine } = await realSegmentHarness(reshape);
      engine.detachBeforeStyleReload();
      engine.applyDraft([
        [179, 45],
        [190, 45],
      ]);

      expect(() => engine.replayAfterStyleReload()).not.toThrow();

      expect(engine.readDraft()).toEqual(reshape.seedVias);
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(MountayaElementsError);
      expect(surfaced[0]).toThrow(
        "TerraDrawLinestringSegmentEngine: TerraDraw refuses the line (Feature has invalid coordinates).",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a recolor is held, and the replay paints it", async () => {
    const { engine } = await realSegmentHarness(reshape);
    engine.detachBeforeStyleReload();

    expect(() => engine.setDraftStyle({ color: "#e03131" })).not.toThrow();
    expect(() => engine.replayAfterStyleReload()).not.toThrow();
  });

  test("a click draws nothing", async () => {
    const { drafts, engine, listeners } = await realSegmentHarness(reshape);
    engine.detachBeforeStyleReload();
    drafts.length = 0;

    expect(() => clickAt(listeners, 9, 45)).not.toThrow();

    expect(drafts).toEqual([]);
    expect(engine.readDraft()).toEqual(reshape.seedVias);
  });

  test("readDraft answers a line of the caller's own, as a read off the store does", async () => {
    // Outside the window a read is a copy off the store. Handed the line the engine holds for
    // the replay, a caller that changes what it read changes what the replay writes.
    const { engine } = await realSegmentHarness(reshape);
    engine.detachBeforeStyleReload();

    const detachedRead = engine.readDraft();
    detachedRead?.push([99, 99]);
    detachedRead?.[0]?.fill(0);
    expect(engine.readDraft()).toEqual(reshape.seedVias);

    engine.applyDraft(undone);
    const heldRead = engine.readDraft();
    heldRead?.push([99, 99]);
    heldRead?.[0]?.fill(0);
    expect(engine.readDraft()).toEqual(undone);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual(undone);
  });

  test("a dispose there drops what the engine held: a read answers no line, a late draft included", async () => {
    // An edit ended while the style is still loading has no replay to come. The line the
    // detach read and the draft applied since go with the edit, and a draft applied to the
    // disposed engine is held by nothing.
    const { engine } = await realSegmentHarness(reshape);
    engine.detachBeforeStyleReload();
    engine.applyDraft(undone);

    engine.dispose();

    expect(engine.readDraft()).toBeNull();
    expect(() =>
      engine.applyDraft([
        [1, 1],
        [2, 2],
      ]),
    ).not.toThrow();
    expect(engine.readDraft()).toBeNull();
  });

  test.each([
    ["outside the window", false],
    ["inside the window", true],
  ])(
    "an engine disposed %s is inert: a write and a recolor throw nothing, a replay starts nothing and a click draws nothing",
    async (_label, detachesFirst) => {
      const { engine, listeners } = await realSegmentHarness(reshape);
      if (detachesFirst) {
        engine.detachBeforeStyleReload();
      }
      engine.dispose();
      const attached = listeners.length;

      expect(() => engine.applyDraft(undone)).not.toThrow();
      expect(() => engine.setDraftStyle({ color: "#fa5252" })).not.toThrow();
      expect(engine.readDraft()).toBeNull();

      // A replay queued behind a style that lands after the edit ended finds nothing to start.
      engine.detachBeforeStyleReload();
      engine.replayAfterStyleReload();

      // No click grammar is attached again, so a click reaches nothing of the engine.
      expect(listeners.length).toBe(attached);
      expect(
        listeners.filter((entry) => entry.eventType === "click" || entry.eventType === "mousedown"),
      ).toEqual([]);
      engine.applyDraft(undone);
      expect(engine.readDraft()).toBeNull();
    },
  );
});

describe("a click over a copy of the world", () => {
  // A map panned across the antimeridian keeps counting, so a pointer there carries a longitude
  // past 180, which TerraDraw refuses from a write. Every click of the grammar is a write.

  test("starts a line at the same meridian, within the range the library takes", async () => {
    const { engine, listeners } = await realSegmentHarness(linestringOptions({ seedVias: [] }));

    expect(() => clickAt(listeners, 190, 45)).not.toThrow();

    expect(engine.readDraft()).toEqual([
      [-170, 45],
      [-170, 45],
    ]);
  });

  test("extends a line, and splices into one, at the same meridian", async () => {
    const { engine, listeners } = await realSegmentHarness(
      linestringOptions({
        seedVias: [
          [-179, 45],
          [-175, 45],
        ],
      }),
    );

    // West of -180 on a copy to the left, and east of 180 on a copy to the right.
    expect(() => clickAt(listeners, -530, 46)).not.toThrow();
    expect(() => clickAt(listeners, 183, 45)).not.toThrow();

    expect(engine.readDraft()).toEqual([
      [-179, 45],
      [-177, 45],
      [-175, 45],
      [-170, 46],
    ]);
  });
});

describe("a click on an edit whose line an applied draft emptied", () => {
  // The edit opened on a saved line with a boundary pinned, so it holds no boundary pin to fall
  // back on: an empty draft leaves no line, and the pins still name the ends of the one that
  // is gone.
  const pinned = linestringOptions({
    pinnedStart: [6, 45],
    seedVias: [
      [6, 45],
      [7, 45],
      [8, 45],
    ],
  });

  test("starts a line at its point, as the first click of a fresh edit does", async () => {
    const { drafts, engine, listeners } = await realSegmentHarness(pinned);
    engine.applyDraft([]);
    expect(engine.readDraft()).toBeNull();

    expect(() => clickAt(listeners, 9, 46)).not.toThrow();
    expect(engine.readDraft()).toEqual([
      [9, 46],
      [9, 46],
    ]);
    expect(phasesOf(drafts).at(-1)).toBe("settled interactive");

    expect(() => clickAt(listeners, 10, 46)).not.toThrow();
    expect(engine.readDraft()).toEqual([
      [9, 46],
      [10, 46],
    ]);
  });

  test("releases the boundaries the gone line had pinned, so its new ends move", async () => {
    const { callbacks, engine, listeners } = await realSegmentHarness({
      ...pinned,
      pinnedEnd: [8, 45],
    });
    engine.applyDraft([]);

    clickAt(listeners, 9, 46);
    clickAt(listeners, 10, 46);
    clickAt(listeners, 11, 46);
    dragAcross(callbacks(), [9, 46], [9, 47], 4);
    dragAcross(callbacks(), [11, 46], [11, 47], 4);

    expect(engine.readDraft()).toEqual([
      [9, 47],
      [10, 46],
      [11, 47],
    ]);
  });

  test("keeps the pins for a draft applied before any click, which restores the line", async () => {
    const { callbacks, engine } = await realSegmentHarness(pinned);
    engine.applyDraft([]);
    engine.applyDraft([
      [6, 45],
      [7, 46],
    ]);

    // The start is still the neighbour's end: a drag of it is refused at every frame.
    dragAcross(callbacks(), [6, 45], [6, 46], 4);

    expect(engine.readDraft()).toEqual([
      [6, 45],
      [7, 46],
    ]);
  });

  test("locks a released boundary again when an applied draft puts the line back on it", async () => {
    // A host's undo back to the saved line, after a click started another: the line starts on
    // one neighbour and ends on the other again, so both ends hold as they did when the edit
    // opened. Left free, the restored line is pinned or not by whether a click came first.
    const { callbacks, engine, listeners } = await realSegmentHarness({
      ...pinned,
      pinnedEnd: [8, 45],
    });
    engine.applyDraft([]);
    clickAt(listeners, 9, 46);

    engine.applyDraft([
      [6, 45],
      [7, 45],
      [8, 45],
    ]);
    dragAcross(callbacks(), [6, 45], [6, 46], 4);
    dragAcross(callbacks(), [8, 45], [8, 46], 4);

    expect(engine.readDraft()).toEqual([
      [6, 45],
      [7, 45],
      [8, 45],
    ]);
  });

  test("locks again the one boundary an applied draft puts the line back on", async () => {
    const { callbacks, engine, listeners } = await realSegmentHarness({
      ...pinned,
      pinnedEnd: [8, 45],
    });
    engine.applyDraft([]);
    clickAt(listeners, 9, 46);

    // Back on the start it opened pinned on, and ending somewhere else.
    engine.applyDraft([
      [6, 45],
      [7, 45],
      [9, 45],
    ]);
    dragAcross(callbacks(), [6, 45], [6, 46], 4);
    dragAcross(callbacks(), [9, 45], [9, 46], 4);

    expect(engine.readDraft()).toEqual([
      [6, 45],
      [7, 45],
      [9, 46],
    ]);
  });

  test("leaves the released boundaries free for an applied draft that lies elsewhere", async () => {
    const { callbacks, engine, listeners } = await realSegmentHarness({
      ...pinned,
      pinnedEnd: [8, 45],
    });
    engine.applyDraft([]);
    clickAt(listeners, 9, 46);

    // A host's redo of the line the click started: neither end is a neighbour's.
    engine.applyDraft([
      [9, 46],
      [10, 46],
    ]);
    dragAcross(callbacks(), [9, 46], [9, 47], 4);
    dragAcross(callbacks(), [10, 46], [10, 47], 4);

    expect(engine.readDraft()).toEqual([
      [9, 47],
      [10, 47],
    ]);
  });
});

describe("against the real TerraDraw", () => {
  // The fake above models what the library is known to do. These cases drive the library itself
  // through the callbacks it registers on its adapter, so a write the fake does not model still
  // reaches the engine the way it does in a browser.
  const reshape = linestringOptions({
    seedVias: [
      [6, 45],
      [7, 45],
      [8, 45],
    ],
  });

  test("a seed, a style-reload replay and a programmatic write each report one settled, programmatic draft", async () => {
    const { drafts, engine } = await realSegmentHarness(reshape);
    expect(phasesOf(drafts)).toEqual(["settled programmatic"]);

    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
    engine.applyDraft([
      [6, 45],
      [7, 46],
      [8, 45],
    ]);

    expect(phasesOf(drafts)).toEqual([
      "settled programmatic",
      "settled programmatic",
      "settled programmatic",
    ]);
  });

  test("a seed past nine decimals, with a third ordinate, is drawn at the precision the library takes", async () => {
    // TerraDraw holds positions of two numbers at nine decimals. A stored line can carry an
    // elevation as a third ordinate, and handed over as written its seed is refused in silence.
    // The pin is clamped the same way, so the guard still reads the seed's head as pinned.
    const { engine } = await realSegmentHarness(
      linestringOptions({
        pinnedStart: [6.1234567891, 45, 1200],
        seedVias: [
          [6.1234567891, 45, 1200],
          [7, 45.0000000001, 1300],
          [8, 45, 1250],
        ],
      }),
    );

    expect(engine.readDraft()).toEqual([
      [6.123456789, 45],
      [7, 45],
      [8, 45],
    ]);
  });

  test("an applied draft is written at the precision the library takes", async () => {
    const { drafts, engine } = await realSegmentHarness(reshape);

    engine.applyDraft([
      [6.1234567891, 45, 1200],
      [7, 46.0000000001, 1300],
      [8, 45],
    ]);

    const written = [
      [6.123456789, 45],
      [7, 46],
      [8, 45],
    ];
    expect(engine.readDraft()).toEqual(written);
    expect(drafts.at(-1)?.vias).toEqual(written);
  });

  test("a seed the library refuses is refused under the engine's name, with the library's reason", async () => {
    const build = realSegmentHarness(
      linestringOptions({
        seedVias: [
          [179, 45],
          [190, 45],
        ],
      }),
    );

    await expect(build).rejects.toThrow(MountayaElementsError);
    await expect(build).rejects.toThrow(
      "TerraDrawLinestringSegmentEngine: TerraDraw refuses the line (Feature has invalid coordinates).",
    );
  });

  test("an applied draft the library refuses is refused by name, and the line stays as it was", async () => {
    const { drafts, engine } = await realSegmentHarness(reshape);
    const before = drafts.length;
    const apply = () =>
      engine.applyDraft([
        [179, 45],
        [190, 45],
      ]);

    expect(apply).toThrow(MountayaElementsError);
    expect(apply).toThrow(
      "TerraDrawLinestringSegmentEngine: TerraDraw refuses the line (Feature has invalid coordinates).",
    );
    expect(engine.readDraft()).toEqual(reshape.seedVias);
    expect(drafts).toHaveLength(before);
  });

  test("a refused draft leaves the pinned start where it was, so the next drag is still taken", async () => {
    // An applied draft moves the pin to its own head before it is written, so the write is
    // judged against the head it restores. Refused, the pin has to go back with it: left on a
    // head the line never took, the guard would refuse every drag for the rest of the edit.
    const { callbacks, drafts, engine } = await realSegmentHarness(
      linestringOptions({
        pinnedStart: [6, 45],
        seedVias: [
          [6, 45],
          [7, 45],
          [8, 45],
        ],
      }),
    );

    expect(() =>
      engine.applyDraft([
        [179, 45],
        [190, 45],
      ]),
    ).toThrow(MountayaElementsError);
    dragAcross(callbacks(), [7, 45], [7, 46], 4);

    expect(phasesOf(drafts).at(-1)).toBe("settled interactive");
    expect(engine.readDraft()).toEqual([
      [6, 45],
      [7, 46],
      [8, 45],
    ]);
  });

  test("a refused draft leaves the route the line had, so the next frame still carries it", async () => {
    // An applied draft drops the cached route before it is written, because the route belongs to
    // the line the draft replaces. Refused, the line is the one the route was resolved for.
    vi.useFakeTimers();
    try {
      const analyzeFn: SegmentAnalyzeFn = vi.fn(async () => analyzeRoute);
      const { callbacks, drafts, engine } = await realSegmentHarness({
        ...reshape,
        activitySlug: "hiking-and-trail",
        analyzeFn,
      });
      await vi.advanceTimersByTimeAsync(ANALYZE_DEBOUNCE_MS_TEST);
      expect(drafts.at(-1)?.route).toBe(analyzeRoute);
      const before = drafts.length;

      expect(() =>
        engine.applyDraft([
          [179, 45],
          [190, 45],
        ]),
      ).toThrow(MountayaElementsError);
      dragAcross(callbacks(), [7, 45], [7, 46], 4);

      const firstFrame = drafts[before];
      expect(firstFrame?.phase).toBe("live");
      expect(firstFrame?.route).toBe(analyzeRoute);
    } finally {
      vi.useRealTimers();
    }
  });

  test("an undo to the empty start of a chained segment reports programmatic drafts only", async () => {
    const { drafts, engine } = await realSegmentHarness(
      linestringOptions({ pinnedStart: [6, 45], seedVias: [[6, 45]] }),
    );
    const before = drafts.length;

    // The library deselects the line before it removes it, then the engine re-seeds and
    // re-selects the pinned start: two property writes, neither of them a frame.
    engine.applyDraft([]);

    expect(phasesOf(drafts.slice(before))).toEqual([
      "settled programmatic",
      "settled programmatic",
    ]);
    expect(drafts.at(-1)?.vias).toEqual([[6, 45]]);
  });

  test("a vertex drag reports live frames closed by one settled draft", async () => {
    const { callbacks, drafts } = await realSegmentHarness(reshape);
    const before = drafts.length;

    dragAcross(callbacks(), [7, 45], [7, 46], 10);

    const phases = phasesOf(drafts.slice(before));
    const frames = phases.filter((phase) => phase === "live interactive");
    expect(frames.length).toBeGreaterThan(0);
    expect(phases).toEqual([...frames, "settled interactive"]);

    // The settled draft is the line the last frame left, with the dragged vertex moved north.
    expect(drafts.at(-1)?.vias).toEqual(drafts.at(-2)?.vias);
    expect(drafts.at(-1)?.vias[1]?.[1]).toBeGreaterThan(45);
  });

  test("a drag of the pinned head, refused at every step, reports nothing", async () => {
    const { callbacks, drafts } = await realSegmentHarness({ ...reshape, pinnedStart: [6, 45] });
    const before = drafts.length;

    dragAcross(callbacks(), [6, 45], [6, 46], 10);

    expect(drafts.slice(before)).toEqual([]);
  });

  test("the first click of a from-scratch segment reports one settled, interactive draft", async () => {
    const { drafts, listeners } = await realSegmentHarness(linestringOptions({ seedVias: [] }));

    clickAt(listeners, 6, 45);

    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
  });

  test.each<[string, Position[]]>([
    ["the second click, on a line of one point", [[6, 45]]],
    [
      "a click on a line already drawn",
      [
        [6, 45],
        [7, 45],
        [8, 45],
      ],
    ],
  ])(
    "a position the library refuses at %s is refused under the engine's name, and nothing is written",
    async (_label, seedVias) => {
      const { drafts, engine, listeners } = await realSegmentHarness(
        linestringOptions({ seedVias: [] }),
      );
      for (const [lng = 0, lat = 0] of seedVias) {
        clickAt(listeners, lng, lat);
      }
      const before = drafts.length;
      const line = engine.readDraft();
      // A pointer the renderer cannot place on the ground reads no number at all.
      const click = (): void => clickAt(listeners, Number.NaN, Number.NaN);

      expect(click).toThrow(MountayaElementsError);
      expect(click).toThrow(
        "TerraDrawLinestringSegmentEngine: TerraDraw refuses the line (Feature has invalid coordinates).",
      );
      expect(engine.readDraft()).toEqual(line);
      expect(drafts).toHaveLength(before);
    },
  );
});

describe("a sink of the segment engine's host that throws", () => {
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

  test("a draft sink that throws leaves the click's line written, and its fault leaves through no gesture", () => {
    const { drafts, engine, listeners } = segmentHarness(linestringOptions({ seedVias: [] }));
    vi.spyOn(drafts, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => clickAt(listeners, 0, 0)).not.toThrow();
      expect(() => clickAt(listeners, 1, 0)).not.toThrow();
    });

    expect(engine.readDraft()).toEqual([
      [0, 0],
      [1, 0],
    ]);
    expect(surfaced).toContain(fault);
  });

  test("a via prompt sink that throws leaves the line as it was, and its fault leaves through no gesture", () => {
    const { engine, listeners, viaPrompts } = segmentHarness(
      linestringOptions({
        seedVias: [
          [10, 10],
          [11, 10],
        ],
      }),
    );
    vi.spyOn(viaPrompts, "push").mockImplementation(() => {
      throw fault;
    });

    const surfaced = surfacedBy(() => {
      expect(() => clickAt(listeners, 10.1, 10)).not.toThrow();
    });

    expect(engine.readDraft()).toEqual([
      [10, 10],
      [11, 10],
    ]);
    expect(surfaced).toEqual([fault]);
  });
});

describe("an edit colour that is not #rrggbb or #rgb", () => {
  test.each(["red", "#1c7ed6ff", ""])(
    "%j is refused by name as the edit opens, and as its style is set",
    (color) => {
      const refusal = `TerraDrawLinestringSegmentEngine: color is ${JSON.stringify(color)}; pass a colour as #rrggbb or #rgb`;
      expect(() => segmentHarness(linestringOptions({ color }))).toThrow(refusal);

      const { engine } = segmentHarness(linestringOptions());
      expect(() => engine.setDraftStyle({ color })).toThrow(refusal);
    },
  );

  test("a three-digit #rgb is drawn as its six-digit form", () => {
    const { draw, engine } = segmentHarness(linestringOptions({ color: "#f00" }));
    const before = draw.modeOptions.length;

    engine.setDraftStyle({ color: "#0a0" });

    const pushed = JSON.stringify(draw.modeOptions.slice(before));
    expect(pushed).toContain("#00aa00");
    expect(pushed).not.toContain('"#0a0"');
  });
});
