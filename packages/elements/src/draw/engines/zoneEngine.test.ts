// @vitest-environment happy-dom

import type { Feature, Point, Polygon, Position } from "geojson";
import type { Map as MapLibreMap } from "maplibre-gl";
import {
  type GeoJSONStoreFeatures,
  TerraDraw,
  type TerraDrawMouseEvent,
  TerraDrawSelectMode,
} from "terra-draw";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import { MapEventEngine } from "../../compose/engines/events.js";
import {
  CursorEngine,
  EDIT_GRAB_CURSOR,
  EDIT_GRABBING_CURSOR,
  EDIT_MOVE_CURSOR,
  ZONE_CREATE_CURSOR,
} from "../../editing/engines/cursor.js";
import type { EmitZoneDraft } from "../../editing/rules/engine.js";
import type { ZoneDraft, ZoneEditOptions } from "../../editing/rules/types.js";
import type { ZoneEditMode } from "../../editing/rules/vocabulary.js";
import { MountayaElementsError } from "../../errors/rules/errors.js";
import type { DrawFrame } from "../rules/drawFrame.js";
import { OUTLINE_POSITIONS_JUDGED_MAX, type ZoneOutlineValidations } from "../rules/zoneOutline.js";
import {
  buildZoneDrawMode,
  buildZoneSelectFlags,
  TerraDrawZoneEngine,
  type ZoneDrawFactory,
  zoneDrawModeNames,
} from "./zoneEngine.js";

/**
 * The zone engine owns a TerraDraw instance over a MapLibre map for zone draws.
 * terra-draw is a renderer-coupled runtime, so it is faked at the engine's
 * createDraw seam: FakeTerraDraw records the store-API calls and exposes the
 * captured change listener so a test can drive an interactive vs. programmatic
 * change and probe the geometry-kind guard without a GL context. The real WebGL
 * behaviors — clean teardown leaving no leaked layers, TerraDraw actually
 * painting circle/sector/sensor parametric draws — are covered by the studio-map
 * Playwright harness. The engine mirrors the linestring segment engine, so this
 * spec mirrors segmentEngine.test.ts. The cases under "against the real
 * TerraDraw" drive the library itself, behind an adapter that hands the test the
 * callbacks it registers.
 */

type ChangeListener = (ids: (string | number)[], type: string, context?: unknown) => void;
type FinishListener = (id: string | number, context?: unknown) => void;

/**
 * The TerraDraw-assigned id a create-draw's feature lands under. The engine's id
 * strategy mints a random id for an interactively-drawn shape (the store owns no
 * id until the draw lands), so this is deliberately distinct from the engine's
 * featureId ("zone-1") — the gap the finish handler closes by adopting it.
 */
const DRAWN_FEATURE_ID = "td-generated-id";

/**
 * dedupedPush mirrors `TerraDraw.on`, which is `i.includes(e) || i.push(e)` — re-registering
 * the SAME reference is a no-op and a fresh closure is a second binding.
 */
const dedupedPush = <T>(held: T[], listener: T): T[] =>
  held.includes(listener) ? held : [...held, listener];

/**
 * FakeTerraDraw stands in for the real TerraDraw runtime: it holds features keyed
 * by id (the Polygon every zone mode draws, plus the Point the store union also
 * admits so a test can drive the engine's Polygon-only narrowing), records the
 * mode/selection/lifecycle calls the engine makes, and captures the change + finish
 * listeners so a test can emit an interactive draw, a programmatic ({ origin: "api"
 * }) write, or a draw completion. Keying by id models the create-draw gap: an
 * interactive draw lands under a TerraDraw-assigned id, so a featureId-keyed read
 * sees nothing until the finish handler adopts that id. updateFeatureGeometry
 * mirrors the real instance by emitting an api-origin change, so the engine's own
 * change listener fires exactly as it would against terra-draw. A selection change is a
 * property write with no origin, `{ target: "properties" }`, as the select mode makes it:
 * on selectFeature, and on the deselect clear and stop each run first. The constructed
 * `mode` is recorded so a test can assert the engine armed the right draw mode for
 * the zone's ZoneEditMode.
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
  selectMode = "";
  selectedId: string | number | null = null;
  readonly addedFeatures: GeoJSONStoreFeatures[] = [];
  readonly modeOptions: Array<{ mode: unknown; options: unknown }> = [];
  private readonly features = new Map<string | number, Feature<Polygon | Point>>();
  // Held as LISTS rather than as one slot each, because a slot cannot express the failure
  // this fake exists to catch: a replay that re-`on`s a fresh closure every time stacks a
  // binding per base-map switch, and an overwriting slot reports one listener forever. The
  // real instance dedupes by reference (`i.includes(e) || i.push(e)`), which is modelled
  // in `on` — so a STABLE handler re-registered is a no-op and a fresh one is not.
  changeListeners: ChangeListener[] = [];
  finishListeners: FinishListener[] = [];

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
    this.features.clear();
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
    this.features.clear();
  }

  setMode(mode: string): void {
    this.selectMode = mode;
  }

  /**
   * selectFeature selects the feature the way the select mode does, through a property write
   * that reaches the change listener with no origin: the context a pointer frame carries, but
   * for its `target`. Selecting the feature already selected writes nothing.
   */
  selectFeature(id: string | number): void {
    if (this.selectedId === id) {
      return;
    }

    this.selectedId = id;
    this.emitChange([id], "update", { target: "properties" });
  }

  /** deselect drops the selection through the same property write, while the feature is still in the store. */
  private deselect(): void {
    const id = this.selectedId;
    if (id === null) {
      return;
    }

    this.selectedId = null;
    this.emitChange([id], "update", { target: "properties" });
  }

  on(event: "change" | "finish", listener: ChangeListener | FinishListener): void {
    if (event === "finish") {
      this.finishListeners = dedupedPush(this.finishListeners, listener as FinishListener);

      return;
    }

    this.changeListeners = dedupedPush(this.changeListeners, listener as ChangeListener);
  }

  off(event: "change" | "finish", listener: ChangeListener | FinishListener): void {
    if (event === "finish") {
      this.finishListeners = this.finishListeners.filter((entry) => entry !== listener);

      return;
    }

    this.changeListeners = this.changeListeners.filter((entry) => entry !== listener);
  }

  private emitChange(ids: (string | number)[], type: string, context: unknown): void {
    for (const listener of [...this.changeListeners]) {
      listener(ids, type, context);
    }
  }

  private emitFinish(id: string | number, context: unknown): void {
    for (const listener of [...this.finishListeners]) {
      listener(id, context);
    }
  }

  // The reason the next `addFeatures` refuses its features for, or null to take them. The
  // library refuses by answering `valid: false` with its reason: it adds nothing and throws
  // nothing.
  refusal: string | null = null;

  addFeatures(features: GeoJSONStoreFeatures[]): Array<{ reason?: string; valid: boolean }> {
    const { refusal } = this;
    if (refusal !== null) {
      return features.map(() => ({ reason: refusal, valid: false }));
    }

    for (const feature of features) {
      this.addedFeatures.push(feature);
      const typed = feature as Feature<Polygon | Point>;
      this.features.set(typed.id as string | number, typed);
      // A store-API create tags its change with an api origin, as every store-API write does.
      this.emitChange([typed.id as string | number], "create", { origin: "api" });
    }

    return features.map(() => ({ valid: true }));
  }

  updateFeatureGeometry(id: string | number, geometry: Polygon): void {
    // The library's own refusal: a write to an id the store does not hold throws.
    if (!this.features.has(id)) {
      throw new Error(`No feature with id ${id} present in store`);
    }

    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    // The real instance tags a programmatic write with an api origin; mirror it so
    // the engine's change listener flags the resulting draft programmatic.
    this.emitChange([id], "update", { origin: "api" });
  }

  updateModeOptions(mode: unknown, options: unknown): void {
    this.modeOptions.push({ mode, options });
  }

  getSnapshotFeature(id: string | number): Feature<Polygon | Point> | undefined {
    return this.features.get(id);
  }

  /** getSnapshot answers every feature the store holds, as the library's own read does. */
  getSnapshot(): Array<Feature<Polygon | Point>> {
    return [...this.features.values()];
  }

  /**
   * emitInteractiveChange fires a change with no origin — an interactive draw/drag —
   * setting the held feature under the engine's own featureId. It models a reshape
   * on an already-adopted feature (a vertex drag in the select mode), so the
   * featureId-keyed read finds it directly.
   */
  emitInteractiveChange(geometry: Polygon): void {
    this.features.set("zone-1", { geometry, id: "zone-1", properties: {}, type: "Feature" });
    this.emitChange(["zone-1"], "update", undefined);
  }

  /**
   * emitNonPolygonChange stores a non-Polygon geometry (a Point — the geometry the
   * store union also admits, e.g. a transient mid-draw) under the active feature and
   * fires a change, so a test can drive the engine's Polygon-only narrowing: the
   * engine reads it back as null and drops the change rather than emitting a draft.
   */
  emitNonPolygonChange(geometry: Point): void {
    this.features.set("zone-1", { geometry, id: "zone-1", properties: {}, type: "Feature" });
    this.emitChange(["zone-1"], "update", undefined);
  }

  /**
   * emitDrawFinish models a create-draw completing one shape: the interactively
   * drawn feature lands under the TerraDraw-assigned id (NOT the engine's
   * featureId), an interactive change fires for it the way a draw does mid-gesture,
   * then the finish event fires carrying that assigned id — the completion signal
   * the engine adopts. The id defaults to DRAWN_FEATURE_ID so a test asserts the
   * engine re-keys onto the drawn feature rather than its own featureId.
   */
  emitDrawFinish(geometry: Polygon, id: string | number = DRAWN_FEATURE_ID): void {
    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    this.emitChange([id], "update", undefined);
    this.emitFinish(id, { action: "draw", mode: "polygon" });
  }

  /** reshapeFeature emits an interactive change for an already-stored feature by id — a vertex drag after the feature is adopted. */
  reshapeFeature(id: string | number, geometry: Polygon): void {
    this.features.set(id, { geometry, id, properties: {}, type: "Feature" });
    this.emitChange([id], "update", undefined);
  }

  /**
   * finishGesture fires the select mode's `finish` for a feature, which is how TerraDraw closes a
   * coordinate drag, a whole-shape drag, a midpoint insert or a coordinate delete: once, when the
   * pointer lets go, and whether or not the gesture changed anything.
   */
  finishGesture(action: string, id: string | number = "zone-1"): void {
    this.emitFinish(id, { action, mode: "select" });
  }
}

const ZONE_COLOR = "#f03e3e";

/** square is a closed-ring Polygon a draw produces for an area mode. */
const square: Polygon = {
  coordinates: [
    [
      [0, 0],
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  ],
  type: "Polygon",
};

/** freehandPolygon is a closed-ring Polygon a freehand zone draw produces (a traced area). */
const freehandPolygon: Polygon = {
  coordinates: [
    [
      [0, 0],
      [0, 2],
      [2, 2],
      [2, 0],
      [0, 0],
    ],
  ],
  type: "Polygon",
};

/** nonPolygonPoint is the Point the TerraDraw store union also admits (a transient mid-draw the engine narrows out). */
const nonPolygonPoint: Point = {
  coordinates: [0, 0],
  type: "Point",
};

/**
 * ZoneLayerListener records a layer-scoped map.on/off pair through the structural
 * shape MapEventEngine calls; the harness exposes the captured handlers so a test
 * can fire them directly without a real GL canvas. Mirrors the segment spec.
 */
type ZoneLayerListener = {
  eventType: string;
  handler: (...args: never[]) => void;
  layerId?: string;
};

/** RenderedFeature is one feature the map double's hit-test answers, on the layer that drew it. */
interface RenderedFeature {
  readonly layer: { readonly id: string };
  readonly properties: Record<string, unknown>;
}

/** drawnOn is a feature drawn on a layer, with the properties TerraDraw gave it. */
const drawnOn = (id: string, properties: Record<string, unknown> = {}): RenderedFeature => ({
  layer: { id },
  properties,
});

/** The animation frames asked for and not yet run. */
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback): number => {
    frames.push(callback);

    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", (): void => {
    frames = [];
  });
});

/**
 * firePointer calls every map-level listener of a pointer event, as MapLibre dispatches one,
 * with the pointer at a fixed point and the given buttons down.
 */
const firePointer = (listeners: ZoneLayerListener[], eventType: string, buttons = 0): void => {
  const payload = { originalEvent: { buttons }, point: { x: 5, y: 5 } };
  for (const entry of listeners.filter(
    (candidate) => candidate.eventType === eventType && candidate.layerId === undefined,
  )) {
    (entry.handler as (event: unknown) => void)(payload);
  }
};

/** hoverOver puts the features under the pointer, moves it there and runs the frame it asks for. */
const hoverOver = (
  harness: { listeners: ZoneLayerListener[]; query: { asked: number; under: RenderedFeature[] } },
  ...features: RenderedFeature[]
): void => {
  harness.query.under = features;
  firePointer(harness.listeners, "mousemove");
  const due = frames;
  frames = [];
  for (const callback of due) {
    callback(0);
  }
};

/**
 * buildZoneMap fakes the slice of the map the zone engine + its MapEventEngine /
 * CursorEngine need: layer-scoped event registration, a canvas/container pair
 * with a writable cursor field, and queryRenderedFeatures for the fill-grab
 * cursor's hit-test. No GL context is required. The returned `query` object's mutable `under`
 * list is what the hit-test finds under the pointer, so a test puts a handle or the fill there
 * without a real GL hit-test. The `center` it returns is the one the map answers, for a test to
 * move.
 */
const buildZoneMap = (): {
  canvas: { style: { cursor: string } };
  center: { lat: number; lng: number };
  container: HTMLDivElement;
  listeners: ZoneLayerListener[];
  map: MapLibreMap;
  query: { asked: number; under: RenderedFeature[] };
} => {
  const canvas = { style: { cursor: "" } };
  const center = { lat: 0, lng: 0 };
  const container = document.createElement("div");
  const listeners: ZoneLayerListener[] = [];
  // What the hover cursor's hit-test finds under the pointer.
  const query: { asked: number; under: RenderedFeature[] } = { asked: 0, under: [] };

  const map = {
    getCanvas: () => canvas,
    getCenter: () => ({ ...center }),
    getContainer: () => container,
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
    getLayer: (id: string) => ({ id }),
    queryRenderedFeatures: (_point: unknown, options: { layers: string[] }) => {
      query.asked += 1;

      return query.under.filter((feature) => options.layers.includes(feature.layer.id));
    },
  } as unknown as MapLibreMap;

  return { canvas, center, container, listeners, map, query };
};

/**
 * zoneHarness builds a TerraDrawZoneEngine over a fresh FakeTerraDraw + a
 * structural MapEventEngine / CursorEngine pair, returning the engine, the
 * captured fake draw, the recorded drafts the engine emitted through its sink, the
 * listener registry, and the constructed draw mode so a test can assert the
 * mode→geometry mapping. The events + cursor are wired (not the factory-only path)
 * so the vertex-hover override is exercised.
 */
const zoneHarness = (
  options: ZoneEditOptions,
): {
  builtMode: ZoneEditMode;
  canvas: { style: { cursor: string } };
  cursor: CursorEngine;
  draw: FakeTerraDraw;
  drafts: ZoneDraft[];
  engine: TerraDrawZoneEngine;
  listeners: ZoneLayerListener[];
  query: { asked: number; under: RenderedFeature[] };
} => {
  const draws: FakeTerraDraw[] = [];
  let builtMode: ZoneEditMode | null = null;
  const factory: ZoneDrawFactory = ({ mode }) => {
    builtMode = mode;
    const draw = new FakeTerraDraw();
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };

  const drafts: ZoneDraft[] = [];
  const emitDraft: EmitZoneDraft = (draft) => drafts.push(draft);

  const { canvas, listeners, map, query } = buildZoneMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const engine = new TerraDrawZoneEngine(map, options, emitDraft, factory, events, cursor);

  const draw = draws.at(-1);
  if (!draw || builtMode === null) {
    throw new Error("the engine did not build a draw instance");
  }

  return { builtMode, canvas, cursor, drafts, draw, engine, listeners, query };
};

const zoneOptions = (overrides: Partial<ZoneEditOptions> = {}): ZoneEditOptions => ({
  color: ZONE_COLOR,
  featureId: "zone-1",
  mode: "polygon",
  ...overrides,
});

test("the zone engine constructor starts TerraDraw and arms the draw mode for the zone's ZoneEditMode", () => {
  const { builtMode, draw } = zoneHarness(zoneOptions({ mode: "circle" }));

  expect(draw.started).toBe(true);
  // The factory received the zone's mode, so the engine armed the matching draw
  // mode rather than a fixed one.
  expect(builtMode).toBe("circle");
});

test("seeding an existing polygon adds the feature, selects it, and reads back as the draft", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));

  expect(draw.addedFeatures).toHaveLength(1);
  expect(draw.addedFeatures[0]?.id).toBe("zone-1");
  expect(draw.selectedId).toBe("zone-1");
  // The seeded feature carries the active draw mode name in properties.mode so
  // TerraDraw renders it under the right mode's styling.
  expect(draw.addedFeatures[0]?.properties?.mode).toBe("polygon");
  // The seeded edit enters the select mode so the saved shape is reshapeable
  // (vs. a create, which enters the draw mode).
  expect(draw.selectMode).toBe("select");
  expect(engine.readDraft()).toEqual(square);
});

test("a seeded edit reshapes under featureId without any finish: the edit path is unaffected by the create-draw seam", () => {
  // A seeded edit adds the saved shape under featureId, goes straight to the select
  // mode, and never fires `finish` (no draw mode is entered). A reshape there fires
  // `change` under featureId, so the read + emit must track featureId — the
  // adopt-id create seam leaves the edit path untouched.
  const { draw, drafts, engine } = zoneHarness(
    zoneOptions({ mode: "polygon", seedGeometry: square }),
  );

  expect(draw.selectedId).toBe("zone-1");

  const reshaped: Polygon = {
    coordinates: [
      [
        [0, 0],
        [0, 4],
        [4, 4],
        [4, 0],
        [0, 0],
      ],
    ],
    type: "Polygon",
  };
  draw.reshapeFeature("zone-1", reshaped);

  expect(drafts.at(-1)?.geometry).toEqual(reshaped);
  expect(drafts.at(-1)?.programmatic).toBe(false);
  expect(engine.readDraft()).toEqual(reshaped);
});

test("a fresh create (no seed) arms the draw mode so the canvas can draw, adding no feature until the first gesture", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon" }));

  // The empty-create path must enter the zone's draw mode after start(); without
  // it TerraDraw stays in its no-op default mode and the canvas cannot draw — the
  // regression guard for the "cursor set but nothing draws" bug.
  expect(draw.selectMode).toBe("polygon");
  expect(draw.addedFeatures).toHaveLength(0);
  expect(engine.readDraft()).toBeNull();
});

test("a fresh freehand create arms the freehand draw mode", () => {
  // Same empty-create arming for the freehand mode: it traces a filled Polygon area
  // by a single drag, and its TerraDraw mode name is "freehand", so that is entered.
  const { draw } = zoneHarness(zoneOptions({ mode: "freehand" }));

  expect(draw.selectMode).toBe("freehand");
});

test("completing a create-draw makes the drawn shape readable, emits it, and switches to the select mode", () => {
  // The regression guard for the disabled-Save create bug: a create-draw lands
  // under a TerraDraw-assigned id (not the engine's featureId), so until finish
  // fires the featureId-keyed read sees nothing and no draft emits. The arm before
  // the draw is still the draw mode.
  const { draw, drafts, engine } = zoneHarness(zoneOptions({ mode: "polygon" }));
  expect(draw.selectMode).toBe("polygon");
  expect(engine.readDraft()).toBeNull();

  draw.emitDrawFinish(square);

  // (1) The drawn geometry is now readable through readDraft — the engine adopted
  // the drawn feature's id rather than its own featureId.
  expect(engine.readDraft()).toEqual(square);
  // (2) A NON-programmatic draft carrying the drawn shape + mode was emitted, so
  // the session draft + create Save light up (a user draw, not an api write).
  const last = drafts.at(-1);
  expect(last?.programmatic).toBe(false);
  expect(last?.geometry).toEqual(square);
  expect(last?.mode).toBe("polygon");
  // (3) The engine switched out of the draw mode into the select mode and selected
  // the drawn feature, so only ONE shape is ever drawn and it becomes reshapeable.
  expect(draw.selectMode).toBe("select");
  expect(draw.selectedId).toBe("td-generated-id");
});

test("a finished freehand create reads back as the Polygon draft under the drawn id", () => {
  // The same completion path for the freehand mode: the traced-area draw lands under
  // the assigned id, finish adopts it, and the Polygon reads back + emits.
  const { draw, drafts, engine } = zoneHarness(zoneOptions({ mode: "freehand" }));

  draw.emitDrawFinish(freehandPolygon);

  expect(engine.readDraft()).toEqual(freehandPolygon);
  expect(draw.selectMode).toBe("select");
  expect(drafts.at(-1)?.geometry.type).toBe("Polygon");
  expect(drafts.at(-1)?.programmatic).toBe(false);
});

test("reshaping after a create-draw completes still emits a draft from the adopted id", () => {
  // After finish re-keys onto the drawn feature, a vertex drag fires `change` (not
  // `finish`) under that same adopted id. The change→handleChange→emit path must
  // read the adopted id so the reshape still flows out — the one-zone shape stays
  // editable.
  const { draw, drafts, engine } = zoneHarness(zoneOptions({ mode: "polygon" }));

  draw.emitDrawFinish(square);
  const afterFinish = drafts.length;

  const reshaped: Polygon = {
    coordinates: [
      [
        [0, 0],
        [0, 3],
        [3, 3],
        [3, 0],
        [0, 0],
      ],
    ],
    type: "Polygon",
  };
  draw.reshapeFeature("td-generated-id", reshaped);

  // The reshape emitted a further non-programmatic draft carrying the new shape,
  // read back through the adopted id.
  expect(drafts.length).toBeGreaterThan(afterFinish);
  expect(drafts.at(-1)?.geometry).toEqual(reshaped);
  expect(drafts.at(-1)?.programmatic).toBe(false);
  expect(engine.readDraft()).toEqual(reshaped);
});

test("a create-draw finish fires its adopt-and-select exactly once", () => {
  // The finish handling is guarded to once per drawn shape: a stray second finish
  // (or a finish replayed by the runtime) must not re-emit or re-switch. The first
  // finish adopted the drawn id; a second is a no-op so the draft count holds.
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon" }));

  draw.emitDrawFinish(square);
  const afterFirst = drafts.length;
  expect(draw.selectMode).toBe("select");

  draw.emitDrawFinish(square, "another-id");

  // No further draft, and the active id was not re-pointed to the second feature
  // (the second finish was guarded out), so the count is unchanged.
  expect(drafts.length).toBe(afterFirst);
  expect(draw.selectedId).toBe("td-generated-id");
});

/** squareScaledBy is `square` stretched to the given side, one frame of a drag that grows it. */
const squareScaledBy = (side: number): Polygon => ({
  coordinates: [
    [
      [0, 0],
      [0, side],
      [side, side],
      [side, 0],
      [0, 0],
    ],
  ],
  type: "Polygon",
});

test("a reshape drag emits live frames, then one settled draft when TerraDraw finishes the gesture", () => {
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));
  const before = drafts.length;

  // Sixty pointer frames of one drag, each a shape nobody is going to keep.
  for (let frame = 1; frame <= 60; frame += 1) {
    draw.reshapeFeature("zone-1", squareScaledBy(1 + frame / 10));
  }

  const frames = drafts.slice(before);
  expect(frames).toHaveLength(60);
  expect(frames.every((draft) => draft.phase === "live" && !draft.programmatic)).toBe(true);

  // The pointer lets go: the finish closes the gesture, and its final shape is reported once
  // more, settled, which is the one draft a history subscriber records.
  draw.finishGesture("dragCoordinate");

  const closing = drafts.slice(before + 60);
  expect(closing).toHaveLength(1);
  expect(closing[0]).toMatchObject({
    geometry: squareScaledBy(7),
    mode: "polygon",
    phase: "settled",
    programmatic: false,
  });
});

test("a zone finish that closes no live frame reports nothing", () => {
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));
  const before = drafts.length;

  // A finish with nothing moved since the last settled draft would record a history step for a
  // gesture that changed nothing.
  draw.finishGesture("dragFeature");
  expect(drafts).toHaveLength(before);

  // And a gesture is closed once: a second finish after the settled draft reports nothing.
  draw.reshapeFeature("zone-1", squareScaledBy(2));
  draw.finishGesture("dragFeature");
  draw.finishGesture("dragFeature");
  expect(drafts.slice(before).map((draft) => draft.phase)).toEqual(["live", "settled"]);
});

test("a completed create-draw and a programmatic write are each settled when they land", () => {
  const { draw, drafts, engine } = zoneHarness(zoneOptions({ mode: "polygon" }));

  // The draw's own frames live under the id TerraDraw assigned and are never emitted, so the
  // completed shape is the whole gesture.
  draw.emitDrawFinish(square);
  expect(drafts.at(-1)).toMatchObject({ phase: "settled", programmatic: false });

  // A programmatic write is what an undo or a redo restore performs, and nothing closes it later.
  engine.applyDraft(squareScaledBy(2));
  expect(drafts.at(-1)).toMatchObject({ phase: "settled", programmatic: true });
});

test("a programmatic write closes a reshape its frames opened, and a drag that goes on after it settles once", () => {
  const { draw, drafts, engine } = zoneHarness(
    zoneOptions({ mode: "polygon", seedGeometry: square }),
  );
  const before = drafts.length;

  // An undo dispatched while the pointer is still down restores the shape through a programmatic
  // write, which is whole when it lands. A settled draft at the release that follows would record
  // the restored shape as a new undo step and clear the redo the undo just made.
  draw.reshapeFeature("zone-1", squareScaledBy(2));
  engine.applyDraft(square);
  draw.finishGesture("dragCoordinate");

  expect(drafts.slice(before).map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["live", false],
    ["settled", true],
  ]);

  // A drag that goes on after the write opens a gesture of its own, which its finish settles once.
  const resumed = drafts.length;
  draw.reshapeFeature("zone-1", squareScaledBy(3));
  draw.finishGesture("dragCoordinate");

  expect(drafts.slice(resumed).map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["live", false],
    ["settled", false],
  ]);
});

test("a reshape of the shape a create-draw adopted settles on its own finish", () => {
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon" }));

  draw.emitDrawFinish(square);
  const afterDraw = drafts.length;

  // The adopted feature keeps TerraDraw's id, so the select mode finishes the reshape under it.
  draw.reshapeFeature(DRAWN_FEATURE_ID, squareScaledBy(3));
  draw.finishGesture("dragCoordinate", DRAWN_FEATURE_ID);

  expect(drafts.slice(afterDraw).map((draft) => [draft.phase, draft.programmatic])).toEqual([
    ["live", false],
    ["settled", false],
  ]);
  expect(drafts.at(-1)?.geometry).toEqual(squareScaledBy(3));
});

test("the select mode's selection writes are no frame of any gesture", () => {
  // The select mode flags the feature it selects or deselects through a property write with no
  // origin. A seed selects the shape, so a frame read off that write would open a gesture no
  // pointer started, and the next release would record it as an undo step.
  const { draw, drafts, engine } = zoneHarness(
    zoneOptions({ mode: "polygon", seedGeometry: square }),
  );
  draw.finishGesture("dragCoordinate");
  // The seed's own store write is reported, programmatic, and nothing a pointer did.
  expect(drafts.map((draft) => draft.programmatic)).toEqual([true]);

  // A style-reload replay clears, re-seeds and re-selects the shape.
  engine.detachBeforeStyleReload();
  engine.replayAfterStyleReload();
  draw.finishGesture("dragCoordinate");
  expect(drafts.map((draft) => draft.programmatic)).toEqual([true, true]);
});

test("a completed create-draw is reported once, though its adoption selects the drawn shape", () => {
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon" }));

  draw.emitDrawFinish(square);

  expect(drafts.map((draft) => [draft.phase, draft.programmatic])).toEqual([["settled", false]]);
});

test("an interactive change emits a non-programmatic draft carrying the geometry and mode", () => {
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon" }));

  // An interactive `change` under the active feature (a vertex drag's cadence) with
  // no api origin emits a non-programmatic draft — the signal a history subscriber
  // keeps, vs. the programmatic write applyDraft makes.
  draw.emitInteractiveChange(square);

  const last = drafts.at(-1);
  expect(last?.programmatic).toBe(false);
  expect(last?.geometry).toEqual(square);
  // The immutable mode rides every draft so the consumer that persists the zone
  // knows which primitive it was drawn as.
  expect(last?.mode).toBe("polygon");
});

test("applyDraft is a programmatic write: it emits a programmatic draft a history subscriber skips", () => {
  const { drafts, engine } = zoneHarness(zoneOptions({ mode: "polygon" }));

  engine.applyDraft(square);

  const programmatic = drafts.filter((draft) => draft.programmatic);
  expect(programmatic.at(-1)?.geometry).toEqual(square);
});

test("a refused seed leaves nothing started", () => {
  // The constructor throws, so no engine is handed back to dispose: what it started and
  // subscribed before the seed has to come off with the refusal.
  const draw = new FakeTerraDraw();
  draw.refusal = "Feature has holes";
  const { map } = buildZoneMap();

  expect(
    () =>
      new TerraDrawZoneEngine(
        map,
        zoneOptions({ seedGeometry: square }),
        () => {},
        () => draw as unknown as TerraDraw,
      ),
  ).toThrow(MountayaElementsError);
  expect(draw.stopped).toBe(true);
  expect(draw.changeListeners).toEqual([]);
  expect(draw.finishListeners).toEqual([]);
});

test("a change with no qualifying geometry emits no draft (no null geometry on the wire)", () => {
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon" }));

  // The store briefly holds a Point (a transient state mid-draw, the non-editable
  // geometry the store union admits). currentGeometry narrows it out to null, so the
  // change is dropped rather than emitting a ZoneDraft with no drawn geometry.
  draw.emitNonPolygonChange(nonPolygonPoint);

  expect(drafts).toHaveLength(0);
});

test("the freehand mode arms the freehand draw mode and produces a Polygon draft", () => {
  // A freehand zone traces a filled Polygon area by a single drag, under the
  // TerraDraw "freehand" mode — the same Polygon geometry the other zone modes draw.
  const { draw, drafts, engine } = zoneHarness(zoneOptions({ mode: "freehand" }));

  draw.emitInteractiveChange(freehandPolygon);

  expect(engine.readDraft()).toEqual(freehandPolygon);
  const last = drafts.at(-1);
  expect(last?.mode).toBe("freehand");
  expect(last?.geometry.type).toBe("Polygon");
  // The select-mode flags are keyed by the active draw mode name; for freehand that
  // is "freehand" — assert the engine seeded the feature under that name.
  const seeded = zoneHarness(zoneOptions({ mode: "freehand", seedGeometry: freehandPolygon }));
  expect(seeded.draw.addedFeatures[0]?.properties?.mode).toBe("freehand");
});

test("every zone mode's TerraDraw name matches the real mode class it registers under", () => {
  // The engine keys setMode, updateModeOptions, the select-mode flags, and the
  // seeded feature's properties.mode off zoneDrawModeNames. If a value drifts
  // from the terra-draw class's own `mode` (a typo like "frehand" for "freehand",
  // say), setMode throws "No mode with this name present" and arming that shape
  // crashes on the real library. The behavioral tests fake TerraDraw, whose setMode
  // accepts any string, so they cannot catch the drift — this
  // pins the table to the REAL mode instances, which construct standalone (no adapter or
  // WebGL) so reading `.mode` is safe. A mode added to the record is covered by iterating
  // its own keys.
  for (const mode of Object.keys(zoneDrawModeNames) as ZoneEditMode[]) {
    expect(zoneDrawModeNames[mode], `mode name drift for "${mode}"`).toBe(
      buildZoneDrawMode(mode, () => ({ valid: true })).mode,
    );
  }
});

test("readDraft narrows to a Polygon: a non-Polygon in the store reads back as null", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "circle" }));

  // The store briefly holds a Point (the non-editable geometry the store union also
  // admits); currentGeometry narrows it out so the ZoneDraft geometry stays honest.
  draw.emitNonPolygonChange(nonPolygonPoint);
  expect(engine.readDraft()).toBeNull();

  // A Polygon under the same mode reads back.
  draw.emitInteractiveChange(square);
  expect(engine.readDraft()).toEqual(square);
});

test("setDraftStyle re-pushes the active draw mode + select mode styles", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon" }));

  const before = draw.modeOptions.length;
  engine.setDraftStyle({ color: "#1c7ed6" });

  // setDraftStyle re-pushes the polygon draw mode style AND the select mode style.
  expect(draw.modeOptions.length).toBeGreaterThan(before);
});

test("dispose clears and stops TerraDraw", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));

  engine.dispose();

  expect(draw.cleared).toBe(true);
  expect(draw.stopped).toBe(true);
});

test("dispose stops TerraDraw and ends the edit when the library's clear throws, then throws that", () => {
  // A clear writes to the map's sources, and a map can refuse the write. The library is stopped
  // all the same, so none of its listeners outlives the edit, and the fault reaches the caller.
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));
  const fault = new Error("the map refused the write");
  draw.clear = () => {
    throw fault;
  };

  expect(() => engine.dispose()).toThrow(fault);

  expect(draw.stopped).toBe(true);
  expect(engine.readDraft()).toBeNull();
});

test("replayAfterStyleReload re-starts the instance and re-seeds the current shape", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));

  const reshaped: Polygon = {
    coordinates: [
      [
        [0, 0],
        [0, 2],
        [2, 2],
        [2, 0],
        [0, 0],
      ],
    ],
    type: "Polygon",
  };
  draw.emitInteractiveChange(reshaped);

  // Driven as the PAIR the client drives, in its order: the detach runs before setStyle,
  // while the library's layers are still on the outgoing style; the replay runs once the
  // new one has loaded. Calling the replay alone is the defect this test exists for —
  // `start()` reaches the adapter only from a stopped instance.
  engine.detachBeforeStyleReload();
  expect(draw.registered).toBe(false);

  engine.replayAfterStyleReload();

  // The instance was re-started and the current shape re-seeded onto the fresh
  // style (the fake holds the latest feature, so the re-seed matches the reshape).
  // `registered` is the one that matters: without it the two below pass against a
  // style the adapter never re-added a single source to.
  expect(draw.registered).toBe(true);
  expect(draw.started).toBe(true);
  expect(engine.readDraft()).toEqual(reshaped);
});

test("repeated style reloads leave the zone instance with one change and one finish listener", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));

  // A TerraDraw listener lives on the INSTANCE, not on the adapter, so `stop()` leaves
  // every one of them attached. The constructor used to subscribe with inline closures,
  // which the replay could not take back off — three terrain switches and a single vertex
  // drag emitted four drafts. The engine holds its handlers as fields for exactly this.
  for (let pass = 0; pass < 3; pass++) {
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
  }

  expect(draw.changeListeners).toHaveLength(1);
  expect(draw.finishListeners).toHaveLength(1);
});

test("disposing a zone edit after a detach the swap never replayed does not throw", () => {
  const { draw, engine } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));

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

test("a move over a real vertex layers the move cursor over the locked create cursor; leaving reverts to it", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));
  const { canvas, cursor } = zone;

  // The editing hook locks the base "+" create cursor for the whole draw; mirror
  // that here so the override has a base to revert to.
  cursor.lock(ZONE_CREATE_CURSOR);
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);

  // A draggable vertex (a point feature with no midPoint flag) on the TerraDraw point layer
  // layers the move cursor over the create cursor: a drag there reshapes the polygon.
  hoverOver(zone, drawnOn("td-zone-point", { mode: "polygon" }));
  expect(canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);

  // Off the handle the canvas reverts to the locked create cursor, not the OS default, so the
  // draw gesture stays armed.
  hoverOver(zone);
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

test("a move over an insert-midpoint layers the pointer cursor over the locked create cursor", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));
  const { canvas, cursor } = zone;

  cursor.lock(ZONE_CREATE_CURSOR);

  // The point layer also hosts the insert-midpoints between vertices; TerraDraw tags those with
  // the midPoint property, and a click there inserts a vertex.
  hoverOver(zone, drawnOn("td-zone-point", { midPoint: true }));
  expect(canvas.style.cursor).toBe("pointer");

  hoverOver(zone);
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

test("a zone edit hit-tests its handles and its fill once a frame, with no layer-scoped listener", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));

  zone.query.under = [drawnOn("td-zone-polygon")];
  for (let index = 0; index < 10; index += 1) {
    firePointer(zone.listeners, "mousemove");
  }
  hoverOver(zone, drawnOn("td-zone-polygon"));

  expect(zone.query.asked).toBe(1);
  expect(zone.listeners.filter((entry) => entry.layerId !== undefined)).toEqual([]);
});

test("dispose detaches the hover cursor so a stray pointer event cannot tear the create cursor down", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));
  const { canvas, cursor, engine } = zone;

  cursor.lock(ZONE_CREATE_CURSOR);
  hoverOver(zone, drawnOn("td-zone-point"));
  engine.dispose();
  hoverOver(zone, drawnOn("td-zone-point"));

  // The base lock is still held (dispose does not unlock: the hook does), and no hover listener
  // is left to layer the move cursor over it.
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

test("the zone select flags make the whole feature draggable so the fill interior translates the shape", () => {
  // The feature-level draggable is the zone↔segment divergence: a zone translates
  // wholesale (one undo entry), so the select-mode flags for every mode carry
  // feature.draggable === true. Asserted on the exported flags builder so the
  // contract holds without constructing a real TerraDraw.
  for (const mode of ["polygon", "circle", "sector", "sensor", "freehand"] as const) {
    const flags = buildZoneSelectFlags(mode, () => ({ valid: true }));
    // Every mode's TerraDraw name equals the mode key, so the flags are keyed on it.
    expect(flags[mode]?.feature.draggable, `feature not draggable for ${mode}`).toBe(true);
    // Coordinates stay independently draggable for the fine vertex reshape.
    expect(flags[mode]?.feature.coordinates.draggable).toBe(true);
  }
});

test("a whole-shape translate flows through the change seam as exactly ONE draft", () => {
  // TerraDraw performs the feature drag itself and emits a single change for the
  // moved geometry; the engine treats it like any geometry change, so a wholesale
  // translate emits one draft (the history seam records one undo entry, not a
  // stream). A seeded edit adopts the feature under featureId, so the translate is
  // a reshape change on "zone-1".
  const { draw, drafts } = zoneHarness(zoneOptions({ mode: "polygon", seedGeometry: square }));

  const before = drafts.length;
  const translated: Polygon = {
    coordinates: [
      [
        [10, 10],
        [10, 11],
        [11, 11],
        [11, 10],
        [10, 10],
      ],
    ],
    type: "Polygon",
  };
  draw.reshapeFeature("zone-1", translated);

  // Exactly one new draft, carrying the translated geometry — a whole-shape move is
  // one history entry, not many.
  expect(drafts.length - before).toBe(1);
  expect(drafts.at(-1)?.geometry).toEqual(translated);
});

test("a move over the fill interior layers the grab cursor over the locked create cursor; leaving reverts to it", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));
  const { canvas, cursor } = zone;

  // The editing hook locks the base "+" create cursor for the whole draw; mirror
  // that so the grab override has a base to revert to.
  cursor.lock(ZONE_CREATE_CURSOR);

  // Over the polygon fill, with no vertex or midpoint under the pointer, the grab cursor shows:
  // a press-and-drag there translates the whole zone.
  hoverOver(zone, drawnOn("td-zone-polygon"));
  expect(canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  // Off the fill the locked create cursor shows again, so the draw gesture stays armed.
  hoverOver(zone);
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

test("pressing the fill interior swaps grab for grabbing while the translate gesture is in flight", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));
  const { canvas, cursor, listeners } = zone;

  cursor.lock(ZONE_CREATE_CURSOR);

  hoverOver(zone, drawnOn("td-zone-polygon"));
  firePointer(listeners, "mousedown", 1);
  expect(canvas.style.cursor).toBe(EDIT_GRABBING_CURSOR);

  // A release over the fill reverts to grab (the pointer still sits on the moved shape), and
  // leaving reverts to the locked base.
  firePointer(listeners, "mouseup");
  expect(canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  hoverOver(zone);
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

test("vertex/midpoint hover wins over the fill grab where a handle sits on the fill", () => {
  const zone = zoneHarness(zoneOptions({ mode: "polygon" }));
  const { canvas, cursor } = zone;

  cursor.lock(ZONE_CREATE_CURSOR);

  // A vertex sits on the fill under the pointer: the handle decides, so a drag there reshapes
  // rather than translates.
  hoverOver(zone, drawnOn("td-zone-polygon"), drawnOn("td-zone-point", { mode: "polygon" }));
  expect(canvas.style.cursor).toBe(EDIT_MOVE_CURSOR);
});

test("a freehand zone scopes the grab to its polygon fill, like every other mode", () => {
  const zone = zoneHarness(zoneOptions({ mode: "freehand" }));
  const { canvas, cursor } = zone;

  cursor.lock(ZONE_CREATE_CURSOR);

  // A freehand zone draws a filled Polygon area, so its draggable interior is the polygon fill.
  hoverOver(zone, drawnOn("td-zone-polygon"));
  expect(canvas.style.cursor).toBe(EDIT_GRAB_CURSOR);

  // A line drawn on the linestring layer is no interior of a zone.
  hoverOver(zone, drawnOn("td-zone-linestring"));
  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

/**
 * fireMapMove calls every captured map-level (no layer scope) mousemove listener, the engine's
 * shared cursor re-assert among them, so a test can drive the move the way MapLibre dispatches it
 * after a third-party cursor write.
 */
const fireMapMove = (listeners: ZoneLayerListener[]): void => {
  if (!listeners.some((l) => l.eventType === "mousemove" && l.layerId === undefined)) {
    throw new Error("no map-level mousemove listener captured");
  }
  firePointer(listeners, "mousemove");
};

test("a map-level move re-pins the locked create cursor after an external write clears the canvas cursor", () => {
  // TerraDraw's draw/select modes do not clobber the cursor on empty map today, but
  // the engine still attaches the shared map-level re-assert as the uniform
  // regression net: should a TerraDraw version start writing the cursor on a plain
  // move, the re-pin already restores the locked "+" create cursor. Simulate that
  // external write, then drive the same move through the engine's map-level listener.
  const { canvas, cursor, listeners } = zoneHarness(zoneOptions({ mode: "polygon" }));

  cursor.lock(ZONE_CREATE_CURSOR);
  canvas.style.cursor = "";
  fireMapMove(listeners);

  expect(canvas.style.cursor).toBe(ZONE_CREATE_CURSOR);
});

test("the map-level re-assert detaches on dispose so a stray move cannot re-pin a lock for an ended draw", () => {
  const { canvas, cursor, engine, listeners } = zoneHarness(zoneOptions({ mode: "polygon" }));

  cursor.lock(ZONE_CREATE_CURSOR);
  engine.dispose();
  cursor.unlock();

  // Every map-level mousemove listener came off with dispose; none remains to
  // re-pin a cursor for a draw that has ended.
  const remaining = listeners.filter(
    (entry) => entry.eventType === "mousemove" && entry.layerId === undefined,
  );
  expect(remaining).toEqual([]);
  canvas.style.cursor = "default";
  for (const move of remaining) {
    (move.handler as (event?: unknown) => void)({});
  }
  expect(canvas.style.cursor).toBe("default");
});

/**
 * zoneLeakHarness builds the zone engine over ONE map/event-engine/cursor triple,
 * capturing the listener floor the cursor controller holds BEFORE the engine is
 * constructed so a test isolates the engine's net contribution. The engine
 * registers its hover cursor AND the shared map-level cursor re-assert through the event
 * manager; all must come back off on dispose. `count` reads the live number the map double currently holds.
 */
const zoneLeakHarness = (): {
  baseline: number;
  count: () => number;
  engine: TerraDrawZoneEngine;
} => {
  const factory: ZoneDrawFactory = () => new FakeTerraDraw() as unknown as TerraDraw;
  const { listeners, map } = buildZoneMap();
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  // The cursor controller attached its own re-assert in its constructor; this is
  // the floor the engine's net contribution sits above.
  const baseline = listeners.length;

  const engine = new TerraDrawZoneEngine(map, zoneOptions(), () => {}, factory, events, cursor);

  return { baseline, count: () => listeners.length, engine };
};

test("the zone engine leaves zero net map listeners across a begin to end edit cycle", () => {
  const { baseline, count, engine } = zoneLeakHarness();

  // The engine attached its hover cursor, so the map now holds more listeners than the floor.
  expect(count()).toBeGreaterThan(baseline);

  engine.dispose();

  // dispose detached every listener the edit added, so the count returns to the
  // pre-edit floor: a begin to end cycle nets zero leaked map listeners.
  expect(count()).toBe(baseline);
});

test("the zone engine leaves zero net map listeners across repeated style-reload replays", () => {
  const { count, engine } = zoneLeakHarness();
  const afterConstruct = count();

  // Each replay detaches then re-attaches the hover cursor's listeners. A
  // double-attach regression would grow the count on every pass, so several
  // replays in a row must hold the count flat.
  for (let pass = 0; pass < 3; pass++) {
    engine.replayAfterStyleReload();
    expect(count()).toBe(afterConstruct);
  }

  engine.dispose();
});

test("the engine constructs without an event engine or cursor, the factory-only unit path", () => {
  // The events + cursor are optional so a render-free test can drive the engine
  // through its factory injection alone; the hover listeners simply never attach.
  const draws: FakeTerraDraw[] = [];
  const factory: ZoneDrawFactory = () => {
    const draw = new FakeTerraDraw();
    draws.push(draw);

    return draw as unknown as TerraDraw;
  };
  const { map } = buildZoneMap();
  const drafts: ZoneDraft[] = [];

  const engine = new TerraDrawZoneEngine(
    map,
    zoneOptions({ mode: "sector" }),
    (draft) => drafts.push(draft),
    factory,
  );
  const draw = draws.at(-1);
  if (!draw) {
    throw new Error("the engine did not build a draw instance");
  }

  // A draw still emits through the sink even with no cursor wiring.
  draw.emitInteractiveChange(square);
  expect(drafts.at(-1)?.geometry).toEqual(square);
  expect(drafts.at(-1)?.mode).toBe("sector");

  // dispose is safe with no listeners attached.
  engine.dispose();
  expect(draw.stopped).toBe(true);
});

/** DrawAdapter is the adapter a TerraDraw instance draws through. */
type DrawAdapter = ConstructorParameters<typeof TerraDraw>[0]["adapter"];

/** AdapterCallbacks are the pointer and lifecycle callbacks TerraDraw registers on its adapter. */
type AdapterCallbacks = Parameters<DrawAdapter["register"]>[0];

/**
 * drivingAdapter is a TerraDraw adapter over no map at all that hands the test the callbacks
 * TerraDraw registers, so a case moves the library's own modes the way a pointer does. It
 * projects a degree to a hundred pixels, and its `unregister` ends in `clear` as the MapLibre
 * adapter's does, so `stop()` empties the store as in a browser. It measures through the edit's
 * frame as the framed adapter does: a pixel is a world longitude, and the library is handed that
 * longitude less the frame.
 */
const drivingAdapter = (
  frame: DrawFrame,
): { adapter: DrawAdapter; callbacks: () => AdapterCallbacks } => {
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
      project: (lng, lat) => ({ x: (lng + frame.longitude) * 100, y: lat * 100 }),
      register: (callbacks) => {
        registered = callbacks;
        callbacks.onReady?.();
      },
      render: () => {},
      setCursor: () => {},
      setDoubleClickToZoom: () => {},
      unproject: (x, y) => ({ lat: y / 100, lng: x / 100 - frame.longitude }),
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

/**
 * pointerAt is the left-button pointer event TerraDraw reads at a world coordinate: its pixel is
 * the place on the map, and its longitude is the one the library is handed inside a frame.
 */
const pointerAt = ([lng = 0, lat = 0]: Position, frameLongitude = 0): TerraDrawMouseEvent => ({
  button: "left",
  containerX: lng * 100,
  containerY: lat * 100,
  heldKeys: [],
  isContextMenu: false,
  lat,
  lng: lng - frameLongitude,
});

/** phasesOf reads each draft as its phase and whether the host wrote it. */
const phasesOf = (drafts: ZoneDraft[]): string[] =>
  drafts.map((draft) => `${draft.phase} ${draft.programmatic ? "programmatic" : "interactive"}`);

/**
 * realZoneHarness builds the engine over the real TerraDraw behind the driving adapter, with the
 * draw mode and select flags the production factory builds.
 */
const realZoneHarness = (options: ZoneEditOptions, centerLongitude = 0) => {
  const built: Array<{
    draw: TerraDraw;
    driver: ReturnType<typeof drivingAdapter>;
    frame: DrawFrame;
  }> = [];
  const factory: ZoneDrawFactory = ({ frame, mode, validation }) => {
    const driver = drivingAdapter(frame);
    const draw = new TerraDraw({
      adapter: driver.adapter,
      idStrategy: {
        getId: () => crypto.randomUUID(),
        isValidId: (id) => typeof id === "string" || typeof id === "number",
      },
      modes: [
        buildZoneDrawMode(mode, validation.draw),
        new TerraDrawSelectMode({ flags: buildZoneSelectFlags(mode, validation.reshape) }),
      ],
    });
    built.push({ draw, driver, frame });

    return draw;
  };

  const drafts: ZoneDraft[] = [];
  const { center, listeners, map } = buildZoneMap();
  center.lng = centerLongitude;
  const events = new MapEventEngine(map);
  const cursor = new CursorEngine(map, events);
  const engine = new TerraDrawZoneEngine(
    map,
    options,
    (draft) => drafts.push(draft),
    factory,
    events,
    cursor,
  );
  const [edit] = built;
  if (edit === undefined) {
    throw new Error("the engine did not build a draw instance");
  }

  return {
    callbacks: edit.driver.callbacks,
    center,
    drafts,
    draw: edit.draw,
    engine,
    frame: edit.frame,
    listeners,
  };
};

/** longitudesOf reads the longitudes of a polygon's outer ring, in the order it is written. */
const longitudesOf = (geometry: Polygon | null | undefined): number[] =>
  (geometry?.coordinates[0] ?? []).map(([lng = Number.NaN]) => lng);

/** stopMap fires the map's `moveend`, as the renderer does when a camera move ends. */
const stopMap = (listeners: ZoneLayerListener[]): void => {
  for (const entry of listeners.filter(
    (listener) => listener.eventType === "moveend" && listener.layerId === undefined,
  )) {
    (entry.handler as () => void)();
  }
};

describe("between the detach before a style reload and the replay after it", () => {
  // Driven against the library itself: its `stop()` is what empties the store, and its own
  // `checkEnabled()` is what refuses a write to a stopped instance.
  const saved: Polygon = {
    coordinates: [
      [
        [6, 45],
        [7, 45],
        [7, 46],
        [6, 46],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };

  test("readDraft answers the geometry the engine holds for the replay", () => {
    const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));

    engine.detachBeforeStyleReload();

    // The stop emptied the store, and the zone still exists: the replay draws it again.
    expect(engine.readDraft()).toEqual(saved);
  });

  test("a second detach keeps the geometry the first one read", () => {
    const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));

    engine.detachBeforeStyleReload();
    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual(saved);
  });

  test("an applied geometry is held, read back, and written when the replay ends", () => {
    const { drafts, engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    engine.detachBeforeStyleReload();
    drafts.length = 0;

    expect(() => engine.applyDraft(squareScaledBy(3))).not.toThrow();
    expect(() => engine.applyDraft(squareScaledBy(2))).not.toThrow();
    // The latest write is the shape, and nothing is emitted for a stopped instance.
    expect(engine.readDraft()).toEqual(squareScaledBy(2));
    expect(drafts).toEqual([]);

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual(squareScaledBy(2));
    expect(drafts.at(-1)).toMatchObject({
      geometry: squareScaledBy(2),
      phase: "settled",
      programmatic: true,
    });
  });

  test("a held geometry the library refuses leaves the zone as it was and reports the refusal", () => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    try {
      const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
      engine.detachBeforeStyleReload();
      engine.applyDraft({
        coordinates: [
          [
            [6, 45],
            [7, 45],
            [7, 95],
            [6, 45],
          ],
        ],
        type: "Polygon",
      });

      expect(() => engine.replayAfterStyleReload()).not.toThrow();

      expect(engine.readDraft()).toEqual(saved);
      expect(surfaced).toHaveLength(1);
      expect(surfaced[0]).toThrow(MountayaElementsError);
      expect(surfaced[0]).toThrow("TerraDrawZoneEngine: TerraDraw refuses the zone");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test("a recolor is held, and the replay paints it", () => {
    const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    engine.detachBeforeStyleReload();

    expect(() => engine.setDraftStyle({ color: "#e03131" })).not.toThrow();
    expect(() => engine.replayAfterStyleReload()).not.toThrow();
  });

  test("readDraft answers a geometry of the caller's own, as a read off the store does", () => {
    // Outside the window a read is a copy off the store. Handed the geometry the engine holds
    // for the replay, a caller that changes what it read changes what the replay writes.
    const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    engine.detachBeforeStyleReload();

    const detachedRead = engine.readDraft();
    detachedRead?.coordinates[0]?.push([99, 99]);
    detachedRead?.coordinates[0]?.[0]?.fill(0);
    expect(engine.readDraft()).toEqual(saved);

    engine.applyDraft(squareScaledBy(2));
    const heldRead = engine.readDraft();
    heldRead?.coordinates[0]?.push([99, 99]);
    heldRead?.coordinates[0]?.[0]?.fill(0);
    expect(engine.readDraft()).toEqual(squareScaledBy(2));

    engine.replayAfterStyleReload();

    expect(engine.readDraft()).toEqual(squareScaledBy(2));
  });

  test("a dispose there drops what the engine held: a read answers no zone, a late geometry included", () => {
    // An edit ended while the style is still loading has no replay to come. The geometry the
    // detach read and the one applied since go with the edit, and a geometry applied to the
    // disposed engine is held by nothing.
    const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    engine.detachBeforeStyleReload();
    engine.applyDraft(squareScaledBy(2));

    engine.dispose();

    expect(engine.readDraft()).toBeNull();
    expect(() => engine.applyDraft(squareScaledBy(3))).not.toThrow();
    expect(engine.readDraft()).toBeNull();
  });

  test.each([
    ["outside the window", false],
    ["inside the window", true],
  ])(
    "an engine disposed %s is inert: a write and a recolor throw nothing, and a replay starts nothing",
    (_label, detachesFirst) => {
      const { engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
      if (detachesFirst) {
        engine.detachBeforeStyleReload();
      }
      engine.dispose();

      expect(() => engine.applyDraft(squareScaledBy(2))).not.toThrow();
      expect(() => engine.setDraftStyle({ color: "#fa5252" })).not.toThrow();
      expect(engine.readDraft()).toBeNull();

      // A replay queued behind a style that lands after the edit ended finds nothing to start, so
      // a write made after it is still held by nothing.
      engine.detachBeforeStyleReload();
      engine.replayAfterStyleReload();
      engine.applyDraft(squareScaledBy(3));

      expect(engine.readDraft()).toBeNull();
    },
  );
});

describe("against the real TerraDraw", () => {
  // The fake above models what the library is known to do. These cases drive the library itself
  // through the callbacks it registers on its adapter, so a write the fake does not model still
  // reaches the engine the way it does in a browser.
  const saved: Polygon = {
    coordinates: [
      [
        [6, 45],
        [7, 45],
        [7, 46],
        [6, 46],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };

  test("a seed, a style-reload replay and a programmatic write each report one settled, programmatic draft", () => {
    const { drafts, engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    expect(phasesOf(drafts)).toEqual(["settled programmatic"]);

    engine.detachBeforeStyleReload();
    engine.replayAfterStyleReload();
    engine.applyDraft(squareScaledBy(2));

    expect(phasesOf(drafts)).toEqual([
      "settled programmatic",
      "settled programmatic",
      "settled programmatic",
    ]);
  });

  test("a vertex drag reports live frames closed by one settled draft", () => {
    const { callbacks, drafts } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    const before = drafts.length;
    const setMapDraggability = () => {};
    const input = callbacks();

    input.onMouseMove(pointerAt([7, 45]));
    input.onDragStart(pointerAt([7, 45]), setMapDraggability);
    for (let frame = 1; frame <= 10; frame += 1) {
      input.onDrag(pointerAt([7 + frame / 20, 45 - frame / 20]), setMapDraggability);
    }
    input.onDragEnd(pointerAt([7.5, 44.5]), setMapDraggability);

    const phases = phasesOf(drafts.slice(before));
    const frames = phases.filter((phase) => phase === "live interactive");
    expect(frames.length).toBeGreaterThan(0);
    expect(phases).toEqual([...frames, "settled interactive"]);
    expect(drafts.at(-1)?.geometry).toEqual(drafts.at(-2)?.geometry);
  });

  test("a programmatic write on a create that has drawn nothing seeds and selects the shape", () => {
    // `updateFeatureGeometry` throws for an id the store does not hold, and a create holds none
    // until its first gesture finishes. A write that arrives first, a proposal applied or a redo,
    // is the shape's first, so it lands as a seed.
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions());

    engine.applyDraft(saved);

    expect(phasesOf(drafts)).toEqual(["settled programmatic"]);
    expect(engine.readDraft()).toEqual(saved);

    // Selected, so its vertices take a drag at once.
    const setMapDraggability = () => {};
    const input = callbacks();
    input.onMouseMove(pointerAt([7, 45]));
    input.onDragStart(pointerAt([7, 45]), setMapDraggability);
    input.onDrag(pointerAt([7.5, 44.5]), setMapDraggability);
    input.onDragEnd(pointerAt([7.5, 44.5]), setMapDraggability);

    expect(phasesOf(drafts).at(-1)).toBe("settled interactive");
    expect(engine.readDraft()?.coordinates[0]?.[1]).toEqual([7.5, 44.5]);
  });

  test("a seed past nine decimals, with a third ordinate, is drawn at the precision the library takes", () => {
    // TerraDraw holds positions of two numbers at nine decimals. A persisted zone or a proposal
    // can carry more of either, and handed over as written its seed is refused in silence.
    const precise: Polygon = {
      coordinates: [
        [
          [6.1234567891, 45, 1200],
          [7, 45, 1300],
          [7, 46.0000000001, 1250],
          [6.1234567891, 46.0000000001, 1210],
          [6.1234567891, 45, 1200],
        ],
      ],
      type: "Polygon",
    };
    const drawn = [
      [6.123456789, 45],
      [7, 45],
      [7, 46],
      [6.123456789, 46],
      [6.123456789, 45],
    ];

    const seeded = realZoneHarness(zoneOptions({ seedGeometry: precise }));
    expect(seeded.engine.readDraft()?.coordinates).toEqual([drawn]);

    const applied = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    applied.engine.applyDraft(precise);
    expect(applied.engine.readDraft()?.coordinates).toEqual([drawn]);
    expect(applied.drafts.at(-1)?.geometry.coordinates).toEqual([drawn]);
  });

  test("a seed with a hole is refused under the engine's name, before the library is built", () => {
    const holed: Polygon = {
      coordinates: [
        saved.coordinates[0] ?? [],
        [
          [6.2, 45.2],
          [6.8, 45.2],
          [6.8, 45.8],
          [6.2, 45.2],
        ],
      ],
      type: "Polygon",
    };
    const build = () => realZoneHarness(zoneOptions({ seedGeometry: holed }));

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow(
      "TerraDrawZoneEngine: seedGeometry holds 2 rings; a zone is one closed ring with no hole.",
    );
  });

  test("an applied draft the library refuses is refused by name, and the shape stays as it was", () => {
    const { drafts, engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    const before = drafts.length;
    // A latitude past the pole names no place, in any frame.
    const pastThePole: Polygon = {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 95],
          [6, 95],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };
    const apply = () => engine.applyDraft(pastThePole);

    expect(apply).toThrow(MountayaElementsError);
    expect(apply).toThrow(
      "TerraDrawZoneEngine: TerraDraw refuses the zone (Feature has invalid coordinates).",
    );
    expect(engine.readDraft()).toEqual(saved);
    expect(drafts).toHaveLength(before);
  });

  test("a polygon drawn click by click is reported once, settled, when it closes", () => {
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions());
    const input = callbacks();

    for (const corner of [
      [6, 45],
      [7, 45],
      [7, 46],
      [6, 46],
      [6, 45],
    ]) {
      input.onMouseMove(pointerAt(corner));
      input.onClick(pointerAt(corner));
    }

    // The frames of the draw live under the id TerraDraw assigned, and the adoption that follows
    // selects the shape: neither is a draft, so the closed polygon is the one report.
    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
    expect(engine.readDraft()?.coordinates[0]).toHaveLength(5);
  });
});

describe("a shape applied over one its reader drew, against the real TerraDraw", () => {
  // The edit's history is its host's: the engine keeps none. A host that takes a proposal as
  // one more step of the edit records the step itself and writes the shape here, and its undo
  // writes the reader's shape back the same way. Each write is one settled, programmatic draft,
  // so a recorder that skips programmatic drafts counts the step once.
  const proposed: Polygon = {
    coordinates: [
      [
        [8, 45],
        [9, 45],
        [9, 46],
        [8, 46],
        [8, 45],
      ],
    ],
    type: "Polygon",
  };

  test("over a create its reader drew, the shape lands and the reader's shape comes back", () => {
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions());
    const input = callbacks();
    for (const corner of [
      [6, 45],
      [7, 45],
      [7, 46],
      [6, 46],
      [6, 45],
    ]) {
      input.onMouseMove(pointerAt(corner));
      input.onClick(pointerAt(corner));
    }
    const drawn = engine.readDraft();
    if (drawn === null) {
      throw new Error("the create drew no shape");
    }

    engine.applyDraft(proposed);

    expect(engine.readDraft()).toEqual(proposed);
    expect(phasesOf(drafts)).toEqual(["settled interactive", "settled programmatic"]);

    engine.applyDraft(drawn);

    expect(engine.readDraft()).toEqual(drawn);
    expect(phasesOf(drafts).at(-1)).toBe("settled programmatic");
  });

  test("over a saved zone its reader reshaped, the shape lands and the reshape comes back", () => {
    const saved: Polygon = {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 46],
          [6, 46],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions({ seedGeometry: saved }));
    const setMapDraggability = () => {};
    const input = callbacks();
    input.onMouseMove(pointerAt([7, 45]));
    input.onDragStart(pointerAt([7, 45]), setMapDraggability);
    input.onDrag(pointerAt([7.5, 44.5]), setMapDraggability);
    input.onDragEnd(pointerAt([7.5, 44.5]), setMapDraggability);
    const reshaped = engine.readDraft();
    if (reshaped === null) {
      throw new Error("the reshape left no shape");
    }
    const before = drafts.length;

    engine.applyDraft(proposed);
    engine.applyDraft(reshaped);

    expect(engine.readDraft()).toEqual(reshaped);
    expect(phasesOf(drafts.slice(before))).toEqual([
      "settled programmatic",
      "settled programmatic",
    ]);
  });
});

describe("a zone astride the antimeridian, against the real TerraDraw", () => {
  // The continuous ring a builder answers for a disc centred at 179.9: its longitudes run past
  // 180 and no two consecutive positions sit a turn apart.
  const astride: Polygon = {
    coordinates: [
      [
        [179.4, -17],
        [180.6, -17],
        [180.6, -16],
        [179.4, -16],
        [179.4, -17],
      ],
    ],
    type: "Polygon",
  };

  test("a seed astride the antimeridian arms the editor and reads back continuous", () => {
    const { drafts, engine } = realZoneHarness(zoneOptions({ seedGeometry: astride }));

    expect(engine.readDraft()).toEqual(astride);
    expect(phasesOf(drafts)).toEqual(["settled programmatic"]);
    expect(drafts.at(-1)?.geometry).toEqual(astride);
  });

  test("the library holds the ring inside its own range, measured from the frame nearest it", () => {
    const { draw, frame } = realZoneHarness(zoneOptions({ seedGeometry: astride }));

    expect(frame.longitude).toBe(180);
    expect(longitudesOf(draw.getSnapshotFeature("zone-1")?.geometry as Polygon)).toEqual([
      -0.6, 0.6, 0.6, -0.6, -0.6,
    ]);
  });

  test("a ring written west of the line, past -180, is held and answered as written", () => {
    const west: Polygon = {
      coordinates: [(astride.coordinates[0] ?? []).map(([lng = 0, lat = 0]) => [lng - 360, lat])],
      type: "Polygon",
    };
    const { engine, frame } = realZoneHarness(zoneOptions({ seedGeometry: west }));

    expect(frame.longitude).toBe(-180);
    expect(longitudesOf(engine.readDraft())).toEqual([-180.6, -179.4, -179.4, -180.6, -180.6]);
  });

  test("a vertex dragged east of the line reports frames in world longitudes, closed by one settled draft", () => {
    const { callbacks, drafts, engine, frame } = realZoneHarness(
      zoneOptions({ seedGeometry: astride }),
    );
    const before = drafts.length;
    const setMapDraggability = () => {};
    const input = callbacks();
    const at = (position: Position) => pointerAt(position, frame.longitude);

    input.onMouseMove(at([180.6, -17]));
    input.onDragStart(at([180.6, -17]), setMapDraggability);
    for (let step = 1; step <= 4; step += 1) {
      input.onDrag(at([180.6 + step / 10, -17]), setMapDraggability);
    }
    input.onDragEnd(at([181, -17]), setMapDraggability);

    const phases = phasesOf(drafts.slice(before));
    expect(phases.at(-1)).toBe("settled interactive");
    expect(phases.filter((phase) => phase === "live interactive").length).toBeGreaterThan(0);
    expect(longitudesOf(engine.readDraft())).toEqual([179.4, 181, 180.6, 179.4, 179.4]);
    expect(drafts.at(-1)?.geometry).toEqual(engine.readDraft());
  });

  test("an applied ring astride the line moves the frame with it and reads back continuous", () => {
    const home: Polygon = {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 46],
          [6, 46],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };
    const { drafts, engine, frame } = realZoneHarness(zoneOptions({ seedGeometry: home }));
    expect(frame.longitude).toBe(0);

    engine.applyDraft(astride);

    expect(frame.longitude).toBe(180);
    expect(engine.readDraft()).toEqual(astride);
    expect(drafts.at(-1)).toMatchObject({
      geometry: astride,
      phase: "settled",
      programmatic: true,
    });

    // And back: an undo to the shape that stood lands it in its own frame again.
    engine.applyDraft(home);

    expect(frame.longitude).toBe(0);
    expect(engine.readDraft()).toEqual(home);
  });

  test("a shape the library refuses leaves the ring and its frame as they were", () => {
    const { drafts, engine, frame } = realZoneHarness(zoneOptions({ seedGeometry: astride }));
    const before = drafts.length;
    const pastThePole: Polygon = {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 95],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };

    expect(() => engine.applyDraft(pastThePole)).toThrow(
      "TerraDrawZoneEngine: TerraDraw refuses the zone (Feature has invalid coordinates). " +
        "Pass one closed ring with no hole, of positions of two finite numbers: longitudes within " +
        "half a turn of each other, continuous across the antimeridian, and latitudes from -90 to 90.",
    );
    expect(frame.longitude).toBe(180);
    expect(engine.readDraft()).toEqual(astride);
    expect(drafts).toHaveLength(before);
  });

  test("a ring wider than the frame holds is refused by name", () => {
    const aroundTheWorld: Polygon = {
      coordinates: [
        [
          [-170, 10],
          [200, 10],
          [200, 20],
          [-170, 20],
          [-170, 10],
        ],
      ],
      type: "Polygon",
    };
    const build = () => realZoneHarness(zoneOptions({ seedGeometry: aroundTheWorld }));

    expect(build).toThrow(MountayaElementsError);
    expect(build).toThrow("longitudes within half a turn of each other");
  });

  test("through a style reload the ring is answered while the library is stopped, and drawn again after", () => {
    const { draw, engine, frame } = realZoneHarness(zoneOptions({ seedGeometry: astride }));

    engine.detachBeforeStyleReload();
    expect(engine.readDraft()).toEqual(astride);

    engine.replayAfterStyleReload();

    expect(frame.longitude).toBe(180);
    expect(engine.readDraft()).toEqual(astride);
    expect(longitudesOf(draw.getSnapshotFeature("zone-1")?.geometry as Polygon)).toEqual([
      -0.6, 0.6, 0.6, -0.6, -0.6,
    ]);
  });

  test("a ring astride the line applied while the library is stopped lands in its own frame at the replay", () => {
    const home: Polygon = {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 46],
          [6, 46],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };
    const { engine, frame } = realZoneHarness(zoneOptions({ seedGeometry: home }));

    engine.detachBeforeStyleReload();
    engine.applyDraft(astride);
    expect(engine.readDraft()).toEqual(astride);

    engine.replayAfterStyleReload();

    expect(frame.longitude).toBe(180);
    expect(engine.readDraft()).toEqual(astride);
  });

  test("a create on a map centred by the line draws a polygon across it as one continuous ring", () => {
    const { callbacks, drafts, engine, frame } = realZoneHarness(zoneOptions(), 179.9);
    const input = callbacks();
    const at = (position: Position) => pointerAt(position, frame.longitude);

    expect(frame.longitude).toBe(180);

    for (const corner of [
      [179.5, -17],
      [180.5, -17],
      [180.5, -16],
      [179.5, -16],
      [179.5, -17],
    ]) {
      input.onMouseMove(at(corner));
      input.onClick(at(corner));
    }

    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
    expect(longitudesOf(engine.readDraft())).toEqual([179.5, 180.5, 180.5, 179.5, 179.5]);
  });

  test("until a shape exists the frame follows where the map stops, and a shape keeps its frame", () => {
    const { center, engine, frame, listeners } = realZoneHarness(zoneOptions());
    expect(frame.longitude).toBe(0);

    center.lng = -179.9;
    stopMap(listeners);
    expect(frame.longitude).toBe(-180);

    engine.applyDraft(astride);
    expect(frame.longitude).toBe(180);

    center.lng = 6;
    stopMap(listeners);

    expect(frame.longitude).toBe(180);
    expect(engine.readDraft()).toEqual(astride);
  });

  test("a polygon under way keeps its frame when the map stops elsewhere", () => {
    const { callbacks, center, frame, listeners } = realZoneHarness(zoneOptions(), 179.9);
    const input = callbacks();
    const first = pointerAt([179.5, -17], frame.longitude);
    input.onMouseMove(first);
    input.onClick(first);

    center.lng = 6;
    stopMap(listeners);

    expect(frame.longitude).toBe(180);
  });

  test("the map is followed no longer once the edit is over, nor while the library is stopped", () => {
    const stopped = realZoneHarness(zoneOptions());
    stopped.engine.detachBeforeStyleReload();
    stopped.center.lng = 179.9;
    stopMap(stopped.listeners);
    expect(stopped.frame.longitude).toBe(0);

    // The replay lays the frame itself, where the map is by then.
    stopped.engine.replayAfterStyleReload();
    expect(stopped.frame.longitude).toBe(180);

    const ended = realZoneHarness(zoneOptions());
    ended.engine.dispose();
    ended.center.lng = 179.9;
    stopMap(ended.listeners);
    expect(ended.frame.longitude).toBe(0);
  });
});

describe("a draft sink that throws", () => {
  test("stops neither the write that reported the draft nor the edit: its fault reaches the runtime on a microtask", () => {
    const surfaced: Array<() => void> = [];
    vi.stubGlobal("queueMicrotask", (task: () => void) => {
      surfaced.push(task);
    });

    try {
      const { map } = buildZoneMap();
      const fault = new Error("the host's sink failed");
      const factory: ZoneDrawFactory = () => new FakeTerraDraw() as unknown as TerraDraw;
      const engine = new TerraDrawZoneEngine(
        map,
        zoneOptions({ seedGeometry: square }),
        () => {
          throw fault;
        },
        factory,
      );

      expect(() => engine.applyDraft(freehandPolygon)).not.toThrow();
      expect(engine.readDraft()).toEqual(freehandPolygon);
      // One for the seed's draft and one for the applied one.
      expect(surfaced).toHaveLength(2);
      expect(surfaced[0]).toThrow(fault);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("an edit colour that is not #rrggbb or #rgb", () => {
  test.each(["red", "#1c7ed6ff", ""])(
    "%j is refused by name as the edit opens, and as its style is set",
    (color) => {
      const refusal = `TerraDrawZoneEngine: color is ${JSON.stringify(color)}; pass a colour as #rrggbb or #rgb`;
      expect(() => zoneHarness(zoneOptions({ color, mode: "polygon" }))).toThrow(refusal);

      const { engine } = zoneHarness(zoneOptions({ mode: "polygon" }));
      expect(() => engine.setDraftStyle({ color })).toThrow(refusal);
    },
  );

  test("a three-digit #rgb is drawn as its six-digit form", () => {
    const { draw, engine } = zoneHarness(zoneOptions({ color: "#f00", mode: "polygon" }));
    const before = draw.modeOptions.length;

    engine.setDraftStyle({ color: "#0a0" });

    const pushed = JSON.stringify(draw.modeOptions.slice(before));
    expect(pushed).toContain("#00aa00");
    expect(pushed).not.toContain('"#0a0"');
  });
});

describe("an outline that would cross itself, against the real TerraDraw", () => {
  // A zone's outline may not cross itself, and the API refuses one that does. The engine hands
  // the library a validation for the draw mode and one for the select mode, so each gesture that
  // would make the outline cross is refused where it is made. These cases drive the library's
  // own modes: a degree is a hundred pixels, so corners a degree apart are told apart.
  type Input = ReturnType<ReturnType<typeof realZoneHarness>["callbacks"]>;

  /** clickAt moves the pointer to a corner and clicks it, as a mouse does. */
  const clickAt = (input: Input, corner: Position): void => {
    input.onMouseMove(pointerAt(corner));
    input.onClick(pointerAt(corner));
  };

  /** rightClickAt right-clicks a corner, the select mode's gesture for removing one. */
  const rightClickAt = (input: Input, corner: Position): void => {
    input.onClick({ ...pointerAt(corner), button: "right" });
  };

  /** ringOf reads the outline the engine holds, or no position while it holds none. */
  const ringOf = (engine: TerraDrawZoneEngine): Position[] =>
    engine.readDraft()?.coordinates[0] ?? [];

  // A crown: a rectangle with a notch cut down from its top edge.
  const crown: Polygon = {
    coordinates: [
      [
        [6, 45],
        [10, 45],
        [10, 49],
        [8, 46],
        [6, 49],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };

  // A bow: its first edge and its third cross at [7, 46].
  const bow: Polygon = {
    coordinates: [
      [
        [6, 45],
        [8, 47],
        [8, 45],
        [6, 47],
        [5, 46],
        [6, 45],
      ],
    ],
    type: "Polygon",
  };

  test("a click whose edge would cross the outline drawn so far places no corner", () => {
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions());
    const input = callbacks();

    clickAt(input, [6, 45]);
    clickAt(input, [7, 45]);
    clickAt(input, [7, 46]);
    // From [7, 46] down to [6.5, 44] crosses the first edge, which runs along latitude 45.
    clickAt(input, [6.5, 44]);
    clickAt(input, [6, 46]);
    clickAt(input, [6, 45]);

    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
    expect(ringOf(engine)).toHaveLength(5);
    expect(ringOf(engine)).not.toContainEqual([6.5, 44]);
  });

  test("an outline whose closing edge would cross it does not close, and closes once it is led round", () => {
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions());
    const input = callbacks();

    // A U drawn from an inner corner. Its first four corners cross nothing, and the corner at
    // [6, 48] is taken, though the edge back to the start would cut the edge at longitude 7.
    clickAt(input, [8, 46]);
    clickAt(input, [7, 46]);
    clickAt(input, [7, 48]);
    clickAt(input, [6, 48]);

    // Closed here, the outline would cross itself at [7, 47].
    clickAt(input, [8, 46]);
    expect(drafts).toHaveLength(0);
    expect(engine.readDraft()).toBeNull();

    // Led round the outside, the same outline closes.
    clickAt(input, [6, 45]);
    clickAt(input, [9, 45]);
    clickAt(input, [9, 48]);
    clickAt(input, [8, 48]);
    clickAt(input, [8, 46]);

    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
    expect(ringOf(engine)).toHaveLength(9);
  });

  test("a freehand trace stops at the line it would cross, and closes from where it stopped", () => {
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions({ mode: "freehand" }));
    const input = callbacks();

    input.onClick(pointerAt([6, 45]));
    input.onMouseMove(pointerAt([7, 45]));
    input.onMouseMove(pointerAt([7, 46]));
    input.onMouseMove(pointerAt([6.5, 46]));
    // Straight down from [6.5, 46], across the first stroke along latitude 45.
    input.onMouseMove(pointerAt([6.5, 44]));
    input.onMouseMove(pointerAt([6, 46]));
    input.onClick(pointerAt([6, 46]));

    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
    expect(ringOf(engine)).toContainEqual([6, 46]);
    expect(ringOf(engine)).not.toContainEqual([6.5, 44]);
  });

  test("removing a corner that would leave the outline crossing itself removes nothing", () => {
    const { callbacks, engine } = realZoneHarness(zoneOptions({ seedGeometry: crown }));
    const input = callbacks();

    // Without [10, 45] the edge from [6, 45] to [10, 49] cuts the notch's far side.
    rightClickAt(input, [10, 45]);
    expect(engine.readDraft()).toEqual(crown);

    // Without the notch's corner the outline is a rectangle.
    rightClickAt(input, [8, 46]);
    expect(ringOf(engine)).toEqual([
      [6, 45],
      [10, 45],
      [10, 49],
      [6, 49],
      [6, 45],
    ]);
  });

  test("a saved outline that crosses itself opens, and gives up any corner on the way to a repair", () => {
    // A zone saved before the rule can hold such an outline. It has to open to be repaired, and
    // a removal that leaves it crossing is still a step toward an outline that does not.
    const { callbacks, engine } = realZoneHarness(zoneOptions({ seedGeometry: bow }));
    expect(engine.readDraft()).toEqual(bow);

    rightClickAt(callbacks(), [5, 46]);

    expect(ringOf(engine)).toEqual([
      [6, 45],
      [8, 47],
      [8, 45],
      [6, 47],
      [6, 45],
    ]);
  });

  test("a corner dragged across the outline stays where the outline last held", () => {
    const block: Polygon = {
      coordinates: [
        [
          [6, 45],
          [7, 45],
          [7, 46],
          [6, 46],
          [6, 45],
        ],
      ],
      type: "Polygon",
    };
    const { callbacks, engine } = realZoneHarness(zoneOptions({ seedGeometry: block }));
    const setMapDraggability = () => {};
    const input = callbacks();

    // Carried past the top edge, the corner's first edge would cut it at [6.25, 46].
    input.onMouseMove(pointerAt([7, 45]));
    input.onDragStart(pointerAt([7, 45]), setMapDraggability);
    input.onDrag(pointerAt([6.5, 47]), setMapDraggability);
    input.onDragEnd(pointerAt([6.5, 47]), setMapDraggability);

    expect(engine.readDraft()).toEqual(block);
  });

  // A straight edge is one line in degrees, where a zone is stored, and another on the map,
  // which draws it in Web Mercator. Between [0, 40] and [10, 60] the two meet longitude 5 at
  // latitudes 50 and 51.07, so a corner at [5, 50.7] is on one side of the edge as stored and on
  // the other as drawn. The API refuses an outline that crosses itself in either.
  const longEdge: Position[] = [
    [0, 40],
    [10, 60],
  ];

  test("a click whose edge would cross the outline on the map alone places no corner", () => {
    const { callbacks, drafts, engine } = realZoneHarness(zoneOptions());
    const input = callbacks();

    for (const corner of longEdge) {
      clickAt(input, corner);
    }
    clickAt(input, [5, 52]);
    // Down from [5, 52] to [5, 50.7]: clear of the first edge in degrees, across it on the map.
    clickAt(input, [5, 50.7]);
    clickAt(input, [2, 49]);
    clickAt(input, [0, 40]);

    expect(phasesOf(drafts)).toEqual(["settled interactive"]);
    expect(ringOf(engine)).toHaveLength(5);
    expect(ringOf(engine)).not.toContainEqual([5, 50.7]);
  });

  test("a corner dragged across an edge on the map alone stays where the outline last held", () => {
    const drawn: Polygon = {
      coordinates: [[...longEdge, [5, 52.5], [5, 51.8], [0, 40]]],
      type: "Polygon",
    };
    const { callbacks, engine } = realZoneHarness(zoneOptions({ seedGeometry: drawn }));
    const setMapDraggability = () => {};
    const input = callbacks();

    // TerraDraw lets the frame through, since the outline crosses nothing in degrees.
    input.onMouseMove(pointerAt([5, 51.8]));
    input.onDragStart(pointerAt([5, 51.8]), setMapDraggability);
    for (const latitude of [51.6, 51.4, 51.2, 51, 50.8, 50.7]) {
      input.onDrag(pointerAt([5, latitude]), setMapDraggability);
    }
    input.onDragEnd(pointerAt([5, 50.7]), setMapDraggability);

    expect(ringOf(engine)).not.toContainEqual([5, 50.7]);
    expect(
      ringOf(engine).every(([lng = 0, lat = 0]) => lng !== 5 || lat > 51.065),
      "no corner of the outline is drawn across the edge",
    ).toBe(true);
  });

  describe("the listener told of a refused outline", () => {
    // A refused gesture changes nothing on the map, so the edit tells its host, which says why
    // beside the pointer. It is told when a gesture is refused and when the next one is
    // admitted, and only when that changes, so a pointer held where the outline would cross
    // does not make the host's hint flash.

    test("a refused corner tells it once, and the next corner placed tells it the refusal is over", () => {
      const told = vi.fn<(refused: boolean) => void>();
      const { callbacks } = realZoneHarness(zoneOptions({ onOutlineRefusedChange: told }));
      const input = callbacks();

      for (const corner of longEdge) {
        clickAt(input, corner);
      }
      clickAt(input, [5, 52]);
      clickAt(input, [5, 50.7]);
      // Held over the refused corner, frame after frame, it is told nothing more.
      input.onMouseMove(pointerAt([5, 50.6]));
      input.onMouseMove(pointerAt([5, 50.8]));
      expect(told.mock.calls).toEqual([[true]]);

      clickAt(input, [2, 49]);
      clickAt(input, [0, 40]);
      expect(told.mock.calls).toEqual([[true], [false]]);
    });

    test("a refused close tells it, and the outline led round tells it the refusal is over", () => {
      const told = vi.fn<(refused: boolean) => void>();
      const { callbacks } = realZoneHarness(zoneOptions({ onOutlineRefusedChange: told }));
      const input = callbacks();

      for (const corner of [
        [8, 46],
        [7, 46],
        [7, 48],
        [6, 48],
        [8, 46],
      ]) {
        clickAt(input, corner);
      }
      expect(told.mock.calls).toEqual([[true]]);

      clickAt(input, [6, 45]);
      expect(told.mock.calls).toEqual([[true], [false]]);
    });

    test("a refused corner removal tells it, and the next removal admitted tells it the refusal is over", () => {
      const told = vi.fn<(refused: boolean) => void>();
      const { callbacks } = realZoneHarness(
        zoneOptions({ onOutlineRefusedChange: told, seedGeometry: crown }),
      );

      rightClickAt(callbacks(), [10, 45]);
      expect(told.mock.calls).toEqual([[true]]);

      rightClickAt(callbacks(), [8, 46]);
      expect(told.mock.calls).toEqual([[true], [false]]);
    });

    test("a drag held where the outline would cross tells it nothing", () => {
      // TerraDraw refuses most such frames itself and says nothing of them, so a hint shown for
      // the frames this engine refuses would show for some crossings and not for others.
      const told = vi.fn<(refused: boolean) => void>();
      const drawn: Polygon = {
        coordinates: [[...longEdge, [5, 52.5], [5, 51.8], [0, 40]]],
        type: "Polygon",
      };
      const { callbacks } = realZoneHarness(
        zoneOptions({ onOutlineRefusedChange: told, seedGeometry: drawn }),
      );
      const setMapDraggability = () => {};
      const input = callbacks();

      input.onMouseMove(pointerAt([5, 51.8]));
      input.onDragStart(pointerAt([5, 51.8]), setMapDraggability);
      for (const latitude of [51.6, 51.4, 51.2, 51, 50.8, 50.7]) {
        input.onDrag(pointerAt([5, latitude]), setMapDraggability);
      }
      input.onDragEnd(pointerAt([5, 50.7]), setMapDraggability);

      expect(told).not.toHaveBeenCalled();
    });

    test("a shape its host writes, crossing or not, tells it nothing", () => {
      const told = vi.fn<(refused: boolean) => void>();
      const { engine } = realZoneHarness(
        zoneOptions({ onOutlineRefusedChange: told, seedGeometry: crown }),
      );

      engine.applyDraft(bow);

      expect(told).not.toHaveBeenCalled();
    });

    test("an outline past the positions a gesture is judged over tells it nothing", () => {
      const told = vi.fn<(refused: boolean) => void>();
      let validation: ZoneOutlineValidations | null = null;
      const factory: ZoneDrawFactory = (config) => {
        validation = config.validation;

        return new FakeTerraDraw() as unknown as TerraDraw;
      };
      const engine = new TerraDrawZoneEngine(
        buildZoneMap().map,
        zoneOptions({ onOutlineRefusedChange: told }),
        () => {},
        factory,
      );
      const judge = (positions: Position[]) =>
        (validation as ZoneOutlineValidations | null)?.draw(
          {
            geometry: { coordinates: [positions], type: "Polygon" },
            properties: {},
            type: "Feature",
          },
          { updateType: "finish" },
        );

      // A bow, its first edge crossing its third, past the bound by the positions along its
      // first edge.
      const along: Position[] = Array.from({ length: OUTLINE_POSITIONS_JUDGED_MAX }, (_, step) => [
        6 + (2 * step) / OUTLINE_POSITIONS_JUDGED_MAX,
        45 + (2 * step) / OUTLINE_POSITIONS_JUDGED_MAX,
      ]);
      expect(judge([...along, [8, 47], [8, 45], [6, 47], [6, 45]])).toEqual({ valid: true });
      expect(told).not.toHaveBeenCalled();

      // The same bow within the bound is refused, and said to be.
      expect(
        judge([
          [6, 45],
          [8, 47],
          [8, 45],
          [6, 47],
          [6, 45],
        ]),
      ).toMatchObject({ valid: false });
      expect(told.mock.calls).toEqual([[true]]);
      engine.dispose();
    });

    test("an edit that ends while a gesture stands refused tells it the refusal is over", () => {
      const told = vi.fn<(refused: boolean) => void>();
      const { callbacks, engine } = realZoneHarness(
        zoneOptions({ onOutlineRefusedChange: told, seedGeometry: crown }),
      );

      rightClickAt(callbacks(), [10, 45]);
      engine.dispose();

      expect(told.mock.calls).toEqual([[true], [false]]);
    });
  });

  test("a shape its host writes is taken as written, crossing or not", () => {
    // An undo, a redo and a proposal are the host's writes. The engine draws what it is handed:
    // the API answers for a crossing outline when it is saved.
    const { engine } = realZoneHarness(zoneOptions({ seedGeometry: crown }));

    engine.applyDraft(bow);

    expect(engine.readDraft()).toEqual(bow);
  });

  test("the select flags carry the engine's validation and leave the library's own refusal of a crossing drag on", () => {
    const validation = () => ({ valid: true });

    for (const mode of ["polygon", "circle", "sector", "sensor", "freehand"] as const) {
      const feature = buildZoneSelectFlags(mode, validation)[mode]?.feature;

      expect(feature?.validation, `no validation for ${mode}`).toBe(validation);
      expect(feature).not.toHaveProperty("selfIntersectable");
    }
  });
});
